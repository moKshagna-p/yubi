// Held-out benchmark: adaptive vs two fixed spreads over 1,000 unseen seeds per scenario, plus perturbed markets.
import { readFileSync } from 'node:fs'
import { benchmark, initMarketSync, marketConfig, toxicEdge } from '../../web/src/wasm/market.ts'

initMarketSync({ module: readFileSync(new URL('../../web/src/wasm/generated/market_bg.wasm', import.meta.url)) })
const {
  bestFixedSpread: BEST_FIXED_SPREAD, defaultMarket: DEFAULT_MARKET, fixedSpread: FIXED_SPREAD,
  replayEvents: REPLAY_EVENTS, scenarios: SCENARIOS,
} = marketConfig()

const FIRST_SEED = 5000, RUNS = 1000
const f = (n, w = 7, d = 0) => n.toFixed(d).padStart(w)
const started = performance.now()
const rows = [], results = []
const markets = [
  ['default', DEFAULT_MARKET],
  ['more informed', { ...DEFAULT_MARKET, informedCalm: 0.2, informedVolatile: 0.9 }],
  ['less informed', { ...DEFAULT_MARKET, informedCalm: 0.05, informedVolatile: 0.5 }],
  ['bigger jumps', { ...DEFAULT_MARKET, maxVolatileMove: 14 }],
]
let replays = 0
for (const [name, market] of markets) {
  for (const scenario of SCENARIOS) {
    // Quiet flow never jumps, so a market that only changes jump size repeats the default quiet row.
    if (scenario === 'quiet' && name !== 'default' && market.informedCalm === DEFAULT_MARKET.informedCalm) continue
    const naive = benchmark(FIRST_SEED, RUNS, scenario, market, FIXED_SPREAD)
    const best = benchmark(FIRST_SEED, RUNS, scenario, market, BEST_FIXED_SPREAD)
    replays += 2 * RUNS
    results.push({ market: name, scenario, naive, best })
    const [a, n, b] = [naive.adaptive, naive.baseline, best.baseline]
    rows.push(`${name.padEnd(14)} ${scenario.padEnd(7)}${f(a.mean)}${f(n.mean)}${f(b.mean)}  ${f(naive.winRate * 100, 4)}%${f(best.winRate * 100, 4)}% ${f(a.ratio, 6, 1)}${f(n.ratio, 6, 1)}${f(b.ratio, 6, 1)} ${f(a.maxDrawdown)}${f(n.maxDrawdown)}${f(b.maxDrawdown)}`)
  }
}
const ms = performance.now() - started
const widths = Array.from({ length: 10 }, (_, i) => i + 1)
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({
    method: { firstSeed: FIRST_SEED, runs: RUNS, events: REPLAY_EVENTS, fixedSpread: FIXED_SPREAD, bestFixedSpread: BEST_FIXED_SPREAD, assumptions: 'one-lot orders; no fees or latency; P&L in ticks' },
    rows: results, replays, durationMs: ms,
    toxicEdge: widths.map(width => ({ width, expectedPnl: toxicEdge(width, DEFAULT_MARKET) })),
  }, null, 2))
} else {
  console.log(`Market-making benchmark: seeds ${FIRST_SEED}-${FIRST_SEED + RUNS - 1}, ${REPLAY_EVENTS} events each, one-lot orders, no fees or latency (P&L in ticks)`)
  console.log(`Baselines: fixed ${FIXED_SPREAD}-tick (tightest) and fixed ${BEST_FIXED_SPREAD}-tick (most profitable fixed width for mixed flow on tuning seeds 1000-1499)`)
  console.log(`                         ---- mean P&L ----   -- adapt wins --  ---- mean/σ ----  ---- max drawdown ----`)
  console.log(`market         flow       adapt  fix${FIXED_SPREAD}   fix${BEST_FIXED_SPREAD}    vs ${FIXED_SPREAD}   vs ${BEST_FIXED_SPREAD}   adapt  fix${FIXED_SPREAD}  fix${BEST_FIXED_SPREAD}    adapt   fix${FIXED_SPREAD}   fix${BEST_FIXED_SPREAD}`)
  for (const r of rows) console.log(r)
  console.log(`${replays} replays in ${ms.toFixed(0)} ms, ${((ms * 1000) / (replays * REPLAY_EVENTS)).toFixed(2)} µs per event (both strategies)`)
  console.log(`\nToxic flow, default market: exact expected P&L per order for a fixed width. No width earns money, so the best is to stop trading:`)
  console.log(`width  ${widths.map(w => f(w, 6)).join('')}\nedge   ${widths.map(w => f(toxicEdge(w, DEFAULT_MARKET), 6, 2)).join('')}`)
}
