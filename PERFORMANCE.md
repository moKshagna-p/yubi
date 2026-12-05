# Performance and evaluation

The Rust/Wasm replay now transfers an owned numeric array instead of serializing every chart point to JSON. In two matched local passes, median full-replay latency improved **11.1–12.0× versus the previous Wasm implementation** and **2.2–2.4× versus TypeScript**, including transfer and complete JavaScript result reconstruction.

These measurements evaluate different workloads separately: replay API latency, multi-seed simulation, native quote execution and strategy outcomes. They are local benchmark results, not exchange-latency or live-profit guarantees.

## Environment and provenance

| Parameter | Recorded value |
|---|---|
| Hardware | Apple Silicon, Mac15,12 |
| OS | macOS arm64 |
| Runtime | Node 22.17.0; pnpm 10.13.1 |
| Rust | 1.94.1, release mode; `wasm32-unknown-unknown` |
| Bindings | wasm-bindgen 0.2.130 |
| Current measured implementation | `f7d8e6d7017d8724a9f609d00770b9431829d8e3` |
| Previous JSON implementation | `ced91c5f0c47bf3d8dd7b3000f9d0fa6777ab374` |
| Measurement date | 5 December 2026 |

The timing results were captured before the repository-layout change. Strategy and replay algorithms were not changed by the split; builds and behavioral checks are rerun at the new paths. [Recorded metadata](benchmarks/results/metadata.json) identifies the exact versions and scope. Committed JSON files contain measured summaries; per-call replay arrays are omitted. No missing samples, confidence intervals or profiler traces are fabricated.

## Full replay latency

![Full replay median and p99 latency in microseconds](docs/assets/performance/replay-latency.png)

All engines receive identical seeds 5000–14999, default market settings, the fixed-4 baseline and 360 events. Each returns every one of the 361 points and both final ledgers. Each pass warms up 1,000 calls per engine/scenario, then measures 10,000 calls, rotating engine order. Timings include Wasm transfer, JavaScript reconstruction, allocation/GC and scheduling. Builds and initialization are excluded.

Repeat-pass latency, in **µs**; lower is better:

| Flow | Engine | Median | p99 | p99.9 |
|---|---|---:|---:|---:|
| Mixed | Previous JSON Wasm | 132.54 | 202.54 | 244.50 |
| Mixed | TypeScript | 26.25 | 122.75 | 155.54 |
| Mixed | Current Rust/Wasm | **11.75** | **15.79** | **90.00** |
| Quiet | Previous JSON Wasm | 131.96 | 206.17 | 256.46 |
| Quiet | TypeScript | 27.29 | 120.25 | 155.08 |
| Quiet | Current Rust/Wasm | **11.42** | **15.00** | **115.42** |
| Toxic | Previous JSON Wasm | 132.00 | 212.13 | 363.96 |
| Toxic | TypeScript | 24.00 | 117.79 | 167.87 |
| Toxic | Current Rust/Wasm | **11.04** | **14.83** | **101.92** |

Both passes favored the current implementation at median, p99 and p99.9 in all three scenarios. Tails still vary: first-pass current mixed p99/p99.9 was 50.29/142.88 µs. See the [first](benchmarks/results/replay-before-after-first.json) and [repeat](benchmarks/results/replay-before-after-repeat.json) summaries; a single selected tail does not define a latency guarantee.

### Why it improved

The original mixed-flow probe spent a median 64.88 µs in simulation plus JSON encoding, then another 62.08 µs parsing. The replacement sends numeric values directly through existing wasm-bindgen support and reconstructs the same object shape. No worker, unsafe memory view, cache or new application dependency was required.

A four-way prototype measured mixed medians of 128.83 µs for JSON Wasm, 103.25 for serde-wasm-bindgen, 25.75 for TypeScript and 8.21 for the direct numeric prototype. That prototype used a narrower binding than the final validated API; its 8.21 µs result is not presented as the final API's timing. [Candidate results](benchmarks/results/transfer-candidates.json) and [library decisions](docs/performance-library-notes.md) document the comparison.

## Aggregate simulation and throughput

![Multi-seed benchmark latency and native continuous-reader throughput](docs/assets/performance/throughput.png)

The left panel measures simulation batches; the right measures native process quotes. Their units and workloads differ, so their absolute values should not be compared.

The committed replay benchmark alternates TypeScript/current Wasm order, warms 200 replay calls and five aggregate calls per engine, then measures 10,000 replay calls and 32 pairs of 1,000-run batches per scenario. Across two passes, Wasm won all **192 aggregate pairs**.

Repeat-pass 1,000-run batch medians:

| Flow | TypeScript | Rust/Wasm |
|---|---:|---:|
| Mixed | 27.34 ms | **5.79 ms** |
| Quiet | 28.08 ms | **5.39 ms** |
| Toxic | 25.10 ms | **5.26 ms** |

With only 32 batch samples, p99 and p99.9 are simply the maximum and are not reliable high-tail estimates. These calls use identical settings and 360 events/run. See [first](benchmarks/results/replay-first.json) and [repeat](benchmarks/results/replay-repeat.json) results for throughput and all reported percentiles.

## Native execution and backpressure

![Native quote p99 latency with continuous and paused readers](docs/assets/performance/backpressure.png)

The venue supplies the same stressed trace to both agents: seed 9000, five sessions/profile, 2,000 warm-up and 20,000 measured ticks/session, with at most 2,048 outstanding ticks per burst. Every quote is validated. The slow reader pauses consumption for 8 ms per measured burst. Latency starts at burst submission and includes queueing, scheduling and the reader pause.

| Reader | Agent | Pooled quotes/s | p99 | p99.9 |
|---|---|---:|---:|---:|
| Continuous | TypeScript | 343,915 | 8.22 ms | 9.11 ms |
| Continuous | Rust | **1,010,243** | **2.29 ms** | **2.61 ms** |
| 8 ms pause | TypeScript | 202,613 | 12.21 ms | 17.39 ms |
| 8 ms pause | Rust | **206,225** | **10.69 ms** | **10.88 ms** |

Reader pauses largely remove Rust's throughput advantage. Per-quote flushing is preserved; these results do not justify buffering accepted quotes indefinitely. [Bounded-load results](benchmarks/results/native-bounded.json) include each run and in-flight statistics.

In the single-tick stressed workload, Rust/TypeScript p99 was 12.13/36.71 µs and p99.9 was 27.88/66.63 µs. [Round-trip results](benchmarks/results/native-roundtrip.json) also cover quiet flow, both inventory limits and price bounds.

Rejection timing uses 40 sessions/case after 128 warm-up ticks and measures the first stderr diagnostic. Rust median rejection latency ranged from 20.88–28.67 µs versus TypeScript's 388.21–446.46 µs. Startup is separate: median 1.84 versus 46.87 ms. [Rejection and startup results](benchmarks/results/native-rejections.json) include all cases and p95.

## Native encoder optimization

A separate earlier Rust-versus-Rust experiment replaced general quote-object serialization with direct field writes into the existing buffered writer. The LF terminator and immediate flush were retained. The checked baseline source matches commit `27a2d23`; the encoding change is `12b8f2f`. This comparison is separate from the TypeScript/native and Wasm results above.

![Native Rust encoder throughput and p99 before and after optimization](docs/assets/performance/native-encoder.png)

Two sets of 16 paired sessions used the same stressed trace and alternate binary order; the second set flipped the starting order. Values below are **medians of 32 per-run results**, not pooled distributions.

| Reader | Quotes/s before → after | p99 before → after | p99.9 before → after |
|---|---:|---:|---:|
| Continuous | 803,810 → 1,042,286 | 2.54 → 1.99 ms | 2.63 → 2.12 ms |
| 8 ms pause | 204,668 → 203,724 | 10.19 → 10.55 ms | 10.25 → 10.61 ms |

Continuous-reader throughput improved in **31/32 pairs**, with a 29.7% increase in the median rate. The paused-reader rate slightly regressed (−0.5%), and its median tails worsened by about 3.5%. All runs are retained in the [first](benchmarks/results/native-encoder-first.json) and [reverse-order repeat](benchmarks/results/native-encoder-repeat.json) outputs; [computed medians](benchmarks/results/native-encoder-summary.json) drive the figure.

Pooled tails were less consistent: first-set p99/p99.9 went 2.56/2.80 → 3.32/14.25 ms, including one optimized session at 454k quotes/s with 14.85 ms p99.9. The unobserved cause is not attributed to a particular component. The repeat improved pooled p99/p99.9 from 2.87/3.13 → 1.97/2.46 ms. This outlier is not removed from the reported results.

Separate instrumented binaries measured median per-run mean encode time of 292 → 69 ns, while JSON parsing remained 314 → 335 ns and flushing 388 → 429 ns. These probes include clock overhead and are not the throughput-comparison binaries. They indicate where work moved, not exchange latency. [Stage summaries](benchmarks/results/native-stage-probes.json) preserve the measurements. Single-tick improvements were small/mixed: stressed median-of-run p99 was 11.81 → 11.65 µs, while pooled p99.9 went 15.67 → 16.46 µs; see [round-trip results](benchmarks/results/native-encoder-roundtrip.json).

## Strategy outcomes and risk

![Adaptive and fixed-width mixed-flow mean P&L and worst drawdown](docs/assets/performance/strategy-risk.png)

Tuning used seeds 1000–1499. Evaluation uses unseen seeds 5000–5999, 360 one-lot orders/run and identical flow for each strategy. P&L is in ticks; there are no fees, latency or queue-priority effects. The fixed-2 strategy is the tightest spread; fixed-4 is the best fixed width on the mixed-flow tuning seeds.

| Default flow | Adaptive mean P&L | Fixed-2 mean | Fixed-4 mean | Adaptive worst drawdown | Fixed-2 drawdown | Fixed-4 drawdown |
|---|---:|---:|---:|---:|---:|---:|
| Mixed | 367 | 207 | 403 | **731** | 2,325 | 2,424 |
| Quiet | 614 | 522 | 632 | **111** | 400 | 371 |
| Toxic | −4 | −738 | −292 | **825** | 4,414 | 4,012 |

The fixed-4 baseline earns more mean P&L in default quiet/mixed flow. The adaptive strategy's advantage is risk, not universal profitability. Sustained toxic flow can make every trading width unprofitable; stepping back is a valid outcome.

The [machine-readable strategy evaluation](benchmarks/results/strategy.json) contains all eleven default/perturbed-market rows, full summary statistics and the exact toxic-flow expectation by width. It is generated directly from the current Rust/Wasm CLI using `--json`.

## Execution-cost sensitivity

![Net P&L versus hypothetical cost per fill in quiet, mixed and toxic flow](docs/assets/performance/execution-costs.png)

`make bench-profit` evaluates the existing strategies on the same seeds 5000–5999, with full Rust/Wasm–TypeScript parity checks. It deducts hypothetical all-in costs of 0, 0.25, 0.5 and 1 tick on every one-lot fill, including both round-trip legs. These assumptions are not a venue fee schedule or an execution simulator. The strategy is unchanged and does not read future order flow. [Machine-readable results](benchmarks/results/profit-sensitivity.json) include every cost profile.

At **0.5 tick/fill** (1,000 independent sessions per flow):

| Flow | Adaptive mean net | Fixed-4 mean net | Adaptive losing sessions | Fixed-4 losing sessions | Adaptive worst net drawdown | Fixed-4 worst net drawdown |
|---|---:|---:|---:|---:|---:|---:|
| Quiet | 517.7 | 553.5 | 0.0% | 0.1% | 113.0 | 405.5 |
| Mixed | 299.1 | 313.3 | 2.0% | 17.6% | 756.5 | 2,456.5 |
| Toxic | −11.6 | −411.0 | 51.3% | 67.8% | 829.0 | 4,106.0 |

P&L and drawdown are in ticks. Net drawdown is recomputed on the cost-adjusted path, rather than subtracting fees from a gross drawdown statistic. Open inventory is marked at mid; terminal liquidation costs are excluded. Each session starts flat, so the stream is repeated testing, not a continuous account equity curve. No-trade P&L is zero. Zero observed losing sessions in one dataset is not a guarantee of future returns.

The [continuous view](README.md#continuous-mock-tests) adds selected-cost charts, losing-session rates, worst session outcomes and batch break-even cost per fill (`total gross P&L / total fills`). A negative break-even value means gross loss; it does not identify a profitable fee level. Cost analysis is outside the compute timer. Quote latency, queue priority and slippage-driven changes in fills remain unmodeled, so these are simulated mark-to-market outcomes, not live earnings.

For a future strategy comparison, [Avellaneda–Stoikov's original paper](https://math.nyu.edu/inmemoriam/avellaneda/HighFrequencyTrading.pdf) supplies an inventory-risk framework with quotes calibrated to execution probabilities. It is a candidate model, not a profit guarantee. It is not implemented here: price dynamics, arrival rates, risk aversion and horizon need a defensible calibration before claiming an improvement. We keep the existing rules and report their losses rather than introducing uncalibrated parameters.

## Reproduce

After the [local setup](README.md#local-development):

```sh
make test
make bench
make bench-replay
make bench-profit
make bench-agent
pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning ../benchmarks/scripts/quote-agents.mjs
pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning ../benchmarks/scripts/rejections.mjs
pnpm -C web --silent benchmark --json > benchmarks/results/strategy.json
pnpm -C web --silent benchmark:profit > benchmarks/results/profit-sensitivity.json
```

The matched historical comparison is identified by its two commit SHAs above. The current CLI compares the unchanged TypeScript oracle with the current validated Wasm adapter; it does not silently substitute the narrower numeric prototype.

The figures are committed PNGs and require no charting dependency to read or run the application. To regenerate them, install the optional pinned Matplotlib dependency in a separate environment and run:

```sh
python3 -m venv .venv-charts
.venv-charts/bin/python -m pip install -r benchmarks/requirements.txt
.venv-charts/bin/python benchmarks/scripts/render_charts.py
```

## Verification and limits

The layout migration is checked with Rust unit tests/formatting, native and Wasm Clippy, shared agent/replay/CLI tests, the production build, browser flows, and JSON/image/link validation. GitHub CI runs the same core commands; its remote status should be checked separately.

The full image build remains blocked on this machine by a full Docker VM disk. The required three-minute end-to-end initialization limit is unverified. Official venue integration, live opposing agents and independent review are also unverified. No live orders were sent. Neither local throughput nor simulator P&L establishes live trading performance.
