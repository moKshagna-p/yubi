// Compare the shipped release Wasm adapter with the unchanged TypeScript oracle.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import * as rust from '../../web/src/wasm/market.ts'
import * as reference from '../../web/src/reference/replay.ts'

rust.initMarketSync({ module: readFileSync(new URL('../../web/src/wasm/generated/market_bg.wasm', import.meta.url)) })
const engines = { TypeScript: reference, RustWasm: rust }
const { DEFAULT_MARKET, BEST_FIXED_SPREAD, SCENARIOS, REPLAY_EVENTS } = reference
const REPLAY_SAMPLES = 10_000, BATCH_PAIRS = 32, BATCH_RUNS = 1000
let checksum = 0

function close(actual, expected) {
  if (typeof expected === 'number') {
    assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`)
  } else {
    assert.deepEqual(Object.keys(actual), Object.keys(expected))
    for (const key of Object.keys(expected)) close(actual[key], expected[key])
  }
}

function timed(call) {
  const start = performance.now()
  const result = call()
  const us = (performance.now() - start) * 1000
  checksum += result.adaptive.cash ?? result.adaptive.mean
  return us
}

function summary(samples, replaysPerCall) {
  const sorted = samples.toSorted((a, b) => a - b)
  const quantile = p => sorted[Math.ceil(sorted.length * p) - 1]
  return {
    calls: samples.length,
    replaysPerSecond: replaysPerCall * samples.length * 1e6 / samples.reduce((a, b) => a + b, 0),
    us: { p50: quantile(0.5), p95: quantile(0.95), p99: quantile(0.99), p999: quantile(0.999) },
  }
}

const workloads = {}
for (const scenario of SCENARIOS) {
  // Both engines see the same seeds, settings, widths and complete return shape.
  assert.deepEqual(rust.runReplay(5000, scenario, DEFAULT_MARKET, BEST_FIXED_SPREAD),
    reference.runReplay(5000, scenario, DEFAULT_MARKET, BEST_FIXED_SPREAD))
  close(rust.benchmark(5000, BATCH_RUNS, scenario, DEFAULT_MARKET, BEST_FIXED_SPREAD),
    reference.benchmark(5000, BATCH_RUNS, scenario, DEFAULT_MARKET, BEST_FIXED_SPREAD))
  for (const engine of Object.values(engines)) {
    for (let i = 0; i < 200; i++) engine.runReplay(5000 + i, scenario, DEFAULT_MARKET, BEST_FIXED_SPREAD)
    for (let i = 0; i < 5; i++) engine.benchmark(5000, BATCH_RUNS, scenario, DEFAULT_MARKET, BEST_FIXED_SPREAD)
  }
  const replay = { TypeScript: [], RustWasm: [] }
  const batch = { TypeScript: [], RustWasm: [] }
  for (let i = 0; i < REPLAY_SAMPLES; i++) {
    const names = i % 2 ? ['RustWasm', 'TypeScript'] : ['TypeScript', 'RustWasm']
    for (const name of names) replay[name].push(timed(() => engines[name].runReplay(5000 + i, scenario, DEFAULT_MARKET, BEST_FIXED_SPREAD)))
  }
  for (let i = 0; i < BATCH_PAIRS; i++) {
    const names = i % 2 ? ['RustWasm', 'TypeScript'] : ['TypeScript', 'RustWasm']
    for (const name of names) batch[name].push(timed(() => engines[name].benchmark(5000, BATCH_RUNS, scenario, DEFAULT_MARKET, BEST_FIXED_SPREAD)))
  }
  workloads[scenario] = {
    replay: Object.fromEntries(Object.entries(replay).map(([name, samples]) => [name, summary(samples, 1)])),
    batch: Object.fromEntries(Object.entries(batch).map(([name, samples]) => [name, summary(samples, BATCH_RUNS)])),
    fasterBatchPairs: batch.RustWasm.filter((us, i) => us < batch.TypeScript[i]).length,
    samplesUs: { replay, batch },
  }
  console.error(`Finished ${scenario}`)
}
assert.ok(Number.isFinite(checksum))
console.log(JSON.stringify({
  environment: { node: process.version, platform: process.platform, arch: process.arch, cpu: os.cpus()[0].model },
  method: {
    build: 'cargo --release wasm32-unknown-unknown; TypeScript via Node type stripping, default JIT',
    included: 'synchronous domain call; Wasm transfer and JS result reconstruction included; module loading/build excluded',
    order: 'alternating engines for each matched seed or batch; no concurrent workload',
    replayWarmup: 200, batchWarmup: 5, replaySamples: REPLAY_SAMPLES, batchPairs: BATCH_PAIRS,
    batchRuns: BATCH_RUNS, firstSeed: 5000, events: REPLAY_EVENTS, fixedSpread: BEST_FIXED_SPREAD,
    market: DEFAULT_MARKET, checksum,
    tails: 'nearest-rank call latency; batch p99/p99.9 are maxima of only 32 samples',
  }, workloads,
}, null, 2))
