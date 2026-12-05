import assert from 'node:assert/strict'
import { test } from 'node:test'
import { costedReplay } from '../../tools/mock-venue/profit.mjs'

const replay = {
  adaptive: { fills: 2 },
  baseline: { fills: 1 },
  points: [
    {
      adaptivePnl: 0,
      adaptiveInventory: 0,
      baselinePnl: 0,
      baselineInventory: 0,
    },
    {
      adaptivePnl: 3,
      adaptiveInventory: 1,
      baselinePnl: 2,
      baselineInventory: 1,
    },
    {
      adaptivePnl: -2,
      adaptiveInventory: 1,
      baselinePnl: -3,
      baselineInventory: 1,
    },
    {
      adaptivePnl: 1,
      adaptiveInventory: 0,
      baselinePnl: 0,
      baselineInventory: 1,
    },
  ],
}

test('costs accrue on fills, including both legs, and drawdown uses the net path', () => {
  const result = costedReplay(replay, 2)
  assert.deepEqual(result.path, [
    [0, 0],
    [1, 0],
    [-4, -5],
    [-3, -2],
  ])
  assert.deepEqual(result.adaptive, { netPnl: -3, drawdown: 5, fills: 2 })
  assert.deepEqual(result.baseline, { netPnl: -2, drawdown: 5, fills: 1 })
  assert.equal(costedReplay(replay, 0).adaptive.netPnl, 1)
  assert.equal(costedReplay(replay, 0.25).adaptive.netPnl, 0.5)
})

test('invalid costs and changed fill semantics fail instead of understating costs', () => {
  for (const cost of [-1, NaN, Infinity]) assert.throws(() => costedReplay(replay, cost))
  assert.throws(() => costedReplay({ ...replay, adaptive: { fills: 3 } }, 1), /mismatch/)
  const points = replay.points.map((point) => ({ ...point }))
  points[1].adaptiveInventory = 2
  assert.throws(() => costedReplay({ ...replay, points }, 1), /one-lot/)
})
