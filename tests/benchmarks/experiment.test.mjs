import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { candidateGrid, fitIntensity, pairedBootstrap, summary } from '../../benchmarks/scripts/experiment-stats.mjs'

const manifest = JSON.parse(readFileSync(new URL('../../benchmarks/experiments/profit-v1.json', import.meta.url)))
const buckets = Array.from({ length: 12 }, (_, i) => ({ distance: i + 1, exposures: 1_000_000, fills: Math.round(200_000 * Math.exp(-0.3 * (i + 1))) }))

test('intensity calibration includes non-fills in exposure and rejects unsupported/flat/increasing fits', () => {
  const fit = fitIntensity(buckets)
  assert.ok(fit.supported)
  assert.ok(Math.abs(fit.k - 0.3) < 0.0001)
  assert.ok(Math.abs(fit.A - 0.2) < 0.0001)
  const doubled = fitIntensity(buckets.map(b => ({ ...b, exposures: b.exposures * 2 })))
  assert.ok(Math.abs(doubled.A - fit.A / 2) < 1e-12)
  assert.ok(Math.abs(doubled.k - fit.k) < 1e-12)
  assert.equal(fitIntensity(buckets.map(b => ({ ...b, fills: 0 }))).supported, false)
  assert.equal(fitIntensity(buckets.map(b => ({ ...b, fills: 100 }))).supported, false)
  assert.equal(fitIntensity(buckets.map(b => ({ ...b, fills: b.distance * 100 }))).supported, false)
})

test('the complete search grid and disjoint untouched seed splits stay within the frozen budget', () => {
  const pooled = fitIntensity(buckets)
  const grid = candidateGrid(manifest, { coverage: [], variance: 4, pooled, sides: [pooled, pooled] })
  assert.equal(grid.length, 22)
  assert.equal(new Set(grid.map(c => c.id)).size, grid.length)
  assert.ok(grid.every(c => !c.rejected))
  const splits = Object.values(manifest.splits)
  for (const [i, a] of splits.entries()) for (const b of splits.slice(i + 1))
    assert.ok(a.firstSeed + a.runs <= b.firstSeed || b.firstSeed + b.runs <= a.firstSeed)
  assert.ok(splits.every(s => s.firstSeed > 5999))
})

const row = value => ({ liquidatedQuarters: value * 4, terminalDrawdownQuarters: 4, grossQuarters: value * 4,
  netQuarters: value * 4, fillCount: 1, inventory: 0, exposedSides: 2, submitted: 2, withdrawnSides: 0,
  reduceOnlySubmitted: 0, capBlocks: 0, unsupportedQuotes: 0, fallbackQuotes: 0 })

test('paired resampling preserves a constant session improvement and reports downside tails', () => {
  const incumbent = [-4, -2, 0, 2, 4].map(row), candidate = [-3, -1, 1, 3, 5].map(row)
  const ci = pairedBootstrap(candidate, incumbent, incumbent, 1000)
  assert.deepEqual(ci.improvement, [1, 1])
  assert.deepEqual(ci.vsFixed4, [1, 1])
  assert.deepEqual(pairedBootstrap(candidate, incumbent, incumbent, 1000), ci)
  const s = summary(incumbent)
  assert.equal(s.worst, -4)
  assert.equal(s.p5, -4)
  assert.equal(s.expectedShortfall, -4)
  assert.equal(s.losingRate, 0.4)
  assert.throws(() => pairedBootstrap([], [], []), /Unpaired/)
})
