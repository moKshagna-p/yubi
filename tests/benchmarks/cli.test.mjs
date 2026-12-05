import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { benchmark, DEFAULT_MARKET, BEST_FIXED_SPREAD } from '../../web/src/reference/replay.ts'

test('benchmark JSON includes the evaluated workloads and matches the reference strategy result', () => {
  const report = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--disable-warning=ExperimentalWarning',
        fileURLToPath(new URL('../../benchmarks/scripts/strategy.mjs', import.meta.url)),
        '--json',
      ],
      { encoding: 'utf8', timeout: 20_000 },
    ),
  )
  assert.equal(report.replays, 22_000)
  assert.equal(report.rows.length, 11)
  assert.equal(report.method.firstSeed, 5000)
  assert.equal(report.method.events, 360)
  assert.equal(report.toxicEdge.length, 10)
  const mixed = report.rows.find((row) => row.market === 'default' && row.scenario === 'mixed')
  const expected = benchmark(5000, 1000, 'mixed', DEFAULT_MARKET, BEST_FIXED_SPREAD)
  assert.equal(mixed.best.adaptive.mean, expected.adaptive.mean)
  assert.equal(mixed.best.adaptive.maxDrawdown, expected.adaptive.maxDrawdown)
  assert.equal(mixed.best.baseline.mean, expected.baseline.mean)
  assert.equal(mixed.best.winRate, expected.winRate)
})

test('profit sensitivity is deterministic and preserves the gross reference evaluation', () => {
  const report = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--disable-warning=ExperimentalWarning',
        fileURLToPath(new URL('../../benchmarks/scripts/profit.mjs', import.meta.url)),
      ],
      { encoding: 'utf8', timeout: 20_000 },
    ),
  )
  assert.deepEqual(
    report,
    JSON.parse(
      readFileSync(
        new URL('../../benchmarks/results/profit-sensitivity.json', import.meta.url),
        'utf8',
      ),
    ),
  )
  for (const [mode, profiles] of Object.entries(report.markets)) {
    const expected = benchmark(5000, 1000, mode, DEFAULT_MARKET, BEST_FIXED_SPREAD)
    for (const strategy of ['adaptive', 'baseline']) {
      const gross = profiles[0][strategy]
      assert.ok(Math.abs(gross.meanPnl - expected[strategy].mean) < 1e-9)
      assert.equal(gross.maxDrawdown, expected[strategy].maxDrawdown)
      for (const profile of profiles) {
        const net = profile[strategy]
        assert.ok(
          Math.abs(net.meanPnl - (gross.meanPnl - profile.costPerFill * net.meanFills)) < 1e-9,
        )
      }
    }
  }
})
