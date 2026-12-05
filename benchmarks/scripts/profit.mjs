// Cost sensitivity on the existing evaluation seeds; no tuning or strategy changes.
import { mockRounds } from '../../tools/mock-venue/live.mjs'

const rounds = mockRounds()
const markets = {}
for (let i = 0; i < 10; i++) {
  const report = rounds.next().value
  for (const [mode, market] of Object.entries(report.markets)) {
    markets[mode] ??= market.costs.map(({ costPerFill }) => ({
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
    }))
    for (const [index, profile] of market.costs.entries())
      for (const strategy of ['adaptive', 'baseline']) {
        const total = markets[mode][index][strategy],
          batch = profile[strategy]
        for (const field of ['meanPnl', 'meanFills', 'losingRate'])
          total[field] += batch[field] / 10
        total.worstPnl = Math.min(total.worstPnl, batch.worstPnl)
        total.maxDrawdown = Math.max(total.maxDrawdown, batch.maxDrawdown)
      }
  }
}
rounds.return()
console.log(
  JSON.stringify(
    {
      method: {
        firstSeed: 5000,
        lastSeed: 5999,
        runsPerMarket: 1000,
        eventsPerRun: 360,
        fixedSpread: 4,
        units: 'ticks',
        assumptions:
          'Hypothetical all-in cost per one-lot fill; immediate execution; open inventory marked at mid; no terminal liquidation, queue or latency model. Independent sessions start flat. No-trade P&L is zero.',
      },
      markets,
    },
    null,
    2,
  ),
)
