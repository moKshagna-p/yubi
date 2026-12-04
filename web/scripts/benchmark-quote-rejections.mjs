import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const warmup = 128
const samples = 40
const agents = {
  Rust: [fileURLToPath(new URL('../../rust-agent/target/release/quote-agent', import.meta.url))],
  TypeScript: [process.execPath, '--experimental-strip-types', '--disable-warning=ExperimentalWarning',
    fileURLToPath(new URL('./quote-agent.mjs', import.meta.url))],
}
const tick = (seq, inventory = 0, fill = null) => JSON.stringify({ type: 'tick', seq, mid: 1000, inventory, fill })
const warm = Array.from({ length: warmup }, (_, i) => tick(i + 1)).join('\n') + '\n'
const next = tick(warmup + 1)
const cases = {
  'Malformed JSON': ['{', /Invalid JSON/],
  'Sequence gap': [tick(warmup + 2), /unexpected sequence/],
  'Unquoted fill price': [tick(warmup + 1, 1, { side: 'bid', price: 997 }), /Fill does not match/],
  'Inventory mismatch': [tick(warmup + 1, -1), /Inventory does not reconcile/],
}

function percentiles(values) {
  values.sort((a, b) => a - b)
  return { p50: values[Math.ceil(values.length * 0.5) - 1], p95: values[Math.ceil(values.length * 0.95) - 1] }
}

async function timeColdStart([command, ...args]) {
  const started = performance.now()
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], signal: AbortSignal.timeout(5000) })
  const closed = once(child, 'close')
  const quotes = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  child.stdin.end(tick(1) + '\n')
  const line = await quotes.next()
  const elapsed = performance.now() - started
  assert.equal(line.done, false)
  assert.deepEqual(JSON.parse(line.value), { type: 'quote', seq: 1, bid: 998, ask: 1002 })
  assert.equal((await quotes.next()).done, true)
  assert.deepEqual(await closed, [0, null])
  return elapsed
}

async function timeRejection([command, ...args], invalid, expected) {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], signal: AbortSignal.timeout(5000) })
  const closed = once(child, 'close')
  const quotes = createInterface({ input: child.stdout })
  const diagnostic = createInterface({ input: child.stderr })
  let count = 0
  let started
  let elapsed
  let message
  let stdinError
  child.stdin.on('error', error => { stdinError = error })
  const bad = invalid + '\n' + next + '\n'
  quotes.on('line', () => {
    if (++count === warmup) {
      started = performance.now()
      child.stdin.end(bad)
    }
  })
  diagnostic.on('line', line => {
    if (message === undefined) elapsed = (performance.now() - started) * 1000
    message = line
  })
  child.stdin.write(warm)
  assert.deepEqual(await closed, [1, null])
  assert.ifError(stdinError)
  assert.equal(count, warmup)
  assert.match(message, expected)
  assert.ok(Number.isFinite(elapsed) && elapsed > 0)
  return elapsed
}

const timings = {}
for (const [name, [invalid, expected]] of Object.entries(cases)) {
  const results = { Rust: [], TypeScript: [] }
  for (let i = 0; i < samples; i++) {
    const order = i % 2 === 0 ? ['Rust', 'TypeScript'] : ['TypeScript', 'Rust']
    for (const agent of order) results[agent].push(await timeRejection(agents[agent], invalid, expected))
  }
  timings[name] = Object.fromEntries(Object.entries(results).map(([agent, values]) => [agent, percentiles(values)]))
  console.error(`Measured ${name}`)
}

const startup = { Rust: [], TypeScript: [] }
for (let i = 0; i < samples; i++) {
  const order = i % 2 === 0 ? ['Rust', 'TypeScript'] : ['TypeScript', 'Rust']
  for (const agent of order) startup[agent].push(await timeColdStart(agents[agent]))
}
const coldStartMs = Object.fromEntries(Object.entries(startup).map(([agent, values]) => [agent, percentiles(values)]))
console.error('Measured process startup')

const withExtra = tick(1).slice(0, -1)
const parserInputs = {
  'Bare CR delimiter': tick(1) + '\r' + tick(2) + '\r',
  'Malformed UTF-8 in extra field': Buffer.concat([Buffer.from(withExtra + ',"extra":"'), Buffer.from([0xff]), Buffer.from('"}\n')]),
  'Overflowing JSON number in extra field': withExtra + ',"extra":1e400}\n',
}
const outOfContract = Object.fromEntries(Object.entries(parserInputs).map(([name, input]) => [name,
  Object.fromEntries(Object.entries(agents).map(([agent, [command, ...args]]) => {
    const result = spawnSync(command, args, { input, encoding: 'utf8', timeout: 5000 })
    assert.ifError(result.error)
    assert.equal(result.signal, null)
    return [agent, { exit: result.status, quotes: result.stdout.trim().split('\n').filter(Boolean).length,
      diagnostic: result.stderr.trim() || null }]
  })),
]))

console.log(JSON.stringify({ unit: 'us', warmup, samples, timings, coldStartMs, outOfContract }, null, 2))
