import { useState } from 'react'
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
    <div className="grid max-w-4xl gap-8">
      <p className="text-ink-soft">
        Cash flows are built once per bond and settlement date. After that, every market move reprices the whole book through one vectorised kernel,
        in chunks of 4,096 bonds so memory stays flat. The benchmark builds a random book, reprices it, and checks a sample against QuantLib.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm"><span className="text-ink-soft">Bonds in the book</span>
          <select className="h-9 rounded-sm border border-rule bg-sheet px-2.5" value={n} onChange={e => setN(Number(e.target.value))}>
            {[5000, 20000, 50000, 100000].map(x => <option key={x} value={x}>{x.toLocaleString('en-US')}</option>)}
          </select>
        </label>
        <button onClick={run} disabled={busy} className="h-9 rounded-sm bg-ink px-4 text-sm text-sheet disabled:opacity-50">{busy ? 'Running…' : 'Run benchmark'}</button>
        {err && <p role="alert" className="text-sm text-seal">{err}</p>}
      </div>
      {b && (
        <>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="py-2 font-normal">Operation</th><th className="text-right font-normal">This engine</th><th className="text-right font-normal">QuantLib 1.44</th><th className="text-right font-normal">Speed-up</th></tr></thead>
            <tbody className="text-base">
              <tr className="border-t border-rule"><td className="py-2">Price from yield, bonds per second</td><td className="text-right font-display text-2xl">{rate(b.price_from_yield_bonds_per_sec)}</td><td className="text-right">{b.quantlib ? rate(b.quantlib.price_bonds_per_sec) : '–'}</td><td className="text-right">{b.quantlib ? `${fmt(b.quantlib.speedup_price, 1)}×` : '–'}</td></tr>
              <tr className="border-t border-rule"><td className="py-2">Yield from price, bonds per second</td><td className="text-right font-display text-2xl">{rate(b.yield_from_price_bonds_per_sec)}</td><td className="text-right">{b.quantlib ? rate(b.quantlib.yield_bonds_per_sec) : '–'}</td><td className="text-right">{b.quantlib ? `${fmt(b.quantlib.speedup_yield, 1)}×` : '–'}</td></tr>
              <tr className="border-t border-rule"><td className="py-2">Full risk (duration, convexity, DV01)</td><td className="text-right font-display text-2xl">{rate(b.full_risk_bonds_per_sec)}</td><td /><td /></tr>
            </tbody>
          </table>
          <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
            <div><dt className="text-xs text-muted">One bond, end to end</dt><dd className="text-lg">{fmt(b.single_bond_analyze_us.p50, 0)} µs median</dd><dd className="text-sm text-ink-soft">{fmt(b.single_bond_analyze_us.p99, 0)} µs at p99</dd></div>
            <div><dt className="text-xs text-muted">Cash-flow build</dt><dd className="text-lg">{fmt(b.cashflow_build_us_per_bond, 0)} µs per bond</dd><dd className="text-sm text-ink-soft">once per settlement date</dd></div>
            <div><dt className="text-xs text-muted">Largest gap to QuantLib</dt><dd className="text-lg">{b.quantlib ? b.quantlib.max_abs_price_diff.toExponential(1) : '–'}</dd><dd className="text-sm text-ink-soft">per 100 face, {b.quantlib?.n ?? 0} bonds</dd></div>
            <div><dt className="text-xs text-muted">Yield round trip error</dt><dd className="text-lg">{b.yield_roundtrip_max_abs_err.toExponential(1)}</dd><dd className="text-sm text-ink-soft">worst case in the book</dd></div>
          </dl>
          <p className="text-sm text-muted">Python {b.env.python}, NumPy {b.env.numpy}, {b.env.machine}, single thread, {b.n_bonds.toLocaleString('en-US')} bonds.</p>
        </>
      )}
    </div>
  )
}
