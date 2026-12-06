import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { INVENTORY_LIMIT, quoteDistances, updateRecentMove } from '../../web/src/reference/quoting.ts'

const WARMUP = 2_000
const SAMPLES = 20_000
const RUNS = 5
const MAX_IN_FLIGHT = 2_048
const SLOW_READER_PAUSE_MS = 8
const agents = {
  TypeScript: [process.execPath, '--experimental-strip-types', '--disable-warning=ExperimentalWarning',
    fileURLToPath(new URL('../../tools/quote-agent.mjs', import.meta.url))],
  Rust: [fileURLToPath(new URL('../../target/release/quote-agent', import.meta.url)), '--strategy', 'incumbent'],
}

function makeTrace(scenario) {
  let seed = 9000
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  const limitFills = [...Array(12).fill('bid'), ...Array(24).fill('ask'), ...Array(12).fill('bid')]
  const priceBounds = [1, 2, 3, 1_000_000_000, 999_999_999, 1]
  let mid = scenario === 'bounds' ? priceBounds[0] : 1000
  let inventory = 0
  let recentMove = 0
  let bid = null
  let ask = null
  let fillCount = 0
  let peakInventory = 0
  let lowInventory = 0
  let highInventory = 0
  let disabledBids = 0
  let disabledAsks = 0

  const records = Array.from({ length: WARMUP + SAMPLES }, (_, index) => {
    let fill = null
    if (index > 0 && scenario === 'bounds') {
      const next = priceBounds[index % priceBounds.length]
      recentMove = updateRecentMove(recentMove, mid, next)
      mid = next
    } else if (index > 0) {
      const atLimits = scenario === 'limits'
      const side = atLimits ? limitFills[(index - 1) % limitFills.length] : random() < 0.5 ? 'bid' : 'ask'
      const price = side === 'bid' ? bid : ask
      if ((atLimits || random() < 0.65) && price !== null) {
        fill = { side, price }
        inventory += side === 'bid' ? 1 : -1
        fillCount++
        peakInventory = Math.max(peakInventory, Math.abs(inventory))
        lowInventory = Math.min(lowInventory, inventory)
        highInventory = Math.max(highInventory, inventory)
      }
      if (!atLimits) {
        const move = (random() < 0.5 ? -1 : 1) * (scenario === 'stress' ? 2 + Math.floor(random() * 8) : Math.floor(random() * 3))
        const next = mid + (mid + move < 100 || mid + move > 1900 ? -move : move)
        recentMove = updateRecentMove(recentMove, mid, next)
        mid = next
      }
    }
    const seq = index + 1
    const { bidDistance, askDistance } = quoteDistances(recentMove, inventory)
    bid = inventory < INVENTORY_LIMIT && mid > bidDistance ? mid - bidDistance : null
    ask = inventory > -INVENTORY_LIMIT ? mid + askDistance : null
    disabledBids += Number(bid === null)
    disabledAsks += Number(ask === null)
    const input = Buffer.from(JSON.stringify({ type: 'tick', seq, mid, inventory, fill }) + '\n')
    return { input, bid, ask }
  })

  assert.equal(records[0].bid, scenario === 'bounds' ? null : 998)
  assert.equal(records[0].ask, scenario === 'bounds' ? 3 : 1002)
  if (scenario === 'limits') {
    assert.equal(lowInventory, -INVENTORY_LIMIT)
    assert.equal(highInventory, INVENTORY_LIMIT)
    assert.ok(disabledBids > 0 && disabledAsks > 0)
  }
  return { records, fillCount, peakInventory, lowInventory, highInventory, disabledBids, disabledAsks }
}

function measure([command, ...args], records, batches, readerPauseMs = 0) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], signal: AbortSignal.timeout(30_000) })
    const lines = createInterface({ input: child.stdout })
    const samples = new Float64Array(SAMPLES)
    let index = 0
    let batchIndex = 0
    let end = 0
    let start
    let measuredAt
    let completedAt
    let maxInFlight = 0
    let resume

    const send = () => {
      const batch = batches?.[batchIndex++]
      end = batch?.end ?? index + 1
      const pauseReader = readerPauseMs > 0 && index >= WARMUP
      if (pauseReader) lines.pause()
      start = performance.now()
      if (index >= WARMUP) {
        measuredAt ??= start
        maxInFlight = Math.max(maxInFlight, end - index)
      }
      child.stdin.write(batch?.input ?? records[index].input)
      if (pauseReader) resume = setTimeout(() => lines.resume(), readerPauseMs)
    }

    child.once('error', reject)
    child.stdin.once('error', error => {
      child.kill()
      reject(error)
    })
    child.once('close', (code, signal) => {
      clearTimeout(resume)
      if (code !== 0 || index !== records.length) {
        reject(new Error(`${command} closed at tick ${index} (${code ?? signal})`))
      } else {
        resolve({ samples, durationMs: completedAt - measuredAt, maxInFlight })
      }
    })

    lines.on('line', line => {
      const receivedAt = performance.now()
      const elapsed = (receivedAt - start) * 1000
      try {
        const expected = records[index]
        const quote = JSON.parse(line)
        assert.ok(expected && quote.type === 'quote' && quote.seq === index + 1
          && quote.bid === expected.bid && quote.ask === expected.ask, `${command} quote mismatch at tick ${index + 1}`)
        if (index >= WARMUP) samples[index - WARMUP] = elapsed
        index++
        if (index === records.length) {
          completedAt = receivedAt
          child.stdin.end()
        } else if (index === end) {
          send()
        }
      } catch (error) {
        child.kill()
        reject(error)
      }
    })
    send()
  })
}

function percentiles(samples) {
  const sorted = samples.sort()
  const quantile = p => sorted[Math.ceil(sorted.length * p) - 1]
  return { p50: quantile(0.5), p95: quantile(0.95), p99: quantile(0.99), p999: quantile(0.999) }
}

async function benchmarkRoundTrips() {
  const scenarios = ['quiet', 'stress', 'limits', 'bounds']
  const traces = Object.fromEntries(scenarios.map(name => [name, makeTrace(name)]))
  const results = Object.fromEntries(scenarios.map(name => [name, { TypeScript: [], Rust: [] }]))
  for (let run = 0; run < RUNS; run++) {
    const order = run % 2 === 0 ? scenarios : scenarios.toReversed()
    for (const scenario of order) {
      const names = (run + scenarios.indexOf(scenario)) % 2 === 0 ? ['TypeScript', 'Rust'] : ['Rust', 'TypeScript']
      for (const name of names) {
        const { samples } = await measure(agents[name], traces[scenario].records)
        results[scenario][name].push(samples)
      }
    }
    console.error(`Finished round ${run + 1}/${RUNS}`)
  }

  const summary = Object.fromEntries(Object.entries(results).map(([scenario, result]) => [scenario,
    Object.fromEntries(Object.entries(result).map(([name, series]) => {
      const pooled = new Float64Array(RUNS * SAMPLES)
      series.forEach((samples, index) => pooled.set(samples, index * SAMPLES))
      return [name, { pooled: percentiles(pooled), byRun: series.map(percentiles) }]
    })),
  ]))
  return {
    unit: 'us', seed: 9000, warmup: WARMUP, samples: SAMPLES, runs: RUNS,
    traces: Object.fromEntries(Object.entries(traces).map(([name, { records: _records, ...coverage }]) => [name, coverage])),
    summary,
  }
}

function loadStats(series) {
  const pooled = new Float64Array(series.length * SAMPLES)
  let durationMs = 0
  let inFlightMs = 0
  let maxInFlight = 0
  for (const [index, run] of series.entries()) {
    assert.ok(run.durationMs > 0 && run.maxInFlight === MAX_IN_FLIGHT)
    pooled.set(run.samples, index * SAMPLES)
    durationMs += run.durationMs
    inFlightMs += run.samples.reduce((sum, us) => sum + us, 0) / 1000
    maxInFlight = Math.max(maxInFlight, run.maxInFlight)
  }
  return {
    quotesPerSecond: pooled.length / (durationMs / 1000),
    maxInFlight, meanInFlight: inFlightMs / durationMs,
    latency: percentiles(pooled),
  }
}

async function benchmarkBoundedLoad() {
  const { records, ...coverage } = makeTrace('stress')
  const batches = []
  for (let start = 0; start < records.length;) {
    const end = Math.min(start + MAX_IN_FLIGHT, start < WARMUP ? WARMUP : records.length)
    batches.push({ end, input: Buffer.concat(records.slice(start, end).map(record => record.input)) })
    start = end
  }

  const profiles = ['burst', 'slowReader']
  const results = { burst: { TypeScript: [], Rust: [] }, slowReader: { TypeScript: [], Rust: [] } }
  for (let run = 0; run < RUNS; run++) {
    for (const profile of run % 2 === 0 ? profiles : profiles.toReversed()) {
      const pauseMs = profile === 'slowReader' ? SLOW_READER_PAUSE_MS : 0
      const names = (run + profiles.indexOf(profile)) % 2 === 0 ? ['TypeScript', 'Rust'] : ['Rust', 'TypeScript']
      for (const name of names) {
        results[profile][name].push(await measure(agents[name], records, batches, pauseMs))
      }
    }
    console.error(`Finished bounded-load round ${run + 1}/${RUNS}`)
  }

  const summary = Object.fromEntries(Object.entries(results).map(([profile, result]) => [profile,
    Object.fromEntries(Object.entries(result).map(([name, series]) => [name, {
      pooled: loadStats(series), byRun: series.map(run => loadStats([run])),
    }])),
  ]))
  return {
    unit: 'us', seed: 9000, warmup: WARMUP, samples: SAMPLES, runs: RUNS, maxInFlight: MAX_IN_FLIGHT,
    slowReaderPauseMs: SLOW_READER_PAUSE_MS, trace: coverage, summary,
  }
}

const report = process.argv.includes('--bounded-load') ? await benchmarkBoundedLoad() : await benchmarkRoundTrips()
console.log(JSON.stringify(report, null, 2))
