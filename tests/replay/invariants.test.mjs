import assert from 'node:assert/strict'
import { test } from 'node:test'
import { INVENTORY_LIMIT } from '../../web/src/reference/quoting.ts'
import { benchmark, BEST_FIXED_SPREAD, DEFAULT_MARKET, REPLAY_EVENTS, runReplay, SCENARIOS, toxicEdge } from '../../web/src/reference/replay.ts'

test('replays reproduce results and respect inventory and fill invariants across regimes', () => {
  for (const scenario of SCENARIOS) {
    assert.deepEqual(runReplay(42, scenario), runReplay(42, scenario))
    assert.notDeepEqual(runReplay(42, scenario).points, runReplay(43, scenario).points)

    for (const seed of [0, 4294967295, ...Array.from({ length: 24 }, (_, i) => i + 1)]) {
      const { points, mid, adaptive, baseline } = runReplay(seed, scenario)
      assert.equal(points.length, REPLAY_EVENTS + 1)

      for (const [strategy, ledger] of [['adaptive', adaptive], ['baseline', baseline]]) {
        const inventories = points.map(point => point[`${strategy}Inventory`])
        const last = points.at(-1)
        assert.equal(inventories[0], 0)
        assert.equal(inventories.at(-1), ledger.inventory)
        assert.equal(Math.max(...inventories.map(Math.abs)), ledger.peak)
        assert.ok(ledger.peak <= INVENTORY_LIMIT)
        assert.ok(ledger.adverse <= ledger.fills)
        assert.equal(last[`${strategy}Pnl`], ledger.cash + ledger.inventory * mid)
        const pnls = points.map(point => point[`${strategy}Pnl`])
        let high = 0, drawdown = 0
        for (const p of pnls) { high = Math.max(high, p); drawdown = Math.max(drawdown, high - p) }
        assert.equal(ledger.drawdown, drawdown)

        const deltas = inventories.slice(1).map((inventory, i) => Math.abs(inventory - inventories[i]))
        assert.ok(deltas.every(delta => delta <= 1))
        assert.equal(deltas.reduce((total, delta) => total + delta, 0), ledger.fills)
      }
    }
  }
})

const markets = [
  DEFAULT_MARKET,
  { ...DEFAULT_MARKET, informedCalm: 0.2, informedVolatile: 0.9 },
  { ...DEFAULT_MARKET, informedCalm: 0.05, informedVolatile: 0.5 },
  { ...DEFAULT_MARKET, maxVolatileMove: 14 },
]

test('adaptive beats the 2-tick fixed spread on unseen seeds and perturbed markets', () => {
  for (const market of markets) {
    for (const scenario of SCENARIOS) {
      const b = benchmark(9000, 200, scenario, market)
      assert.ok(b.adaptive.mean > b.baseline.mean, `${scenario} ${JSON.stringify(market)}`)
      assert.ok(b.winRate > 0.5, `${scenario} win rate ${b.winRate}`)
      assert.ok(b.adaptive.maxDrawdown < b.baseline.maxDrawdown)
    }
  }
})

test('the best fixed width is re-derived from tuning seeds, not hand-picked', () => {
  const mean = w => benchmark(1000, 500, 'mixed', DEFAULT_MARKET, w).baseline.mean
  const widths = Array.from({ length: 12 }, (_, i) => i + 1)
  assert.equal(widths.reduce((best, w) => (mean(w) > mean(best) ? w : best)), BEST_FIXED_SPREAD)
})

test('against the best fixed width, adaptive trades a little mean P&L for much lower risk', () => {
  for (const market of markets) {
    for (const scenario of SCENARIOS) {
      const b = benchmark(9000, 200, scenario, market, BEST_FIXED_SPREAD)
      const where = `${scenario} ${JSON.stringify(market)}`
      assert.ok(b.adaptive.maxDrawdown < b.baseline.maxDrawdown, where)
      assert.ok(b.adaptive.worst > b.baseline.worst, where)
      if (scenario !== 'stress') assert.ok(b.adaptive.ratio > 1.5 * b.baseline.ratio, where)
    }
  }
})

test('toxic-flow edge formula matches the simulator, and no fixed width profits in the default market', () => {
  for (let w = 1; w <= 12; w++) {
    assert.ok(toxicEdge(w) <= 0, `width ${w}`)
    const simulated = benchmark(9000, 200, 'stress', DEFAULT_MARKET, w).baseline.mean / REPLAY_EVENTS
    assert.ok(Math.abs(simulated - toxicEdge(w)) < 0.25, `width ${w}: simulated ${simulated}, exact ${toxicEdge(w)}`)
  }
  assert.ok(toxicEdge(4, { ...DEFAULT_MARKET, informedVolatile: 0.5 }) > 0, 'fewer informed traders leave a profitable width')
})
