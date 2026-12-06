import { INVENTORY_LIMIT, updateRecentMove } from './quoting.ts'
import type { Market, Scenario } from './replay.ts'
import { PolicyState } from './policy.ts'
import type { PolicyConfig, PolicyStatus } from './policy.ts'
export type { PolicyConfig } from './policy.ts'

export type PathEvent = { mid: number; nextMid: number; order: number; tolerance: number; volatile: boolean }
export type ExecutionConfig = { feeQuarters: number; closeTicks: number; activationDelay: number; cancelDelay: number }
export type ExperimentRequest = {
  seed: number; mode: Scenario; market: Market; events: number; execution: ExecutionConfig
  policy: PolicyConfig; detail: boolean; path?: PathEvent[]
}
export type Fill = {
  side: number; price: number; referenceMid: number; fillMid: number; submitted: number; event: number
  distance: number; feeQuarters: number; maturity: number; maturityMid: number; grossMarkout: number
  adverseDisplacement: number; diagnosticMaturity: number; diagnosticMid: number | null; reduceOnly: boolean
}
type Order = { side: number; price: number; referenceMid: number; distance: number; submitted: number; active: number; cancel: number | null; reduceOnly: boolean }
type Exposure = { side: number; distance: number; orders: number; fills: number; adverseSum: number }
export type ExecutionPoint = {
  event: number; mid: number; cashQuarters: number; feesQuarters: number; inventory: number
  grossQuarters: number; netQuarters: number; reservedBid: number; reservedAsk: number; quoted: (number | null)[]; policy: PolicyStatus
}

/** Independent generator retains the legacy RNG draw order; policy choices never consume randomness. */
export function generatePath(seed: number, scenario: Scenario, market: Market, events: number): PathEvent[] {
  let state = seed >>> 0, mid = 1000, stressed = false
  const random = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 2 ** 32 }
  return Array.from({ length: events }, () => {
    stressed = random() < (stressed ? 0.91 : 0.035)
    const volatile = scenario === 'stress' || (scenario === 'mixed' && stressed)
    const direction = random() < 0.5 ? -1 : 1
    const informed = random() < (volatile ? market.informedVolatile : market.informedCalm)
    const movement = volatile ? 2 + Math.floor(random() * (market.maxVolatileMove - 1)) : Math.floor(random() * 3)
    const order = informed ? direction : random() < 0.5 ? -1 : 1
    const tolerance = informed ? movement : 1 + Math.floor(random() * 6)
    const tick = { mid, nextMid: mid + direction * movement, order, tolerance, volatile }
    mid = tick.nextMid
    return tick
  })
}

export function runExecution(request: ExperimentRequest) {
  const { execution: c, policy, market } = request
  if (![0, 1, 2, 4].includes(c.feeQuarters) || ![0, 1, 2, 4].includes(c.closeTicks)
    || ![0, 1, 3].includes(c.activationDelay) || ![0, 1, 3].includes(c.cancelDelay)) throw Error('Invalid hypothetical execution settings')
  if (!Number.isInteger(request.events) || request.events < 1 || request.events > 36_000
    || !(market.informedCalm >= 0 && market.informedCalm <= 1) || !(market.informedVolatile >= 0 && market.informedVolatile <= 1)
    || !Number.isInteger(market.maxVolatileMove) || market.maxVolatileMove < 2 || market.maxVolatileMove > 100) throw Error('Invalid experiment market or horizon')
  if (policy.kind === 'fixed' && (!Number.isInteger(policy.distance) || policy.distance < 1 || policy.distance > 100)) throw Error('Invalid policy settings')
  if (policy.kind === 'avellanedaStoikov' && policy.horizon !== request.events) throw Error('A-S horizon must equal declared event horizon')
  const state = new PolicyState(policy, c.feeQuarters)
  const path = request.path ?? generatePath(request.seed, request.mode, market, request.events)
  if (path.length !== request.events) throw Error('Path and declared horizon differ')
  for (const [i, tick] of path.entries()) {
    if (![tick.mid, tick.nextMid, tick.order, tick.tolerance].every(Number.isSafeInteger) || tick.mid < 1 || tick.mid > 1e9
      || tick.nextMid < 1 || tick.nextMid > 1e9 || ![-1, 1].includes(tick.order) || tick.tolerance < 0 || tick.tolerance > 100
      || (i > 0 && path[i - 1].nextMid !== tick.mid)) throw Error('Invalid or discontinuous execution path')
  }
  let orders: Order[] = []
  const fills: Fill[] = [], exposure: Exposure[] = [], points: ExecutionPoint[] = []
  let cash = 0, fees = 0, inventory = 0, peak = 0, high = 0, drawdown = 0, recentMove = 0
  let unsupportedQuotes = 0, fallbackQuotes = 0, reduceOnlySubmitted = 0
  let submitted = 0, withdrawnSides = 0, exposedSides = 0, capBlocks = 0
  for (const [index, tick] of path.entries()) {
    const event = index + 1
    const quoted = state.quote(event, inventory, recentMove)
    const status = state.status
    for (const order of orders) order.cancel ??= event + c.cancelDelay
    orders = orders.filter(order => order.cancel === null || order.cancel > event)
    for (const [sideIndex, side] of [1, -1].entries()) {
      const distance = quoted[sideIndex]
      if (distance === null) { withdrawnSides++; continue }
      const reserved = orders.filter(order => order.side === side).length
      if (side * inventory + reserved >= INVENTORY_LIMIT || (status.reduceOnly[sideIndex] && side * inventory + reserved >= 0)) { capBlocks++; continue }
      unsupportedQuotes += Number(status.reason[sideIndex] === 'unsupportedFallback')
      fallbackQuotes += Number(status.reason[sideIndex] === 'sparseOrStaleFallback')
      reduceOnlySubmitted += Number(status.reduceOnly[sideIndex])
      const price = tick.mid - side * distance
      if (price < 1 || price > 1e9) continue
      orders.push({ side, price, referenceMid: tick.mid, distance, submitted: event, active: event + c.activationDelay, cancel: null, reduceOnly: status.reduceOnly[sideIndex] })
      submitted++
    }
    orders = orders.filter(o => !o.reduceOnly || o.side * inventory < 0)
    const seen = new Set<number>()
    for (const order of orders.filter(order => order.active <= event)) {
      seen.add(order.side)
      const distance = order.side * (tick.mid - order.price) || 0
      const bucket = exposure.find(b => b.side === order.side && b.distance === distance)
      if (bucket) bucket.orders++
      else exposure.push({ side: order.side, distance, orders: 1, fills: 0, adverseSum: 0 })
    }
    exposedSides += seen.size
    const i = orders.findIndex(order => order.active <= event && order.side === -tick.order && order.side * (tick.mid - order.price) <= tick.tolerance)
    if (i >= 0) {
      const [order] = orders.splice(i, 1)
      inventory += order.side
      if (Math.abs(inventory) > INVENTORY_LIMIT) throw Error('Inventory reservation failed')
      cash -= order.side * order.price * 4
      fees += c.feeQuarters
      peak = Math.max(peak, Math.abs(inventory))
      const bucket = exposure.find(b => b.side === order.side && b.distance === order.side * (tick.mid - order.price))!
      bucket.fills++
      bucket.adverseSum += -order.side * (tick.nextMid - order.referenceMid)
      fills.push({
        side: order.side, price: order.price, referenceMid: order.referenceMid, fillMid: tick.mid, submitted: order.submitted, event,
        distance: order.distance, feeQuarters: c.feeQuarters, maturity: event, maturityMid: tick.nextMid,
        grossMarkout: order.side * (tick.nextMid - order.price) || 0, adverseDisplacement: -order.side * (tick.nextMid - order.referenceMid) || 0,
        diagnosticMaturity: event + 4, diagnosticMid: null, reduceOnly: order.reduceOnly,
      })
    }
    if (i >= 0) state.mature(fills.at(-1)!)
    for (const fill of fills.slice(-5)) if (fill.diagnosticMaturity === event) fill.diagnosticMid = tick.nextMid
    const gross = cash + inventory * tick.nextMid * 4, net = gross - fees
    high = Math.max(high, net)
    drawdown = Math.max(drawdown, high - net)
    const reservedBid = orders.filter(o => o.side === 1).length, reservedAsk = orders.length - reservedBid
    points.push({ event, mid: tick.nextMid, cashQuarters: cash, feesQuarters: fees, inventory, grossQuarters: gross, netQuarters: net, reservedBid, reservedAsk, quoted, policy: status })
    state.observeMove(tick.nextMid - tick.mid)
    recentMove = updateRecentMove(recentMove, tick.mid, tick.nextMid)
  }
  const mid = path.at(-1)!.nextMid, gross = cash + inventory * mid * 4, net = gross - fees
  const closeFee = Math.abs(inventory) * c.feeQuarters
  const closePrice = inventory ? mid - Math.sign(inventory) * c.closeTicks : null
  if (closePrice !== null && closePrice < 1) throw Error('Terminal close price is outside price bounds')
  const liquidated = net - Math.abs(inventory) * c.closeTicks * 4 - closeFee
  exposure.sort((a, b) => a.side - b.side || a.distance - b.distance)
  return {
    accounting: 'quarterTickLedgerV1', cashQuarters: cash, feesQuarters: fees, inventory, peakInventory: peak,
    grossQuarters: gross, netQuarters: net, liquidatedQuarters: liquidated, closePrice, closeFeeQuarters: closeFee,
    terminalInventory: 0, drawdownQuarters: drawdown, terminalDrawdownQuarters: Math.max(drawdown, high - liquidated),
    submitted, withdrawnSides, exposedSides, capBlocks, unsupportedQuotes, fallbackQuotes, reduceOnlySubmitted, fillCount: fills.length,
    fills: request.detail ? fills : [], exposure, points: request.detail ? points : [],
  }
}
