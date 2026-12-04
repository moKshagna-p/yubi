import { ArrowUpRight, Calculator, ChartNoAxesCombined, CircleAlert, Gauge, Landmark, Users } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, type Report } from './api'
import { PriceDesk } from './PriceDesk'

const Market = lazy(() => import('./Market').then(module => ({ default: module.Market })))
const Demand = lazy(() => import('./Demand').then(module => ({ default: module.Demand })))
const Performance = lazy(() => import('./Performance').then(module => ({ default: module.Performance })))

const TABS = [
  { id: 'price', label: 'Bond pricing', short: 'Pricing', icon: Calculator, title: 'Price a bond', description: 'Calculate price, yield and risk from a bond’s terms and trade details.' },
  { id: 'market', label: 'Market valuation', short: 'Market', icon: ChartNoAxesCombined, title: 'Market valuation', description: 'Review validated quotes, sovereign curves and individual security valuations.' },
  { id: 'demand', label: 'Client demand', short: 'Demand', icon: Users, title: 'Client demand', description: 'Explore how markup affects fill probability, trade size and expected earnings.' },
  { id: 'performance', label: 'Performance', short: 'Performance', icon: Gauge, title: 'Engine performance', description: 'Measure bond pricing throughput and numerical agreement with QuantLib.' },
] as const

export default function App() {
  const [tab, setTab] = useState(() => TABS.find(t => `#${t.id}` === location.hash) ?? TABS[0])
  const [report, setReport] = useState<Report | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => { api.report().then(setReport).catch(e => setErr(e.message)) }, [])
  useEffect(() => { history.replaceState(null, '', `#${tab.id}`) }, [tab])

  function reportPanel(id: 'market' | 'demand') {
    if (err) return (
      <Alert variant="destructive"><CircleAlert /><AlertTitle>Market report unavailable</AlertTitle><AlertDescription>{err}</AlertDescription></Alert>
    )
    if (!report) return (
      <Card aria-busy="true" role="status">
        <CardContent className="grid gap-4">
          <p className="text-muted-foreground">Valuing the sample market…</p>
          <Skeleton className="h-48 w-full" />
        </CardContent>
      </Card>
    )
    if (id === 'market') return <Market report={report} onReport={setReport} />
    if (report.demand) return <Demand demand={report.demand} />
    return (
      <Card>
        <CardContent className="grid justify-items-start gap-3 py-3">
          <h2 className="font-heading text-lg font-semibold">No RFQ history</h2>
          <p className="text-muted-foreground">Upload an RFQ history file with your book to estimate client demand.</p>
          <Button onClick={() => setTab(TABS[1])} variant="outline">Open market valuation</Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <Tabs className="min-h-dvh gap-0" value={tab.id} onValueChange={id => setTab(TABS.find(t => t.id === id) ?? TABS[0])}>
      <header className="bg-ink text-white">
        <div className="desk-width flex min-h-17 items-center justify-between gap-3 py-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-white/20 bg-white/8 text-[#a6e2d5]">
              <Landmark aria-hidden="true" className="size-5" strokeWidth={1.65} />
            </span>
            <span className="font-heading text-lg leading-tight font-semibold tracking-tight sm:text-xl">Yubi Bond Desk</span>
          </div>
          <Button asChild variant="ghost" className="h-9 gap-1.5 px-2.5 text-xs text-white/85 hover:bg-white/10 hover:text-white sm:px-3 sm:text-sm">
            <a href="./">Market-making agent <ArrowUpRight aria-hidden="true" className="size-3.5" /></a>
          </Button>
        </div>
      </header>
      <div className="border-b bg-card">
        <div className="desk-width">
          <TabsList aria-label="Bond desk sections" variant="line" className="grid h-auto w-full grid-cols-4 gap-0 p-0 sm:flex sm:w-fit sm:gap-4">
            {TABS.map(({ id, label, short, icon: Icon }) => (
              <TabsTrigger key={id} value={id} className="desk-tab">
                <Icon aria-hidden="true" className="hidden size-4 sm:block" strokeWidth={1.8} />
                <span className="sm:hidden">{short}</span><span className="hidden sm:inline">{label}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </div>

      <main className="desk-width flex-1 pt-7 pb-16 sm:pt-9">
        <div className="mb-6 sm:mb-8">
          <h1 className="font-heading text-[2rem] leading-tight font-semibold tracking-[-0.04em] sm:text-[2.65rem]">{tab.title}</h1>
          <p className="mt-2 text-sm text-muted-foreground sm:text-[0.9375rem]">{tab.description}</p>
        </div>
        <TabsContent value="price"><PriceDesk /></TabsContent>
        <Suspense fallback={<Skeleton className="h-48 w-full" />}>
          <TabsContent value="market">{tab.id === 'market' && reportPanel('market')}</TabsContent>
          <TabsContent value="demand">{tab.id === 'demand' && reportPanel('demand')}</TabsContent>
          <TabsContent value="performance"><Performance /></TabsContent>
        </Suspense>
      </main>
    </Tabs>
  )
}
