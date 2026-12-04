export type TermSheet = {
  preset: string
  issue: string
  maturity: string
  coupon_pct: number
  freq?: number | null
  day_count?: string | null
  first_coupon?: string | null
  ex_days?: number | null
  amortization?: [string, number][]
  calls?: [string, number][]
}

export type Flow = { date: string; amount: number; pv: number; periods: number; accrual_start: string | null; regular: boolean | null }

export type PriceResult = {
  settlement: string
  yield_pct: number
  clean: number
  dirty: number
  accrued: number
  macaulay: number
  modified: number
  convexity: number
  dv01: number
  yield_elasticity: number
  ex_coupon: boolean
  ytw_pct: number
  yield_to_call: Record<string, number>
  settlement_amount: { clean_price: string; principal: string; accrued_interest: string; total: string }
  cashflows: Flow[]
  price_yield: { yield_pct: number; clean: number }[]
  schedule: { start: string; end: string; pay: string; regular: boolean; notional: number }[]
}

export type BondRow = {
  id: string; issuer: string; rating: string; sector: string; preset: string; market: string
  coupon: number; maturity: string; settlement: string; clean: number; dirty: number; accrued: number
  ytm: number; ytw: number; macaulay: number; modified: number; convexity: number; dv01: number
  ex_coupon: boolean; n_quotes: number; z_spread_bp: number | null; callable: boolean; amortizing: boolean
}

export type Report = {
  as_of: string
  n_securities: number
  security_errors: { line: number; id: string; reason: string }[]
  quotes: { total: number; accepted: number; rejected: { ts: string; id: string; side: string; clean: number | null; reason: string }[] }
  bonds: BondRow[]
  curves: Record<string, { beta: number[]; tau: number; rmse_bp: number; n_bonds: number; points: { t: number; zero: number; par: number }[] }>
  spread_by_rating: Record<string, { median_bp: number; n: number }>
  demand: null | {
    constant_elasticity: { epsilon: number; stderr: number; ci95: [number, number]; r2: number; n: number; optimal_markup_pct: number | null }
    fill_probability: { a: number; b: number; stderr_b: number; optimal_markup_bp: number; fill_prob_at_optimum: number; fill_elasticity_at_optimum: number; n: number }
    n_rfqs: number
  }
}

export type Bench = {
  env: { python: string; numpy: string; machine: string; cpus: number; threads: number }
  n_bonds: number
  cashflow_build_us_per_bond: number
  price_from_yield_bonds_per_sec: number
  yield_from_price_bonds_per_sec: number
  full_risk_bonds_per_sec: number
  yield_roundtrip_max_abs_err: number
  single_bond_analyze_us: { p50: number; p99: number; max: number }
  quantlib: null | { n: number; price_bonds_per_sec: number; yield_bonds_per_sec: number; speedup_price: number; speedup_yield: number; max_abs_price_diff: number }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init)
  const body = await r.json().catch(() => ({}))
  if (!r.ok) {
    const d = body?.detail
    throw new Error(typeof d === 'string' ? d : Array.isArray(d) ? d.map((x: { msg: string }) => x.msg).join('; ') : `Request failed (${r.status})`)
  }
  return body as T
}

export const api = {
  price: (body: object, signal?: AbortSignal) => call<PriceResult>('/api/price', { signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  report: () => call<Report>('/api/report'),
  upload: (form: FormData) => call<Report>('/api/report', { method: 'POST', body: form }),
  bench: (n: number) => call<Bench>(`/api/benchmark?n=${n}`, { method: 'POST' }),
}

export const fmt = (x: number | null | undefined, dp = 4) => (x == null || !Number.isFinite(x) ? '–' : x.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp }))
export const years = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / (365.25 * 864e5)
