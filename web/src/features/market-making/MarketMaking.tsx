import { useDeferredValue, useId, useMemo, useState, type ReactNode } from 'react'
import { MotionConfig, motion } from 'motion/react'
import NumberFlow from '@number-flow/react'
import { ArrowUpRight, RotateCcw, Shuffle } from 'lucide-react'
import { benchmark, initMarket, marketConfig, runReplay, type Scenario, type StrategyResult } from '../../wasm/market'
import { ReplayChart } from './ReplayChart'
import { Tip } from '../../components/Tip'
import { Slider } from '@/components/ui/slider'
import { cn } from '@/lib/utils'

await initMarket()
const {
  inventoryLimit: INVENTORY_LIMIT, scenarios: SCENARIOS, replayEvents: REPLAY_EVENTS,
  fixedSpread: FIXED_SPREAD, bestFixedSpread: BEST_FIXED_SPREAD, defaultMarket: DEFAULT_MARKET,
} = marketConfig()

const SCENARIO_LABEL: Record<Scenario, string> = { mixed: 'Mixed', quiet: 'Quiet', stress: 'Toxic' }
const SCENARIO_TIP: Record<Scenario, string> = {
  mixed: 'Calm trading with sudden volatile bursts.',
  quiet: 'Calm throughout. Few informed traders.',
  stress: 'Volatile throughout, informed traders everywhere.',
}
const BENCH_FIRST_SEED = 5000
const BENCH_RUNS = 500
const MAX_SEED = 4294967295
const DEFAULT_SEED = '42'
const BASELINES = [String(BEST_FIXED_SPREAD), String(FIXED_SPREAD)] as const
type Baseline = (typeof BASELINES)[number]
const BASELINE_LABEL = { [BEST_FIXED_SPREAD]: `${BEST_FIXED_SPREAD}-tick`, [FIXED_SPREAD]: `${FIXED_SPREAD}-tick` } as Record<Baseline, string>
const BASELINE_TIP = `${BEST_FIXED_SPREAD}-tick is the most profitable fixed width for mixed flow on tuning seeds 1000–1499. ${FIXED_SPREAD}-tick is the tightest spread.`

const fmt = (n: number, digits = 0) => n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace('-', '−')
const adverseRate = (s: StrategyResult) => (s.fills ? (s.adverse / s.fills) * 100 : 0)
const label = 'cursor-help text-left text-[13px] text-muted-foreground underline decoration-[#3a3a3a] decoration-dotted underline-offset-4 hover:text-foreground'

/** Pill toggle on native radios: arrow keys, labels and screen readers work for free. */
function Segmented<T extends string>({ name, value, options, onChange, labels, size = 'md' }: {
  name: string; value: T; options: readonly T[]; onChange: (v: T) => void; labels: Record<T, string>; size?: 'sm' | 'md'
}) {
  const id = useId()
  return (
    <div role="radiogroup" aria-label={name} className="inline-flex w-fit rounded-lg border border-border bg-black p-0.5">
      {options.map(o => (
        <label key={o} className={cn('relative cursor-pointer rounded-md text-center font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-ring',
          size === 'sm' ? 'px-3 py-1 text-xs' : 'min-w-16 px-3.5 py-1.5 text-sm', value === o ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}>
          <input type="radio" name={id} value={o} checked={value === o} onChange={() => onChange(o)} className="sr-only" />
          {value === o && <motion.span layoutId={id} className="absolute inset-0 rounded-md bg-[#1f1f1f]" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
          <span className="relative">{labels[o]}</span>
        </label>
      ))}
    </div>
  )
}

function Field({ title, tip, value, children }: { title: string; tip: string; value?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <Tip title={title} text={tip} className={label}>{title}</Tip>
        {value !== undefined && <span className="font-mono text-[13px] text-foreground tabular-nums">{value}</span>}
      </div>
      {children}
    </div>
  )
}

/** One metric: adaptive value large, fixed spread underneath, delta coloured by whether it is better. */
function Stat({ title, tip, adaptive, fixed, unit, lowerIsBetter = false, digits = 0 }: {
  title: string; tip: string; adaptive: number; fixed: number; unit?: string; lowerIsBetter?: boolean; digits?: number
}) {
  const diff = adaptive - fixed
  const better = lowerIsBetter ? diff < 0 : diff > 0
  return (
    <div className="grid content-start gap-3 p-5">
      <Tip title={title} text={tip} className={label}>{title}</Tip>
      <div className="font-mono text-[28px] leading-none font-medium tracking-tight tabular-nums">
        <NumberFlow value={adaptive} locales="en-IN" format={{ maximumFractionDigits: digits }} />
        {unit && <span className="ml-1 text-sm text-muted-foreground">{unit}</span>}
      </div>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">Fixed <span className="font-mono text-foreground/80">{fmt(fixed, digits)}</span></span>
        {Math.abs(diff) > 1e-9 && (
          <span className={cn('rounded px-1.5 py-0.5 font-mono', better ? 'bg-good/10 text-good' : 'bg-bad/10 text-bad')}>
            {diff > 0 ? '+' : '−'}{fmt(Math.abs(diff), digits)}
          </span>
        )}
      </div>
    </div>
  )
}

export function MarketMaking() {
  const [scenario, setScenario] = useState<Scenario>('mixed')
  const [seedText, setSeedText] = useState(DEFAULT_SEED)
  const [informed, setInformed] = useState(DEFAULT_MARKET.informedVolatile)
  const [maxMove, setMaxMove] = useState(DEFAULT_MARKET.maxVolatileMove)
  const [view, setView] = useState<'pnl' | 'inventory'>('pnl')
  const [seed, setSeed] = useState(Number(DEFAULT_SEED))
  const [baselineText, setBaseline] = useState<Baseline>(BASELINES[0])
  const fixed = Number(baselineText)

  const seedValid = /^\d+$/.test(seedText) && Number(seedText) <= MAX_SEED
  if (seedValid && Number(seedText) !== seed) setSeed(Number(seedText))
  const isDefault = scenario === 'mixed' && baselineText === BASELINES[0] && seedText === DEFAULT_SEED && informed === DEFAULT_MARKET.informedVolatile && maxMove === DEFAULT_MARKET.maxVolatileMove
  const reset = () => { setScenario('mixed'); setBaseline(BASELINES[0]); setSeedText(DEFAULT_SEED); setInformed(DEFAULT_MARKET.informedVolatile); setMaxMove(DEFAULT_MARKET.maxVolatileMove) }

  const market = useMemo(() => ({ ...DEFAULT_MARKET, informedVolatile: informed, maxVolatileMove: maxMove }), [informed, maxMove])
  const deferredMarket = useDeferredValue(market)
  const deferredScenario = useDeferredValue(scenario)
  const { points, adaptive, baseline } = useMemo(() => runReplay(seed, scenario, market, fixed), [seed, scenario, market, fixed])
  const deferredFixed = useDeferredValue(fixed)
  const bench = useMemo(() => benchmark(BENCH_FIRST_SEED, BENCH_RUNS, deferredScenario, deferredMarket, deferredFixed), [deferredScenario, deferredMarket, deferredFixed])

  const chartPoints = useMemo(() => points.map(p => view === 'pnl'
    ? { event: p.event, adaptive: p.adaptivePnl, baseline: p.baselinePnl }
    : { event: p.event, adaptive: p.adaptiveInventory, baseline: p.baselineInventory }), [points, view])
  const last = chartPoints.at(-1)!

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-dvh bg-background font-sans text-foreground antialiased">
        <a href="#controls" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-foreground focus:px-3 focus:py-2 focus:text-sm focus:text-background">Skip to controls</a>

        <header className="border-b border-border">
          <nav aria-label="Site" className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5 sm:px-8">
            <span className="flex items-center gap-2.5 text-sm">
              <span aria-hidden="true" className="size-4 rounded-[4px] bg-gradient-to-br from-good to-emerald-700" />
              <span className="font-medium">Yubi</span>
              <span className="text-[#3a3a3a]">/</span>
              <span className="text-muted-foreground">Market maker</span>
            </span>
            <a href="https://github.com/moKshagna-p/yubi" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground">
              Repository <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </a>
          </nav>
        </header>

        <main className="mx-auto max-w-6xl px-5 sm:px-8">
          <section aria-labelledby="title" className="grid gap-10 pt-16 pb-12 sm:pt-24 lg:grid-cols-[1fr_auto] lg:items-end">
            <div>
              <h1 id="title" className="text-[40px] leading-[1.05] font-semibold tracking-[-0.035em] text-balance sm:text-6xl">Adaptive market maker</h1>
              <p className="mt-4 max-w-md text-lg text-muted-foreground text-pretty">Earns the spread. Steps back from informed flow.</p>
            </div>
            <div className="grid gap-2">
            <dl className="grid grid-cols-3 divide-x divide-border rounded-xl border border-border">
              {[
                ['Mean ÷ σ', fmt(bench.adaptive.ratio, 1), fmt(bench.baseline.ratio, 1), 'Average P&L divided by its spread across runs: profit per unit of risk. Higher is better.'],
                ['Worst drop', fmt(bench.adaptive.maxDrawdown), fmt(bench.baseline.maxDrawdown), 'Largest fall from a previous high in any run, in ticks. Lower is better.'],
                ['Mean P&L', fmt(bench.adaptive.mean), fmt(bench.baseline.mean), 'Average profit per run, in ticks.'],
              ].map(([t, v, vs, tip]) => (
                <div key={t} className="grid gap-1.5 px-5 py-4 sm:px-6">
                  <dt><Tip title={t} text={tip} className={label}>{t}</Tip></dt>
                  <dd className="font-mono text-2xl font-medium tracking-tight tabular-nums sm:text-3xl">{v}</dd>
                  <dd className="font-mono text-xs text-muted-foreground tabular-nums">vs {vs}</dd>
                </div>
              ))}
            </dl>
            <p className="text-right text-xs text-muted-foreground max-lg:text-left">vs fixed {fixed}-tick spread · {BENCH_RUNS} unseen runs</p>
            </div>
          </section>

          <section id="controls" aria-label="Market settings" className="z-20 -mx-5 border-y border-border bg-black/80 px-5 py-5 backdrop-blur-md sm:-mx-8 sm:px-8 lg:sticky lg:top-0 lg:py-4">
            <div className="grid grid-cols-1 items-end gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-[auto_auto_1fr_1fr_auto]">
              <Field title="Order flow" tip={SCENARIO_TIP[scenario]}>
                <Segmented name="Order flow" value={scenario} options={SCENARIOS} labels={SCENARIO_LABEL} onChange={setScenario} />
              </Field>
              <Field title="Compare with" tip={BASELINE_TIP}>
                <Segmented name="Compare with" value={baselineText} options={BASELINES} labels={BASELINE_LABEL} onChange={setBaseline} />
              </Field>
              <Field title="Informed traders" tip="Share of orders in volatile bursts placed by traders who know the next move." value={`${fmt(informed * 100)}%`}>
                <Slider aria-label="Informed traders" min={0.3} max={0.95} step={0.05} value={[informed]} onValueChange={([v]) => setInformed(v)} className="h-9" />
              </Field>
              <Field title="Largest jump" tip="Biggest single price move during a volatile burst." value={`${maxMove} ticks`}>
                <Slider aria-label="Largest jump" min={4} max={16} step={1} value={[maxMove]} onValueChange={([v]) => setMaxMove(v)} className="h-9" />
              </Field>
              <Field title="Seed" tip="Picks the orders. The same seed always replays the same orders.">
                <div className="flex gap-1.5">
                  <input aria-label="Seed" inputMode="numeric" autoComplete="off" spellCheck={false} value={seedText}
                    onChange={e => setSeedText(e.target.value.trim())} aria-invalid={!seedValid}
                    className="h-9 w-28 rounded-lg border border-input bg-black px-3 font-mono text-sm tabular-nums outline-none focus-visible:border-foreground aria-invalid:border-bad" />
                  <button type="button" aria-label="Random seed" title="Random seed" onClick={() => setSeedText(String(Math.floor(Math.random() * MAX_SEED)))}
                    className="grid size-9 place-items-center rounded-lg border border-input text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"><Shuffle className="size-4" /></button>
                  <button type="button" aria-label="Reset settings" title="Reset" onClick={reset} disabled={isDefault}
                    className="grid size-9 place-items-center rounded-lg border border-input text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent"><RotateCcw className="size-4" /></button>
                </div>
              </Field>
            </div>
            {!seedValid && <p role="alert" className="mt-2 text-xs text-bad">Seed must be a whole number from 0 to {MAX_SEED}.</p>}
          </section>

          <section aria-labelledby="replay" className="mt-8 overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border px-5 py-4">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <h2 id="replay" className="text-sm font-medium">Replay <span className="ml-1 font-mono text-xs font-normal text-muted-foreground">seed {seed} · {REPLAY_EVENTS} orders</span></h2>
                <span className="flex items-center gap-4 text-xs text-muted-foreground" aria-live="polite">
                  <span className="flex items-center gap-1.5"><i aria-hidden="true" className="h-0.5 w-3.5 rounded bg-good" />Adaptive <b className="font-mono font-medium text-foreground">{fmt(last.adaptive)}</b></span>
                  <span className="flex items-center gap-1.5"><i aria-hidden="true" className="w-3.5 border-t border-dashed border-[#8f8f8f]" />Fixed <b className="font-mono font-medium text-foreground">{fmt(last.baseline)}</b></span>
                </span>
              </div>
              <Segmented name="Chart" size="sm" value={view} options={['pnl', 'inventory'] as const} labels={{ pnl: 'P&L', inventory: 'Inventory' }} onChange={setView} />
            </div>
            <div className="h-72 px-2 pt-3 sm:h-96">
              <ReplayChart points={chartPoints} limit={view === 'inventory' ? INVENTORY_LIMIT : undefined}
                label={view === 'pnl' ? `P&L in ticks by order. Adaptive ends at ${fmt(last.adaptive)}, fixed spread at ${fmt(last.baseline)}.` : `Inventory in lots by order, capped at ±${INVENTORY_LIMIT}.`} />
            </div>
            <div className="grid grid-cols-2 border-t border-border lg:grid-cols-4 lg:divide-x lg:divide-border [&>*]:border-border max-lg:[&>*:nth-child(-n+2)]:border-b max-lg:[&>*:nth-child(odd)]:border-r">
              <Stat title="P&L" unit="ticks" tip="Cash plus open inventory at the last price." adaptive={points.at(-1)!.adaptivePnl} fixed={points.at(-1)!.baselinePnl} />
              <Stat title="Max drawdown" unit="ticks" lowerIsBetter tip="Largest fall from a previous high." adaptive={adaptive.drawdown} fixed={baseline.drawdown} />
              <Stat title="Adverse fills" unit="%" lowerIsBetter tip="Fills followed by a move against us: trades with informed traders." adaptive={adverseRate(adaptive)} fixed={adverseRate(baseline)} />
              <Stat title="Peak inventory" unit={`/ ${INVENTORY_LIMIT}`} lowerIsBetter tip={`Largest position held. Both stop at ±${INVENTORY_LIMIT} lots.`} adaptive={adaptive.peak} fixed={baseline.peak} />
            </div>
          </section>

          <section aria-labelledby="bench" className="mt-6 overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
              <h2 id="bench" className="text-sm font-medium">{BENCH_RUNS} unseen runs</h2>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span>Adaptive wins</span>
                <span aria-hidden="true" className="h-1.5 w-28 overflow-hidden rounded-full bg-[#1f1f1f]"><span className="block h-full rounded-full bg-good transition-[width] duration-500" style={{ width: `${bench.winRate * 100}%` }} /></span>
                <span className="font-mono text-foreground">{fmt(bench.winRate * 100)}%</span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] text-sm whitespace-nowrap">
                <caption className="sr-only">Results across {BENCH_RUNS} unseen seeds for the current market</caption>
                <thead className="border-y border-border text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-5 py-2.5 text-left font-normal">Strategy</th>
                    <th scope="col" className="px-5 py-2.5 text-right font-normal">Mean P&amp;L</th>
                    <th scope="col" className="px-5 py-2.5 text-right font-normal"><Tip title="Mean ÷ σ" text="Average P&L divided by its spread across runs. A Sharpe-style consistency score." className={label}>Mean ÷ σ</Tip></th>
                    <th scope="col" className="px-5 py-2.5 text-right font-normal">Worst run</th>
                    <th scope="col" className="px-5 py-2.5 text-right font-normal">Worst drawdown</th>
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  {([['Adaptive', bench.adaptive, true], [`Fixed ${fixed}-tick`, bench.baseline, false]] as const).map(([name, s, main]) => (
                    <tr key={name} className={cn('border-b border-border last:border-0', !main && 'text-muted-foreground')}>
                      <th scope="row" className="px-5 py-3 text-left font-sans font-normal">
                        <span className="flex items-center gap-2">
                          {main ? <i aria-hidden="true" className="h-0.5 w-3.5 rounded bg-good" /> : <i aria-hidden="true" className="w-3.5 border-t border-dashed border-[#8f8f8f]" />}{name}
                        </span>
                      </th>
                      <td className="px-5 py-3 text-right">{fmt(s.mean, 1)}</td>
                      <td className="px-5 py-3 text-right">{fmt(s.ratio, 2)}</td>
                      <td className="px-5 py-3 text-right">{fmt(s.worst)}</td>
                      <td className="px-5 py-3 text-right">{fmt(s.maxDrawdown)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="how" className="mt-20 mb-16">
            <h2 id="how" className="text-sm font-medium text-muted-foreground">How it works</h2>
            <ol className="mt-6 grid gap-8 sm:grid-cols-3">
              {[
                ['Widen on volatility', 'Quote width is 2 ticks plus 1.5× the recent average move.'],
                ['Lean against inventory', `Quotes shift one tick per 3 lots held and stop at ±${INVENTORY_LIMIT}.`],
                ['Test on unseen data', 'Tuned on seeds 1000–1499. Every result here uses seeds 5000+.'],
              ].map(([t, d], i) => (
                <li key={t} className="grid content-start gap-2 border-t border-border pt-5">
                  <span className="font-mono text-xs text-muted-foreground">0{i + 1}</span>
                  <h3 className="font-medium">{t}</h3>
                  <p className="text-sm text-muted-foreground text-pretty">{d}</p>
                </li>
              ))}
            </ol>
          </section>
        </main>

        <footer className="border-t border-border">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-5 py-6 text-xs text-muted-foreground sm:px-8">
            <span>Seeded simulation · one-lot orders · no fees or latency</span>
            <span>Yubi Engineering Challenge · Problem 3 · Charts by <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer" className="underline-offset-4 hover:text-foreground hover:underline">TradingView</a></span>
          </div>
        </footer>
      </div>
    </MotionConfig>
  )
}
