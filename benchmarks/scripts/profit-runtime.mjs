// Matched release offline response timings, separate from native single-prior-fill wire latency.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import os from 'node:os'
import * as rust from '../../web/src/wasm/market.ts'
import { DEFAULT_MARKET } from '../../web/src/reference/replay.ts'
import { quantile } from './experiment-stats.mjs'

const dir = new URL('../results/profit-v1/', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('../experiments/profit-v1.json', import.meta.url)))
const freeze = JSON.parse(readFileSync(new URL('final-freeze.json', dir)))
const hash = value => createHash('sha256').update(value).digest('hex')
for (const [file, expected] of Object.entries(freeze.sourceHashes))
  assert.equal(hash(readFileSync(new URL('../../' + file, import.meta.url))), expected, `Frozen code changed: ${file}`)
rust.initMarketSync({ module: readFileSync(new URL('../../web/src/wasm/generated/market_bg.wasm', import.meta.url)) })
const child = spawn(process.env.RUST_PROFIT_REPLAY ?? fileURLToPath(new URL('../../target/release/profit-replay', import.meta.url)), [], { stdio: ['pipe', 'pipe', 'pipe'] })
let resolveLine, rejectLine, failure
child.stderr.on('data', bytes => { failure = (failure ?? '') + bytes })
child.on('error', error => rejectLine?.(error))
child.on('exit', code => { if (code) rejectLine?.(Error(failure ?? `Native replay exit ${code}`)) })
const lines = createInterface({ input: child.stdout })
lines.on('line', line => { const resolve = resolveLine; resolveLine = null; resolve?.(line) })
async function native(request) {
  const response = new Promise((resolve, reject) => { resolveLine = resolve; rejectLine = reject })
  child.stdin.write(JSON.stringify(request) + '\n')
  return JSON.parse(await response)
}
const configs = { incumbent: { kind: 'adaptive' }, candidate: freeze.policy }
const timings = {}, raw = {}, paused = {}
let checksum = 0
function request(seed, mode, policy) { return { seed, mode, market: DEFAULT_MARKET, events: manifest.events, execution: manifest.primaryExecution, policy, detail: false } }
function summarize(samples) {
  const sorted = samples.toSorted((a, b) => a - b)
  return { samples: sorted.length, p50Us: quantile(sorted, 0.5), p99Us: quantile(sorted, 0.99), p999Us: quantile(sorted, 0.999),
    replaysPerSecond: samples.length * 1e6 / samples.reduce((a, b) => a + b, 0) }
}
try {
  for (const mode of manifest.regimes) {
    timings[mode] = {}; raw[mode] = {}; paused[mode] = {}
    for (const [engine, execute] of Object.entries({ native, wasm: async r => rust.runExecution(r) })) {
      for (const policy of Object.values(configs)) for (let i = 0; i < manifest.runtime.warmup; i++) await execute(request(5000 + i, mode, policy))
      const samples = { incumbent: [], candidate: [] }
      for (let i = 0; i < manifest.runtime.samples; i++) {
        const names = i % 2 ? ['candidate', 'incumbent'] : ['incumbent', 'candidate']
        for (const name of names) {
          const r = request(5000 + i, mode, configs[name]), start = performance.now()
          const result = await execute(r)
          samples[name].push((performance.now() - start) * 1000)
          checksum += result.netQuarters
          if (i < 10 && engine === 'native') assert.deepEqual(result, rust.runExecution(r))
        }
      }
      timings[mode][engine] = Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, summarize(values)]))
      raw[mode][engine] = samples
    }
    // Force pipe backpressure using large detailed replies, then resume and verify every response.
    for (const [name, policy] of Object.entries(configs)) {
      const reader = spawn(process.env.RUST_PROFIT_REPLAY ?? fileURLToPath(new URL('../../target/release/profit-replay', import.meta.url)), [], { stdio: ['pipe', 'pipe', 'pipe'] })
      let error = ''; reader.stderr.on('data', b => { error += b })
      const closed = once(reader, 'close'), records = []
      const stream = createInterface({ input: reader.stdout }); stream.on('line', line => records.push(JSON.parse(line)))
      reader.stdout.pause()
      const start = performance.now(), count = 32
      reader.stdin.end(Array.from({ length: count }, (_, i) => JSON.stringify({ ...request(5000 + i, mode, policy), detail: true }) + '\n').join(''))
      await new Promise(resolve => setTimeout(resolve, 25))
      reader.stdout.resume()
      const [code] = await closed
      assert.equal(code, 0, error); assert.equal(records.length, count)
      records.forEach((record, i) => assert.deepEqual(record, rust.runExecution({ ...request(5000 + i, mode, policy), detail: true })))
      paused[mode][name] = { responses: count, requestedPauseMs: 25, elapsedMs: performance.now() - start, allResponsesPreserved: true }
    }
    console.error(`runtime ${mode}`)
  }
} finally {
  child.stdin.end(); await once(child, 'close')
}
const gates = Object.fromEntries(Object.entries(timings).map(([mode, engines]) => [mode, Object.fromEntries(Object.entries(engines).map(([engine, sample]) => [engine, {
  p99Ratio: sample.candidate.p99Us / sample.incumbent.p99Us,
  throughputRatio: sample.candidate.replaysPerSecond / sample.incumbent.replaysPerSecond,
  pass: sample.candidate.p99Us <= 1.2 * sample.incumbent.p99Us && sample.candidate.replaysPerSecond >= 0.9 * sample.incumbent.replaysPerSecond,
}]))]))
writeFileSync(new URL('runtime-samples.json.gz', dir), gzipSync(JSON.stringify(raw)), { flag: 'wx' })
writeFileSync(new URL('runtime.json', dir), JSON.stringify({ environment: { node: process.version, platform: process.platform, arch: process.arch, cpu: os.cpus()[0].model },
  method: manifest.runtime, build: 'cargo --release for native and wasm32-unknown-unknown; full JSON response and transfer/parse included',
  firstSeed: 5000, timings, pausedReader: paused, gates, checksum,
  limitation: 'Offline whole-replay JSON response latency; not per-quote native stdio candidate latency. Native protocol still runs incumbent only. That promotion gate remains outstanding.' }, null, 2) + '\n', { flag: 'wx' })
