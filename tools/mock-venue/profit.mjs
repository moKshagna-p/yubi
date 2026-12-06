import assert from 'node:assert/strict'

// Hypothetical all-in fee/execution haircuts, not a calibrated venue fee schedule.
export const COSTS_PER_FILL = [0, 0.25, 0.5, 1]

export function costedReplay(replay, costPerFill) {
  assert.ok(!replay.accounting, 'Replay already contains execution costs')
  assert.ok(Number.isFinite(costPerFill) && costPerFill >= 0, 'Invalid execution cost')
  const result = { path: replay.points.map(() => []) }
  for (const strategy of ['adaptive', 'baseline']) {
    let fills = 0,
      previousInventory = 0,
      highWater = 0,
      drawdown = 0,
      netPnl = 0
    for (const [index, point] of replay.points.entries()) {
      const inventory = point[`${strategy}Inventory`]
      const filled = Math.abs(inventory - previousInventory)
      // This reconstruction is exact only for this simulator's at-most-one one-lot fill/event.
      assert.ok(filled === 0 || filled === 1, 'Expected one-lot execution')
      fills += filled
      previousInventory = inventory
      netPnl = point[`${strategy}Pnl`] - fills * costPerFill
      highWater = Math.max(highWater, netPnl)
      drawdown = Math.max(drawdown, highWater - netPnl)
      result.path[index].push(netPnl)
    }
    assert.equal(fills, replay[strategy].fills, 'Fill reconstruction mismatch')
    result[strategy] = { netPnl, drawdown, fills }
  }
  return result
}
