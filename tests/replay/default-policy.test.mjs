import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import * as rust from '../../web/src/wasm/market.ts'
import { strategy_config, simulate_execution } from '../../web/src/wasm/generated/market.js'
import { generatePath, runExecution } from '../../web/src/reference/execution.ts'
import { DEFAULT_MARKET } from '../../web/src/reference/replay.ts'

rust.initMarketSync({ module: readFileSync(new URL('../../web/src/wasm/generated/market_bg.wasm', import.meta.url)) })
const freeze = JSON.parse(readFileSync(new URL('../../benchmarks/results/profit-v1/final-freeze.json', import.meta.url)))
const native = process.env.RUST_QUOTE_AGENT ?? fileURLToPath(new URL('../../target/release/quote-agent', import.meta.url))
const offline = process.env.RUST_PROFIT_REPLAY ?? fileURLToPath(new URL('../../target/release/profit-replay', import.meta.url))

test('selected default copies the exact frozen finalist without changing gate evidence', () => {
  const config = JSON.parse(strategy_config())
  assert.equal(config.defaultStrategy, freeze.finalist)
  assert.deepEqual(config.policy, freeze.policy)
  assert.deepEqual(config.execution, freeze.primary)
  assert.equal(config.promotionGatesPassed, false)
  const decision = JSON.parse(readFileSync(new URL('../../benchmarks/results/profit-v1/decision.json', import.meta.url)))
  assert.equal(decision.promoted, false)
  assert.equal(decision.offlineRuntimePassed, false)
  assert.equal(decision.defaultPolicy, 'incumbent', 'frozen historical decision remains intact')
})

test('implicit offline default retains exact TypeScript/native/Wasm full-ledger parity', () => {
  const requests = ['quiet', 'mixed', 'stress'].flatMap(mode => [0, 42, 5000, 0xffff_ffff].map(seed => ({ seed, mode,
    market: DEFAULT_MARKET, events: 360, execution: freeze.primary, detail: true })))
  const result = spawnSync(offline, [], { input: requests.map(r => JSON.stringify(r) + '\n').join(''), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  assert.equal(result.status, 0, result.stderr)
  const records = result.stdout.trim().split('\n').map(JSON.parse)
  for (const [i, request] of requests.entries()) {
    const expected = runExecution({ ...request, policy: freeze.policy })
    assert.deepEqual(JSON.parse(simulate_execution(JSON.stringify(request))), expected)
    assert.deepEqual(records[i], expected)
  }
})

test('native default maps only prior confirmed fills and completed markouts into the frozen policy', () => {
  let withdrawals = 0
  for (const mode of ['quiet', 'mixed', 'stress']) for (const seed of [0, 42, 5000, 0xffff_ffff]) {
    const path = generatePath(seed, mode, DEFAULT_MARKET, 360)
    const result = runExecution({ seed, mode, market: DEFAULT_MARKET, events: 360,
      execution: { ...freeze.primary, activationDelay: 0, cancelDelay: 0 }, policy: freeze.policy, detail: true, path })
    const ticks = path.map((event, i) => {
      const fill = result.fills.find(f => f.event === i)
      return { type: 'tick', seq: i + 1, mid: event.mid, inventory: i ? result.points[i - 1].inventory : 0,
        fill: fill ? { side: fill.side === 1 ? 'bid' : 'ask', price: fill.price } : null }
    })
    const expected = ticks.map((tick, i) => {
      const [bid, ask] = result.points[i].quoted
      return { type: 'quote', seq: i + 1,
        bid: bid === null || tick.inventory >= 12 || tick.mid - bid <= 0 ? null : tick.mid - bid,
        ask: ask === null || tick.inventory <= -12 ? null : tick.mid + ask }
    })
    const output = spawnSync(native, [], { input: ticks.map(t => JSON.stringify(t) + '\n').join(''), encoding: 'utf8' })
    assert.equal(output.status, 0, output.stderr)
    assert.deepEqual(output.stdout.trim().split('\n').map(JSON.parse), expected, `${mode} seed ${seed}`)
    withdrawals += result.withdrawnSides
  }
  assert.ok(withdrawals > 0)
})
