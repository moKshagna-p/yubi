// Deterministic offline experiment math; cash and inventory stay integer in the engines.
export const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length
export const quantile = (sorted, p) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]
export function summary(rows) {
  const pnl = rows.map(r => r.liquidatedQuarters / 4).sort((a, b) => a - b)
  const tail = Math.max(1, Math.ceil(pnl.length * 0.05))
  return {
    runs: rows.length, mean: mean(pnl), worst: pnl[0], p5: quantile(pnl, 0.05), expectedShortfall: mean(pnl.slice(0, tail)),
    losingRate: pnl.filter(p => p < 0).length / pnl.length,
    maxDrawdown: Math.max(...rows.map(r => r.terminalDrawdownQuarters / 4)),
    meanDrawdown: mean(rows.map(r => r.terminalDrawdownQuarters / 4)),
    meanGross: mean(rows.map(r => r.grossQuarters / 4)), meanMidNet: mean(rows.map(r => r.netQuarters / 4)),
    meanFills: mean(rows.map(r => r.fillCount)), meanInventory: mean(rows.map(r => r.inventory)),
    meanAbsInventory: mean(rows.map(r => Math.abs(r.inventory))),
    meanExposedSides: mean(rows.map(r => r.exposedSides)), meanSubmitted: mean(rows.map(r => r.submitted)),
    meanWithdrawnSides: mean(rows.map(r => r.withdrawnSides)), meanReduceOnly: mean(rows.map(r => r.reduceOnlySubmitted)),
    meanCapBlocks: mean(rows.map(r => r.capBlocks)),
    unsupportedShare: rows.reduce((n, r) => n + r.unsupportedQuotes, 0) / Math.max(1, rows.reduce((n, r) => n + r.submitted, 0)),
    fallbackShare: rows.reduce((n, r) => n + r.fallbackQuotes, 0) / Math.max(1, rows.reduce((n, r) => n + r.submitted, 0)),
  }
}

export function fitIntensity(buckets) {
  const included = buckets.filter(b => b.exposures >= 100 && b.fills >= 16)
  const report = { units: 'per exposed order-event; A events^-1; k ticks^-1', buckets, includedDistances: included.map(b => b.distance), supported: false }
  if (included.length < 4) return { ...report, reason: 'fewer than four supported distances' }
  const weight = included.reduce((s, b) => s + b.exposures, 0)
  const x = included.reduce((s, b) => s + b.exposures * b.distance, 0) / weight
  const y = included.reduce((s, b) => s + b.exposures * Math.log(b.fills / b.exposures), 0) / weight
  let xx = 0, xy = 0, yy = 0
  for (const b of included) {
    const dx = b.distance - x, dy = Math.log(b.fills / b.exposures) - y
    xx += b.exposures * dx ** 2; xy += b.exposures * dx * dy; yy += b.exposures * dy ** 2
  }
  const slope = xy / xx, intercept = y - slope * x, k = -slope, A = Math.exp(intercept)
  const r2 = yy ? xy ** 2 / (xx * yy) : 0
  const residuals = buckets.map(b => ({ distance: b.distance, exposures: b.exposures, fills: b.fills,
    observed: b.exposures ? b.fills / b.exposures : null, predicted: A * Math.exp(-k * b.distance),
    logResidual: b.fills && b.exposures ? Math.log(b.fills / b.exposures) - intercept - slope * b.distance : null }))
  const supported = Number.isFinite(A) && A > 0 && Number.isFinite(k) && k >= 0.001 && k <= 100 && r2 >= 0.5
  return { ...report, A, k, r2, residuals, supported, reason: supported ? 'supported symmetric event-time approximation; residuals retained' : 'nonpositive/unsupported fit or R^2 < 0.5' }
}

export function candidateGrid(manifest, calibration) {
  const configs = []
  const add = (id, policy) => configs.push({ id, policy })
  const overlay = (mode, window, bufferQuarters, cooldown) => ({ mode, window, bufferQuarters, cooldown,
    minSamples: manifest.toxicity.minSamples, maxAge: manifest.toxicity.maxAge, maxDistance: manifest.toxicity.maxDistance, coverage: calibration.coverage })
  for (const buffer of manifest.toxicity.bufferQuarters) add(`cost-b${buffer}`, { kind: 'toxicity', overlay: overlay('costFloor', 32, buffer, 3) })
  for (const window of manifest.toxicity.windows) for (const buffer of manifest.toxicity.bufferQuarters) {
    add(`markout-w${window}-b${buffer}`, { kind: 'toxicity', overlay: overlay('markout', window, buffer, 3) })
    for (const cooldown of manifest.toxicity.cooldowns) add(`withdraw-w${window}-b${buffer}-c${cooldown}`, { kind: 'toxicity', overlay: overlay('withdrawal', window, buffer, cooldown) })
  }
  for (const gamma of manifest.as.gammas) for (const withOverlay of [false, true]) {
    const policy = { kind: 'avellanedaStoikov', gamma, k: calibration.pooled.k ?? 0, variance: calibration.variance,
      horizon: manifest.events, maxDistance: Math.min(...calibration.sides.map(s => Math.max(...s.includedDistances)), Math.max(...calibration.pooled.includedDistances)), overlay: withOverlay ? overlay('withdrawal', 32, 1, 3) : null }
    configs.push({ id: `as-g${gamma}${withOverlay ? '-overlay' : ''}`, policy,
      rejected: !calibration.pooled.supported || calibration.sides.some(s => !s.supported) ? 'training intensity fit unsupported; fall back to incumbent' : null })
  }
  if (configs.length !== manifest.configurationCount || configs.length > manifest.configurationLimit) throw Error('Frozen search grid exceeds manifest')
  return configs
}

/** Shared session index for all policies; integer ledgers are never bootstrapped inside a session. */
export function pairedBootstrap(candidate, incumbent, fixed, resamples = 10_000, seed = 314159) {
  if (candidate.length !== incumbent.length || candidate.length !== fixed.length || !candidate.length) throw Error('Unpaired samples')
  const n = candidate.length
  const arrays = [candidate, incumbent, fixed].map(rows => rows.map(r => r.liquidatedQuarters / 4))
  const metrics = Object.fromEntries(['candidateMean', 'improvement', 'vsFixed4', 'candidateES', 'incumbentES', 'esDifference', 'candidateLosingRate', 'candidateWorst', 'incumbentWorst', 'candidateDrawdown', 'incumbentDrawdown'].map(k => [k, []]))
  const ranks = arrays.slice(0, 2).map(values => {
    const indices = values.map((_, i) => i).sort((a, b) => values[a] - values[b])
    const rank = new Uint32Array(n); indices.forEach((idx, i) => { rank[idx] = i })
    return { rank, sorted: indices.map(i => values[i]) }
  })
  const counts = [new Uint32Array(n), new Uint32Array(n)]
  for (let b = 0; b < resamples; b++) {
    const sums = [0, 0, 0], worst = [Infinity, Infinity], dd = [0, 0]
    let losing = 0
    counts.forEach(c => c.fill(0))
    for (let draw = 0; draw < n; draw++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const i = Math.floor(seed / 2 ** 32 * n)
      for (let p = 0; p < 3; p++) sums[p] += arrays[p][i]
      for (let p = 0; p < 2; p++) {
        counts[p][ranks[p].rank[i]]++
        worst[p] = Math.min(worst[p], arrays[p][i])
        dd[p] = Math.max(dd[p], (p ? incumbent : candidate)[i].terminalDrawdownQuarters / 4)
      }
      losing += Number(arrays[0][i] < 0)
    }
    const es = [0, 0], tail = Math.ceil(n * 0.05)
    for (let p = 0; p < 2; p++) {
      let remaining = tail
      for (let rank = 0; remaining && rank < n; rank++) {
        const used = Math.min(remaining, counts[p][rank])
        es[p] += used * ranks[p].sorted[rank]; remaining -= used
      }
      es[p] /= tail
    }
    const values = [sums[0] / n, (sums[0] - sums[1]) / n, (sums[0] - sums[2]) / n, es[0], es[1], es[0] - es[1], losing / n, ...worst, ...dd]
    Object.keys(metrics).forEach((k, i) => metrics[k].push(values[i]))
  }
  return Object.fromEntries(Object.entries(metrics).map(([k, values]) => {
    values.sort((a, b) => a - b)
    return [k, [quantile(values, 0.025), quantile(values, 0.975)]]
  }))
}
