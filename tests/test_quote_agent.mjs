import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const agent = fileURLToPath(new URL('../web/scripts/quote-agent.mjs', import.meta.url))
const args = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', agent]
const tick = (seq, mid = 1000, inventory = 0, fill = null) => ({ type: 'tick', seq, mid, inventory, fill })

test('mock venue streams ticks, fills both sides, and reaches both inventory limits', { timeout: 10000 }, async t => {
  const child = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'inherit'] })
  const closed = once(child, 'close')
  t.after(() => child.kill())
  const quotes = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let seq = 0
  let inventory = 0

  async function send(mid, fill = null) {
    if (fill) inventory += fill.side === 'bid' ? 1 : -1
    const message = JSON.stringify(tick(++seq, mid, inventory, fill))
    child.stdin.write(message.slice(0, 10))
    child.stdin.write(message.slice(10) + '\r\n')
    const line = await quotes.next()
    assert.equal(line.done, false)
    const quote = JSON.parse(line.value)
    assert.equal(quote.type, 'quote')
    assert.equal(quote.seq, seq)
    assert.ok(quote.bid === null || (Number.isSafeInteger(quote.bid) && quote.bid > 0 && quote.bid < mid))
    assert.ok(quote.ask === null || (Number.isSafeInteger(quote.ask) && quote.ask > mid))
    return quote
  }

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

  child.stdin.end()
  assert.equal((await quotes.next()).done, true)
  assert.deepEqual(await closed, [0, null])
})

test('mock agent stops at a bad message before emitting any further quotes', async t => {
  for (const [name, invalid, error] of [
    ['malformed JSON', '{', /Invalid JSON/],
    ['duplicate tick', tick(1), /unexpected sequence/],
    ['sequence gap', tick(3), /unexpected sequence/],
    ['fractional price', tick(2, 1000.5), /Invalid tick/],
    ['zero price', tick(2, 0), /Invalid tick/],
    ['inventory beyond limit', tick(2, 1000, 13), /Invalid tick/],
    ['unknown fill price', tick(2, 1000, 1, { side: 'bid', price: 997 }), /Fill does not match/],
    ['inventory mismatch', tick(2, 1000, 0, { side: 'bid', price: 998 }), /Inventory does not reconcile/],
  ]) {
    await t.test(name, () => {
      const input = [JSON.stringify(tick(1)), typeof invalid === 'string' ? invalid : JSON.stringify(invalid), JSON.stringify(tick(2))].join('\n') + '\n'
      const result = spawnSync(process.execPath, args, { input, encoding: 'utf8', timeout: 3000 })
      assert.ifError(result.error)
      assert.equal(result.status, 1)
      assert.match(result.stderr, error)
      assert.deepEqual(JSON.parse(result.stdout), { type: 'quote', seq: 1, bid: 998, ask: 1002 })
    })
  }
})
