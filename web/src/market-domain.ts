import { market_config, market_toxic_edge, simulate_benchmark, simulate_replay } from '../../.codex/problem3-rust/generated/market.js'
import type { benchmark as referenceBenchmark, Market, runReplay as referenceReplay, Scenario } from './replay.ts'

export { default as initMarket, initSync as initMarketSync } from '../../.codex/problem3-rust/generated/market.js'
export type { Scenario, StrategyResult } from './replay.ts'

export function marketConfig(): {
  inventoryLimit: number
  scenarios: readonly Scenario[]
  replayEvents: number
  fixedSpread: number
  bestFixedSpread: number
  defaultMarket: Market
} {
  return JSON.parse(market_config())
}

export function runReplay(seed: number, mode: Scenario, market: Market, fixed: number): ReturnType<typeof referenceReplay> {
  return JSON.parse(simulate_replay(seed, mode, market.informedCalm, market.informedVolatile, market.maxVolatileMove, fixed))
}

export function benchmark(firstSeed: number, runs: number, mode: Scenario, market: Market, fixed: number): ReturnType<typeof referenceBenchmark> {
  return JSON.parse(simulate_benchmark(firstSeed, runs, mode, market.informedCalm, market.informedVolatile, market.maxVolatileMove, fixed))
}

export function toxicEdge(width: number, market: Market) {
  return market_toxic_edge(width, market.informedCalm, market.informedVolatile, market.maxVolatileMove)
}
