import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import * as rust from '../../web/src/wasm/market.ts'
import { generatePath, runExecution } from '../../web/src/reference/execution.ts'
import { PolicyState, asDistances } from '../../web/src/reference/policy.ts'
import { DEFAULT_MARKET } from '../../web/src/reference/replay.ts'

rust.initMarketSync({ module: readFileSync(new URL('../../web/src/wasm/generated/market_bg.wasm', import.meta.url)) })
const coverage = [1, -1].flatMap(side => Array.from({ length: 12 }, (_, i) => ({ side, distance: i + 1, exposures: 1000, fills: 100, adverseMean: 1 })))
const overlay = mode => ({ mode, window: 32, minSamples: 16, maxAge: 80, bufferQuarters: 1, cooldown: 3, maxDistance: 12, coverage })
const req = policy => ({ seed: 42, mode: 'mixed', market: DEFAULT_MARKET, events: 360,
  execution: { feeQuarters: 2, closeTicks: 2, activationDelay: 1, cancelDelay: 3 }, policy, detail: true })
const policies = [
  ...['costFloor', 'markout', 'withdrawal'].map(mode => ({ kind: 'toxicity', overlay: overlay(mode) })),
  ...[0, 1e-12, 0.0005, 0.1].flatMap(gamma => [null, overlay('withdrawal')].map(overlay => ({ kind: 'avellanedaStoikov', gamma, k: 0.5, variance: 4, horizon: 360, maxDistance: 9, overlay }))),
]

test('every ablation and event-time challenger has exact full-ledger Rust/Wasm/TypeScript parity', () => {
  const requests = policies.flatMap(policy => ['quiet', 'mixed', 'stress'].map(mode => ({ ...req(policy), mode })))
  const native = spawnSync(process.env.RUST_PROFIT_REPLAY ?? fileURLToPath(new URL('../../target/release/profit-replay', import.meta.url)), [], {
    input: requests.map(r => JSON.stringify(r) + '\n').join(''), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  })
  assert.equal(native.status, 0, native.stderr)
  const rows = native.stdout.trim().split('\n').map(JSON.parse)
  for (const [i, r] of requests.entries()) {
    const expected = runExecution(r)
    assert.deepEqual(rust.runExecution(r), expected)
    assert.deepEqual(rows[i], expected)
  }
})

test('toxicity estimates use only matured side-local observations with bounded age and memory', () => {
  const state = new PolicyState({ kind: 'toxicity', overlay: overlay('markout') }, 2)
  for (let i = 1; i <= 100; i++) state.mature({ side: 1, maturity: i, distance: 4, adverseDisplacement: 5 })
  assert.equal(state.samples[0].length, 32)
  assert.equal(state.samples[1].length, 0)
  state.quote(101, 0, 0)
  assert.equal(state.status.observations[1], 0)
  state.quote(200, 0, 0)
  assert.equal(state.samples[0].length, 0)
  assert.ok(state.status.estimateQuarters.every(n => n >= 4), 'sparse/stale fallback never assumes zero toxicity')
})

test('withdrawal, bounded cooldown and calm re-entry have hysteresis; reduce-only orders cannot cross flat', () => {
  const c = { ...overlay('withdrawal'), maxDistance: 6 }
  const state = new PolicyState({ kind: 'toxicity', overlay: c }, 2)
  assert.deepEqual(state.quote(1, 0, 8), [null, null])
  assert.deepEqual(state.quote(2, 0, 0), [null, null])
  assert.deepEqual(state.quote(4, 0, 0), [2, 2])
  const path = generatePath(42, 'stress', DEFAULT_MARKET, 360)
  const r = rust.runExecution({ ...req({ kind: 'toxicity', overlay: c }), path, mode: 'stress' })
  for (const f of r.fills.filter(f => f.reduceOnly)) {
    const previous = f.event > 1 ? r.points[f.event - 2].inventory : 0
    assert.ok(Math.abs(previous + f.side) < Math.abs(previous))
  }
  assert.ok(r.points.some(p => p.policy.state.includes('withdrawn')))
  assert.ok(r.points.some(p => p.policy.state.includes('reduceOnly')))
})

test('all stateful policies preserve prefixes with an unchanged declared A-S horizon', () => {
  for (const policy of policies) {
    const r = req(policy), path = generatePath(r.seed, r.mode, r.market, r.events)
    // Replace only the suffix; declared horizon remains fixed and is legitimate known information.
    const altered = path.map((t, i) => i < 80 ? t : { ...t, order: -t.order, tolerance: 100 })
    const full = rust.runExecution({ ...r, path }), changed = rust.runExecution({ ...r, path: altered })
    assert.deepEqual(full.points.slice(0, 80), changed.points.slice(0, 80))
    assert.deepEqual(full.fills.filter(f => f.event <= 76), changed.fills.filter(f => f.event <= 76))
  }
})

test('A-S units, rounding, near-zero variance, small gamma, extreme inventory and invalid fits', () => {
  const log = Math.log1p(0.1 / 0.5) / 0.1
  assert.deepEqual(asDistances(2, 0.1, 4, 10, log), [12, 1])
  assert.deepEqual(asDistances(-2, 0.1, 4, 10, log), [1, 12])
  for (const gamma of [0, 1e-12, 0.1]) for (const variance of [0, 1e-12, 10_000]) {
    const r = rust.runExecution(req({ kind: 'avellanedaStoikov', gamma, k: 0.5, variance, horizon: 360, maxDistance: 9, overlay: null }))
    assert.ok(r.points.every(p => p.quoted.every(d => d === null || Number.isSafeInteger(d) && d >= 1)))
  }
  for (const k of [0, -1]) assert.throws(() => rust.runExecution(req({ kind: 'avellanedaStoikov', gamma: 0.01, k, variance: 1, horizon: 360, maxDistance: 9, overlay: null })))
  assert.throws(() => rust.runExecution(req({ kind: 'avellanedaStoikov', gamma: 0.01, k: 1, variance: 1, horizon: 359, maxDistance: 9, overlay: null })), /horizon/)
})
