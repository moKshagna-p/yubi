import { useEffect, useState } from 'react'
import { api, type Report } from './api'
import { Demand } from './Demand'
import { Market } from './Market'
import { Performance } from './Performance'
import { PriceDesk } from './PriceDesk'

const TABS = [
  { id: 'price', label: 'Price a bond' },
  { id: 'market', label: 'Market valuation' },
  { id: 'demand', label: 'Client demand' },
  { id: 'performance', label: 'Performance' },
] as const
type Tab = (typeof TABS)[number]['id']

export default function App() {
  const [tab, setTab] = useState<Tab>(() => (TABS.find(t => `#${t.id}` === location.hash)?.id ?? 'price'))
  const [report, setReport] = useState<Report | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => { api.report().then(setReport).catch(e => setErr(e.message)) }, [])
  useEffect(() => { history.replaceState(null, '', `#${tab}`) }, [tab])

  const needsReport = tab === 'market' || tab === 'demand'
  return (
    <div className="mx-auto max-w-[88rem] px-5 pb-20 sm:px-8">
      <header className="flex flex-wrap items-end justify-between gap-6 border-b border-ink py-6">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight">Yubi Bond Desk</h1>
          <p className="text-sm text-ink-soft">Deterministic fixed-income pricing, checked against QuantLib on every build.</p>
        </div>
        <nav role="tablist" aria-label="Sections" className="flex flex-wrap gap-x-6 gap-y-2">
          {TABS.map(t => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`border-b-2 pb-1 text-sm ${tab === t.id ? 'border-ink font-semibold' : 'border-transparent text-ink-soft hover:text-ink'}`}>{t.label}</button>
          ))}
        </nav>
      </header>
      <main className="pt-8">
        {tab === 'price' && <PriceDesk />}
        {needsReport && err && <p role="alert" className="text-seal">Could not load the market report: {err}</p>}
        {needsReport && !report && !err && <p className="text-ink-soft">Valuing the sample market…</p>}
        {tab === 'market' && report && <Market report={report} onReport={setReport} />}
        {tab === 'demand' && report && (report.demand ? <Demand demand={report.demand} /> : <p className="text-ink-soft">This book has no RFQ history. Upload an RFQ file on the market tab to estimate client demand.</p>)}
        {tab === 'performance' && <Performance />}
      </main>
    </div>
  )
}
