import { useMemo, useState } from 'react'
import { CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts'
import { api, fmt, years, type BondRow, type Report } from './api'
import { ArrowDown, ArrowUp, ArrowUpDown, CircleAlert, Search, Upload } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Term, type TermName } from './Term'

const RATING_COLOR: Record<string, string> = {
  SOV: '#14304a', SDL: '#5b7fa3', AAA: '#2e6f66', 'AA+': '#6f9a5a', AA: '#a7862b', A: '#c0652f', BBB: '#a8322b',
}
const REASON: Record<string, string> = {
  unknown_id: 'Security not in the term-sheet file', invalid_value: 'Missing, zero or negative price or size', stale: 'Older than one day',
  future_timestamp: 'Timestamp after the valuation time', outlier: 'Yield far from the other quotes for this bond', crossed: 'Live bid above live ask',
  no_yield: 'No yield reproduces this price', matured: 'Bond has matured', bad_side: 'Side is not bid, ask or trade',
}

type Col = { key: keyof BondRow; label: string; dp?: number; pct?: boolean; term?: TermName }
const COLS: Col[] = [
  { key: 'id', label: 'Security' }, { key: 'rating', label: 'Rating' }, { key: 'maturity', label: 'Maturity' },
  { key: 'clean', label: 'Clean', dp: 4, term: 'Clean price' }, { key: 'ytm', label: 'Yield %', dp: 4, pct: true, term: 'Yield to maturity' },
  { key: 'ytw', label: 'Worst %', dp: 4, pct: true, term: 'Yield to worst' }, { key: 'modified', label: 'Mod. dur', dp: 3, term: 'Modified duration' },
  { key: 'convexity', label: 'Convexity', dp: 2, term: 'Convexity' }, { key: 'dv01', label: 'DV01', dp: 4, term: 'DV01' },
  { key: 'z_spread_bp', label: 'Z-spread bp', dp: 1, term: 'Z-spread' }, { key: 'n_quotes', label: 'Quotes', dp: 0 },
]
const RANK = Object.keys(RATING_COLOR)
const MARKET_NAME: Record<string, string> = { IN: 'India', US: 'United States', UK: 'United Kingdom' }
const UPLOAD_FIELDS = [
  { name: 'securities', label: 'Term sheets', required: true },
  { name: 'quotes', label: 'Quotes', required: true },
  { name: 'rfqs', label: 'RFQ history (optional)', required: false },
] as const

export function Market({ report, onReport }: { report: Report; onReport: (r: Report) => void }) {
  const [selectedMarket, setMarket] = useState('IN')
  const [sort, setSort] = useState<{ key: keyof BondRow; asc: boolean }>({ key: 'maturity', asc: true })
  const [uploadErr, setUploadErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [query, setQuery] = useState('')
  const [rating, setRating] = useState('')

  const { markets, market, bonds } = useMemo(() => {
    const markets = [...new Set(report.bonds.map(b => b.market))].sort()
    const market = markets.includes(selectedMarket) ? selectedMarket : markets[0]
    return { markets, market, bonds: report.bonds.filter(b => b.market === market) }
  }, [report.bonds, selectedMarket])
  const ratings = [...new Set(bonds.map(b => b.rating))].sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b))
  const sorted = useMemo(() => {
    const q = query.trim().toLowerCase()
    const rows = bonds.filter(b => (!rating || b.rating === rating) && (!q || `${b.id} ${b.issuer} ${b.sector}`.toLowerCase().includes(q)))
    return rows.sort((a, b) => {
      const key = (r: BondRow) => (sort.key === 'rating' ? RANK.indexOf(r.rating) : r[sort.key]) // credit order, not alphabetical
      const x = key(a), y = key(b)
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1 // blanks last either way
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.asc ? 1 : -1)
    })
  }, [bonds, sort, query, rating])
  const curve = report.curves[market]
  const byRating = useMemo(() => {
    const g: Record<string, { t: number; y: number; id: string }[]> = {}
    for (const b of bonds) (g[b.rating] ??= []).push({ t: years(b.settlement, b.maturity), y: b.ytm * 100, id: b.id })
    return g
  }, [bonds])

  async function upload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true); setUploadErr(null)
    try { onReport(await api.upload(new FormData(e.currentTarget))) } catch (x) { setUploadErr((x as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="grid min-w-0 gap-5 sm:gap-6">
      <Card className="desk-card">
        <CardContent>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4 sm:gap-5">
            <div><dt className="text-xs text-muted-foreground">Securities</dt><dd className="mt-1 font-heading text-2xl font-semibold">{report.n_securities.toLocaleString('en-IN')}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Validated quotes</dt><dd className="mt-1 font-heading text-2xl font-semibold">{report.quotes.accepted.toLocaleString('en-IN')} <span className="text-sm font-normal text-muted-foreground">of {report.quotes.total.toLocaleString('en-IN')}</span></dd></div>
            <div><dt className="text-xs text-muted-foreground">Rejected quotes</dt><dd className="mt-1 font-heading text-2xl font-semibold">{report.quotes.rejected.length.toLocaleString('en-IN')}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Valuation time</dt><dd className="mt-1 text-sm font-medium">{report.as_of.replace('T', ' ')}</dd></div>
          </dl>
        </CardContent>
      </Card>

      {market ? (
        <Tabs value={market} onValueChange={m => { setMarket(m); setRating('') }} className="min-w-0 gap-4">
          <TabsList aria-label="Market" className="h-auto max-w-full flex-wrap justify-start">
            {markets.map(m => <TabsTrigger key={m} value={m} className="min-h-8 px-3">{MARKET_NAME[m] ?? m}</TabsTrigger>)}
          </TabsList>
          <TabsContent key={market} value={market} className="grid min-w-0 gap-5 sm:gap-6">
            <Card className="desk-card">
              <CardHeader>
                <h2 className="font-heading text-xl font-semibold tracking-tight">Yield curve</h2>
                <p className="text-sm text-muted-foreground">
                  {curve ? <><Term name="Nelson-Siegel" /> fit to {curve.n_bonds} sovereign bonds, {fmt(curve.rmse_bp, 2)} bp <Term name="RMSE" /></> : 'At least four sovereign bonds are required to fit a curve and calculate spreads.'}
                </p>
              </CardHeader>
              <CardContent className="h-72 min-w-0 sm:h-80">
                <ResponsiveContainer>
                  <ComposedChart margin={{ top: 8, right: 16, bottom: 16, left: 0 }}>
                    <CartesianGrid stroke="var(--color-rule)" vertical={false} />
                    <XAxis type="number" dataKey="t" domain={[0, 'dataMax']} tickFormatter={v => `${v}y`} stroke="var(--color-muted-foreground)" fontSize={12} allowDuplicatedCategory={false} />
                    <YAxis type="number" domain={['auto', 'auto']} tickFormatter={v => `${v.toFixed(1)}%`} stroke="var(--color-muted-foreground)" fontSize={12} width={52} />
                    <Tooltip content={({ active, payload }) => {
                      const p = payload?.[0]?.payload as { t: number; y: number; id?: string } | undefined
                      return active && p ? (
                        <div className="rounded-lg border bg-card px-3 py-2 text-xs shadow-sm">
                          <div className="font-semibold">{p.id ?? 'Fitted par curve'}</div>
                          <div>{fmt(p.t, 2)} years, {fmt(p.y, 3)}%</div>
                        </div>) : null
                    }} />
              <Legend formatter={label => <span className="text-ink-soft">{label}</span>} wrapperStyle={{ fontSize: 12 }} />
                    {curve && <Line data={curve.points.map(p => ({ t: p.t, y: p.par * 100 }))} dataKey="y" name="Fitted par curve" stroke="var(--color-ink)" dot={false} strokeWidth={2.25} isAnimationActive={false} />}
                    {Object.entries(byRating).sort(([a], [b]) => RANK.indexOf(a) - RANK.indexOf(b)).map(([r, pts]) => (
                      <Scatter key={r} data={pts} dataKey="y" name={r} fill={RATING_COLOR[r] ?? '#666'} isAnimationActive={false} />
                    ))}
                  </ComposedChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="desk-card min-w-0 pb-0">
              <CardHeader className="gap-3">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-heading text-xl font-semibold tracking-tight">Securities</h2>
                  <Badge variant="secondary" aria-live="polite">{sorted.length} of {bonds.length} shown</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-68">
                    <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input type="search" aria-label="Filter by security, issuer or sector" placeholder="Search by security, issuer or sector" value={query}
                      onChange={e => setQuery(e.target.value)} className="desk-control pl-9" />
                  </div>
                  <NativeSelect aria-label="Rating" value={rating} onChange={e => setRating(e.target.value)} className="desk-control">
                    <NativeSelectOption value="">All ratings</NativeSelectOption>{ratings.map(r => <NativeSelectOption key={r}>{r}</NativeSelectOption>)}
                  </NativeSelect>
                </div>
              </CardHeader>
              <div className="desk-table [&>[data-slot=table-container]]:max-h-[36rem]">
                <Table aria-label="Securities in the selected market" className="min-w-[63rem]">
                  <TableHeader className="sticky top-0 z-10 bg-muted shadow-[0_1px_0_var(--border)]">
                    <TableRow>
                      {COLS.map(c => {
                        const on = sort.key === c.key
                        const Icon = on ? (sort.asc ? ArrowUp : ArrowDown) : ArrowUpDown
                        return (
                          <TableHead key={c.key} scope="col" className={c.dp !== undefined ? 'text-right' : ''}
                            aria-sort={on ? (sort.asc ? 'ascending' : 'descending') : undefined}>
                            {c.term && <Term name={c.term}>{c.label}</Term>}
                            <button type="button" aria-label={c.term ? `Sort by ${c.label}` : undefined}
                              onClick={() => setSort(s => ({ key: c.key, asc: s.key === c.key ? !s.asc : true }))}
                              className={`inline-flex min-h-7 items-center gap-1 rounded px-1 hover:bg-secondary ${on ? 'text-foreground' : ''}`}>
                              {!c.term && c.label}<Icon aria-hidden="true" className="size-3" />
                            </button>
                          </TableHead>
                        )
                      })}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sorted.map(b => (
                      <TableRow key={b.id}>
                        {COLS.map(c => {
                          const v = b[c.key]
                          if (c.key === 'id') return (
                            <TableCell key={c.key}>
                              <div className="font-semibold">{b.id}</div>
                              <div className="mt-0.5 text-xs text-muted-foreground">{b.issuer}{b.callable ? ', callable' : ''}{b.amortizing ? ', amortizing' : ''}{b.ex_coupon ? ', ex-coupon' : ''}</div>
                            </TableCell>
                          )
                          if (c.key === 'rating') return (
                            <TableCell key={c.key}><Badge variant="outline"><span aria-hidden="true" className="size-1.5 rounded-full" style={{ background: RATING_COLOR[b.rating] }} />{b.rating}</Badge></TableCell>
                          )
                          return <TableCell key={c.key} className={c.dp !== undefined ? 'text-right' : ''}>{typeof v === 'number' ? fmt(c.pct ? v * 100 : v, c.dp) : v == null ? '–' : String(v)}</TableCell>
                        })}
                      </TableRow>
                    ))}
                    {sorted.length === 0 && <TableRow><TableCell colSpan={COLS.length} className="h-20 text-center text-muted-foreground">No securities match these filters.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </div>
            </Card>
          </TabsContent>
        </Tabs>
      ) : (
        <Card className="desk-card"><CardContent className="text-muted-foreground">The book has no valued securities.</CardContent></Card>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-2 lg:gap-6">
        <Card className="desk-card">
          <CardHeader>
            <h2 className="font-heading text-xl font-semibold tracking-tight">Rejected quotes</h2>
          </CardHeader>
          <CardContent>
            {report.quotes.rejected.length === 0 ? <p className="text-muted-foreground">Every quote passed validation.</p> : (
              <ul className="grid max-h-72 gap-3 overflow-auto">
                {report.quotes.rejected.map((q, i) => (
                  <li key={i} className="border-l-2 border-seal/35 pl-3">
                    <span className="font-medium">{q.id}</span> <span className="text-muted-foreground">{q.side} at {q.clean ?? 'blank'}</span>
                    <p className="text-xs text-seal">{REASON[q.reason] ?? q.reason}</p>
                  </li>
                ))}
              </ul>
            )}
            {report.security_errors.length > 0 && (
              <ul className="mt-4 grid gap-1 text-xs text-seal">{report.security_errors.map(e => <li key={e.line}>Term sheet line {e.line} ({e.id}): {e.reason}</li>)}</ul>
            )}
          </CardContent>
        </Card>
        <Card className="desk-card">
          <CardHeader>
            <h2 className="font-heading text-xl font-semibold tracking-tight">Value your own book</h2>
            <p className="text-sm text-muted-foreground">Upload CSVs in the same format as the files in <code>data/sample</code>.</p>
          </CardHeader>
          <CardContent>
            <form onSubmit={upload} className="grid gap-4" aria-label="Value your own book">
              {UPLOAD_FIELDS.map(({ name, label, required }) => (
                <div key={name} className="grid gap-2">
                  <Label htmlFor={`book-${name}`}>{label}</Label>
                  <Input id={`book-${name}`} type="file" name={name} accept=".csv" required={required} className="desk-control file:mr-3" />
                </div>
              ))}
              {uploadErr && <Alert variant="destructive"><CircleAlert /><AlertDescription>{uploadErr}</AlertDescription></Alert>}
              <Button type="submit" disabled={busy} className="w-fit"><Upload aria-hidden="true" className="size-4" />{busy ? 'Valuing…' : 'Value book'}</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
