// Local mock protocol: one tick per JSON line, one replacement quote per accepted tick.
// Each tick confirms zero or one one-lot fill of the preceding quote and supplies current inventory.
import { once } from 'node:events'
import { INVENTORY_LIMIT, quoteDistances, updateRecentMove } from '../web/src/reference/quoting.ts'

const MAX_FRAME_BYTES = 4096

async function* readFrames(input) {
  const buffer = Buffer.allocUnsafe(MAX_FRAME_BYTES + 1)
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let size = 0
  for await (const chunk of input) {
    for (let start = 0; start < chunk.length;) {
      const lf = chunk.indexOf(0x0a, start)
      const end = lf === -1 ? chunk.length : lf
      if (size + end - start > buffer.length) throw new Error('Frame too large')
      size += chunk.copy(buffer, size, start, end)
      const hasCR = size > 0 && buffer[size - 1] === 0x0d
      if (size > MAX_FRAME_BYTES && !hasCR) throw new Error('Frame too large')
      if (lf === -1) break

      const payload = buffer.subarray(0, size - Number(hasCR))
      if (payload.includes(0x0d)) throw new Error('Invalid frame delimiter')
      let line
      try {
        line = utf8.decode(payload)
      } catch {
        throw new Error('Invalid UTF-8')
      }
      yield line
      size = 0
      start = lf + 1
    }
  }
  if (size !== 0) throw new Error('Incomplete frame')
}

function parseTick(line) {
  const tick = JSON.parse(line)
  let depth = 0
  // Validate every value, including those hidden by duplicate keys after JSON.parse.
  for (const [token] of line.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[[\]{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    if (token === '{' || token === '[') {
      if (++depth > 127) throw new SyntaxError('Invalid JSON')
    } else if (token === '}' || token === ']') {
      depth--
    } else if (token.startsWith('"')) {
      if (token.includes('\\u') && !JSON.parse(token).isWellFormed()) throw new SyntaxError('Invalid JSON')
    } else if (!Number.isFinite(Number(token))) {
      throw new SyntaxError('Invalid JSON')
    }
  }
  return tick
}

let previous = { seq: 0, inventory: 0, mid: null, bid: null, ask: null }
let recentMove = 0

try {
  for await (const line of readFrames(process.stdin)) {
    const tick = parseTick(line)
    if (
      tick?.type !== 'tick' ||
      !Number.isSafeInteger(tick.seq) || tick.seq !== previous.seq + 1 ||
      !Number.isSafeInteger(tick.mid) || tick.mid < 1 || tick.mid > 1_000_000_000 ||
      !Number.isSafeInteger(tick.inventory) || Math.abs(tick.inventory) > INVENTORY_LIMIT
    ) {
      throw new Error('Invalid tick or unexpected sequence')
    }

    const fill = tick.fill
    let expectedInventory = previous.inventory
    if (fill !== null) {
      const side = fill?.side
      if ((side !== 'bid' && side !== 'ask') || previous[side] === null || fill.price !== previous[side]) {
        throw new Error('Fill does not match the preceding quote')
      }
      expectedInventory += side === 'bid' ? 1 : -1
    }
    if (tick.inventory !== expectedInventory) throw new Error('Inventory does not reconcile')

    if (previous.mid !== null) recentMove = updateRecentMove(recentMove, previous.mid, tick.mid)
    const { bidDistance, askDistance } = quoteDistances(recentMove, tick.inventory)
    const bid = tick.inventory < INVENTORY_LIMIT && tick.mid > bidDistance ? tick.mid - bidDistance : null
    const ask = tick.inventory > -INVENTORY_LIMIT ? tick.mid + askDistance : null
    previous = { seq: tick.seq, inventory: tick.inventory, mid: tick.mid, bid, ask }

    if (!process.stdout.write(JSON.stringify({ type: 'quote', seq: tick.seq, bid, ask }) + '\n')) {
      await once(process.stdout, 'drain')
    }
  }
} catch (error) {
  process.stderr.write(`Quoting session stopped: ${error instanceof SyntaxError ? 'Invalid JSON' : error.message}\n`)
  process.exitCode = 1
}
