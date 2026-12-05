# Yubi: adversarial market-making agent

Problem 3: a quoting agent that earns the spread from ordinary traders while staying resilient to adverse selection and toxic order flow. It is compared on identical simulated order flow against two fixed spreads: the tightest (2 ticks) and the most profitable fixed width on tuning seeds (4 ticks). The best fixed spread earns about 5% more on average outside toxic flow; the agent wins on risk, with 2.5× its mean/σ and a third of its drawdown. The repository also contains the Problem 1 bond pricing engine (see [Bond desk](#bond-desk-problem-1)).

## Run it

```bash
make run
```

This builds the pinned container. The build runs Rust unit tests and the shared market-making suite with both native agents, including Rust/Wasm replay parity, and fails if any test fails. The image includes `/usr/local/bin/quote-agent`. The container prints the held-out benchmark (22,000 replays over unseen seeds and perturbed markets, under a second) and serves the dashboard at http://localhost:8000.

| Command | What it does |
|---|---|
| `make run` | Build and test, print the benchmark, serve the UI on :8000 (`make run PORT=8010` if 8000 is taken) |
| `make test` | Build (runs the market-making tests), then the Python bond-engine suite in the container |
| `make bench` | Benchmark only, locally (Rust/Wasm setup below, Node 22.17.0 and pnpm) |
| `pnpm -C web test` | Market-making tests locally |
| `make dev` | API on :8000 plus Vite dev server on :5173 |

### Local Rust/Wasm setup

Use Rust 1.94.1, Node 22.17.0 and pnpm 10.13.1. From a clean checkout:

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked wasm-bindgen-cli --version 0.2.130
pnpm -C web install --frozen-lockfile
cargo build --release --locked --manifest-path rust-agent/Cargo.toml
RUST_QUOTE_AGENT="$PWD/rust-agent/target/release/quote-agent" pnpm -C web test
pnpm -C web build
pnpm -C web benchmark
```

All web dev/build/test/benchmark commands build release Wasm automatically. Generated bindings live in ignored `.codex/problem3-rust/generated`; the TypeScript replay stays as an independent test oracle. `RUST_QUOTE_AGENT` enables native Rust parity tests; without it, local tests cover the TypeScript agent and Rust/Wasm replay only.

```sh
# Native mock-protocol sample (no live orders):
printf '%s\n' '{"type":"tick","seq":1,"mid":1000,"inventory":0,"fill":null}' | rust-agent/target/release/quote-agent
# After make run builds the image, the same agent is available inside it:
printf '%s\n' '{"type":"tick","seq":1,"mid":1000,"inventory":0,"fill":null}' | docker run --rm -i yubi quote-agent
# Loopback walkthrough, inventory caps and execution speed tests:
pnpm -C web exec node scripts/mock-venue/server.mjs
# Matched TypeScript versus release Rust/Wasm, including adapter costs and tails:
pnpm -C web --silent benchmark:replay
# Native execution throughput, backpressure and latency percentiles:
pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/benchmark-quote-agents.mjs --bounded-load
```

The walkthrough listens at http://127.0.0.1:4317/. Replay performance uses alternating paired engine order, identical seeds and settings, 10,000 full replay calls and 32 batches of 1,000 replays per scenario. It prints environment, throughput, latency percentiles and raw timings as JSON. Wasm transfer and JavaScript result reconstruction are included; builds and initialization are excluded. Full replays cross the boundary as an owned `Float64Array`, avoiding per-point JSON serialization. Configuration and small aggregate summaries still use JSON. Batch p99/p99.9 are just maxima of 32 samples. Results are local measurements, not live-trading latency guarantees.

## How it works

```
seed ──► rust-agent/src/replay.rs: seeded orders, fills, ledgers, P&L and drawdown
              │  quote before observing the next order and price move
              ▼
        rust-agent/src/lib.rs: EWMA width, inventory skew, ±12-lot cap
              ├──► main.rs: native stdin/stdout agent
              └──► wasm.rs → market-domain.ts → dashboard and held-out benchmark

web/src/replay.ts + quoting.ts: independent TypeScript oracle and reference agent
```

| File | Responsibility |
|---|---|
| `rust-agent/src/lib.rs`, `replay.rs`, `wasm.rs` | Shared Rust strategy, simulation, statistics and Wasm exports |
| `rust-agent/src/main.rs` | Native agent: framing, validation, fill reconciliation, per-quote flush |
| `web/src/market-domain.ts` | Wasm adapter used by the dashboard and benchmark |
| `web/src/quoting.ts` | Independent TypeScript quote oracle |
| `web/src/replay.ts` | Independent TypeScript simulator and aggregate oracle |
| `tests/test_rust_replay.mjs` | Full replay and ledger parity, aggregate tolerance, perturbed markets and seed wraparound |
| `web/scripts/quote-agent.mjs` | Standalone agent over line-delimited JSON (local mock protocol) |
| `web/scripts/benchmark.mjs` | Held-out benchmark printed by `make run` |
| `web/src/MarketMaking.tsx` | Dashboard (shadcn/ui, RareUI, TradingView Lightweight Charts) |
| `tests/test_market_making.mjs` | Determinism, inventory and P&L invariants, drawdown, robustness across perturbed markets vs both baselines, best fixed width re-derived from tuning seeds, toxic-flow edge formula vs simulator |
| `tests/test_quote_agent.mjs` | Agent protocol: streaming, both inventory limits, rejection of malformed or inconsistent messages |

Tuning used seeds 1000–1499 (both the 1.5 multiplier and the 4-tick baseline width). Reported results use seeds 5000–5999 and tests use 9000–9199. Under sustained toxic flow no fixed width has positive expected P&L (the benchmark prints the exact per-order edge), so breaking even is the best possible result there. No official wire specification, SDK or sandbox was supplied; the agent speaks the local JSON protocol below.

### Local mock venue contract

Send one JSON tick per frame in well-formed UTF-8 without a byte order mark. End every frame with LF or CRLF. A raw CR is valid only as part of the CRLF terminator. The payload limit is 4,096 bytes, counted before UTF-8 decoding and excluding the terminator. A stream that exceeds the limit fails even while stdin is open.

JSON supports up to 127 nested objects and arrays, counting the outer object. Strings must decode to Unicode scalar values. Every number must convert to a finite IEEE 754 binary64 value, including numbers in extra fields and fields overwritten by duplicate keys.

Each sequential session starts at zero inventory. `seq` starts at 1 and increments by 1. `mid` is an integer from 1 to 1,000,000,000 ticks. `inventory` is the position after the reported fill and must stay within ±12 lots. Use `fill: null` for no fill or `fill: { "side": "bid" | "ask", "price": ... }` for a one-lot fill at the price quoted on that side in the previous response.

The process flushes one `{ "type": "quote", "seq": ..., "bid": ..., "ask": ... }` line per accepted tick. A `null` price disables the side. EOF between frames exits successfully. An incomplete frame at EOF or any other invalid input stops the session with exit code 1 and a diagnostic on stderr. Only quotes for preceding valid frames can reach stdout. Parity checks compare parsed quote fields, the rejection reason and the exit status.

Local recovery starts a fresh process with sequence 1, zero inventory and `fill: null`. Sequence, inventory, prior quotes and volatility history belong to the original process. Replay from the start in a fresh process if the mock venue needs to reconstruct that state.

## Submission readiness against the assignment PDF

- Problem 3 implementation, modular sources, pinned Cargo/pnpm lockfiles and Docker base images, invariant tests, unseen seeds, perturbed markets, UI and eight-section write-up are present. Problem 1 is outside this submission audit.
- `make run` is the one-command build/test/sample-benchmark/dashboard path. **Its full-image build and the required three-minute end-to-end limit remain unverified:** this machine's Colima container disk is full (28 MB free). Cold installation of the pinned Wasm CLI also contributes build time. No images/volumes were pruned and no VM was resized.
- The repository is **private**. Confirm designated reviewer access, or explicitly choose to make it public, before submitting its URL to the campus coordinator. No coordinator message or permission change has been made.
- Candidate details in `SUBMISSION.md` were supplied by the candidate. Freeze the chosen branch, obtain its exact SHA with `git rev-parse HEAD`, and supply that SHA in the coordinator submission. The document's SHA placeholder remains unresolved: a file cannot contain its own commit hash. Agree the report/hash convention with the coordinator and provide the final frozen SHA separately; submitting an earlier SHA would exclude later fixes.
- The PDF states **Sunday, 5:00 PM IST**, but gives no calendar date. Confirm the applicable Sunday and do not push the submitted branch after that cutoff. A pushed branch here does not constitute submission.
- Official tournament compatibility, reconnect/resync/cancellation and live opposing agents remain unverified without the venue specification/SDK and sandbox. No live orders were sent. Independent review remains outstanding; delegation was excluded.
- Earlier AI tooling is recorded in `SUBMISSION.md`; exact engine versions for earlier sessions were not recorded and require candidate confirmation.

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
