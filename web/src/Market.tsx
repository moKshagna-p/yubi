import { useMemo, useState } from 'react'
import { CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts'
import { api, fmt, years, type BondRow, type Report } from './api'
import { panelProps, Tabs } from './Tabs'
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
const control = 'h-8 rounded-sm border border-rule bg-sheet px-2.5 text-sm outline-none focus:border-engrave'

export function Market({ report, onReport }: { report: Report; onReport: (r: Report) => void }) {
  const markets = [...new Set(report.bonds.map(b => b.market))].sort()
  const [mk, setMk] = useState(markets.includes('IN') ? 'IN' : markets[0])
  const [sort, setSort] = useState<{ key: keyof BondRow; asc: boolean }>({ key: 'maturity', asc: true })
  const [uploadErr, setUploadErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [query, setQuery] = useState('')
  const [rating, setRating] = useState('')

  const bonds = useMemo(() => report.bonds.filter(b => b.market === mk), [report, mk])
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
  const curve = report.curves[mk]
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
    <div className="grid gap-10">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <p className="max-w-2xl text-ink-soft">
          {report.quotes.accepted} of {report.quotes.total} quotes passed validation across {report.n_securities} securities, valued at {report.as_of.replace('T', ' ')}.
          Each bond is priced at the median of its clean quotes; sovereign bonds fit the curve and everything else is measured as a spread over it.
        </p>
        <Tabs prefix="mkt" label="Market" tabs={markets.map(m => ({ id: m, label: MARKET_NAME[m] ?? m }))} value={mk}
          onChange={m => { setMk(m); setRating('') }} className="flex gap-1"
          tabClass={on => `h-8 rounded-sm px-3 text-sm ${on ? 'bg-ink text-sheet' : 'border border-rule hover:bg-rule/50'}`} />
      </div>

      <div role="tabpanel" {...panelProps('mkt', mk)} className="grid gap-10">
      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-2xl font-semibold">Yield curve</h2>
          <p className="text-sm text-muted">
            {curve ? <><Term name="Nelson-Siegel" /> fit to {curve.n_bonds} sovereign bonds, {fmt(curve.rmse_bp, 2)} bp <Term name="RMSE" /></> : 'Fewer than four sovereign bonds: no curve fitted, spreads unavailable'}
          </p>
        </div>
        <div className="mt-4 h-80">
          <ResponsiveContainer>
            <ComposedChart margin={{ top: 8, right: 16, bottom: 16, left: 0 }}>
              <CartesianGrid stroke="var(--color-rule)" vertical={false} />
              <XAxis type="number" dataKey="t" domain={[0, 'dataMax']} tickFormatter={v => `${v}y`} stroke="var(--color-muted)" fontSize={12} allowDuplicatedCategory={false} />
              <YAxis type="number" domain={['auto', 'auto']} tickFormatter={v => `${v.toFixed(1)}%`} stroke="var(--color-muted)" fontSize={12} width={52} />
              <Tooltip content={({ active, payload }) => {
                const p = payload?.[0]?.payload as { t: number; y: number; id?: string } | undefined
                return active && p ? (
                  <div className="rounded-sm border border-rule bg-sheet px-2.5 py-1.5 text-xs shadow-sm">
                    <div className="font-semibold">{p.id ?? 'Fitted par curve'}</div>
                    <div>{fmt(p.t, 2)} years, {fmt(p.y, 3)}%</div>
                  </div>) : null
              }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {curve && <Line data={curve.points.map(p => ({ t: p.t, y: p.par * 100 }))} dataKey="y" name="Fitted par curve" stroke="var(--color-ink)" dot={false} strokeWidth={1.5} isAnimationActive={false} />}
              {Object.entries(byRating).sort(([a], [b]) => RANK.indexOf(a) - RANK.indexOf(b)).map(([r, pts]) => (
                <Scatter key={r} data={pts} dataKey="y" name={r} fill={RATING_COLOR[r] ?? '#666'} isAnimationActive={false} />
              ))}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="font-display text-2xl font-semibold">Securities</h2>
          <div className="flex flex-wrap items-center gap-2">
            <input type="search" aria-label="Filter by security, issuer or sector" placeholder="Filter by name or sector" value={query}
              onChange={e => setQuery(e.target.value)} className={`${control} w-56`} />
            <select aria-label="Rating" value={rating} onChange={e => setRating(e.target.value)} className={control}>
              <option value="">All ratings</option>{ratings.map(r => <option key={r}>{r}</option>)}
            </select>
            <span className="text-sm text-muted" aria-live="polite">{sorted.length} of {bonds.length}</span>
          </div>
        </div>
        <div className="mt-3 max-h-[36rem] overflow-auto">
          <table className="w-full min-w-[60rem] text-sm">
            <thead className="sticky top-0 z-10 bg-paper text-left text-xs text-muted shadow-[0_1px_0_var(--color-rule)]">
              <tr>
                {COLS.map(c => {
                  const on = sort.key === c.key
                  return (
                    <th key={c.key} scope="col" className={`py-2 font-normal whitespace-nowrap ${c.dp !== undefined ? 'text-right' : ''}`} aria-sort={on ? (sort.asc ? 'ascending' : 'descending') : 'none'}>
                      {c.term && <Term name={c.term}>{c.label}</Term>}
                      <button type="button" aria-label={c.term ? `Sort by ${c.label}` : undefined} onClick={() => setSort(s => ({ key: c.key, asc: s.key === c.key ? !s.asc : true }))}
                        className={`ml-0.5 hover:text-ink ${on ? 'text-ink' : ''}`}>
                        {!c.term && c.label}<span aria-hidden className={on ? '' : 'opacity-40'}>{on ? (sort.asc ? ' ▲' : ' ▼') : ' ↕'}</span>
                      </button>
                    </th>)
                })}
              </tr>
            </thead>
            <tbody>
              {sorted.map(b => (
                <tr key={b.id} className="border-t border-rule/70 hover:bg-sheet">
                  {COLS.map(c => {
                    const v = b[c.key]
                    if (c.key === 'id') return (
                      <td key={c.key} className="py-1.5">
                        <div>{b.id}</div>
                        <div className="text-xs text-muted">{b.issuer}{b.callable ? ', callable' : ''}{b.amortizing ? ', amortizing' : ''}{b.ex_coupon ? ', ex-coupon' : ''}</div>
                      </td>)
                    if (c.key === 'rating') return <td key={c.key}><span className="inline-block size-2 rounded-full mr-1.5" style={{ background: RATING_COLOR[b.rating] }} />{b.rating}</td>
                    return <td key={c.key} className={c.dp !== undefined ? 'text-right' : ''}>{typeof v === 'number' ? fmt(c.pct ? v * 100 : v, c.dp) : v == null ? '–' : String(v)}</td>
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {sorted.length === 0 && <p className="py-6 text-center text-sm text-ink-soft">No securities match this filter.</p>}
        </div>
      </section>
      </div>

      <div className="grid gap-10 lg:grid-cols-2">
        <section>
          <h2 className="font-display text-2xl font-semibold">Rejected quotes</h2>
          {report.quotes.rejected.length === 0 ? <p className="mt-2 text-ink-soft">Every quote passed validation.</p> : (
            <ul className="mt-3 grid gap-2 text-sm">
              {report.quotes.rejected.map((q, i) => (
                <li key={i} className="border-l-2 border-seal pl-3">
                  <div><span className="font-medium">{q.id}</span> <span className="text-muted">{q.side} at {q.clean ?? 'blank'}</span></div>
                  <div className="text-seal">{REASON[q.reason] ?? q.reason}</div>
                </li>
              ))}
            </ul>
          )}
          {report.security_errors.length > 0 && (
            <ul className="mt-4 grid gap-1 text-sm text-seal">{report.security_errors.map(e => <li key={e.line}>Term sheet line {e.line} ({e.id}): {e.reason}</li>)}</ul>
          )}
        </section>
        <section>
          <h2 className="font-display text-2xl font-semibold">Value your own book</h2>
          <p className="mt-2 text-sm text-ink-soft">Upload CSVs in the same layout as <code>data/sample</code>. The whole pipeline reruns on your data.</p>
          <form onSubmit={upload} className="mt-4 grid gap-3 text-sm">
            {[['securities', 'Term sheets', true], ['quotes', 'Quotes', true], ['rfqs', 'RFQ history (optional)', false]].map(([n, l, req]) => (
              <label key={n as string} className="grid gap-1"><span className="text-ink-soft">{l}</span>
                <input type="file" name={n as string} accept=".csv" required={req as boolean} className="text-sm file:mr-3 file:h-8 file:rounded-sm file:border file:border-rule file:bg-sheet file:px-3" />
              </label>
            ))}
            <button disabled={busy} className="mt-1 h-9 w-fit rounded-sm bg-ink px-4 text-sheet disabled:opacity-50">{busy ? 'Valuing…' : 'Value book'}</button>
            {uploadErr && <p role="alert" className="text-seal">{uploadErr}</p>}
          </form>
        </section>
      </div>
    </div>
  )
}
