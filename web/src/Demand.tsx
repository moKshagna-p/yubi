import { useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmt, type Report } from './api'
import { Term } from './Term'

export function Demand({ demand }: { demand: NonNullable<Report['demand']> }) {
  const ff = demand.fill_probability, ce = demand.constant_elasticity
  const [markup, setMarkup] = useState(Math.round(ff.optimal_markup_bp))
  const pr = (m: number) => 1 / (1 + Math.exp(-(ff.a + ff.b * m)))
  const data = Array.from({ length: 121 }, (_, i) => {
    const m = i * 0.5
    return { m, fill: pr(m) * 100, pnl: m * pr(m) }
  })
  const best = ff.optimal_markup_bp * ff.fill_prob_at_optimum

  return (
    <div className="grid gap-10">
      <p className="max-w-3xl text-ink-soft">
        Fitted on {demand.n_rfqs.toLocaleString('en-IN')} client requests for quote. Two questions matter to a dealer:
        how likely a client is to trade at a given markup over fair value, and how much they buy once they do.
      </p>

      <section className="grid gap-8 lg:grid-cols-[1fr_20rem]">
        <div>
          <h2 className="font-display text-2xl font-semibold">Markup against fill rate</h2>
          <div className="mt-4 h-80">
            <ResponsiveContainer>
              <LineChart data={data} margin={{ top: 8, right: 8, bottom: 16, left: 0 }}>
                <CartesianGrid stroke="var(--color-rule)" vertical={false} />
                <XAxis dataKey="m" type="number" tickFormatter={v => `${v} bp`} stroke="var(--color-muted)" fontSize={12} />
                <YAxis yAxisId="f" tickFormatter={v => `${v}%`} stroke="var(--color-muted)" fontSize={12} width={48} />
                <YAxis yAxisId="p" orientation="right" stroke="var(--color-muted)" fontSize={12} width={40} />
                <Tooltip labelFormatter={v => `Markup ${v} bp`} formatter={(v, n) => [n === 'fill' ? `${Number(v).toFixed(1)}%` : `${Number(v).toFixed(2)} bp`, n === 'fill' ? 'Fill probability' : 'Expected earn per RFQ']}
                  contentStyle={{ background: 'var(--color-sheet)', border: '1px solid var(--color-rule)', borderRadius: 2 }} />
                <Line yAxisId="f" dataKey="fill" stroke="var(--color-ink)" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                <Line yAxisId="p" dataKey="pnl" stroke="var(--color-engrave)" dot={false} strokeWidth={2} isAnimationActive={false} />
                <ReferenceLine yAxisId="f" x={ff.optimal_markup_bp} stroke="var(--color-engrave)" strokeDasharray="3 3" />
                <ReferenceLine yAxisId="f" x={markup} stroke="var(--color-ink)" />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="text-sm text-muted">Dark line: probability the client trades. Green line: expected earnings per request, markup times fill probability (right axis).</p>
        </div>
        <div className="grid content-start gap-5">
          <label className="grid gap-2 text-sm">
            <span className="text-ink-soft">Try a markup: {markup} bp</span>
            <input type="range" min={0} max={60} value={markup} onChange={e => setMarkup(Number(e.target.value))} className="accent-[var(--color-ink)]" />
          </label>
          <dl className="grid gap-3">
            <div><dt className="text-xs text-muted"><Term name="Fill probability" /></dt><dd className="font-display text-3xl">{fmt(pr(markup) * 100, 1)}%</dd></div>
            <div><dt className="text-xs text-muted">Expected earn per request</dt><dd className="font-display text-3xl">{fmt(markup * pr(markup), 2)} bp</dd></div>
            <div className="border-t border-rule pt-3"><dt className="text-xs text-muted">Best markup</dt>
              <dd className="text-lg">{fmt(ff.optimal_markup_bp, 1)} bp, fills {fmt(ff.fill_prob_at_optimum * 100, 0)}%, earns {fmt(best, 2)} bp</dd></div>
            <div><dt className="text-xs text-muted">Sensitivity per bp of markup</dt><dd className="text-lg">{fmt(ff.b, 4)} <Term name="Log-odds">log-odds</Term> (±{fmt(1.96 * ff.stderr_b, 4)})</dd></div>
          </dl>
        </div>
      </section>

      <section className="max-w-3xl">
        <h2 className="font-display text-2xl font-semibold">How much clients buy</h2>
        <p className="mt-3 text-lg">
          A 1% rise in price over fair value cuts the <Term name="Demand elasticity">filled size</Term> by <strong>{fmt(-ce.epsilon, 1)}%</strong>{' '}
          <span className="text-ink-soft">(95% interval {fmt(-ce.ci95[1], 1)}% to {fmt(-ce.ci95[0], 1)}%, {ce.n} filled trades, R² {fmt(ce.r2, 2)}).</span>
        </p>
        <p className="mt-3 text-ink-soft">
          Institutional bond demand is extremely price-elastic: the bond is a near-perfect substitute for the same issuer's other lines.
          {ce.optimal_markup_pct != null && <> With this elasticity the profit-maximising markup on size alone is {fmt(ce.optimal_markup_pct * 100, 1)} bp (the Lerner rule, P/c = ε/(1+ε)).</>}
        </p>
      </section>
    </div>
  )
}
