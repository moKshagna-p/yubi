// Local mock protocol: one tick per JSON line, one replacement quote per accepted tick.
// Each tick confirms zero or one one-lot fill of the preceding quote and supplies current inventory.
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { INVENTORY_LIMIT, quoteDistances, updateRecentMove } from '../src/quoting.ts'

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
let previous = { seq: 0, inventory: 0, mid: null, bid: null, ask: null }
let recentMove = 0

try {
  for await (const line of lines) {
    const tick = JSON.parse(line)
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
  lines.close()
  process.stdin.destroy()
}
