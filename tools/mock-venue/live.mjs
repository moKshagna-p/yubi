import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import * as rust from '../../web/src/wasm/market.ts'
import * as reference from '../../web/src/reference/replay.ts'
import { COSTS_PER_FILL, costedReplay } from './profit.mjs'

rust.initMarketSync({
  module: readFileSync(new URL('../../web/src/wasm/generated/market_bg.wasm', import.meta.url)),
})
const { scenarios, defaultMarket, bestFixedSpread, inventoryLimit, replayEvents } =
  rust.marketConfig()
const SAMPLES = 100,
  WINDOW = 10_000
const engines = { TypeScript: reference, RustWasm: rust }

function timing(samples) {
  const sorted = samples.toSorted((a, b) => a - b)
  const quantile = (p) => sorted[Math.ceil(sorted.length * p) - 1]
  return {
    samples: samples.length,
    p50Us: quantile(0.5),
    p99Us: quantile(0.99),
    replaysPerSecond: (samples.length * 1e6) / samples.reduce((a, b) => a + b, 0),
  }
}

export function* mockRounds() {
  const history = Object.fromEntries(
    scenarios.map((mode) => [mode, { TypeScript: [], RustWasm: [] }]),
  )
  for (const mode of scenarios)
    for (const engine of Object.values(engines))
      for (let i = 0; i < 200; i++) engine.runReplay(5000 + i, mode, defaultMarket, bestFixedSpread)

  for (let round = 1; ; round++) {
    const firstSeed = (5000 + (round - 1) * SAMPLES) >>> 0
    const markets = {}
    for (const mode of scenarios) {
      const costs = COSTS_PER_FILL.map((costPerFill) => ({
        costPerFill,
        adaptive: {
          meanPnl: 0,
          meanFills: 0,
          losingRate: 0,
          worstPnl: Infinity,
          maxDrawdown: 0,
        },
        baseline: {
          meanPnl: 0,
          meanFills: 0,
          losingRate: 0,
          worstPnl: Infinity,
          maxDrawdown: 0,
        },
        path: null,
      }))
      let pnl = 0,
        fixedPnl = 0,
        maxDrawdown = 0,
        fixedDrawdown = 0,
        peakInventory = 0,
        last
      for (let offset = 0; offset < SAMPLES; offset++) {
        const seed = (firstSeed + offset) >>> 0
        const results = {}
        const order = (round + offset) % 2 ? ['TypeScript', 'RustWasm'] : ['RustWasm', 'TypeScript']
        for (const name of order) {
          const started = performance.now()
          const result = engines[name].runReplay(seed, mode, defaultMarket, bestFixedSpread)
          history[mode][name].push((performance.now() - started) * 1000)
          results[name] = result
        }
        assert.deepEqual(
          results.RustWasm,
          results.TypeScript,
          `${mode}: replay mismatch at seed ${seed}`,
        )
        last = results.RustWasm
        assert.ok(
          last.points.every(
            (p) =>
              Math.abs(p.adaptiveInventory) <= inventoryLimit &&
              Math.abs(p.baselineInventory) <= inventoryLimit,
          ),
          `${mode}: inventory limit exceeded`,
        )
        pnl += last.adaptive.cash + last.adaptive.inventory * last.mid
        fixedPnl += last.baseline.cash + last.baseline.inventory * last.mid
        maxDrawdown = Math.max(maxDrawdown, last.adaptive.drawdown)
        fixedDrawdown = Math.max(fixedDrawdown, last.baseline.drawdown)
        peakInventory = Math.max(peakInventory, last.adaptive.peak)
        for (const profile of costs) {
          const net = costedReplay(last, profile.costPerFill)
          profile.path = net.path
          for (const strategy of ['adaptive', 'baseline']) {
            const summary = profile[strategy],
              sample = net[strategy]
            summary.meanPnl += sample.netPnl
            summary.meanFills += sample.fills
            summary.losingRate += Number(sample.netPnl < 0)
            summary.worstPnl = Math.min(summary.worstPnl, sample.netPnl)
            summary.maxDrawdown = Math.max(summary.maxDrawdown, sample.drawdown)
          }
        }
      }
      for (const profile of costs)
        for (const strategy of ['adaptive', 'baseline']) {
          const summary = profile[strategy]
          summary.meanPnl /= SAMPLES
          summary.meanFills /= SAMPLES
          summary.losingRate /= SAMPLES
        }
      for (const samples of Object.values(history[mode]))
        samples.splice(0, Math.max(0, samples.length - WINDOW))
      markets[mode] = {
        meanPnl: pnl / SAMPLES,
        fixedMeanPnl: fixedPnl / SAMPLES,
        maxDrawdown,
        fixedDrawdown,
        peakInventory,
        costs,
        timing: Object.fromEntries(
          Object.entries(history[mode]).map(([name, samples]) => [name, timing(samples)]),
        ),
        latestSeed: (firstSeed + SAMPLES - 1) >>> 0,
        path: last.points.map((p) => [p.adaptivePnl, p.baselinePnl]),
      }
    }
    yield {
      round,
      firstSeed,
      lastSeed: (firstSeed + SAMPLES - 1) >>> 0,
      checkedPairs: round * SAMPLES * scenarios.length,
      runsPerMarket: SAMPLES,
      eventsPerRun: replayEvents,
      inventoryLimit,
      fixedSpread: bestFixedSpread,
      markets,
    }
  }
}

let activeController = null,
  latest = null,
  failure = null

export const liveStatus = () => ({
  running: activeController !== null,
  latest,
  failure,
})
export const stopLive = () => activeController?.abort()

export async function streamLive(response) {
  const controller = new AbortController()
  activeController = controller
  latest = null
  failure = null
  const { signal } = controller
  response.once('close', () => controller.abort())
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
  })
  response.flushHeaders()
  const rounds = mockRounds()
  try {
    while (!signal.aborted) {
      const started = performance.now()
      const result = rounds.next().value
      latest = result
      if (!response.write(`event: round\ndata: ${JSON.stringify(result)}\n\n`))
        await once(response, 'drain', { signal })
      await delay(Math.max(0, 1000 - (performance.now() - started)), undefined, { signal })
    }
  } catch (error) {
    if (!signal.aborted) {
      failure = error.message
      response.write(`event: failed\ndata: ${JSON.stringify({ message: failure })}\n\n`)
    }
  } finally {
    activeController = null
    if (!response.destroyed) response.write('event: stopped\ndata: {}\n\n')
    rounds.return()
    controller.abort()
    response.end()
  }
}
