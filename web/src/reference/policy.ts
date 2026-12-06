import { quoteDistances } from './quoting.ts'
import type { Fill } from './execution.ts'

export type Coverage = { side: number; distance: number; exposures: number; fills: number; adverseMean: number }
export type OverlayConfig = {
  mode: 'costFloor' | 'markout' | 'withdrawal'; window: number; minSamples: number; maxAge: number
  bufferQuarters: number; cooldown: number; maxDistance: number; coverage: Coverage[]
}
export type PolicyConfig = { kind: 'adaptive' } | { kind: 'fixed'; distance: number } | { kind: 'noTrade' }
  | { kind: 'toxicity'; overlay: OverlayConfig }
  | { kind: 'avellanedaStoikov'; gamma: number; k: number; variance: number; horizon: number; maxDistance: number; overlay: OverlayConfig | null }
export type PolicyStatus = {
  state: string[]; reason: string[]; estimateQuarters: number[]; support: number[]; observations: number[]; reduceOnly: boolean[]
}
const emptyStatus = (): PolicyStatus => ({ state: ['', ''], reason: ['', ''], estimateQuarters: [0, 0], support: [0, 0], observations: [0, 0], reduceOnly: [false, false] })

export function asDistances(inventory: number, gamma: number, variance: number, tau: number, logHalf: number) {
  const risk = gamma * variance * tau, half = risk / 2 + logHalf, shift = inventory * risk
  return [Math.max(1, Math.ceil(half + shift)), Math.max(1, Math.ceil(half - shift))]
}

export class PolicyState {
  config: PolicyConfig
  fee: number
  samples: { seq: number; distance: number; adverse: number }[][] = [[], []]
  cooldownUntil = [0, 0]
  moves: number[] = []
  logHalf = 0
  status = emptyStatus()

  constructor(config: PolicyConfig, feeQuarters: number) {
    this.config = config
    this.fee = feeQuarters / 4
    if (config.kind === 'avellanedaStoikov') {
      if (!(config.gamma >= 0 && config.gamma <= 1) || !(config.k >= 0.001 && config.k <= 100)
        || !(config.variance >= 0 && config.variance <= 10_000) || !Number.isInteger(config.horizon) || config.horizon < 1 || config.horizon > 36_000 || !Number.isInteger(config.maxDistance) || config.maxDistance < 1 || config.maxDistance > 12) throw Error('Invalid event-time A-S settings')
      this.logHalf = config.gamma === 0 ? 1 / config.k : Math.log1p(config.gamma / config.k) / config.gamma
    }
    const c = this.overlay()
    if (c) {
      if (!Number.isInteger(c.window) || c.window < 16 || c.window > 32 || !Number.isInteger(c.minSamples) || c.minSamples < 16 || c.minSamples > c.window
        || !Number.isInteger(c.maxAge) || c.maxAge < 1 || c.maxAge > 3600 || !Number.isInteger(c.bufferQuarters) || c.bufferQuarters < 0 || c.bufferQuarters > 16
        || !Number.isInteger(c.cooldown) || c.cooldown < 1 || c.cooldown > 100 || !Number.isInteger(c.maxDistance) || c.maxDistance < 1 || c.maxDistance > 12
        || c.coverage.length > 24) throw Error('Invalid bounded toxicity settings')
      for (const [i, b] of c.coverage.entries()) {
        if (![-1, 1].includes(b.side) || !Number.isInteger(b.distance) || b.distance < 1 || b.distance > 12
          || !Number.isInteger(b.exposures) || b.exposures < 0 || !Number.isInteger(b.fills) || b.fills < 0 || b.fills > b.exposures
          || !Number.isFinite(b.adverseMean) || Math.abs(b.adverseMean) > 1000 || c.coverage.slice(0, i).some(p => p.side === b.side && p.distance === b.distance)) throw Error('Invalid training coverage')
      }
    }
  }

  overlay() { return this.config.kind === 'toxicity' || this.config.kind === 'avellanedaStoikov' ? this.config.overlay : null }

  quote(event: number, inventory: number, recentMove: number): (number | null)[] {
    this.status = emptyStatus()
    const config = this.config
    let base: (number | null)[]
    if (config.kind === 'noTrade') base = [null, null]
    else if (config.kind === 'fixed') base = [config.distance, config.distance]
    else if (config.kind === 'avellanedaStoikov') {
      const mean = this.moves.reduce((a, b) => a + b, 0) / this.moves.length
      const variance = this.moves.length < 16 ? config.variance : this.moves.reduce((sum, m) => sum + (m - mean) ** 2, 0) / (this.moves.length - 1)
      base = asDistances(inventory, config.gamma, variance, Math.max(0, config.horizon - event + 1), this.logHalf).map((d, i) => {
        if (d <= config.maxDistance) return d
        this.status.state[i] = 'withdrawn'; this.status.reason[i] = 'outsideCalibratedRange'; return null
      })
    } else {
      const d = quoteDistances(recentMove, inventory)
      base = [d.bidDistance, d.askDistance]
    }
    const c = this.overlay()
    if (!c) return base
    const quoted = [...base]
    for (const [i, side] of [1, -1].entries()) {
      if (base[i] === null) continue
      this.samples[i] = this.samples[i].filter(s => event - s.seq <= c.maxAge)
      const buffer = c.bufferQuarters / 4
      if (c.mode === 'costFloor') {
        quoted[i] = Math.min(c.maxDistance, Math.max(base[i]!, Math.floor(this.fee + buffer) + 1))
        this.status.state[i] = 'quote'; this.status.reason[i] = 'costFloor'; continue
      }
      const estimate = (distance: number) => {
        const coverage = c.coverage.find(b => b.side === side && b.distance === distance && b.exposures >= 100 && b.fills >= 16)
        const observations = this.samples[i].filter(s => s.distance === distance)
        const empirical = observations.length >= c.minSamples
        const adverse = empirical ? observations.reduce((sum, s) => sum + s.adverse, 0) / observations.length
          : Math.max(1.5 * recentMove, 1, coverage?.adverseMean ?? 0)
        return { adverse: Math.max(0, adverse), support: coverage?.exposures ?? 0, observations: observations.length, empirical }
      }
      let chosen: number | null = null
      for (let d = Math.min(base[i] ?? 1, c.maxDistance); d <= c.maxDistance; d++) {
        const e = estimate(d)
        if (d - e.adverse - this.fee - buffer > 0 && e.support > 0) { chosen = d; break }
      }
      const isCooling = this.cooldownUntil[i] > 0 && (event < this.cooldownUntil[i] || recentMove > 1.5)
      if (c.mode === 'withdrawal' && (chosen === null || isCooling)) {
        if (this.cooldownUntil[i] === 0) this.cooldownUntil[i] = event + c.cooldown
        quoted[i] = null
        this.status.state[i] = 'withdrawn'; this.status.reason[i] = isCooling ? 'cooldownOrMoving' : 'noSupportedEdge'
        if (side * inventory < 0) {
          for (let d = c.maxDistance; d >= 1; d--) {
            const e = estimate(d)
            if (e.support > 0 && d - e.adverse - this.fee >= -2) {
              quoted[i] = d; this.status.reduceOnly[i] = true
              this.status.state[i] = 'reduceOnly'; this.status.reason[i] = 'twoTickLossBudget'; break
            }
          }
        }
      } else {
        this.cooldownUntil[i] = 0
        quoted[i] = chosen ?? c.maxDistance
        this.status.state[i] = 'quote'; this.status.reason[i] = chosen !== null ? 'supportedEdge' : 'unsupportedFallback'
      }
      const e = estimate(quoted[i] ?? c.maxDistance)
      this.status.estimateQuarters[i] = Math.ceil(e.adverse * 4)
      this.status.support[i] = e.support; this.status.observations[i] = e.observations
      if (quoted[i] !== null && !e.empirical && this.status.reason[i] === 'supportedEdge') this.status.reason[i] = 'sparseOrStaleFallback'
    }
    return quoted
  }

  mature(fill: Fill) {
    const c = this.overlay()
    if (!c) return
    const samples = this.samples[fill.side === -1 ? 1 : 0]
    samples.push({ seq: fill.maturity, distance: fill.distance, adverse: fill.adverseDisplacement })
    while (samples.length > c.window) samples.shift()
  }

  observeMove(movement: number) { this.moves.push(movement); if (this.moves.length > 32) this.moves.shift() }
}
