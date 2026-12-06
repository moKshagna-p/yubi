// Sequential local experiment stages. Held-out output is append-once: never silently rerun/tune it.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, createWriteStream } from 'node:fs'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import * as rust from '../../web/src/wasm/market.ts'
import { DEFAULT_MARKET } from '../../web/src/reference/replay.ts'
import { generatePath } from '../../web/src/reference/execution.ts'
import { candidateGrid, fitIntensity, mean, pairedBootstrap, summary } from './experiment-stats.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const out = path.join(root, 'benchmarks/results/profit-v1')
const manifestPath = path.join(root, 'benchmarks/experiments/profit-v1.json')
const manifest = JSON.parse(readFileSync(manifestPath))
const stage = process.argv[2]
if (!['train', 'validate', 'final', 'sensitivities', 'connected'].includes(stage)) throw Error('Use train | validate | final | sensitivities | connected')
mkdirSync(out, { recursive: true })
rust.initMarketSync({ module: readFileSync(new URL('../../web/src/wasm/generated/market_bg.wasm', import.meta.url)) })
const read = name => JSON.parse(readFileSync(path.join(out, name + '.json')))
const write = (name, data) => writeFileSync(path.join(out, name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
function codeHashes() {
  const files = ['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'scripts/build-wasm.sh', 'web/src/wasm/market.ts', 'benchmarks/experiments/profit-v1.json']
  for (const directory of ['src', 'web/src/reference', 'tests', 'benchmarks/scripts']) {
    for (const entry of readdirSync(path.join(root, directory), { recursive: true, withFileTypes: true }))
      if (entry.isFile()) files.push(path.relative(root, path.join(entry.parentPath, entry.name)))
  }
  files.sort()
  return Object.fromEntries(files.map(file => [file, hash(readFileSync(path.join(root, file)))]))
}
const baselines = [{ id: 'incumbent', policy: { kind: 'adaptive' } }, { id: 'fixed-2', policy: { kind: 'fixed', distance: 2 } }, { id: 'fixed-4', policy: { kind: 'fixed', distance: 4 } }, { id: 'no-trade', policy: { kind: 'noTrade' } }]
function request(seed, mode, policy, execution = manifest.primaryExecution, events = manifest.events, market = DEFAULT_MARKET, tape) {
  if (policy.kind === 'avellanedaStoikov') policy = { ...policy, horizon: events }
  return { seed, mode, market, events, execution, policy, detail: false, ...(tape ? { path: tape } : {}) }
}
const rawFields = ['seed', 'regime', 'policy', 'profile', 'grossQuarters', 'netQuarters', 'liquidatedQuarters', 'drawdownQuarters', 'terminalDrawdownQuarters', 'inventory', 'fillCount', 'submitted', 'exposedSides', 'withdrawnSides', 'capBlocks', 'unsupportedQuotes', 'fallbackQuotes', 'reduceOnlySubmitted']
async function rawWriter(name) {
  const target = path.join(out, name + '.jsonl.gz')
  if (existsSync(target)) throw Error(`${target} exists; preserve prior evidence`)
  const gzip = createGzip(), output = createWriteStream(target, { flags: 'wx' })
  const done = pipeline(gzip, output)
  const put = async values => { if (!gzip.write(JSON.stringify(values) + '\n')) await once(gzip, 'drain') }
  await put(rawFields)
  return {
    put: async (seed, regime, id, profile, result) => put([seed, regime, id, profile, ...rawFields.slice(4).map(k => result[k])]),
    close: async () => { gzip.end(); await done },
  }
}
function verifyFreeze() {
  const freeze = read('final-freeze')
  assert.deepEqual(codeHashes(), freeze.sourceHashes, 'Frozen implementation changed; do not label a rerun held-out')
  assert.equal(hash(readFileSync(path.join(out, 'candidate-grid.json'))), freeze.gridHash)
  return freeze
}

if (stage === 'train') {
  if (existsSync(path.join(out, 'calibration.json'))) throw Error('Training evidence already exists')
  const buckets = new Map(), trials = []
  let n = 0, sum = 0, squares = 0
  const split = manifest.splits.training
  for (const mode of manifest.regimes) {
    for (let offset = 0; offset < split.runs; offset++) {
      const seed = split.firstSeed + offset
      for (const t of generatePath(seed, mode, DEFAULT_MARKET, manifest.events)) {
        const move = t.nextMid - t.mid; n++; sum += move; squares += move * move
      }
      for (let distance = 1; distance <= manifest.toxicity.maxDistance; distance++) {
        const result = rust.runExecution(request(seed, mode, { kind: 'fixed', distance }, { feeQuarters: 0, closeTicks: 0, activationDelay: 0, cancelDelay: 0 }))
        for (const b of result.exposure) {
          const key = `${b.side}/${b.distance}`
          const total = buckets.get(key) ?? { side: b.side, distance: b.distance, exposures: 0, fills: 0, adverseSum: 0 }
          total.exposures += b.orders; total.fills += b.fills; total.adverseSum += b.adverseSum
          buckets.set(key, total)
        }
      }
      if ((offset + 1) % 500 === 0) console.error(`training ${mode}: ${offset + 1}/${split.runs}`)
    }
    trials.push({ regime: mode, firstSeed: split.firstSeed, runs: split.runs, fixedWidths: [1, 12], events: manifest.events })
  }
  const coverage = [...buckets.values()].sort((a, b) => a.side - b.side || a.distance - b.distance)
    .map(b => ({ side: b.side, distance: b.distance, exposures: b.exposures, fills: b.fills, adverseMean: b.fills ? b.adverseSum / b.fills : 0 }))
  const sides = [1, -1].map(side => ({ side, ...fitIntensity(coverage.filter(b => b.side === side)) }))
  const pooledBuckets = Array.from({ length: 12 }, (_, i) => {
    const matching = coverage.filter(b => b.distance === i + 1)
    return { distance: i + 1, exposures: matching.reduce((s, b) => s + b.exposures, 0), fills: matching.reduce((s, b) => s + b.fills, 0) }
  })
  const calibration = { generator: manifest.generator, split, trials, coverage, sides, pooled: fitIntensity(pooledBuckets), variance: (squares - sum ** 2 / n) / (n - 1), moves: n,
    blockChoice: { events: manifest.connected.blockEvents, rationale: 'Predeclared 360-event session scale; training generator regime persistence 0.91 (mean volatile run ~11 events), far shorter than 180/360/720-event sensitivity blocks. No validation/final tuning.' },
    limitations: 'Exposure-conditioned synthetic intensity, not exchange arrivals. Zero-fill tail buckets excluded from log fit and no quotes permitted beyond the largest distance supported on both sides. Residuals/model mismatch retained.' }
  write('calibration', calibration)
  const grid = candidateGrid(manifest, calibration)
  write('candidate-grid', { manifestHash: hash(readFileSync(manifestPath)), calibrationHash: hash(readFileSync(path.join(out, 'calibration.json'))), configs: grid })
  console.error(`Training frozen: ${grid.length} configurations; pooled k=${calibration.pooled.k}, R²=${calibration.pooled.r2}`)
}

if (stage === 'validate' || stage === 'final') {
  const isFinal = stage === 'final', split = manifest.splits[isFinal ? 'final' : 'validation']
  if (existsSync(path.join(out, stage + '.json'))) throw Error(`${stage} evidence already exists`)
  const grid = read('candidate-grid').configs
  const freeze = isFinal ? verifyFreeze() : null
  const candidates = isFinal ? [grid.find(c => c.id === freeze.finalist)] : grid.filter(c => !c.rejected)
  if (candidates.some(c => !c)) throw Error('Missing frozen finalist')
  const configs = [...baselines, ...candidates], data = {}, raw = await rawWriter(stage)
  for (const mode of manifest.regimes) {
    data[mode] = Object.fromEntries(configs.map(c => [c.id, []]))
    for (let offset = 0; offset < split.runs; offset++) {
      const seed = split.firstSeed + offset
      for (const c of configs) {
        const result = rust.runExecution(request(seed, mode, c.policy))
        await raw.put(seed, mode, c.id, 'primary', result)
        delete result.exposure; delete result.points; delete result.fills
        data[mode][c.id].push(result)
      }
      if ((offset + 1) % 500 === 0) console.error(`${stage} ${mode}: ${offset + 1}/${split.runs}`)
    }
  }
  await raw.close()
  const summaries = Object.fromEntries(manifest.regimes.map(mode => [mode, Object.fromEntries(configs.map(c => [c.id, summary(data[mode][c.id])]))]))
  if (!isFinal) {
    const ranked = candidates.filter(c => manifest.regimes.every(mode => summaries[mode][c.id].unsupportedShare <= 0.05))
      .sort((a, b) => summaries.mixed[b.id].mean - summaries.mixed[a.id].mean || a.id.localeCompare(b.id))
    if (!ranked.length) throw Error('No supported finalist; keep incumbent and report validation')
    write('validate', { split, summaries, rejected: grid.filter(c => c.rejected), finalist: ranked[0].id })
    write('final-freeze', { finalist: ranked[0].id, policy: ranked[0].policy, sourceHashes: codeHashes(), gridHash: hash(readFileSync(path.join(out, 'candidate-grid.json'))), generator: manifest.generator, splitManifest: manifest.splits,
      timestamp: new Date().toISOString(), primary: manifest.primaryExecution, promotionGates: manifest.gates })
    console.error(`Finalist frozen: ${ranked[0].id}; no final outcomes consumed`)
  } else {
    const id = freeze.finalist
    const uncertainty = Object.fromEntries(manifest.regimes.map(mode => [mode, pairedBootstrap(data[mode][id], data[mode].incumbent, data[mode]['fixed-4'], manifest.bootstrap.resamples, manifest.bootstrap.seed)]))
    const gates = {
      mixedImprovement: uncertainty.mixed.improvement[0] > 0,
      positiveCandidate: uncertainty.mixed.candidateMean[0] > 0,
      quietRetention: summaries.quiet[id].mean >= 0.95 * Math.max(0, summaries.quiet.incumbent.mean),
      toxicImprovement: summaries.stress[id].mean > summaries.stress.incumbent.mean,
      downside: manifest.regimes.every(mode => Math.max(0, -summaries[mode][id].worst) <= 1.1 * Math.max(0, -summaries[mode].incumbent.worst)
        && Math.max(0, -summaries[mode][id].expectedShortfall) <= 1.1 * Math.max(0, -summaries[mode].incumbent.expectedShortfall)),
      drawdown: manifest.regimes.every(mode => summaries[mode][id].maxDrawdown <= 1.1 * summaries[mode].incumbent.maxDrawdown),
      support: manifest.regimes.every(mode => summaries[mode][id].unsupportedShare <= 0.05),
      independentReview: false, nativeCandidateProtocolRuntime: false,
    }
    write('final', { split, finalist: id, summaries, uncertainty, gates,
      decision: 'Keep incumbent default. Independent review and candidate stdio latency gate are outstanding; no promotion authorized by self-review.',
      hypotheses: { positiveMixedImprovement: gates.mixedImprovement, toxicityProfitable: summaries.stress[id].mean > 0 },
      units: 'ticks; costs hypothetical; mid-net and executable terminal-close net reported separately; no-trade visible',
      bootstrap: manifest.bootstrap, freezeHash: hash(readFileSync(path.join(out, 'final-freeze.json'))) })
    console.error(`Held-out gates: ${JSON.stringify(gates)}`)
  }
}

if (stage === 'sensitivities') {
  const freeze = verifyFreeze(), configs = [baselines[0], { id: freeze.finalist, policy: freeze.policy }]
  const primary = manifest.primaryExecution, profiles = new Map()
  const add = (label, execution) => profiles.set(label, execution)
  for (const feeQuarters of manifest.costQuarters) add(`fee-${feeQuarters}q`, { ...primary, feeQuarters })
  for (const closeTicks of manifest.closeTicks) add(`close-${closeTicks}`, { ...primary, closeTicks })
  for (const activationDelay of manifest.delays) add(`activation-${activationDelay}`, { ...primary, activationDelay })
  for (const cancelDelay of manifest.delays) add(`cancel-${cancelDelay}`, { ...primary, cancelDelay })
  manifest.combinedCorners.forEach((c, i) => add(`corner-${i}`, c))
  const raw = await rawWriter(stage), results = {}
  const collect = async (label, mode, execution, market, transform) => {
    const rows = Object.fromEntries(configs.map(c => [c.id, []]))
    for (let offset = 0; offset < manifest.sensitivityRuns; offset++) {
      const seed = manifest.splits.final.firstSeed + offset
      const tape = transform?.(generatePath(seed, mode, market, manifest.events))
      for (const c of configs) {
        const r = rust.runExecution(request(seed, mode, c.policy, execution, manifest.events, market, tape))
        await raw.put(seed, mode, c.id, label, r)
        rows[c.id].push(r)
      }
    }
    return Object.fromEntries(configs.map(c => [c.id, summary(rows[c.id])]))
  }
  for (const [label, c] of profiles) {
    results[label] = {}
    for (const mode of manifest.regimes) results[label][mode] = await collect(label, mode, c, DEFAULT_MARKET)
    console.error(`sensitivity ${label}`)
  }
  for (const [i, market] of manifest.perturbedMarkets.entries()) {
    const label = `market-${i}`; results[label] = {}
    for (const mode of manifest.regimes) results[label][mode] = await collect(label, mode, primary, market)
  }
  // Synthetic challenges use observable tapes only; none of these labels enter a policy.
  const transforms = {
    informedBuyOnly: tape => tape.map(t => ({ ...t, order: 1 })),
    abruptReversal: tape => {
      let mid = tape[0].mid
      return tape.map((t, i) => { const move = (i < 180 ? 1 : -1) * Math.abs(t.nextMid - t.mid); const tick = { ...t, mid, nextMid: mid + move, order: move >= 0 ? 1 : -1 }; mid += move; return tick })
    },
    fakeCalmThenJump: tape => { let mid = 1000; return tape.map((t, i) => { const move = i < 180 ? 0 : i % 20 === 0 ? 20 : t.nextMid - t.mid; const tick = { ...t, mid, nextMid: mid + move, tolerance: i < 180 ? t.tolerance : Math.max(t.tolerance, Math.abs(move)) }; mid += move; return tick }) },
    burstyExecutions: tape => tape.map((t, i) => ({ ...t, tolerance: i % 10 < 4 ? 100 : 0 })),
    staleObservations: tape => { let mid = 1000; return tape.map((t, i) => { const nextMid = i % 3 === 2 ? t.nextMid : mid; const tick = { ...t, mid, nextMid }; mid = nextMid; return tick }) },
  }
  for (const label of manifest.stressVariants) {
    results[label] = {}
    for (const mode of manifest.regimes) results[label][mode] = await collect(label, mode, primary, DEFAULT_MARKET, transforms[label])
    console.error(`stress ${label}`)
  }
  await raw.close()
  write(stage, { runs: manifest.sensitivityRuns, firstSeed: manifest.splits.final.firstSeed, profiles: Object.fromEntries(profiles), results,
    caveat: 'Secondary exploratory comparisons, no retuning. Bursts retain one incoming lot/event. Stale observations aggregate displayed moves; not a calibrated exchange feed/queue model. One-sided flow and jumps are synthetic challenges.' })
}

if (stage === 'connected') {
  const freeze = verifyFreeze(), configs = [baselines[0], { id: freeze.finalist, policy: freeze.policy }]
  const c = manifest.connected, results = {}, raw = await rawWriter(stage)
  for (const mode of manifest.regimes) {
    const rows = configs.map(() => []), increments = configs.map(() => []), closeCosts = configs.map(() => [])
    for (let i = 0; i < c.streams; i++) for (const [p, config] of configs.entries()) {
      const seed = manifest.splits.final.firstSeed + i
      const r = rust.runExecution({ ...request(seed, mode, config.policy, manifest.primaryExecution, c.events), detail: true })
      await raw.put(seed, mode, config.id, 'connected', r)
      let previous = 0
      increments[p].push(r.points.map(point => { const delta = point.netQuarters - previous; previous = point.netQuarters; return delta / 4 }))
      closeCosts[p].push((r.netQuarters - r.liquidatedQuarters) / 4)
      delete r.points; delete r.fills; delete r.exposure; rows[p].push(r)
    }
    const uncertainty = {}
    for (const block of [c.blockEvents, ...c.blockSensitivity]) {
      const samples = [], blocks = increments.map(streams => streams.map(stream => Array.from({ length: c.events / block }, (_, b) => stream.slice(b * block, (b + 1) * block).reduce((a, b) => a + b, 0))))
      let state = manifest.bootstrap.seed
      for (let repeat = 0; repeat < manifest.bootstrap.resamples; repeat++) {
        let total = 0
        for (let stream = 0; stream < c.streams; stream++) {
          for (let b = 0; b < c.events / block; b++) {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0
            const index = Math.floor(state / 2 ** 32 * (c.events / block))
            total += blocks[1][stream][index] - blocks[0][stream][index]
          }
          total -= closeCosts[1][stream] - closeCosts[0][stream]
        }
        samples.push(total / c.streams)
      }
      samples.sort((a, b) => a - b)
      uncertainty[block] = [samples[Math.ceil(samples.length * 0.025) - 1], samples[Math.ceil(samples.length * 0.975) - 1]]
    }
    results[mode] = { summaries: Object.fromEntries(configs.map((config, i) => [config.id, summary(rows[i])])), pairedBlockMeanImprovement95: uncertainty }
    console.error(`connected ${mode}`)
  }
  await raw.close()
  write(stage, { method: c, results, caveat: 'Carried inventory and policy, one terminal close. Paired nonoverlapping blocks of observed net increments; terminal cost applied once after resampling. Conditional on observed policy actions; not a counterfactual path replay.' })
}
