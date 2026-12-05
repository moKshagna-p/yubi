import { INVENTORY_LIMIT, quoteDistances, updateRecentMove } from './quoting.ts'

export const SCENARIOS = ['mixed', 'quiet', 'stress'] as const
export type Scenario = (typeof SCENARIOS)[number]
export const REPLAY_EVENTS = 360
export const FIXED_SPREAD = 2
/** Most profitable fixed width for mixed flow on tuning seeds 1000–1499 (widths 1–12); a test re-derives it. */
export const BEST_FIXED_SPREAD = 4

/** Simulator settings. The strategy never reads these; robustness tests perturb them. */
export type Market = { informedCalm: number; informedVolatile: number; maxVolatileMove: number }
export const DEFAULT_MARKET: Market = { informedCalm: 0.1, informedVolatile: 0.74, maxVolatileMove: 9 }

/**
 * Exact expected P&L per order for a fixed quote width under sustained toxic flow, ignoring the inventory cap.
 * Ordinary traders fill if width ≤ tolerance (uniform 1–6) and earn us the width on average, since their side
 * is independent of the move. Informed traders fill only if width ≤ |move| and lose us |move| − width.
 */
export function toxicEdge(width: number, market: Market = DEFAULT_MARKET) {
  const moves = Array.from({ length: market.maxVolatileMove - 1 }, (_, i) => i + 2)
  const ordinary = (Math.max(0, 7 - width) / 6) * width
  const informed = moves.reduce((loss, m) => loss + Math.max(0, m - width), 0) / moves.length
  return (1 - market.informedVolatile) * ordinary - market.informedVolatile * informed
}

type Ledger = { cash: number; inventory: number; peak: number; fills: number; adverse: number; markout: number; highWater: number; drawdown: number }
const emptyLedger = (): Ledger => ({ cash: 0, inventory: 0, peak: 0, fills: 0, adverse: 0, markout: 0, highWater: 0, drawdown: 0 })
export type StrategyResult = Ledger

export function runReplay(seed: number, scenario: Scenario, market: Market = DEFAULT_MARKET, fixedSpread = FIXED_SPREAD) {
  let state = seed >>> 0
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  const adaptive = emptyLedger()
  const baseline = emptyLedger()
  let mid = 1000
  let recentMove = 0
  let stressed = false
  const points = [{ event: 0, adaptivePnl: 0, baselinePnl: 0, adaptiveInventory: 0, baselineInventory: 0, volatile: false }]

  for (let event = 1; event <= REPLAY_EVENTS; event++) {
    // Form quotes from completed events before generating this event's order and price move.
    const { bidDistance, askDistance } = quoteDistances(recentMove, adaptive.inventory)

    stressed = random() < (stressed ? 0.91 : 0.035)
    const volatile = scenario === 'stress' || (scenario === 'mixed' && stressed)
    const direction = random() < 0.5 ? -1 : 1
    const informed = random() < (volatile ? market.informedVolatile : market.informedCalm)
    const move = direction * (volatile ? 2 + Math.floor(random() * (market.maxVolatileMove - 1)) : Math.floor(random() * 3))
    const order = informed ? direction : random() < 0.5 ? -1 : 1
    const tolerance = informed ? Math.abs(move) : 1 + Math.floor(random() * 6)
    const nextMid = mid + move

    for (const [ledger, distance] of [[adaptive, order === 1 ? askDistance : bidDistance], [baseline, fixedSpread]] as const) {
      const nextInventory = ledger.inventory - order
      if (distance <= tolerance && Math.abs(nextInventory) <= INVENTORY_LIMIT) {
        const fillPrice = mid + order * distance
        const markout = order * (fillPrice - nextMid)
        ledger.cash += order * fillPrice
        ledger.inventory = nextInventory
        ledger.peak = Math.max(ledger.peak, Math.abs(nextInventory))
        ledger.fills++
        ledger.adverse += Number(markout < 0)
        ledger.markout += markout
      }
      const pnl = ledger.cash + ledger.inventory * nextMid
      ledger.highWater = Math.max(ledger.highWater, pnl)
      ledger.drawdown = Math.max(ledger.drawdown, ledger.highWater - pnl)
    }
    recentMove = updateRecentMove(recentMove, mid, nextMid)
    mid = nextMid
    points.push({
      event,
      adaptivePnl: adaptive.cash + adaptive.inventory * mid,
      baselinePnl: baseline.cash + baseline.inventory * mid,
      adaptiveInventory: adaptive.inventory,
      baselineInventory: baseline.inventory,
      volatile,
    })
  }

  return { points, mid, adaptive, baseline }
}

export const pnl = (s: Ledger, mid: number) => s.cash + s.inventory * mid

function stats(values: number[]) {
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const sd = Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (values.length - 1))
  return { mean, sd }
}

/** Run many seeds and summarise each strategy. Seeds firstSeed..firstSeed+runs-1. */
export function benchmark(firstSeed: number, runs: number, scenario: Scenario, market: Market = DEFAULT_MARKET, fixedSpread = FIXED_SPREAD) {
  const adaptive: number[] = [], baseline: number[] = [], adaptiveDd: number[] = [], baselineDd: number[] = []
  let wins = 0
  for (let seed = firstSeed; seed < firstSeed + runs; seed++) {
    const r = runReplay(seed, scenario, market, fixedSpread)
    const a = pnl(r.adaptive, r.mid), b = pnl(r.baseline, r.mid)
    adaptive.push(a); baseline.push(b); adaptiveDd.push(r.adaptive.drawdown); baselineDd.push(r.baseline.drawdown)
    wins += Number(a > b)
  }
  const summary = (p: number[], dd: number[]) => {
    const { mean, sd } = stats(p)
    return { mean, sd, ratio: sd ? mean / sd : 0, worst: Math.min(...p), maxDrawdown: Math.max(...dd), meanDrawdown: stats(dd).mean }
  }
  return { runs, winRate: wins / runs, adaptive: summary(adaptive, adaptiveDd), baseline: summary(baseline, baselineDd) }
}
