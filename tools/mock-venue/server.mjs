import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { liveStatus, stopLive, streamLive } from './live.mjs'

const rust = fileURLToPath(new URL('../../target/release/quote-agent', import.meta.url))
const reference = fileURLToPath(new URL('../quote-agent.mjs', import.meta.url))
const benchmark = fileURLToPath(new URL('../../benchmarks/scripts/quote-agents.mjs', import.meta.url))
const page = new URL('./index.html', import.meta.url)
const scenarios = new Map([
  ['long-cap', { title: 'Price shock and long inventory limit', ticks: [
    ...[1000, 1000, 1001, 1001, 1000, 1001].map(mid => ({ mid, stage: 'Quiet market' })),
    ...[1017, 1007, 1024, 1018].map(mid => ({ mid, stage: 'Price shock' })),
    ...Array.from({ length: 12 }, () => ({ mid: 1018, side: 'bid', stage: 'Inventory builds' })),
    ...[1018, 1017, 1018, 1018].map(mid => ({ mid, side: 'ask', stage: 'Inventory comes down' })),
  ] }],
  ['short-cap', { title: 'Downward shock and short inventory limit', ticks: [
    ...[1200, 1199, 1197, 1199].map(mid => ({ mid, stage: 'Quiet market' })),
    ...[1182, 1188, 1175].map(mid => ({ mid, stage: 'Downward shock' })),
    ...Array.from({ length: 12 }, () => ({ mid: 1175, side: 'ask', stage: 'Short position builds' })),
    ...[1176, 1178, 1176].map(mid => ({ mid, side: 'bid', stage: 'Short position shrinks' })),
  ] }],
])

function openAgent(command, args, signal) {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], signal })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const closed = once(child, 'close').catch(error => [null, error.message])
  let stderr = ''
  child.stdin.on('error', () => child.kill())
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
  return {
    async tick(tick) {
      const message = JSON.stringify(tick) + '\n'
      const started = process.hrtime.bigint()
      child.stdin.write(message)
      const line = await lines.next()
      const elapsedUs = Number(process.hrtime.bigint() - started) / 1_000
      assert.equal(line.done, false, stderr || `${command} stopped before quoting`)
      return { quote: JSON.parse(line.value), elapsedUs }
    },
    async reject(tick) {
      child.stdin.end(JSON.stringify(tick) + '\n')
      assert.equal((await lines.next()).done, true, 'A quote was emitted for the skipped sequence')
      assert.deepEqual(await closed, [1, null])
      assert.match(stderr, /unexpected sequence/)
    },
  }
}

function openStream(response) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
  response.flushHeaders()
  return (event, data) => response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

async function stream(response, { title, ticks }) {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)])
  response.once('close', () => controller.abort())
  const emit = openStream(response)
  try {
    emit('scenario', { title, count: ticks.length })
    const agents = [openAgent(rust, ['--strategy', 'incumbent'], signal), openAgent(process.execPath,
      ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', reference], signal)]
    let inventory = 0
    let previous = null
    for (const [index, { mid, side, stage }] of ticks.entries()) {
      const fill = side ? { side, price: previous[side] } : null
      if (fill) {
        assert.ok(Number.isSafeInteger(fill.price), 'The mock venue tried to fill a disabled quote')
        inventory += side === 'bid' ? 1 : -1
      }
      const tick = { type: 'tick', seq: index + 1, mid, inventory, fill }
      const measured = []
      for (const id of index % 2 === 0 ? [0, 1] : [1, 0]) {
        measured[id] = await agents[id].tick(tick)
      }
      const [rustResult, typescriptResult] = measured
      assert.deepEqual(rustResult.quote, typescriptResult.quote)
      const latency = index === 0 ? null : { rustUs: rustResult.elapsedUs, typescriptUs: typescriptResult.elapsedUs }
      emit('tick', { tick, rust: rustResult.quote, typescript: typescriptResult.quote, stage, latency })
      previous = rustResult.quote
      await delay(750, undefined, { signal })
    }
    const expected = ticks.length + 1
    const rejected = { type: 'tick', seq: expected + 1, mid: ticks.at(-1).mid, inventory, fill: null }
    await Promise.all(agents.map(agent => agent.reject(rejected)))
    emit('complete', { expected, received: rejected.seq, count: ticks.length })
  } catch (error) {
    if (!controller.signal.aborted) emit('failed', { message: error.message })
  } finally {
    controller.abort()
    response.end()
  }
}

async function speed(response) {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)])
  response.once('close', () => controller.abort())
  const emit = openStream(response)
  try {
    const child = spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', benchmark], {
      stdio: ['ignore', 'pipe', 'pipe'], signal,
    })
    let output = ''
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
    const lines = createInterface({ input: child.stderr })
    lines.on('line', line => {
      const round = /^Finished round (\d+)\/(\d+)$/.exec(line)
      if (round) emit('progress', { complete: Number(round[1]), total: Number(round[2]) })
    })
    const [code] = await once(child, 'close')
    assert.equal(code, 0, 'The speed test stopped before producing results')
    emit('complete', JSON.parse(output))
  } catch (error) {
    if (!controller.signal.aborted) emit('failed', { message: error.message })
  } finally {
    controller.abort()
    response.end()
  }
}

let active = false
const server = createServer(async (request, response) => {
  const [path, query] = request.url.split('?', 2)
  if (request.method === 'GET' && ['/', '/live'].includes(path)) {
    try {
      const html = await readFile(path === '/live' ? new URL('./live.html', import.meta.url) : page)
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(html)
    } catch {
      response.writeHead(503).end('The mock venue view is being prepared. Reload shortly.')
    }
  } else if (request.method === 'GET' && path === '/live-status') {
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(liveStatus()))
  } else if (request.method === 'POST' && path === '/live-stop' && request.headers['sec-fetch-site'] !== 'cross-site') {
    stopLive()
    response.writeHead(204).end()
  } else if (request.method === 'GET' && ['/stream', '/speed', '/live-stream'].includes(path)
    && request.headers['sec-fetch-site'] !== 'cross-site') {
    const scenario = scenarios.get(new URLSearchParams(query).get('scenario') ?? 'long-cap')
    if (path === '/stream' && !scenario) {
      response.writeHead(400).end('Unknown mock dataset')
      return
    }
    if (active) {
      openStream(response)('failed', { message: 'A test is already running. Try again when it finishes.' })
      response.end()
      return
    }
    active = true
    try {
      await (path === '/live-stream' ? streamLive(response) : path === '/speed' ? speed(response) : stream(response, scenario))
    } finally {
      active = false
    }
  } else {
    response.writeHead(404).end()
  }
}).listen(4317, '127.0.0.1', () => console.log('Local mock venue at http://127.0.0.1:4317/'))

process.once('SIGTERM', () => { server.close(); server.closeAllConnections() })
