import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as rust from '../../web/src/wasm/market.ts'
import * as reference from '../../web/src/reference/replay.ts'
import { INVENTORY_LIMIT } from '../../web/src/reference/quoting.ts'
import { simulate_replay } from '../../web/src/wasm/generated/market.js'

rust.initMarketSync({ module: readFileSync(new URL('../../web/src/wasm/generated/market_bg.wasm', import.meta.url)) })
const { DEFAULT_MARKET, FIXED_SPREAD, BEST_FIXED_SPREAD, SCENARIOS } = reference
const markets = [
  DEFAULT_MARKET,
  { informedCalm: 0.2, informedVolatile: 0.9, maxVolatileMove: 9 },
  { informedCalm: 0.05, informedVolatile: 0.5, maxVolatileMove: 9 },
  { ...DEFAULT_MARKET, maxVolatileMove: 14 },
  { informedCalm: 0, informedVolatile: 0, maxVolatileMove: 2 },
  { informedCalm: 1, informedVolatile: 1, maxVolatileMove: 100 },
]

test('Rust and TypeScript use the same settings', () => {
  assert.deepEqual(rust.marketConfig(), {
    inventoryLimit: INVENTORY_LIMIT,
    scenarios: SCENARIOS,
    replayEvents: reference.REPLAY_EVENTS,
    fixedSpread: FIXED_SPREAD,
    bestFixedSpread: BEST_FIXED_SPREAD,
    defaultMarket: DEFAULT_MARKET,
  })
})

test('Rust replay matches every TypeScript point and ledger across regimes, markets, widths and seed boundaries', () => {
  for (const mode of SCENARIOS)
    for (const market of markets)
      for (const fixed of [1, FIXED_SPREAD, BEST_FIXED_SPREAD, 12])
        for (const seed of [0, 1, 42, 5000, 5999, 9000, 0xffff_ffff])
          assert.deepEqual(rust.runReplay(seed, mode, market, fixed), reference.runReplay(seed, mode, market, fixed))
})

test('the packed replay is owned and remains intact across subsequent Wasm allocations', () => {
  const packed = simulate_replay(42, 'mixed', 0.1, 0.74, 9, BEST_FIXED_SPREAD)
  assert.ok(packed instanceof Float64Array)
  assert.equal(packed.length, 17 + 6 * (reference.REPLAY_EVENTS + 1))
  assert.ok(packed.every(Number.isSafeInteger))
  const saved = packed.slice()
  const replay = rust.runReplay(42, 'mixed', DEFAULT_MARKET, BEST_FIXED_SPREAD)
  for (let i = 0; i < 100; i++) rust.runReplay(i, 'stress', markets.at(-1), BEST_FIXED_SPREAD)
  rust.benchmark(0, 10_000, 'quiet', DEFAULT_MARKET, BEST_FIXED_SPREAD)
  assert.deepEqual(packed, saved)
  assert.deepEqual(replay, reference.runReplay(42, 'mixed', DEFAULT_MARKET, BEST_FIXED_SPREAD))
})

test('Rust benchmark and toxic flow reproduce TypeScript aggregates', () => {
  for (const mode of SCENARIOS) {
    for (const market of markets) {
      for (const width of [FIXED_SPREAD, BEST_FIXED_SPREAD]) {
        for (const seed of [9000, 0xffff_fffe]) {
          const actual = rust.benchmark(seed, 200, mode, market, width)
          const expected = reference.benchmark(seed, 200, mode, market, width)
          assert.equal(actual.runs, expected.runs)
          assert.equal(actual.winRate, expected.winRate)
          for (const side of ['adaptive', 'baseline']) {
            assert.equal(actual[side].worst, expected[side].worst)
            assert.equal(actual[side].maxDrawdown, expected[side].maxDrawdown)
            for (const metric of ['mean', 'sd', 'ratio', 'meanDrawdown'])
              assert.ok(Math.abs(actual[side][metric] - expected[side][metric]) < 1e-10, `${mode} ${seed} ${side} ${metric}`)
          }
        }
      }
      for (let width = 1; width <= 12; width++)
        assert.equal(rust.toxicEdge(width, market), reference.toxicEdge(width, market))
    }
  }
})

test('the WASM adapter rejects unsupported market settings, scenarios and benchmark counts', () => {
  assert.throws(() => rust.runReplay(0, 'unknown', DEFAULT_MARKET, FIXED_SPREAD), /Unknown replay scenario/)
  assert.throws(() => rust.runReplay(0, 'mixed', { ...DEFAULT_MARKET, informedCalm: NaN }, FIXED_SPREAD), /Invalid market settings/)
  assert.throws(() => rust.toxicEdge(2, { ...DEFAULT_MARKET, maxVolatileMove: 1 }), /Invalid market settings/)
  assert.throws(() => rust.benchmark(0, 1, 'mixed', DEFAULT_MARKET, FIXED_SPREAD), /2 to 10,000 runs/)
})
