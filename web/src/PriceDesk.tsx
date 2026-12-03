import { useEffect, useMemo, useState } from 'react'
import { api, fmt, type PriceResult, type TermSheet } from './api'
import { Engraved } from './Engraved'
import { Term, type TermName } from './Term'

type Example = TermSheet & { label: string; yield_pct: number }

const EXAMPLES: Record<string, Example> = {
  IN_GSEC: { label: '7.18% Government of India 2034', preset: 'IN_GSEC', issue: '2024-06-15', maturity: '2034-06-15', coupon_pct: 7.18, yield_pct: 6.62 },
  IN_SDL: { label: '7.32% Maharashtra SDL 2036', preset: 'IN_SDL', issue: '2026-01-21', maturity: '2036-01-21', coupon_pct: 7.32, yield_pct: 7.05 },
  IN_CORP: {
    label: '8.45% NBFC NCD 2029, odd first coupon, staggered redemption, issuer call', preset: 'IN_CORP', issue: '2024-09-20', maturity: '2029-03-31',
    first_coupon: '2025-03-31', coupon_pct: 8.45, yield_pct: 8.1, amortization: [['2027-03-31', 30], ['2028-03-31', 30]], calls: [['2027-03-31', 100.5]],
  },
  US_TSY: { label: '4.25% US Treasury Nov 2035', preset: 'US_TSY', issue: '2025-11-15', maturity: '2035-11-15', coupon_pct: 4.25, yield_pct: 4.31 },
  US_CORP: { label: '5.60% US corporate Feb 2033, end-of-month coupons', preset: 'US_CORP', issue: '2023-02-28', maturity: '2033-02-28', coupon_pct: 5.6, yield_pct: 5.2 },
  UK_GILT: { label: '4.50% Gilt Mar 2035, 7-day ex-dividend', preset: 'UK_GILT', issue: '2024-03-07', maturity: '2035-03-07', coupon_pct: 4.5, yield_pct: 4.6 },
  EUROBOND: { label: '3.875% Eurobond May 2031', preset: 'EUROBOND', issue: '2024-05-20', maturity: '2031-05-20', coupon_pct: 3.875, yield_pct: 3.4 },
}
const DAY_COUNTS = ['ACT/360', 'ACT/365F', 'ACT/ACT ISDA', 'ACT/ACT ICMA', '30/360 US', '30/360 BB', '30E/360']
const today = new Date().toISOString().slice(0, 10)

const pairs = (s: string): [string, number][] =>
  s.split(';').map(x => x.trim()).filter(Boolean).map(x => { const [d, v] = x.split(':'); return [d.trim(), Number(v)] })
const unpairs = (p?: [string, number][]) => (p ?? []).map(([d, v]) => `${d}:${v}`).join('; ')

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="text-ink-soft">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  )
}
const input = 'h-9 w-full min-w-0 rounded-sm border border-rule bg-sheet px-2.5 outline-none focus:border-engrave'

export function PriceDesk() {
  const [ts, setTs] = useState<TermSheet>(EXAMPLES.IN_GSEC)
  const [amort, setAmort] = useState(''), [calls, setCalls] = useState('')
  const [trade, setTrade] = useState(today)
  const [mode, setMode] = useState<'yield' | 'price'>('yield')
  const [value, setValue] = useState('6.62')
  const [face, setFace] = useState('10000000')
  const [res, setRes] = useState<PriceResult | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const loadExample = (preset: string) => {
    const e = EXAMPLES[preset]
    setTs({ preset: e.preset, issue: e.issue, maturity: e.maturity, coupon_pct: e.coupon_pct, first_coupon: e.first_coupon ?? null })
    setAmort(unpairs(e.amortization)); setCalls(unpairs(e.calls)); setMode('yield'); setValue(String(e.yield_pct))
  }

  const body = useMemo(() => ({
    bond: { ...ts, amortization: pairs(amort), calls: pairs(calls) },
    trade_date: trade,
    face_value: face || '1',
    ...(mode === 'yield' ? { yield_pct: Number(value) } : { clean: Number(value) }),
  }), [ts, amort, calls, trade, mode, value, face])

  useEffect(() => {
    const t = setTimeout(() => {
      api.price(body).then(r => { setRes(r); setErr(null) }).catch(e => setErr(e.message))
    }, 250)
    return () => clearTimeout(t)
  }, [body])

  const set = <K extends keyof TermSheet>(k: K, v: TermSheet[K]) => setTs(s => ({ ...s, [k]: v }))
  const ccy = ts.preset.startsWith('IN') ? 'INR' : ts.preset === 'UK_GILT' ? 'GBP' : ts.preset === 'EUROBOND' ? 'EUR' : 'USD'
  const money = (s: string) => Number(s).toLocaleString(ccy === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: ccy })
  const maxPv = Math.max(...(res?.cashflows.map(c => c.pv) ?? [1]))
  const stub = res?.schedule[0] && !res.schedule[0].regular

  return (
    <div className="grid gap-10 lg:grid-cols-[22rem_1fr]">
      <form className="grid content-start gap-4" onSubmit={e => e.preventDefault()} aria-label="Term sheet">
        <h2 className="font-display text-xl font-semibold">Term sheet</h2>
        <Field label="Market convention">
          <select className={input} value={ts.preset} onChange={e => loadExample(e.target.value)}>
            {Object.entries(EXAMPLES).map(([k, e]) => <option key={k} value={k}>{k.replace('_', ' ')}: {e.label.split(',')[0]}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Issue date"><input className={input} type="date" value={ts.issue} onChange={e => set('issue', e.target.value)} /></Field>
          <Field label="Maturity"><input className={input} type="date" value={ts.maturity} onChange={e => set('maturity', e.target.value)} /></Field>
          <Field label="Coupon %"><input className={input} type="number" step="0.0001" value={ts.coupon_pct} onChange={e => set('coupon_pct', Number(e.target.value))} /></Field>
          <Field label="First coupon" hint="Only for odd first periods">
            <input className={input} type="date" value={ts.first_coupon ?? ''} onChange={e => set('first_coupon', e.target.value || null)} />
          </Field>
          <Field label="Frequency">
            <select className={input} value={ts.freq ?? ''} onChange={e => set('freq', e.target.value ? Number(e.target.value) : null)}>
              <option value="">Convention default</option><option value="1">Annual</option><option value="2">Semi-annual</option><option value="4">Quarterly</option><option value="12">Monthly</option>
            </select>
          </Field>
          <Field label="Day count">
            <select className={input} value={ts.day_count ?? ''} onChange={e => set('day_count', e.target.value || null)}>
              <option value="">Convention default</option>{DAY_COUNTS.map(d => <option key={d}>{d}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Staggered redemption" hint="date:principal per 100, separated by ;"><input className={input} value={amort} onChange={e => setAmort(e.target.value)} placeholder="2027-03-31:30; 2028-03-31:30" /></Field>
        <Field label="Issuer calls" hint="date:call price, separated by ;"><input className={input} value={calls} onChange={e => setCalls(e.target.value)} placeholder="2027-03-31:100.5" /></Field>

        <h2 className="mt-4 font-display text-xl font-semibold">Trade</h2>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Trade date"><input className={input} type="date" value={trade} onChange={e => setTrade(e.target.value)} /></Field>
          <Field label="Face value"><input className={input} type="number" min="1" value={face} onChange={e => setFace(e.target.value)} /></Field>
        </div>
        <div role="radiogroup" aria-label="Price from" className="grid grid-cols-2 rounded-sm border border-rule p-0.5 text-sm">
          {(['yield', 'price'] as const).map(m => (
            <button key={m} type="button" role="radio" aria-checked={mode === m}
              onClick={() => { if (res && m !== mode) setValue(m === 'yield' ? res.yield_pct.toFixed(4) : res.clean.toFixed(4)); setMode(m) }}
              className={`h-8 rounded-[2px] ${mode === m ? 'bg-ink text-sheet' : 'text-ink-soft hover:bg-rule/50'}`}>
              {m === 'yield' ? 'Price from yield' : 'Yield from price'}
            </button>
          ))}
        </div>
        <Field label={mode === 'yield' ? 'Yield %' : 'Clean price per 100'}>
          <input className={`${input} text-lg`} type="number" step="0.0001" value={value} onChange={e => setValue(e.target.value)} />
        </Field>
      </form>

      <section aria-live="polite" className="min-w-0">
        {err && <p role="alert" className="mb-4 border-l-2 border-seal bg-seal/5 px-3 py-2 text-sm text-seal">{err}</p>}
        {res && (
          <div className={err ? 'opacity-40' : ''}>
            <div className="flex flex-wrap items-end gap-x-12 gap-y-4">
              <div>
                <div className="text-sm text-ink-soft"><Term name="Clean price" /></div>
                <div className="font-display text-6xl font-semibold leading-none tracking-tight sm:text-7xl">{fmt(res.clean)}</div>
              </div>
              <div>
                <div className="text-sm text-ink-soft"><Term name="Yield to maturity" /></div>
                <div className="font-display text-4xl font-medium leading-none">{fmt(res.yield_pct)}%</div>
              </div>
              {Object.keys(res.yield_to_call).length > 0 && (
                <div>
                  <div className="text-sm text-ink-soft"><Term name="Yield to worst" /></div>
                  <div className="font-display text-4xl font-medium leading-none text-engrave">{fmt(res.ytw_pct)}%</div>
                </div>
              )}
            </div>
            <p className="mt-3 text-sm text-ink-soft">
              Settles {new Date(res.settlement).toDateString().slice(4)}.
              {res.ex_coupon && <span className="text-seal"> Trading <Term name="Ex-coupon">ex-coupon</Term>: the next coupon stays with the seller.</span>}
              {stub && <span> First period is an <Term name="Odd period">odd coupon</Term> from {res.schedule[0].start} to {res.schedule[0].end}.</span>}
            </p>

            <div className="mt-6"><Engraved points={res.price_yield} current={{ yield_pct: res.yield_pct, clean: res.clean }} /></div>

            <dl className="mt-6 grid grid-cols-2 gap-x-8 gap-y-4 border-t border-rule pt-5 sm:grid-cols-4">
              {([
                ['Accrued interest', fmt(res.accrued, 6)], ['Dirty price', fmt(res.dirty, 6)],
                ['Modified duration', `${fmt(res.modified, 4)} y`], ['Macaulay duration', `${fmt(res.macaulay, 4)} y`],
                ['Convexity', fmt(res.convexity, 3)], ['DV01', fmt(res.dv01, 6), 'DV01 per 100'],
                ['Price elasticity to yield', fmt(res.yield_elasticity, 4)],
                ...Object.entries(res.yield_to_call).map(([d, y]) => ['Yield to call', `${fmt(y)}%`, `Yield to call ${d}`]),
              ] as [TermName, string, string?][]).map(([k, v, label]) => (
                <div key={label ?? k}><dt className="text-xs text-muted"><Term name={k}>{label ?? k}</Term></dt><dd className="mt-0.5 text-lg">{v}</dd></div>
              ))}
            </dl>

            <div className="mt-8 grid gap-10 xl:grid-cols-[1fr_18rem]">
              <div>
                <h3 className="font-display text-lg font-semibold">Cash flows after settlement</h3>
                <div className="mt-2 max-h-96 overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-paper text-left text-xs text-muted">
                      <tr><th className="py-1.5 font-normal">Pays</th><th className="font-normal text-right">Periods</th><th className="font-normal text-right">Amount</th><th className="font-normal text-right">Present value</th><th className="w-1/4"></th></tr>
                    </thead>
                    <tbody>
                      {res.cashflows.map(c => (
                        <tr key={c.date} className="border-t border-rule/70">
                          <td className="py-1.5">{c.date}{c.regular === false && <span className="ml-2 text-xs text-engrave">odd period</span>}</td>
                          <td className="text-right">{fmt(c.periods, 4)}</td>
                          <td className="text-right">{fmt(c.amount, 4)}</td>
                          <td className="text-right">{fmt(c.pv, 4)}</td>
                          <td className="pl-3"><div className="h-1.5 bg-engrave-light" style={{ width: `${(c.pv / maxPv) * 100}%` }} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div>
                <h3 className="font-display text-lg font-semibold">Settlement amount</h3>
                <dl className="mt-2 grid gap-2 text-sm">
                  <div className="flex justify-between"><dt className="text-ink-soft">Quoted clean</dt><dd>{res.settlement_amount.clean_price}</dd></div>
                  <div className="flex justify-between"><dt className="text-ink-soft">Principal</dt><dd>{money(res.settlement_amount.principal)}</dd></div>
                  <div className="flex justify-between"><dt className="text-ink-soft">Accrued interest</dt><dd>{money(res.settlement_amount.accrued_interest)}</dd></div>
                  <div className="flex justify-between border-t border-ink pt-2 text-base font-semibold"><dt>Total payable</dt><dd>{money(res.settlement_amount.total)}</dd></div>
                </dl>
                <p className="mt-3 text-xs text-muted">Exact decimal arithmetic, rounded half-up to the smallest currency unit.</p>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
