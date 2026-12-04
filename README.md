# Yubi: adversarial market-making agent

Problem 3: a quoting agent that earns the spread from ordinary traders while staying resilient to adverse selection and toxic order flow. It is compared on identical simulated order flow against two fixed spreads: the tightest (2 ticks) and the most profitable fixed width on tuning seeds (4 ticks). The best fixed spread earns about 5% more on average outside toxic flow; the agent wins on risk, with 2.5× its mean/σ and a third of its drawdown. The repository also contains the Problem 1 bond pricing engine (see [Bond desk](#bond-desk-problem-1)).

## Run it

```bash
make run
```

This builds the pinned container. The build runs the market-making test suite and fails if any test fails. The container prints the held-out benchmark (22,000 replays over unseen seeds and perturbed markets, under a second) and serves the dashboard at http://localhost:8000.

| Command | What it does |
|---|---|
| `make run` | Build and test, print the benchmark, serve the UI on :8000 (`make run PORT=8010` if 8000 is taken) |
| `make test` | Build (runs the market-making tests), then the Python bond-engine suite in the container |
| `make bench` | Benchmark only, locally (Node 22+ and pnpm) |
| `pnpm -C web test` | Market-making tests locally |
| `make dev` | API on :8000 plus Vite dev server on :5173 |

## How it works

```
seed ──► replay.ts: seeded order flow (calm / volatile regimes, informed + ordinary traders)
              │  each event: quote first, then the order and price move arrive
              ▼
        quoting.ts: width = 2 + 1.5 × EWMA|move|; skew = inventory / 3; no quote past ±12 lots
              │
              ├──► adaptive ledger ─┐
fixed 2 or 4 ──► baseline ledger ──┴─► P&L, drawdown, adverse fills, markout, inventory
                                        │
                     benchmark.mjs (held-out seeds)    MarketMaking.tsx (dashboard)

quote-agent.mjs: the same quoting.ts as a process; JSON tick in → quote out; reconciles fills, halts on bad input
```

| File | Responsibility |
|---|---|
| `web/src/quoting.ts` | The strategy: quote distances from recent volatility and inventory |
| `web/src/replay.ts` | Seeded simulator, ledgers, drawdown, multi-seed `benchmark()` |
| `web/scripts/quote-agent.mjs` | Standalone agent over line-delimited JSON (local mock protocol) |
| `web/scripts/benchmark.mjs` | Held-out benchmark printed by `make run` |
| `web/src/MarketMaking.tsx` | Dashboard (shadcn/ui, RareUI, TradingView Lightweight Charts) |
| `tests/test_market_making.mjs` | Determinism, inventory and P&L invariants, drawdown, robustness across perturbed markets vs both baselines, best fixed width re-derived from tuning seeds, toxic-flow edge formula vs simulator |
| `tests/test_quote_agent.mjs` | Agent protocol: streaming, both inventory limits, rejection of malformed or inconsistent messages |

Tuning used seeds 1000–1499 (both the 1.5 multiplier and the 4-tick baseline width). Reported results use seeds 5000–5999 and tests use 9000–9199. Under sustained toxic flow no fixed width has positive expected P&L (the benchmark prints the exact per-order edge), so breaking even is the best possible result there. The live tournament protocol has not been published, so the agent speaks a local JSON protocol.

## Bond desk (Problem 1)

Deterministic, high-throughput bond pricing with full term-sheet conventions, checked against QuantLib on 1,500 random bonds. Open it at `/?desk=bonds`. `make report` runs its pipeline and QuantLib benchmark. A study guide is in [`docs/explainer.html`](docs/explainer.html).

### Code map (`src/bondengine/`)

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

`web/` is the dashboard (Vite, React, TypeScript, Tailwind; Lightweight Charts for market making, Recharts for the bond desk). The bond desk uses native selects, date inputs and popovers; the market-making page uses shadcn/ui.

### Conventions

| Preset | Coupon | Day count | Calendar | Settle | Notes |
|---|---|---|---|---|---|
| `IN_GSEC`, `IN_SDL` | Semi-annual | 30/360 Bond Basis | India | T+1 | FIMMDA / RBI |
| `IN_CORP` | Annual | ACT/ACT ICMA | India | T+1 | Equals SEBI actual/actual for regular periods |
| `US_TSY` | Semi-annual | ACT/ACT ICMA | US | T+1 | End-of-month |
| `US_CORP` | Semi-annual | 30/360 US | US | T+1 | End-of-month, February rule |
| `EUROBOND` | Annual | 30E/360 | Weekends | T+2 | |
| `UK_GILT` | Semi-annual | ACT/ACT ICMA | Weekends | T+1 | 7 business-day ex-dividend |

Any field can be overridden per bond. Accrual runs on unadjusted dates, payments roll on the calendar, and yields compound per coupon period (street convention). The first fractional period uses DSC = E − A (SIFMA).

### Data schema (`data/sample/`, regenerate with `uv run python -m bondengine generate --seed N`)

- `securities.csv`: `id, preset, issuer, rating, sector, issue, maturity, coupon_pct, first_coupon, amortization, calls, ex_days` (optional: `freq, day_count, calendar, bdc`). `amortization` and `calls` take the form `YYYY-MM-DD:amount;...`.
- `quotes.csv`: `ts, id, side (bid|ask|trade), clean_price, qty`
- `rfqs.csv`: `id, quote_price, fair_price, qty_requested, qty_filled`

Upload your own files on the Market valuation tab, or `POST /api/report` with multipart fields `securities`, `quotes`, `rfqs`.

### Tests (`tests/`)

- `test_quantlib_parity.py`: 3,000 random day-count cases and 1,500 random bonds (all day counts, frequencies, stubs, ex-coupon) match QuantLib to 1e-9 on price, 1e-10 on accrued, plus duration and convexity; amortising bonds; US calendar 2000–2050.
- `test_invariants.py`: property tests for the yield ⇄ price round trip, monotonicity and convexity, analytic versus finite-difference risk, schedule shape, par at coupon dates, bit-identical batch versus scalar, ex-coupon, amortisation, yield to worst, exact settlement decimals, rejection of invalid input, T-bill pricing on a 364-day basis.
- `test_pipeline.py`: out-of-sample seeds. Quote hygiene precision and recall, curve and spread recovery against ground truth, elasticity confidence-interval coverage across 40 markets, determinism.
- `test_api.py`: HTTP validation (422s with reasons), round trip, upload.
