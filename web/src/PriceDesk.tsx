import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, CircleAlert, SlidersHorizontal } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, fmt, type PriceResult, type TermSheet } from './api'
import { Engraved } from './Engraved'
import { Term, type TermName } from './Term'

type Example = TermSheet & { label: string; yield_pct: number }

const EXAMPLES: Record<string, Example> = {
  IN_GSEC: { label: '7.18% India G-Sec 2034', preset: 'IN_GSEC', issue: '2024-06-15', maturity: '2034-06-15', coupon_pct: 7.18, yield_pct: 6.62 },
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
const settlementDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const currencyFor = (preset: string) => preset.startsWith('IN') ? 'INR' : preset === 'UK_GILT' ? 'GBP' : preset === 'EUROBOND' ? 'EUR' : 'USD'

const pairs = (s: string): [string, number][] =>
  s.split(';').map(x => x.trim()).filter(Boolean).map(x => { const [d, v] = x.split(':'); return [d.trim(), Number(v)] })
const unpairs = (p?: [string, number][]) => (p ?? []).map(([d, v]) => `${d}:${v}`).join('; ')

function Field({ label, children, hint }: {
  label: string
  children: (attrs: { id: string; 'aria-describedby': string | undefined }) => ReactNode
  hint?: string
}) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className="grid min-w-0 content-start gap-2">
      <Label htmlFor={id} className="text-[0.8125rem] text-ink-soft">{label}</Label>
      {children({ id, 'aria-describedby': hintId })}
      {hint && <p id={hintId} className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
    </div>
  )
}
const input = 'desk-control'
const select = 'desk-control w-full min-w-0'

export function PriceDesk() {
  const [ts, setTs] = useState<TermSheet>(EXAMPLES.IN_GSEC)
  const [amort, setAmort] = useState(''), [calls, setCalls] = useState('')
  const [trade, setTrade] = useState(today)
  const [mode, setMode] = useState<'yield' | 'price'>('yield')
  const [value, setValue] = useState('6.62')
  const [face, setFace] = useState('10000000')
  const [quote, setQuote] = useState<{ request: object; result: PriceResult; currency: string } | null>(null)
  const [failure, setFailure] = useState<{ request: object; message: string } | null>(null)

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
    const controller = new AbortController()
    const timer = setTimeout(() => {
      api.price(body, controller.signal)
        .then(result => {
          if (!controller.signal.aborted) setQuote({ request: body, result, currency: currencyFor(body.bond.preset) })
        })
        .catch(error => {
          if (!controller.signal.aborted) setFailure({ request: body, message: error.message })
        })
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [body])

  const set = <K extends keyof TermSheet>(k: K, v: TermSheet[K]) => setTs(s => ({ ...s, [k]: v }))
  const err = failure?.request === body ? failure.message : null
  const pending = !err && quote?.request !== body
  const res = quote?.result
  const currency = quote?.currency ?? currencyFor(ts.preset)
  const money = (s: string) => Number(s).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency })
  const maxPv = Math.max(...(res?.cashflows.map(c => c.pv) ?? []), 0)
  const stub = res?.schedule[0] && !res.schedule[0].regular

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(19rem,22rem)_minmax(0,1fr)] xl:gap-6">
      <Card className="desk-card">
        <CardHeader>
          <h2 className="font-heading text-xl font-semibold tracking-tight">Term sheet</h2>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4" onSubmit={e => e.preventDefault()} aria-label="Term sheet">
            <Field label="Market convention">{attrs => (
              <NativeSelect {...attrs} className={select} value={ts.preset} onChange={e => loadExample(e.target.value)}>
                {Object.entries(EXAMPLES).map(([key, example]) => <NativeSelectOption key={key} value={key}>{example.label.split(',')[0]}</NativeSelectOption>)}
              </NativeSelect>
            )}</Field>
            <div className="grid grid-cols-2 gap-x-3 gap-y-4">
              <Field label="Issue date">{attrs => <Input {...attrs} className={input} type="date" value={ts.issue} onChange={e => set('issue', e.target.value)} />}</Field>
              <Field label="Maturity date">{attrs => <Input {...attrs} className={input} type="date" value={ts.maturity} onChange={e => set('maturity', e.target.value)} />}</Field>
              <Field label="Coupon %">{attrs => <Input {...attrs} className={input} type="number" step="0.0001" value={ts.coupon_pct} onChange={e => set('coupon_pct', Number(e.target.value))} />}</Field>
              <Field label="Frequency">{attrs => (
                <NativeSelect {...attrs} className={select} value={ts.freq ?? ''} onChange={e => set('freq', e.target.value ? Number(e.target.value) : null)}>
                  <NativeSelectOption value="">Default</NativeSelectOption><NativeSelectOption value="1">Annual</NativeSelectOption><NativeSelectOption value="2">Semi-annual</NativeSelectOption><NativeSelectOption value="4">Quarterly</NativeSelectOption><NativeSelectOption value="12">Monthly</NativeSelectOption>
                </NativeSelect>
              )}</Field>
            </div>

            <details className="group rounded-lg border bg-background/55">
              <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-3 text-[0.8125rem] font-medium text-ink-soft [&::-webkit-details-marker]:hidden">
                <SlidersHorizontal aria-hidden="true" className="size-4 text-engrave" /> Advanced terms
                {(ts.first_coupon || amort || calls || ts.day_count) && <span className="sr-only"> (custom terms applied)</span>}
                <ChevronDown aria-hidden="true" className="ml-auto size-4 transition-transform group-open:rotate-180" />
              </summary>
              <div className="grid gap-4 border-t p-3">
                <Field label="Day count">{attrs => (
                  <NativeSelect {...attrs} className={select} value={ts.day_count ?? ''} onChange={e => set('day_count', e.target.value || null)}>
                    <NativeSelectOption value="">Convention default</NativeSelectOption>{DAY_COUNTS.map(d => <NativeSelectOption key={d}>{d}</NativeSelectOption>)}
                  </NativeSelect>
                )}</Field>
                <Field label="First coupon" hint="For an irregular first coupon period.">{attrs => (
                  <Input {...attrs} className={input} type="date" value={ts.first_coupon ?? ''} onChange={e => set('first_coupon', e.target.value || null)} />
                )}</Field>
                <Field label="Staggered redemption" hint="Enter date and principal per 100. Separate entries with semicolons.">{attrs => (
                  <Input {...attrs} className={input} value={amort} onChange={e => setAmort(e.target.value)} placeholder="2027-03-31:30" />
                )}</Field>
                <Field label="Issuer calls" hint="Enter date and call price. Separate entries with semicolons.">{attrs => (
                  <Input {...attrs} className={input} value={calls} onChange={e => setCalls(e.target.value)} placeholder="2027-03-31:100.5" />
                )}</Field>
              </div>
            </details>

            <div className="mt-1 grid gap-4 border-t pt-5">
              <h3 className="font-heading text-lg leading-tight font-semibold tracking-tight">Trade details</h3>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Trade date">{attrs => <Input {...attrs} className={input} type="date" value={trade} onChange={e => setTrade(e.target.value)} />}</Field>
                <Field label="Face value">{attrs => <Input {...attrs} className={input} type="number" min="1" value={face} onChange={e => setFace(e.target.value)} />}</Field>
              </div>
              <RadioGroup aria-label="Pricing mode" orientation="horizontal" value={mode} className="grid-cols-2 gap-1 rounded-lg bg-muted p-1"
                onValueChange={m => {
                  if (m !== 'yield' && m !== 'price') return
                  if (res) setValue(m === 'yield' ? res.yield_pct.toFixed(4) : res.clean.toFixed(4))
                  setMode(m)
                }}>
                {(['yield', 'price'] as const).map(m => (
                  <RadioGroupItem key={m} value={m} className="h-8 w-full items-center justify-center whitespace-nowrap rounded-md border-0 px-1 text-[0.75rem] font-medium text-ink-soft after:hidden data-checked:bg-card data-checked:text-foreground data-checked:shadow-sm">
                    {m === 'yield' ? 'Price from yield' : 'Yield from price'}
                  </RadioGroupItem>
                ))}
              </RadioGroup>
              <Field label={mode === 'yield' ? 'Yield %' : 'Clean price per 100'}>{attrs => (
                <Input {...attrs} className={input} type="number" step="0.0001" value={value} onChange={e => setValue(e.target.value)} />
              )}</Field>
            </div>
          </form>
        </CardContent>
      </Card>

      <section className="grid min-w-0 gap-5 xl:gap-6" aria-label="Pricing results" aria-busy={pending}>
        {err ? (
          <Alert variant="destructive"><CircleAlert /><AlertTitle>Could not calculate the quote</AlertTitle><AlertDescription>{err}</AlertDescription></Alert>
        ) : !res ? (
          <Card className="desk-card">
            <CardContent className="grid gap-5" role="status">
              <p className="text-muted-foreground">Calculating the quote…</p>
              <Skeleton className="h-12 w-40" />
              <Skeleton className="h-60 w-full" />
            </CardContent>
          </Card>
        ) : (
          <>
            <Card className="gap-0 p-0">
              <div className="bg-ink px-4 py-5 text-white sm:px-6 sm:py-6">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-heading text-base font-medium text-white/85">Bond quote</h2>
                  <Badge className="border-white/20 bg-white/8 text-white/90">{pending ? 'Updating…' : currency}</Badge>
                </div>
                <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(8rem,100%),1fr))] items-end gap-x-4 gap-y-5">
                  <div>
                    <dt className="text-xs font-medium text-white/80 sm:text-sm"><Term name="Clean price" /></dt>
                    <dd className="mt-1 font-heading text-[clamp(2rem,4.8vw,4rem)] leading-none font-semibold tracking-[-0.04em]">{fmt(res.clean)}</dd>
                    <dd className="mt-2 text-xs text-white/75">Per 100 face value</dd>
                  </div>
                  <div className="sm:border-l sm:border-white/20 sm:pl-5">
                    <dt className="text-xs font-medium text-white/80 sm:text-sm"><Term name="Yield to maturity" /></dt>
                    <dd className="mt-1 font-heading text-[clamp(1.8rem,3vw,2.65rem)] leading-none font-semibold tracking-[-0.045em] text-[#a6e2d5]">{fmt(res.yield_pct)}%</dd>
                    <dd className="mt-2 text-xs text-white/75">Annualised yield</dd>
                  </div>
                  {Object.keys(res.yield_to_call).length > 0 && (
                    <div className="sm:border-l sm:border-white/20 sm:pl-5">
                      <dt className="text-xs font-medium text-white/80 sm:text-sm"><Term name="Yield to worst" /></dt>
                      <dd className="mt-1 font-heading text-[clamp(1.8rem,3vw,2.65rem)] leading-none font-semibold tracking-[-0.045em] text-[#a6e2d5]">{fmt(res.ytw_pct)}%</dd>
                    </div>
                  )}
                </dl>
                <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/15 pt-3 text-xs text-white/80">
                  <span>Settles {settlementDate.format(new Date(res.settlement))}</span>
                  {res.ex_coupon && <Term name="Ex-coupon">Trading ex-coupon</Term>}
                  {stub && <Term name="Odd period">Irregular first coupon</Term>}
                </div>
              </div>

              <div className="px-4 pt-5 pb-3 sm:px-6">
                <h3 className="font-heading text-lg font-semibold tracking-tight">Price vs. yield</h3>
                <p className="mb-2 text-xs text-muted-foreground">Clean price per 100 at different yield levels</p>
                <Engraved points={res.price_yield} current={res} />
              </div>
            </Card>

            <Card className="desk-card">
              <CardHeader><h3 className="font-heading text-lg font-semibold tracking-tight">Risk and price breakdown</h3></CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 xl:grid-cols-4">
                  {([
                    ['Accrued interest', fmt(res.accrued, 6)], ['Dirty price', fmt(res.dirty, 6)],
                    ['Modified duration', `${fmt(res.modified, 4)} y`], ['Macaulay duration', `${fmt(res.macaulay, 4)} y`],
                    ['Convexity', fmt(res.convexity, 3)], ['DV01', fmt(res.dv01, 6), 'DV01 per 100'],
                    ['Price elasticity to yield', fmt(res.yield_elasticity, 4)],
                    ...Object.entries(res.yield_to_call).map(([d, y]) => ['Yield to call', `${fmt(y)}%`, `Yield to call ${d}`]),
                  ] as [TermName, string, string?][]).map(([k, v, label]) => (
                    <div className="min-w-0" key={label ?? k}>
                      <dt className="text-xs text-muted-foreground"><Term name={k}>{label ?? k}</Term></dt>
                      <dd className="mt-1 break-words text-base font-semibold">{v}</dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>

            <div className="grid items-start gap-5 2xl:grid-cols-[minmax(0,1fr)_18rem]">
              <Card className="desk-card min-w-0 pb-0">
                <CardHeader><h3 className="font-heading text-lg font-semibold tracking-tight">Cash flows after settlement</h3></CardHeader>
                <div className="desk-table cashflow-table [&>[data-slot=table-container]]:max-h-80">
                  <Table className="sm:min-w-[27rem]" aria-label="Cash flows after settlement">
                    <TableHeader className="sticky top-0 bg-muted">
                      <TableRow>
                        <TableHead scope="col" className="max-sm:whitespace-normal">Payment date</TableHead><TableHead scope="col" className="text-right">Periods</TableHead>
                        <TableHead scope="col" className="text-right">Amount</TableHead><TableHead scope="col" className="text-right max-sm:whitespace-normal">Present value</TableHead>
                        <TableHead scope="col" className="hidden w-1/6 sm:table-cell" aria-hidden="true" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {res.cashflows.map(c => (
                        <TableRow key={c.date}>
                          <TableCell>{c.date}{c.regular === false && <Badge variant="secondary" className="mt-1 flex sm:mt-0 sm:ml-2 sm:inline-flex">Odd period</Badge>}</TableCell>
                          <TableCell className="text-right">{fmt(c.periods, 4)}</TableCell>
                          <TableCell className="text-right">{fmt(c.amount, 4)}</TableCell>
                          <TableCell className="text-right font-medium">{fmt(c.pv, 4)}</TableCell>
                          <TableCell className="hidden sm:table-cell" aria-hidden="true"><div className="h-1.5 rounded-full bg-engrave-light" style={{ width: `${maxPv > 0 ? (c.pv / maxPv) * 100 : 0}%` }} /></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </Card>
              <Card className="desk-card">
                <CardHeader><h3 className="font-heading text-lg font-semibold tracking-tight">Settlement amount</h3></CardHeader>
                <CardContent>
                  <dl className="grid gap-3">
                    <div className="flex flex-wrap justify-between gap-x-4"><dt className="text-muted-foreground">Quoted clean</dt><dd>{res.settlement_amount.clean_price}</dd></div>
                    <div className="flex flex-wrap justify-between gap-x-4"><dt className="text-muted-foreground">Principal</dt><dd>{money(res.settlement_amount.principal)}</dd></div>
                    <div className="flex flex-wrap justify-between gap-x-4"><dt className="text-muted-foreground">Accrued interest</dt><dd>{money(res.settlement_amount.accrued_interest)}</dd></div>
                    <div className="flex flex-wrap justify-between gap-x-4 border-t pt-3 font-semibold"><dt>Total payable</dt><dd className="text-engrave">{money(res.settlement_amount.total)}</dd></div>
                  </dl>
                  <p className="mt-3 text-xs text-muted-foreground">Amounts rounded half-up to the smallest currency unit.</p>
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
