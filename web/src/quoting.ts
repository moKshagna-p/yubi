export const INVENTORY_LIMIT = 12

/**
 * Quote distances in ticks from mid.
 * Width = 2-tick floor + 1.5 × recent average absolute move, so quotes sit beyond most moves an informed
 * trader can profit from. Skew moves both quotes against inventory by one tick per 3 lots held.
 * 1.5 was chosen on tuning seeds 1000–1499; reported results use seeds 5000+ and perturbed markets.
 */
export function quoteDistances(recentMove: number, inventory: number) {
  const width = 2 + Math.round(recentMove * 1.5)
  const skew = Math.round(inventory / 3)
  return { bidDistance: Math.max(1, width + skew), askDistance: Math.max(1, width - skew) }
}

/** Exponentially weighted average of absolute mid moves (weight 0.2 on the newest move). */
export function updateRecentMove(recentMove: number, previousMid: number, mid: number) {
  return 0.8 * recentMove + 0.2 * Math.abs(mid - previousMid)
}
