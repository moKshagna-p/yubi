import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mockRounds } from '../../tools/mock-venue/live.mjs'
import { benchmark, DEFAULT_MARKET, BEST_FIXED_SPREAD } from '../../web/src/reference/replay.ts'
import { COSTS_PER_FILL } from '../../tools/mock-venue/profit.mjs'

test('continuous mock rounds use fresh identical seed ranges, valid ledgers and measured engine timings', () => {
  const rounds = mockRounds()
  for (let index = 0; index < 2; index++) {
    const result = rounds.next().value
    assert.equal(result.round, index + 1)
    assert.equal(result.firstSeed, 5000 + 100 * index)
    assert.equal(result.lastSeed, 5099 + 100 * index)
    assert.equal(result.checkedPairs, 300 * (index + 1))
    assert.deepEqual(Object.keys(result.markets), ['mixed', 'quiet', 'stress'])
    for (const [mode, market] of Object.entries(result.markets)) {
      const expected = benchmark(result.firstSeed, 100, mode, DEFAULT_MARKET, BEST_FIXED_SPREAD)
      assert.equal(market.meanPnl, expected.adaptive.mean)
      assert.equal(market.fixedMeanPnl, expected.baseline.mean)
      assert.equal(market.maxDrawdown, expected.adaptive.maxDrawdown)
      assert.equal(market.fixedDrawdown, expected.baseline.maxDrawdown)
      assert.ok(market.peakInventory <= 12)
      assert.equal(market.path.length, 361)
      assert.deepEqual(
        market.costs.map((p) => p.costPerFill),
        COSTS_PER_FILL,
      )
      const gross = market.costs[0]
      assert.equal(gross.adaptive.meanPnl, market.meanPnl)
      assert.equal(gross.baseline.meanPnl, market.fixedMeanPnl)
      assert.equal(gross.adaptive.maxDrawdown, market.maxDrawdown)
      assert.equal(gross.baseline.maxDrawdown, market.fixedDrawdown)
      assert.deepEqual(gross.path, market.path)
      for (const profile of market.costs) {
        for (const strategy of ['adaptive', 'baseline']) {
          const net = profile[strategy]
          assert.ok(
            Math.abs(
              net.meanPnl - (gross[strategy].meanPnl - profile.costPerFill * net.meanFills),
            ) < 1e-9,
          )
          assert.ok(net.losingRate >= 0 && net.losingRate <= 1)
          assert.ok(net.worstPnl <= net.meanPnl)
          assert.ok(net.maxDrawdown >= 0)
        }
        assert.equal(profile.path.length, 361)
        assert.ok(profile.path.every((point, i) => point.every((v, j) => v <= market.path[i][j])))
      }
      for (const timing of Object.values(market.timing)) {
        assert.equal(timing.samples, 100 * (index + 1))
        assert.ok(timing.p50Us >= 0 && timing.p99Us >= timing.p50Us)
        assert.ok(Number.isFinite(timing.replaysPerSecond) && timing.replaysPerSecond > 0)
      }
    }
  }
  rounds.return()
  assert.equal(rounds.next().done, true)
})

test(
  'a stopped stream closes promptly and preserves its last shared snapshot',
  { timeout: 5000 },
  async (t) => {
    const { createServer } = await import('node:http')
    const { streamLive, liveStatus, stopLive } = await import('../../tools/mock-venue/live.mjs')
    const server = createServer((_request, response) => {
      streamLive(response).catch((error) => response.destroy(error))
    })
    t.after(async () => {
      stopLive()
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const response = await fetch(`http://127.0.0.1:${server.address().port}`)
    assert.equal(response.headers.get('content-type'), 'text/event-stream')
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    while (!text.includes('\n\n'))
      text += decoder.decode((await reader.read()).value, { stream: true })
    const report = JSON.parse(
      text
        .split('\n')
        .find((line) => line.startsWith('data: '))
        .slice(6),
    )
    assert.equal(report.round, 1)
    assert.deepEqual(liveStatus().latest, report)
    assert.equal(liveStatus().running, true)
    stopLive()
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      text += decoder.decode(chunk.value, { stream: true })
    }
    assert.match(text, /event: stopped/)
    assert.equal(liveStatus().running, false)
    assert.equal(liveStatus().failure, null)
    assert.deepEqual(liveStatus().latest, report)
  },
)
