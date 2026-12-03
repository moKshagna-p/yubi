# Yubi Bond Desk: high-precision bond pricing engine

Problem 1: deterministic, high-throughput bond pricing with full term-sheet conventions, day counts, cash-flow schedules and price elasticity of demand. Each test run checks prices against QuantLib on 1,500 random bonds.

## Run it

```bash
make run
```

This builds the pinned container, prices the sample market end to end (validation, pricing, curve fit, spreads, demand), benchmarks 100,000 bonds against QuantLib, prints the report, and then serves the dashboard at http://localhost:8000. The end-to-end run takes about 25 s after the build.

| Command | What it does |
|---|---|
| `make run` | Build, run the pipeline and benchmark, then serve the UI and API on :8000 (`make run PORT=8010` if 8000 is taken) |
| `make report` | Pipeline and benchmark only; exits when done (`out/report.json`, `out/bench.json`) |
| `make test` | Full test suite inside the container |
| `uv run pytest` | Same suite locally (Python 3.12, `uv sync` first) |
| `make dev` | API on :8000 plus Vite dev server on :5173 |

## Execution flow

```
securities.csv ──► parse + validate term sheet ──► Bond (frozen) ──► coupon schedule ──► cash flows (once per settle date)
quotes.csv ──────► quote hygiene (stale, crossed, outlier, unknown, invalid) ──► median clean per bond
                                                         │
                         vectorised kernel: price ⇄ yield, duration, convexity, DV01, yield-to-call / worst
                                                         │
                 sovereigns ──► Nelson-Siegel zero curve ──► Z-spread for every other bond ──► spread by rating
rfqs.csv ────────► fill-probability logit + constant-elasticity demand ──► optimal markup
                                                         │
                         report.json ──► FastAPI ──► React dashboard
```

A study guide covering the bond math, design decisions, tests and likely interview questions is in [`docs/explainer.html`](docs/explainer.html). Open it directly in a browser.

## Code map (`src/bondengine/`)

| Module | Responsibility |
|---|---|
| `daycount.py` | ACT/360, ACT/365F, ACT/364, ACT/ACT ISDA, ACT/ACT ICMA, 30/360 US, 30/360 Bond Basis, 30E/360; ICMA notional-period counting for stubs |
| `calendars.py` | US (SIFMA rules, any year), India (fixed holidays plus NSE floating-holiday file), weekend-only, null; Following / Modified Following / Preceding |
| `bond.py` | Term sheet, backward schedule generation, short and long front stubs, end-of-month rule, ex-coupon, amortisation, calls; market presets |
| `pricing.py` | Vectorised price/yield/risk kernel, safeguarded Newton, exact `Decimal` settlement amounts, T-bill pricing |
| `curve.py` | Nelson-Siegel fit by Gauss-Newton over a fixed tau grid; vectorised Z-spread |
| `demand.py` | Elasticity of demand (OLS, HC1 errors) and fill probability (logit by IRLS), optimal markup |
| `marketdata.py` | CSV loaders and quote hygiene |
| `engine.py` | End-to-end pipeline |
| `bench.py` | Throughput and latency benchmark with QuantLib baseline |
| `api.py` | FastAPI: `/api/price`, `/api/report` (GET sample, POST upload), `/api/benchmark`, `/api/meta` |
| `sample.py` | Seeded synthetic market with injected anomalies and known ground truth |

`web/` is the dashboard (Vite, React, TypeScript, Tailwind, Recharts). It uses no component library: native selects, date inputs and popovers (term definitions, anchored with CSS anchor positioning), plus a small WAI-ARIA tabs component.

## Conventions

| Preset | Coupon | Day count | Calendar | Settle | Notes |
|---|---|---|---|---|---|
| `IN_GSEC`, `IN_SDL` | Semi-annual | 30/360 Bond Basis | India | T+1 | FIMMDA / RBI |
| `IN_CORP` | Annual | ACT/ACT ICMA | India | T+1 | Equals SEBI actual/actual for regular periods |
| `US_TSY` | Semi-annual | ACT/ACT ICMA | US | T+1 | End-of-month |
| `US_CORP` | Semi-annual | 30/360 US | US | T+1 | End-of-month, February rule |
| `EUROBOND` | Annual | 30E/360 | Weekends | T+2 | |
| `UK_GILT` | Semi-annual | ACT/ACT ICMA | Weekends | T+1 | 7 business-day ex-dividend |

Any field can be overridden per bond. Accrual runs on unadjusted dates, payments roll on the calendar, and yields compound per coupon period (street convention). The first fractional period uses DSC = E − A (SIFMA).

## Data schema (`data/sample/`, regenerate with `uv run python -m bondengine generate --seed N`)

- `securities.csv`: `id, preset, issuer, rating, sector, issue, maturity, coupon_pct, first_coupon, amortization, calls, ex_days` (optional: `freq, day_count, calendar, bdc`). `amortization` and `calls` take the form `YYYY-MM-DD:amount;...`.
- `quotes.csv`: `ts, id, side (bid|ask|trade), clean_price, qty`
- `rfqs.csv`: `id, quote_price, fair_price, qty_requested, qty_filled`

Upload your own files on the Market valuation tab, or `POST /api/report` with multipart fields `securities`, `quotes`, `rfqs`.

## Tests (`tests/`)

- `test_quantlib_parity.py`: 3,000 random day-count cases and 1,500 random bonds (all day counts, frequencies, stubs, ex-coupon) match QuantLib to 1e-9 on price, 1e-10 on accrued, plus duration and convexity; amortising bonds; US calendar 2000–2050.
- `test_invariants.py`: property tests for the yield ⇄ price round trip, monotonicity and convexity, analytic versus finite-difference risk, schedule shape, par at coupon dates, bit-identical batch versus scalar, ex-coupon, amortisation, yield to worst, exact settlement decimals, rejection of invalid input, T-bill pricing on a 364-day basis.
- `test_pipeline.py`: out-of-sample seeds. Quote hygiene precision and recall, curve and spread recovery against ground truth, elasticity confidence-interval coverage across 40 markets, determinism.
- `test_api.py`: HTTP validation (422s with reasons), round trip, upload.
