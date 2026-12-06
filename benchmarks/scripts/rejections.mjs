import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const warmup = 128
const samples = 40
const agents = {
  Rust: [fileURLToPath(new URL('../../target/release/quote-agent', import.meta.url)), '--strategy', 'incumbent'],
  TypeScript: [process.execPath, '--experimental-strip-types', '--disable-warning=ExperimentalWarning',
    fileURLToPath(new URL('../../tools/quote-agent.mjs', import.meta.url))],
}
const tick = (seq, inventory = 0, fill = null) => JSON.stringify({ type: 'tick', seq, mid: 1000, inventory, fill })
const warm = Array.from({ length: warmup }, (_, i) => tick(i + 1)).join('\n') + '\n'
const next = tick(warmup + 1)
const withExtra = next.slice(0, -1)
const cases = {
  'Malformed JSON': ['{', /Invalid JSON/],
  'Sequence gap': [tick(warmup + 2), /unexpected sequence/],
  'Unquoted fill price': [tick(warmup + 1, 1, { side: 'bid', price: 997 }), /Fill does not match/],
  'Inventory mismatch': [tick(warmup + 1, -1), /Inventory does not reconcile/],
  'Bare CR delimiter': [`${next}\r${tick(warmup + 2)}`, /Invalid frame delimiter/],
  'Malformed UTF-8 in extra field': [Buffer.concat([
    Buffer.from(withExtra + ',"extra":"'), Buffer.from([0xff]), Buffer.from('"}'),
  ]), /Invalid UTF-8/],
  'Overflowing JSON number in extra field': [withExtra + ',"extra":1e400}', /Invalid JSON/],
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
  const bad = Buffer.concat([Buffer.from(invalid), Buffer.from(`\n${next}\n`)])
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

console.log(JSON.stringify({ unit: 'us', warmup, samples, timings, coldStartMs }, null, 2))
