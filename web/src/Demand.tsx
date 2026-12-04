import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Slider } from '@/components/ui/slider'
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
    <div className="grid gap-5 sm:gap-6">
      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-6">
        <Card className="desk-card min-w-0">
          <CardHeader className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-heading text-xl font-semibold tracking-tight">Markup and fill rate</h2>
              <Badge variant="secondary">{demand.n_rfqs.toLocaleString('en-IN')} RFQs</Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="h-64 sm:h-80" aria-label="Fill probability and expected earnings by markup" role="group">
            <ResponsiveContainer>
              <LineChart data={data} margin={{ top: 8, right: 8, bottom: 16, left: 0 }}>
                <CartesianGrid stroke="var(--color-rule)" vertical={false} />
                <XAxis dataKey="m" type="number" tickFormatter={v => `${v} bp`} stroke="var(--color-muted-foreground)" fontSize={12} />
                <YAxis yAxisId="f" tickFormatter={v => `${v}%`} stroke="var(--color-muted-foreground)" fontSize={12} width={48} />
                <YAxis yAxisId="p" orientation="right" stroke="var(--color-muted-foreground)" fontSize={12} width={40} />
                <Tooltip labelFormatter={v => `Markup ${v} bp`} formatter={(v, n) => [n === 'fill' ? `${Number(v).toFixed(1)}%` : `${Number(v).toFixed(2)} bp`, n === 'fill' ? 'Fill probability' : 'Expected earnings per RFQ']}
                  contentStyle={{ background: 'var(--color-sheet)', border: '1px solid var(--color-rule)', borderRadius: 8 }} />
                <Line yAxisId="f" dataKey="fill" stroke="var(--color-ink)" dot={false} strokeWidth={2} isAnimationActive={false} />
                <Line yAxisId="p" dataKey="pnl" stroke="var(--color-engrave)" dot={false} strokeWidth={2.5} isAnimationActive={false} />
                <ReferenceLine yAxisId="f" x={ff.optimal_markup_bp} stroke="var(--color-engrave)" strokeDasharray="3 3" />
                <ReferenceLine yAxisId="f" x={markup} stroke="var(--color-ink)" />
              </LineChart>
            </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-4 bg-ink" /> Fill probability</span>
              <span className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-4 bg-engrave" /> Expected earnings per RFQ (right axis)</span>
            </div>
          </CardContent>
        </Card>
        <Card className="desk-card">
          <CardHeader>
            <h2 className="font-heading text-xl font-semibold tracking-tight">Markup scenario</h2>
          </CardHeader>
          <CardContent className="grid gap-5">
            <div className="rounded-lg border bg-background p-3">
              <div className="mb-2 flex items-center justify-between gap-3">
                <span id="markup-label" className="font-medium">Markup</span>
                <Badge className="bg-accent text-engrave">{markup} bp</Badge>
              </div>
              <Slider aria-labelledby="markup-label" aria-valuetext={`${markup} basis points`} min={0} max={60} value={[markup]} onValueChange={([value]) => setMarkup(value)} className="h-6" />
              <div aria-hidden="true" className="flex justify-between text-xs text-muted-foreground"><span>0 bp</span><span>60 bp</span></div>
            </div>
            <dl className="grid gap-4">
              <div><dt className="text-xs text-muted-foreground"><Term name="Fill probability" /></dt><dd className="font-heading text-3xl font-semibold">{fmt(pr(markup) * 100, 1)}%</dd></div>
              <div><dt className="text-xs text-muted-foreground">Expected earnings per RFQ</dt><dd className="font-heading text-3xl font-semibold text-engrave">{fmt(markup * pr(markup), 2)} bp</dd></div>
              <div className="border-t pt-4">
                <dt className="text-xs text-muted-foreground">Best markup</dt>
                <dd className="mt-1 font-semibold">{fmt(ff.optimal_markup_bp, 1)} bp</dd>
                <dd className="text-xs text-muted-foreground">Fills {fmt(ff.fill_prob_at_optimum * 100, 0)}%, earns {fmt(best, 2)} bp</dd>
              </div>
              <div><dt className="text-xs text-muted-foreground">Sensitivity per bp of markup</dt><dd className="mt-1">{fmt(ff.b, 4)} <Term name="Log-odds">log-odds</Term> (±{fmt(1.96 * ff.stderr_b, 4)})</dd></div>
            </dl>
          </CardContent>
        </Card>
      </div>

      <Card className="desk-card">
        <CardHeader><h2 className="font-heading text-xl font-semibold tracking-tight">Trade size sensitivity</h2></CardHeader>
        <CardContent className="grid gap-3">
          <p className="max-w-3xl">
            The estimated <Term name="Demand elasticity">price elasticity of filled size</Term> is <strong className="text-engrave">{fmt(ce.epsilon, 1)}</strong>.
          </p>
          <p className="max-w-3xl text-muted-foreground">
            95% interval {fmt(ce.ci95[0], 1)} to {fmt(ce.ci95[1], 1)}, {ce.n} filled trades, R² {fmt(ce.r2, 2)}.
            {ce.optimal_markup_pct != null && <> The profit-maximising markup on size alone is {fmt(ce.optimal_markup_pct * 100, 1)} bp (Lerner rule, P/c = ε/(1+ε)).</>}
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
