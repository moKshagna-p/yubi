import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import * as rust from '../../web/src/wasm/market.ts'
import { generatePath, runExecution } from '../../web/src/reference/execution.ts'
import { DEFAULT_MARKET, runReplay, SCENARIOS } from '../../web/src/reference/replay.ts'
import { costedReplay } from '../../tools/mock-venue/profit.mjs'

rust.initMarketSync({ module: readFileSync(new URL('../../web/src/wasm/generated/market_bg.wasm', import.meta.url)) })
const request = (policy = { kind: 'adaptive' }) => ({
  seed: 42, mode: 'mixed', market: DEFAULT_MARKET, events: 360,
  execution: { feeQuarters: 2, closeTicks: 2, activationDelay: 1, cancelDelay: 1 }, policy, detail: true,
})

test('full native/Wasm/independent TypeScript execution ledgers match exactly', () => {
  const requests = []
  for (const mode of SCENARIOS) for (const seed of [0, 42, 0xffff_ffff])
    for (const policy of [{ kind: 'adaptive' }, { kind: 'fixed', distance: 2 }, { kind: 'fixed', distance: 4 }, { kind: 'noTrade' }])
      for (const delay of [0, 1, 3]) requests.push({ ...request(policy), seed, mode, execution: { ...request().execution, activationDelay: delay, cancelDelay: delay } })
  // Batch through the offline executable, never the live single-fill stdio contract.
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

test('zero-delay zero-fee mode reproduces legacy paths; no trade cannot alter the market tape', () => {
  for (const mode of SCENARIOS) {
    const r = { ...request(), mode, execution: { feeQuarters: 0, closeTicks: 0, activationDelay: 0, cancelDelay: 0 } }
    const legacy = runReplay(r.seed, mode)
    for (const [name, policy] of [['adaptive', r.policy], ['baseline', { kind: 'fixed', distance: 2 }]]) {
      const actual = rust.runExecution({ ...r, policy })
      assert.equal(actual.cashQuarters, legacy[name].cash * 4)
      assert.equal(actual.drawdownQuarters, legacy[name].drawdown * 4)
      assert.deepEqual(actual.points.map(p => p.grossQuarters), legacy.points.slice(1).map(p => p[`${name}Pnl`] * 4))
    }
    const tape = generatePath(r.seed, mode, DEFAULT_MARKET, 360)
    const inactive = rust.runExecution({ ...r, policy: { kind: 'noTrade' }, path: tape })
    assert.deepEqual(inactive.points.map(p => p.mid), tape.map(t => t.nextMid))
    assert.equal(inactive.liquidatedQuarters, 0)
  }
})

test('hypothetical cost and close sweeps are integer identities including terminal fees', () => {
  for (const feeQuarters of [0, 1, 2, 4]) for (const closeTicks of [1, 2, 4]) {
    const r = rust.runExecution({ ...request(), execution: { ...request().execution, feeQuarters, closeTicks } })
    assert.equal(r.feesQuarters, r.fillCount * feeQuarters)
    assert.equal(r.netQuarters, r.grossQuarters - r.feesQuarters)
    assert.equal(r.liquidatedQuarters, r.netQuarters - Math.abs(r.inventory) * (4 * closeTicks + feeQuarters))
    assert.ok(r.points.every(p => p.inventory + p.reservedBid <= 12 && p.inventory - p.reservedAsk >= -12))
    assert.throws(() => costedReplay(r, 0.5), /already contains/)
    for (const f of r.fills) {
      assert.equal(f.grossMarkout, f.distance - f.adverseDisplacement)
      assert.equal(f.maturity, f.event)
    }
  }
})

test('policy inputs are causal: changing or truncating the future cannot change prefix quotes or fills', () => {
  const r = request()
  const path = generatePath(r.seed, r.mode, r.market, r.events)
  const full = rust.runExecution({ ...r, path })
  const prefix = rust.runExecution({ ...r, events: 80, path: path.slice(0, 80) })
  assert.deepEqual(full.points.slice(0, 80), prefix.points)
  assert.deepEqual(full.fills.filter(f => f.event <= 76), prefix.fills.filter(f => f.event <= 76))
})

test('offline adapter rejects invalid execution, policy, horizon, path and unknown fields', () => {
  const r = request()
  for (const patch of [
    { events: 0 }, { events: 36001 }, { policy: { kind: 'fixed', distance: 0 } },
    { execution: { ...r.execution, feeQuarters: 3 } }, { execution: { ...r.execution, cancelDelay: 2 } },
    { execution: { ...r.execution, activationDelay: -1 } }, { market: { ...r.market, informedCalm: 2 } },
    { policy: { kind: 'adaptive', hiddenInformed: true } }, { path: [] },
  ]) assert.throws(() => rust.runExecution({ ...r, ...patch }), JSON.stringify(patch))
  const path = generatePath(r.seed, r.mode, r.market, r.events)
  path[1].mid++
  assert.throws(() => rust.runExecution({ ...r, path }), /discontinuous/)
})
