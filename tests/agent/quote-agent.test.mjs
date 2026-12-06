import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { accessSync, constants } from 'node:fs'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { INVENTORY_LIMIT, quoteDistances } from '../../web/src/reference/quoting.ts'

const agent = fileURLToPath(new URL('../../tools/quote-agent.mjs', import.meta.url))
const args = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', agent]
const commands = [{ name: 'TypeScript', command: process.execPath, args }]
if (process.env.RUST_QUOTE_AGENT) {
  accessSync(process.env.RUST_QUOTE_AGENT, constants.X_OK)
  commands.push({ name: 'Rust', command: process.env.RUST_QUOTE_AGENT, args: ['--strategy', 'incumbent'] })
}
const tick = (seq, mid = 1000, inventory = 0, fill = null) => ({ type: 'tick', seq, mid, inventory, fill })
const maxFrameBytes = 4096
const frame = (seq, suffix = '', ending = '\n') => JSON.stringify(tick(seq)).slice(0, -1) + suffix + '}' + ending

function sizedFrame(seq, bytes, ending = '\n') {
  const payload = frame(seq, ',"extra":"é"', '')
  return payload + ' '.repeat(bytes - Buffer.byteLength(payload)) + ending
}

function openVenue(t) {
  const agents = commands.map(({ name, command, args }) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] })
    t.after(() => child.kill())
    return { name, child, closed: once(child, 'close'), quotes: createInterface({ input: child.stdout })[Symbol.asyncIterator]() }
  })
  let seq = 0
  let inventory = 0

  return {
    async send(mid, fill = null) {
      if (fill) inventory += fill.side === 'bid' ? 1 : -1
      const message = JSON.stringify(tick(++seq, mid, inventory, fill))
      const [quote, ...others] = await Promise.all(agents.map(async ({ name, child, quotes }) => {
        child.stdin.write(message.slice(0, 10))
        child.stdin.write(message.slice(10) + '\r\n')
        const line = await quotes.next()
        assert.equal(line.done, false, `${name} tick ${seq}`)
        return JSON.parse(line.value)
      }))
      for (const [i, other] of others.entries()) assert.deepEqual(other, quote, `${agents[i + 1].name} tick ${seq}`)
      assert.equal(quote.type, 'quote')
      assert.equal(quote.seq, seq)
      assert.ok(quote.bid === null || (Number.isSafeInteger(quote.bid) && quote.bid > 0 && quote.bid < mid))
      assert.ok(quote.ask === null || (Number.isSafeInteger(quote.ask) && quote.ask > mid))
      return quote
    },
    async close() {
      await Promise.all(agents.map(async ({ name, child, quotes, closed }) => {
        child.stdin.end()
        assert.equal((await quotes.next()).done, true, name)
        assert.deepEqual(await closed, [0, null], name)
      }))
    },
  }
}

test('mock venue streams ticks, fills both sides, and reaches both inventory limits', { timeout: 10000 }, async t => {
  const { send, close } = openVenue(t)

  assert.deepEqual(await send(1000), { type: 'quote', seq: 1, bid: 998, ask: 1002 })
  let quote = await send(1020)
  assert.ok(1020 - quote.bid > 2 && quote.ask - 1020 > 2)

  for (let i = 0; i < 12; i++) {
    assert.notEqual(quote.bid, null)
    quote = await send(1020, { side: 'bid', price: quote.bid })
  }
  assert.equal(quote.bid, null)
  assert.notEqual(quote.ask, null)

  for (let i = 0; i < 24; i++) {
    assert.notEqual(quote.ask, null)
    quote = await send(1020, { side: 'ask', price: quote.ask })
  }
  assert.equal(quote.ask, null)
  assert.notEqual(quote.bid, null)

  for (let i = 0; i < 500; i++) {
    quote = await send(1020 + i % 11)
    assert.equal(quote.ask, null)
  }

  quote = await send(1)
  assert.equal(quote.bid, null)
  assert.equal(quote.ask, null)
  await close()
})

for (const [scenario, moves] of [
  ['quiet', [0, 1, 0, -2, 2, 1, -1, -1]],
  ['stress', [5, -9, 8, 3, -7, -4, -2, 6]],
]) {
  test(`${scenario} trace matches quote-for-quote across agents`, { timeout: 10000 }, async t => {
    const { send, close } = openVenue(t)
    const fills = ['bid', 'bid', 'bid', null, 'ask', 'ask', 'ask', 'ask', 'ask', 'ask', null, 'bid', 'bid', 'bid', null]
    let mid = 1000
    let quote = await send(mid)

    for (let event = 0; event < 360; event++) {
      const side = fills[event % fills.length]
      mid += moves[event % moves.length]
      quote = await send(mid, side === null ? null : { side, price: quote[side] })
    }
    await close()
  })
}

test('integer-valued JSON numbers, half-tick width and negative skew match across agents', () => {
  const input = [
    '{"type":"tick","seq":1.0,"mid":1e3,"inventory":-0,"fill":null}',
    '{"type":"tick","seq":2e0,"mid":1005.00000000000001,"inventory":-1.0,"fill":{"side":"ask","price":1.002e3}}',
    JSON.stringify(tick(3, 1005, -2, { side: 'ask', price: 1009 })),
  ].join('\n') + '\n'

  for (const { name, command, args } of commands) {
    const result = spawnSync(command, args, { input, encoding: 'utf8', timeout: 3000 })
    assert.ifError(result.error)
    assert.equal(result.status, 0, `${name}: ${result.stderr}`)
    assert.deepEqual(result.stdout.trim().split('\n').map(line => JSON.parse(line)), [
      { type: 'quote', seq: 1, bid: 998, ask: 1002 },
      { type: 'quote', seq: 2, bid: 1001, ask: 1009 },
      { type: 'quote', seq: 3, bid: 1003, ask: 1009 },
    ], name)
  }
})

function runBatch(command, input) {
  const result = spawnSync(command.command, command.args, { input, encoding: 'utf8', timeout: 5000 })
  assert.ifError(result.error)
  assert.equal(result.signal, null, command.name)
  return { ...result, quotes: result.stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) }
}

test('price endpoints are valid, including filling an ask above the allowed mid range', () => {
  const max = 1_000_000_000
  const upper = [tick(1, max), tick(2, max, -1, { side: 'ask', price: max + 2 })].map(value => JSON.stringify(value)).join('\n') + '\n'
  for (const command of commands) {
    const low = runBatch(command, JSON.stringify(tick(1, 1)) + '\n')
    assert.equal(low.status, 0, low.stderr)
    assert.deepEqual(low.quotes, [{ type: 'quote', seq: 1, bid: null, ask: 3 }])
    const high = runBatch(command, upper)
    assert.equal(high.status, 0, high.stderr)
    assert.deepEqual(high.quotes, [
      { type: 'quote', seq: 1, bid: max - 2, ask: max + 2 },
      { type: 'quote', seq: 2, bid: max - 2, ask: max + 2 },
    ])
  }
})

test('empty input closes cleanly and a batched stream preserves every quote', () => {
  const count = 3000
  const input = Array.from({ length: count }, (_, index) => JSON.stringify(tick(index + 1))).join('\n') + '\n'
  for (const command of commands) {
    const empty = runBatch(command, '')
    assert.equal(empty.status, 0, empty.stderr)
    assert.deepEqual(empty.quotes, [])
    const burst = runBatch(command, input)
    assert.equal(burst.status, 0, burst.stderr)
    assert.equal(burst.quotes.length, count)
    burst.quotes.forEach((quote, index) => assert.deepEqual(quote, { type: 'quote', seq: index + 1, bid: 998, ask: 1002 }))
  }
})

test('fragmented UTF-8 and LF/CRLF frames are accepted at the byte limit', { timeout: 5000 }, async t => {
  const first = Buffer.from(sizedFrame(1, maxFrameBytes, '\r\n'))
  const split = first.indexOf(Buffer.from('é')) + 1
  const nested = '['.repeat(126) + '1e308,"\\r","\\uD83D\\uDE42"' + ']'.repeat(126)
  const fragments = [
    first.subarray(0, split),
    first.subarray(split, -1),
    Buffer.from('\n' + sizedFrame(2, maxFrameBytes) + frame(3, ',"extra":' + nested, '\r')),
    Buffer.from('\n'),
  ]

  await Promise.all(commands.map(async ({ name, command, args }) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] })
    t.after(() => child.kill())
    const closed = once(child, 'close')
    const quotes = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    for (const fragment of fragments) {
      await new Promise((resolve, reject) => child.stdin.write(fragment, error => error ? reject(error) : resolve()))
      await new Promise(resolve => setImmediate(resolve))
    }
    child.stdin.end()
    for (let seq = 1; seq <= 3; seq++) {
      const line = await quotes.next()
      assert.equal(line.done, false, name)
      assert.deepEqual(JSON.parse(line.value), { type: 'quote', seq, bid: 998, ask: 1002 }, name)
    }
    assert.equal((await quotes.next()).done, true, name)
    assert.deepEqual(await closed, [0, null], name)
  }))
})

test('mock wire errors stop at the bad frame without a subsequent quote', async t => {
  const malformedUtf8 = Buffer.concat([Buffer.from(frame(2, ',"extra":"', '').slice(0, -1)),
    Buffer.from([0xff]), Buffer.from('"}\n')])
  for (const [name, invalid, error, tail = frame(2)] of [
    ['bare CR delimiter', frame(2, '', '\r') + frame(3), /Invalid frame delimiter/],
    ['bare CR within JSON whitespace', '\r' + frame(2), /Invalid frame delimiter/],
    ['double CR before LF', frame(2, '', '\r\r\n'), /Invalid frame delimiter/],
    ['malformed UTF-8 in extra field', malformedUtf8, /Invalid UTF-8/],
    ['UTF-8 BOM', '\uFEFF' + frame(2), /Invalid JSON/],
    ['overflowing number in extra field', frame(2, ',"extra":1e400'), /Invalid JSON/],
    ['overflowing number shadowed by duplicate key', frame(2, ',"extra":{"x":-1e400,"x":1}'), /Invalid JSON/],
    ['unpaired Unicode surrogate escape', frame(2, ',"extra":"\\ud800"'), /Invalid JSON/],
    ['JSON nested past the depth limit', frame(2, ',"extra":' + '['.repeat(127) + '0' + ']'.repeat(127)), /Invalid JSON/],
    ['one byte over the LF limit', sizedFrame(2, maxFrameBytes + 1), /Frame too large/],
    ['one byte over the CRLF limit', sizedFrame(2, maxFrameBytes + 1, '\r\n'), /Frame too large/],
    ['EOF after JSON without LF', frame(2, '', ''), /Incomplete frame/, ''],
    ['EOF after CR without LF', sizedFrame(2, maxFrameBytes, '\r'), /Incomplete frame/, ''],
  ]) {
    await t.test(name, () => {
      for (const command of commands) {
        const result = runBatch(command, Buffer.concat([Buffer.from(frame(1)), Buffer.from(invalid), Buffer.from(tail)]))
        assert.equal(result.status, 1, command.name)
        assert.match(result.stderr, error, command.name)
        assert.deepEqual(result.quotes, [{ type: 'quote', seq: 1, bid: 998, ask: 1002 }], command.name)
      }
    })
  }
})

test('an oversized undelimited frame is rejected while stdin is still open', { timeout: 5000 }, async t => {
  await Promise.all(commands.map(async ({ name, command, args }) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    t.after(() => child.kill())
    const closed = once(child, 'close')
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.stdin.write(sizedFrame(1, maxFrameBytes + 1, ''))
    assert.deepEqual(await closed, [1, null], name)
    assert.match(stderr, /Frame too large/, name)
    assert.equal(stdout, '', name)
  }))
})

test('a fresh process starts flat and rejects stale sequence and fills after a failed session', () => {
  const line = value => JSON.stringify(value) + '\n'
  const oldFill = { side: 'bid', price: 968 }
  for (const command of commands) {
    const stopped = runBatch(command, line(tick(1, 900)) + line(tick(2, 1000, 1, { side: 'bid', price: 898 })) + frame(4))
    assert.equal(stopped.status, 1, command.name)
    assert.match(stopped.stderr, /unexpected sequence/, command.name)
    assert.deepEqual(stopped.quotes, [
      { type: 'quote', seq: 1, bid: 898, ask: 902 },
      { type: 'quote', seq: 2, bid: oldFill.price, ask: 1032 },
    ], command.name)

    const staleSequence = runBatch(command, line(tick(3, 1000, 2, oldFill)))
    assert.equal(staleSequence.status, 1, command.name)
    assert.match(staleSequence.stderr, /unexpected sequence/, command.name)
    assert.deepEqual(staleSequence.quotes, [], command.name)
    const staleFill = runBatch(command, line(tick(1, 1000, 1, oldFill)))
    assert.equal(staleFill.status, 1, command.name)
    assert.match(staleFill.stderr, /Fill does not match/, command.name)
    assert.deepEqual(staleFill.quotes, [], command.name)

    const fresh = runBatch(command, frame(1) + line(tick(2, 1000, 1, { side: 'bid', price: 998 })))
    assert.equal(fresh.status, 0, `${command.name}: ${fresh.stderr}`)
    assert.deepEqual(fresh.quotes, [
      { type: 'quote', seq: 1, bid: 998, ask: 1002 },
      { type: 'quote', seq: 2, bid: 998, ask: 1002 },
    ], command.name)
  }
})

test('mock agent stops at a bad message before emitting any further quotes', async t => {
  const first = [{ tick: tick(1), quote: { type: 'quote', seq: 1, bid: 998, ask: 1002 } }]
  const priceMoved = [...first, { tick: tick(2, 1020), quote: { type: 'quote', seq: 2, bid: 1012, ask: 1028 } }]
  const noBid = [{ tick: tick(1, 2), quote: { type: 'quote', seq: 1, bid: null, ask: 4 } }]
  const capPrefix = side => {
    const direction = side === 'bid' ? 1 : -1
    const prefix = [...first]
    for (let lots = 1; lots <= INVENTORY_LIMIT; lots++) {
      const inventory = direction * lots
      const seq = lots + 1
      const { bidDistance, askDistance } = quoteDistances(0, inventory)
      prefix.push({
        tick: tick(seq, 1000, inventory, { side, price: prefix.at(-1).quote[side] }),
        quote: { type: 'quote', seq,
          bid: inventory === INVENTORY_LIMIT ? null : 1000 - bidDistance,
          ask: inventory === -INVENTORY_LIMIT ? null : 1000 + askDistance },
      })
    }
    return prefix
  }
  const longCap = capPrefix('bid')
  const shortCap = capPrefix('ask')
  for (const [name, invalid, error, prefix = first] of [
    ['malformed JSON', '{', /Invalid JSON/],
    ['blank line', '', /Invalid JSON/],
    ['null tick', null, /Invalid tick/],
    ['array tick', [tick(2)], /Invalid tick/],
    ['missing type', { ...tick(2), type: undefined }, /Invalid tick/],
    ['wrong type', { ...tick(2), type: 'quote' }, /Invalid tick/],
    ['sequence starts at zero', tick(0), /unexpected sequence/, []],
    ['sequence starts above one', tick(2), /unexpected sequence/, []],
    ['first tick claims a fill', tick(1, 1000, 1, { side: 'bid', price: 998 }), /Fill does not match/, []],
    ['duplicate tick', tick(1), /unexpected sequence/],
    ['sequence gap', tick(3), /unexpected sequence/],
    ['backward sequence', tick(1), /unexpected sequence/, priceMoved],
    ['missing sequence', { ...tick(2), seq: undefined }, /Invalid tick/],
    ['fractional sequence', tick(2.5), /Invalid tick/],
    ['unsafe sequence', tick(2 ** 53), /Invalid tick/],
    ['string sequence', tick('2'), /Invalid tick/],
    ['missing mid', { ...tick(2), mid: undefined }, /Invalid tick/],
    ['fractional price', tick(2, 1000.5), /Invalid tick/],
    ['zero price', tick(2, 0), /Invalid tick/],
    ['negative mid', tick(2, -1), /Invalid tick/],
    ['string mid', tick(2, '1000'), /Invalid tick/],
    ['oversize mid', tick(2, 1_000_000_001), /Invalid tick/],
    ['long inventory beyond limit', tick(2, 1000, 13), /Invalid tick/],
    ['short inventory beyond limit', tick(2, 1000, -13), /Invalid tick/],
    ['missing inventory', { ...tick(2), inventory: undefined }, /Invalid tick/],
    ['fractional inventory', tick(2, 1000, 0.5), /Invalid tick/],
    ['string inventory', tick(2, 1000, '0'), /Invalid tick/],
    ['missing fill', { ...tick(2), fill: undefined }, /Fill does not match/],
    ['two fills', tick(2, 1000, 0, [{ side: 'bid', price: 998 }, { side: 'ask', price: 1002 }]), /Fill does not match/],
    ['unknown fill side', tick(2, 1000, 1, { side: 'buy', price: 998 }), /Fill does not match/],
    ['missing fill price', tick(2, 1000, 1, { side: 'bid' }), /Fill does not match/],
    ['string fill price', tick(2, 1000, 1, { side: 'bid', price: '998' }), /Fill does not match/],
    ['opposite side fill price', tick(2, 1000, 1, { side: 'bid', price: 1002 }), /Fill does not match/],
    ['unknown fill price', tick(2, 1000, 1, { side: 'bid', price: 997 }), /Fill does not match/],
    ['stale fill price', tick(3, 1020, 1, { side: 'bid', price: 998 }), /Fill does not match/, priceMoved],
    ['disabled bid fill', tick(2, 2, 1, { side: 'bid', price: null }), /Fill does not match/, noBid],
    ['fill on a bid disabled by the long cap', tick(longCap.length + 1, 1000, INVENTORY_LIMIT,
      { side: 'bid', price: longCap.at(-2).quote.bid }), /Fill does not match/, longCap],
    ['fill on an ask disabled by the short cap', tick(shortCap.length + 1, 1000, -INVENTORY_LIMIT,
      { side: 'ask', price: shortCap.at(-2).quote.ask }), /Fill does not match/, shortCap],
    ['inventory mismatch', tick(2, 1000, 0, { side: 'bid', price: 998 }), /Inventory does not reconcile/],
    ['inventory moves the wrong way', tick(2, 1000, 1, { side: 'ask', price: 1002 }), /Inventory does not reconcile/],
    ['inventory changes by two lots', tick(2, 1000, 2, { side: 'bid', price: 998 }), /Inventory does not reconcile/],
    ['inventory changes without a fill', tick(2, 1000, -1), /Inventory does not reconcile/],
  ]) {
    await t.test(name, () => {
      const input = [...prefix.map(value => JSON.stringify(value.tick)),
        typeof invalid === 'string' ? invalid : JSON.stringify(invalid), JSON.stringify(tick(prefix.length + 1))].join('\n') + '\n'
      for (const command of commands) {
        const result = runBatch(command, input)
        assert.equal(result.status, 1, command.name)
        assert.match(result.stderr, error, command.name)
        assert.deepEqual(result.quotes, prefix.map(value => value.quote), command.name)
      }
    })
  }
})
