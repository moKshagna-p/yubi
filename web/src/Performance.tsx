import { useState } from 'react'
import { CircleAlert, Gauge, LoaderCircle } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, fmt, type Bench } from './api'

const rate = (x: number) => Math.round(x).toLocaleString('en-US')

export function Performance() {
  const [n, setN] = useState(20000)
  const [b, setB] = useState<Bench | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const run = () => {
    setBusy(true); setErr(null)
    api.bench(n).then(setB).catch(e => setErr(e.message)).finally(() => setBusy(false))
  }

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[19rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)] xl:gap-6">
      <Card className="desk-card">
        <CardHeader>
          <h2 className="font-heading text-xl font-semibold tracking-tight">Benchmark setup</h2>
          <p className="text-muted-foreground">Build a random book, reprice it and compare a sample against QuantLib.</p>
        </CardHeader>
        <CardContent>
          <form className="grid gap-3" onSubmit={e => { e.preventDefault(); run() }}>
            <Label htmlFor="benchmark-size">Bonds in the book</Label>
            <NativeSelect id="benchmark-size" className="desk-control w-full" value={n} disabled={busy} onChange={e => setN(Number(e.target.value))}>
              {[5000, 20000, 50000, 100000].map(x => <NativeSelectOption key={x} value={x}>{x.toLocaleString('en-US')}</NativeSelectOption>)}
            </NativeSelect>
            <Button type="submit" disabled={busy} className="mt-1 w-fit">
              {busy ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <Gauge aria-hidden="true" className="size-4" />}
              {busy ? 'Running…' : 'Run benchmark'}
            </Button>
            {err && <Alert variant="destructive"><CircleAlert /><AlertDescription>{err}</AlertDescription></Alert>}
          </form>
        </CardContent>
      </Card>

      <section className="grid min-w-0 gap-5 xl:gap-6" aria-label="Benchmark results" aria-busy={busy}>
        {!b ? (
          <Card className="desk-card">
            <CardContent className="flex min-h-40 items-center gap-4" role="status">
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent text-engrave"><Gauge aria-hidden="true" className="size-5" /></span>
              <div>
                <h2 className="font-heading text-lg font-semibold">{busy ? 'Benchmark running' : 'Benchmark results'}</h2>
                <p className="mt-1 text-muted-foreground">{busy ? 'The engine is building and repricing the book.' : 'Run the benchmark to see throughput, latency and pricing accuracy.'}</p>
              </div>
            </CardContent>
          </Card>
        ) : (
          <>
            <Card className="desk-card pb-0">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-heading text-xl font-semibold tracking-tight">Throughput</h2>
                  <Badge variant="secondary">{b.n_bonds.toLocaleString('en-US')} bonds</Badge>
                </div>
                <p className="text-xs text-muted-foreground">Bonds per second</p>
              </CardHeader>
              <div className="desk-table">
                <Table aria-label="Benchmark throughput" className="min-w-[34rem]">
                  <TableHeader className="bg-muted">
                    <TableRow><TableHead scope="col">Operation</TableHead><TableHead scope="col" className="text-right">This engine</TableHead><TableHead scope="col" className="text-right">QuantLib 1.44</TableHead><TableHead scope="col" className="text-right">Speed-up</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell>Price from yield</TableCell><TableCell className="text-right font-semibold">{rate(b.price_from_yield_bonds_per_sec)}</TableCell>
                      <TableCell className="text-right">{b.quantlib ? rate(b.quantlib.price_bonds_per_sec) : '–'}</TableCell>
                      <TableCell className="text-right font-semibold text-engrave">{b.quantlib ? `${fmt(b.quantlib.speedup_price, 1)}×` : '–'}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Yield from price</TableCell><TableCell className="text-right font-semibold">{rate(b.yield_from_price_bonds_per_sec)}</TableCell>
                      <TableCell className="text-right">{b.quantlib ? rate(b.quantlib.yield_bonds_per_sec) : '–'}</TableCell>
                      <TableCell className="text-right font-semibold text-engrave">{b.quantlib ? `${fmt(b.quantlib.speedup_yield, 1)}×` : '–'}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Full risk (duration, convexity, DV01)</TableCell><TableCell className="text-right font-semibold">{rate(b.full_risk_bonds_per_sec)}</TableCell>
                      <TableCell className="text-right">–</TableCell><TableCell className="text-right">–</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </Card>
            <Card className="desk-card">
              <CardHeader><h2 className="font-heading text-xl font-semibold tracking-tight">Latency and accuracy</h2></CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-5 2xl:grid-cols-4">
                  <div><dt className="text-xs text-muted-foreground">One bond, end to end</dt><dd className="mt-1 font-semibold">{fmt(b.single_bond_analyze_us.p50, 0)} µs median</dd><dd className="text-xs text-muted-foreground">{fmt(b.single_bond_analyze_us.p99, 0)} µs at p99</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Cash-flow build</dt><dd className="mt-1 font-semibold">{fmt(b.cashflow_build_us_per_bond, 0)} µs per bond</dd><dd className="text-xs text-muted-foreground">Once per settlement date</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Largest gap to QuantLib</dt><dd className="mt-1 font-semibold">{b.quantlib ? b.quantlib.max_abs_price_diff.toExponential(1) : '–'}</dd><dd className="text-xs text-muted-foreground">Per 100 face, {b.quantlib?.n ?? 0} bonds</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Yield round-trip error</dt><dd className="mt-1 font-semibold">{b.yield_roundtrip_max_abs_err.toExponential(1)}</dd><dd className="text-xs text-muted-foreground">Worst case in the book</dd></div>
                </dl>
                <p className="mt-5 border-t pt-4 text-xs text-muted-foreground">Python {b.env.python}, NumPy {b.env.numpy}, {b.env.machine}, single thread</p>
              </CardContent>
            </Card>
          </>
        )}
      </section>
    </div>
  )
}
