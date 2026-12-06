import { market_config, market_toxic_edge, simulate_benchmark, simulate_replay, simulate_execution } from './generated/market.js'
import type { benchmark as referenceBenchmark, Market, runReplay as referenceReplay, Scenario } from '../reference/replay.ts'

export { default as initMarket, initSync as initMarketSync } from './generated/market.js'
export type { Scenario, StrategyResult } from '../reference/replay.ts'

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
  const values = simulate_replay(seed, mode, market.informedCalm, market.informedVolatile, market.maxVolatileMove, fixed)
  // Keep this layout aligned with Replay::into_values; wasm-bindgen returns an owned copy.
  const points = new Array<ReturnType<typeof referenceReplay>['points'][number]>((values.length - 17) / 6)
  for (let offset = 17, index = 0; offset < values.length; offset += 6, index++) {
    points[index] = {
      event: values[offset], adaptivePnl: values[offset + 1], baselinePnl: values[offset + 2],
      adaptiveInventory: values[offset + 3], baselineInventory: values[offset + 4], volatile: values[offset + 5] === 1,
    }
  }
  return { points, mid: values[0], adaptive: ledger(values, 1), baseline: ledger(values, 9) }
}

function ledger(values: Float64Array, offset: number) {
  return {
    cash: values[offset], inventory: values[offset + 1], peak: values[offset + 2], fills: values[offset + 3],
    adverse: values[offset + 4], markout: values[offset + 5], highWater: values[offset + 6], drawdown: values[offset + 7],
  }
}

export function benchmark(firstSeed: number, runs: number, mode: Scenario, market: Market, fixed: number): ReturnType<typeof referenceBenchmark> {
  return JSON.parse(simulate_benchmark(firstSeed, runs, mode, market.informedCalm, market.informedVolatile, market.maxVolatileMove, fixed))
}

export function toxicEdge(width: number, market: Market) {
  return market_toxic_edge(width, market.informedCalm, market.informedVolatile, market.maxVolatileMove)
}

export function runExecution(request: import('../reference/execution.ts').ExperimentRequest): ReturnType<typeof import('../reference/execution.ts').runExecution> {
  return JSON.parse(simulate_execution(JSON.stringify(request)))
}
