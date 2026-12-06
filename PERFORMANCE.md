# Performance and evaluation

**Three questions, kept separate: does the policy earn more, what risk does it take, and what does it cost to execute?**

The experimental default improves frozen mixed-flow terminal net P&L and limits toxic losses, while quiet drawdown and offline runtime fail their promotion gates. The current Rust application passes functional checks; its latest build used warm caches. Historical incumbent engine speedups remain valid for their recorded workloads and revisions.

| Evidence | What it measures | Result and boundary |
|---|---|---|
| Frozen profit-v1 final set | 5,000 paired sessions/regime, costs and terminal close | Mixed mean improved; toxic mean remains negative; quiet drawdown gate failed |
| Frozen offline runtime | Whole replay JSON responses, 10,000 samples/policy/engine/regime | All six p99/throughput comparisons failed their budgets |
| Final-source AMD64 package | Build, tests, selected evaluation, image and runtime checks | Functional PASS with warm caches; final-source cold timing unverified |
| Historical incumbent benchmarks | Wasm transfer, batches, native pipes and encoder | Measured improvements with separate methods; no candidate latency claim |

[Strategy evidence](#profit-improvement-experiment-v1-5-december-2026) · [Default integration](#experimental-default-selection-6-december-2026) · [Build and verification](#verification-and-limits) · [Historical engine benchmarks](#historical-engine-benchmarks) · [Reproduce](#reproduce)

All figures are generated from retained measurements. Sources, assumptions, uncertainty and failed checks sit beside the results. A user-selected default is not evidence that promotion gates passed.

## Profit improvement experiment v1 (5 December 2026)

**Frozen experiment decision (5 December): retain the incumbent default.** The validation-selected toxicity policy improved mixed-flow terminal net P&L, but failed the quiet-flow drawdown gate and the matched offline runtime budgets. Sustained toxic flow remained unprofitable. At that freeze, no candidate was integrated into native stdio, dashboard controls or the continuous mock. On 6 December the user explicitly selected the same frozen finalist as the application default; that selection is separate from the failed promotion decision. See the integration note below.

The [approved plan](docs/profit-improvement-plan.html) is the original proposal. This section records implementation and failed promotion evidence; it is not a profitability forecast.

### Execution and accounting

`src/domain/execution.rs` implements an offline one-lot cancel/replace model, independent of the existing single-prior-fill stdio protocol. The exogenous tape is generated once by seed without consulting strategy choices. The legacy generator RNG draws, quotes, points and ledgers remain identical at zero fee and zero delay. `web/src/reference/execution.ts` and `policy.ts` implement an independent oracle; complete ledgers match native Rust and Wasm exactly.

All cash, fees and account P&L use **integer quarter ticks**. Gross cash excludes fees; `netQuarters = cashQuarters + 4 * inventory * mid - feesQuarters`. Each one-lot fill records side (+1 buy, −1 sell), execution price, submission mid/sequence, fill mid/sequence, distance, fee, completed one-event markout and five-event diagnostic maturity. Five-event observations beyond the tape remain null. Policy input contains completed observations only, without hidden informed labels, future prices, incoming order or tolerance.

Terminal net is `midNet - abs(inventory) * (4 * closeTicks + feeQuarters)`. The synthetic terminal order closes at mid minus the penalty for a long position, mid plus the penalty for a short; terminal inventory is zero. The closing fee is charged once on every remaining lot. Opening and closing execution legs both pay costs. The older `costedReplay` helper rejects ledgers already carrying execution accounting.

An order submitted for event t activates at t + activationDelay. Replacement requests cancel all older active/pending orders, acknowledged at t + cancelDelay; due acknowledgments precede this event's incoming order. Before acknowledgment an old order can fill. Same-side active and pending orders, including outstanding cancellations, reserve capacity against ±12. Reduce-only orders additionally reserve against flat and cannot reverse inventory. At most one incoming one-lot order fills per event, oldest eligible order first. This is a declared synthetic execution assumption, not an exchange queue model.

### Frozen training and validation

The [experiment manifest](benchmarks/experiments/profit-v1.json) declares the complete 22-configuration search, splits, selection rule, costs/delays, stress cases, uncertainty and promotion gates. Prior scripts/results and local seed-range artifacts were checked before the new blocks were consumed. Previously inspected seeds 5000–5999 were used only for regression/runtime checks.

| Split | Seeds per regime | Sessions per regime | Purpose |
|---|---|---:|---|
| Training | 100000–101999 | 2,000 | Distance exposure, adverse displacement and event variance |
| Validation | 200000–201999 | 2,000 | One finalist, no held-out tuning |
| Final | 1000000–1004999 | 5,000 | Frozen finalist and all four permanent baselines |

The [calibration report](benchmarks/results/profit-v1/calibration.json) retains side-specific exposure denominators including non-fills, zero-fill buckets, all fit residuals and supported distances. Training probes fixed distances 1–12 on all three regimes. There were 51,040,979 exposed order-events and 8,353,299 fills across those probes. Exposure-weighted log-rate fits gave buy k=0.40538, sell k=0.40650 and symmetric pooled k=0.40594 ticks⁻¹ (R²=0.94336). The training sample variance was 16.13725 ticks²/event. A is an extrapolated event intensity, not a fill probability; the model mismatches the one-order/event jump simulator. Distances 10–12 had no fills and are excluded from log regression. A–S quotes beyond the largest distance supported on both sides (9 ticks) are disabled rather than extrapolated.

The event-time A–S formula uses gamma in ticks⁻¹, variance in ticks²/event and the actual declared remaining event count. Gamma=0 uses the analytical risk-neutral limit; other values use `ln_1p` / `Math.log1p`. Variance switches from the training prior to the sample variance of the last ≤32 completed moves after 16 observations. Quotes round outward, preserve a one-tick passive floor and obey the same reservations. No native wall-clock horizon was invented.

The [frozen complete grid](benchmarks/results/profit-v1/candidate-grid.json) contains two cost-floor, four markout, eight withdrawal/re-entry and eight A–S/overlay configurations. All overlay variants also enforce their declared 12-tick distance cap; cost-floor results therefore include that cap's effect and should not be interpreted as a fee-floor-only causal estimate. Memory is ≤32 matured fills per side, minimum 16 observations per exact distance, maximum age 80 events. Sparse/stale fallback is max(1 tick, 1.5× completed EWMA move, supported local training adverse mean). Coverage requires ≥100 exposed order-events and ≥16 fills at the exact side/distance. Withdrawal has a bounded cooldown plus calm-move re-entry; reduce-only actions allow at most two ticks estimated loss/lot.

[Validation results](benchmarks/results/profit-v1/validate.json) report every trial, not just the winner. Markout widening without withdrawal reached a higher mixed-flow mean, but 28.9% of its submitted quotes depended on unsupported fallback (98.6% in toxic flow); the frozen ≤5% support rule excluded it. A–S alone lost money in mixed and toxic flow at every tested gamma. The best supported mixed-flow validation result was `withdraw-w16-b1-c3`: 16-fill window, 0.25-tick buffer, three-event cooldown. Estimates still use the sparse/stale fallback frequently (86.2% of final mixed-flow submissions); these results do not establish that a dense online markout estimator adds value independently of its training prior and volatility fallback.

[Final freeze](benchmarks/results/profit-v1/final-freeze.json) records source/config hashes and the selected candidate **before** consuming final outcomes. No code/config tuning or new finalist was chosen after those outcomes.

### Held-out result and failed gates

![Frozen held-out mean terminal net P&L by regime for incumbent and finalist](docs/assets/performance/finalist-outcomes.png)

Primary assumptions: 360 events, hypothetical 0.5 tick per fill, one-event activation and cancel delays, two-tick terminal close penalty/lot plus closing fees. Independent sessions start flat. Values below are mean liquidated net ticks/session.

| Regime | Incumbent | Frozen finalist | Fixed-2 | Fixed-4 | No-trade | Paired improvement 95% CI |
|---|---:|---:|---:|---:|---:|---|
| Quiet | 416.33 | 439.94 | 275.32 | 442.31 | 0.00 | [21.86, 25.32] |
| Mixed | 121.36 | 165.25 | -205.56 | 17.26 | 0.00 | [39.75, 48.11] |
| Toxic | -269.36 | -15.04 | -1441.77 | -1063.43 | 0.00 | [243.89, 264.59] |

Mixed-flow finalist mean CI was [160.53, 169.91], and its paired difference from fixed-4 was [138.29, 157.81]. Quiet-flow difference from fixed-4 was [−5.33, 0.58], so superiority there is not established. Toxic-flow mean CI was [−16.05, −14.06]: this is **loss mitigation**, not profitable toxic-flow trading.

| Regime | Policy | Worst session | 5th percentile | Expected shortfall (worst 5%) | Losing sessions | Worst within-session drawdown, including close |
|---|---|---:|---:|---:|---:|---:|
| Quiet | Incumbent | 143.00 | 312.00 | 279.58 | 0.00% | 152.50 |
| Quiet | Finalist | 14.00 | 282.00 | 229.30 | 0.00% | 274.50 |
| Mixed | Incumbent | -1322.00 | -266.00 | -438.14 | 23.04% | 1789.00 |
| Mixed | Finalist | -1290.00 | -129.00 | -258.69 | 14.46% | 1799.50 |
| Toxic | Incumbent | -2299.00 | -995.00 | -1321.83 | 74.58% | 2385.00 |
| Toxic | Finalist | -430.00 | -86.00 | -132.66 | 58.66% | 505.00 |

![Finalist versus incumbent maximum drawdown ratios and the frozen 1.10× ceiling](docs/assets/performance/finalist-risk-gate.png)

The quiet-flow drawdown ratio was **1.80×**, above the frozen 1.10× ceiling. Quiet expected shortfall also worsened despite both policies having no losing sessions in this sample. Mixed drawdown was 1.006×; toxic drawdown and downside loss improved. The primary profit, positive mixed mean, quiet mean retention, toxic improvement and downside-loss gates passed; the all-regime drawdown gate failed. Zero observed losses in one regime is not a future loss guarantee.

The [full held-out report](benchmarks/results/profit-v1/final.json) includes gross/mid-net/terminal-net means, inventory, participation, cap blocks, reducing actions and all baselines. Ten thousand paired whole-session bootstrap resamples preserve shared session indices. Mean/difference intervals and uncertainty for expected shortfall, losing rate, worst session and drawdown are retained; extremes and tail intervals are sample-sensitive, not bounds on future risk. Secondary comparisons remain exploratory; there is no annualized Sharpe claim.

### Sensitivities and carried inventory

[Cost/delay/adversarial results](benchmarks/results/profit-v1/sensitivities.json) and raw rows cover 1,000 final seeds/regime/profile: costs 0/0.25/0.5/1 tick, terminal penalties 1/2/4 ticks, separate activation/cancel delays 0/1/3 events, three combined corners, three unseen informed-share/jump markets and all five predeclared synthetic adversaries. They were evaluated after selection without retuning.

Failures remain visible: in fake-calm-then-jump quiet flow the finalist's mean improvement was −94.40 ticks; bursty-execution differences were −142.01 mixed and −724.35 toxic; one-sided toxic flow was −5.74. The activation=3/cancel=1 profile cancels every pending quote before it becomes active, yielding no trades for both policies. Its zero P&L is inactivity, not evidence of profitable execution. These challenges retain one incoming lot/event and do not establish robustness to exchange bursts, real stale feeds or calibrated queue position.

[Connected-stream results](benchmarks/results/profit-v1/connected.json) carry inventory and policy across 3,600 events, 100 streams/regime, with one final close. Mixed means were 1,185.36 incumbent versus 1,704.15 finalist ticks/stream; the predeclared 360-event paired block-bootstrap improvement CI was [423.73, 613.62]. Toxic finalist mean remained −13.52. Blocks of 180/720 events are reported as sensitivity. The 360-event block choice was frozen from the training generator's regime persistence/session scale. The resampling uses observed paired net increments with the terminal charge applied once, conditional on observed actions; it is not a counterfactual policy rerun. These are connected accounts, unlike the continuous mock's independent repeated sessions.

### Matched runtime and transport limits

![Mixed-flow whole-replay native and Wasm p99 with the failed 1.20× budget marked](docs/assets/performance/finalist-runtime.png)

[Runtime results](benchmarks/results/profit-v1/runtime.json) use release native and Wasm builds, 200 warmups and 10,000 samples/policy/regime/engine, alternating incumbent/candidate order on identical seeds with JSON transfer and parse included. Timings are whole offline replay responses, **not** individual quote latency.

| Regime / engine | Incumbent p50 / p99 / p99.9 (µs) | Finalist p50 / p99 / p99.9 (µs) | p99 ratio | Throughput retained |
|---|---|---|---:|---:|
| quiet / native | 58.25 / 71.62 / 134.50 | 300.54 / 336.12 / 698.38 | 4.69× | 20.0% |
| quiet / wasm | 59.33 / 69.12 / 147.17 | 284.37 / 314.38 / 373.13 | 4.55× | 21.0% |
| mixed / native | 72.71 / 84.83 / 158.08 | 264.54 / 312.00 / 341.08 | 3.68× | 27.6% |
| mixed / wasm | 71.21 / 82.75 / 206.00 | 284.63 / 323.17 / 579.67 | 3.91× | 25.2% |
| stress / native | 75.08 / 86.21 / 107.83 | 152.04 / 171.46 / 201.25 | 1.99× | 50.0% |
| stress / wasm | 72.12 / 82.71 / 125.21 | 176.96 / 202.83 / 260.62 | 2.45× | 40.8% |

Every offline runtime comparison failed the ≤1.20× p99 and ≥90% throughput budget. Pause-reader checks retained every response after a requested 25 ms pause in 32 detailed native responses/policy/regime. Raw samples and sample counts are retained; p99.9 at 10,000 samples still has limited tail resolution. Candidate per-quote stdio latency was unmeasured at the freeze and remains an outstanding gate after integration; functional quote parity does not measure latency. The incumbent's framing, single-fill reconciliation, fresh-process reset and flushing remain covered by the native suite.

### Evidence and verification

Compressed line-delimited raw arrays retain a header row naming every column: [validation](benchmarks/results/profit-v1/validate.jsonl.gz), [final](benchmarks/results/profit-v1/final.jsonl.gz), [sensitivities](benchmarks/results/profit-v1/sensitivities.jsonl.gz), [connected](benchmarks/results/profit-v1/connected.jsonl.gz). [Runtime raw samples](benchmarks/results/profit-v1/runtime-samples.json.gz) and [artifact hashes](benchmarks/results/profit-v1/artifacts.json) make the results inspectable. Integer columns are quarter ticks; divide by four only when displaying money.

The new local commands are `make bench-experiment STAGE=train`, then `validate`, `final`, `sensitivities`, and `connected`; runtime uses `pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning ../benchmarks/scripts/profit-runtime.mjs`. The experiment stages intentionally refuse to overwrite existing evidence, and final/stress/runtime verify the frozen source/config hashes. Committed results should be inspected rather than silently rerun and relabeled held-out.

At the experiment freeze, `make test` passed eight Rust unit tests and 95 shared checks, including both native agents, full execution ledger parity, fees/closes, delayed cancel/fill races, effective+pending cap guards, estimator signs/maturity, prefix causality, bounded/stale windows, withdrawal/re-entry, reduce-only behavior, A–S formulas/limits, calibration denominators and CLI rejection. `make lint` and `make build` passed. The continuous mock tests passed repeated fresh-seed rounds, matched legacy ledgers, stream stopping and retained snapshots. The required legacy profit/replay benchmarks were rerun separately from candidate timing; their cost results retain the existing assumptions.

Independent technical/domain review is outstanding and is a required promotion gate. No official wire/feed/SDK/sandbox is available; cancellation/queue semantics here are offline assumptions. At the profit-experiment freeze, the full Docker image and three-minute initialization requirement were unverified because of the VM capacity problem; subsequent Docker verification is recorded below. No OFI, live orders, default policy change or external publication was performed as part of that frozen experiment. The later user-selected default is recorded separately below.

## Experimental default selection (6 December 2026)

The user explicitly selected `withdraw-w16-b1-c3` as the shipped Rust default. `src/domain/finalist-policy.json` copies the exact frozen policy, including all training coverage; no candidate, parameter or final-seed retuning was performed. The frozen `profit-v1` files remain unchanged, including `decision.json` with `promoted: false`, the historical incumbent default and failed offline runtime. Quiet-flow drawdown **1.80×** still exceeds the **1.10×** ceiling. Independent review and native candidate latency remain outstanding. This is a user selection, not evidence that promotion gates passed.

The Rust dashboard and `market-benchmark` use the existing quarter-tick execution engine with the frozen primary assumptions: 0.5-tick fee/fill, one-event activation and cancellation delays, and terminal close at 2 ticks/lot plus fee. Both selected strategies and fixed baselines receive identical tapes and execution assumptions. Dashboard replay charts show net marked value before closing; the 500-run table and CLI include terminal liquidation. Monetary display converts quarter ticks to ticks without losing half-tick values. `--strategy incumbent` remains available; `market-benchmark --reference` preserves the original no-fee/no-latency report and frozen 11-row fixture. All legacy packed-Wasm, TypeScript, React and mock comparisons retain their incumbent behavior explicitly.

The native stdio default feeds the same policy validated prior fills and their completed one-event markouts, with the frozen fee estimate. Its wire only allows immediate replacement and at most one fill from the prior quote; it cannot represent delayed active/pending orders. Zero-delay native quotes are checked against the independent TypeScript execution oracle, including withdrawal and causal maturation. This does not establish equivalence to the delayed offline venue or live execution. Missing `policy` in `profit-replay`/Wasm execution selects the finalist; explicit policies and rejection checks remain intact.

The rewrite's half-even display regression is fixed: seed 314's legacy 12.5% adverse rate displays 13%, browser formatting uses `Intl.NumberFormat`, and the original CLI's percentage ties round consistently. Historical latency/P&L charts above describe the incumbent and their recorded source revisions; they do not measure this new default.

## Verification and limits

![Warm AMD64 build and verification phases with explicit cold timing limitation](docs/assets/performance/build-verification.png)

[Machine-readable build verification](benchmarks/results/build-verification-2026-12-06.json) preserves durations, cache state, platform, image identity, resource assumptions and tested source hashes. These are recorded measurements, not a new benchmark run. The packaged image is 22.52 MB, uses the `nginx` account and passed actual AMD64 ELF checks under emulation. HTTP readiness was 0.686 seconds after container launch; browser paint and initialization are outside that measurement.

The layout migration is checked with Rust unit tests/formatting, native and Wasm Clippy, shared agent/replay/CLI tests, the production build, browser flows, and JSON/image/link validation. GitHub CI runs the same core commands; its remote status should be checked separately.

The production path uses Rust for the native agent, held-out benchmark and Rust/Wasm dashboard, without Node, pnpm, React, Tailwind or a JavaScript chart package in its build. The default runs 16 Rust unit/invariant/UI-state checks and nine native integration checks; all pass locally. The optional suite preserves the 95 original checks and adds three exact frozen-default/TypeScript/native/Wasm checks (98 pass, no skips). Original fixture/text checks retain the 11-row reference report.

The latest completed fully cold AMD64 run before the default change passed all functional checks in **365.719 seconds** (361.061 seconds build). It included all initially missing packages/tool downloads, the then-current 15+7 Rust tests, native/Wasm/dashboard compilation, benchmark, image load and runtime checks; no build step was cached. This exceeds 180 seconds and establishes no cold speedup. Its source predates the default/rounding integration, so it does not certify final-source cold time. Final-source cached AMD64 verification passed: all 16+9 Rust checks, selected native benchmark, default/incumbent protocol fixtures, nonroot Nginx, static assets and Wasm MIME/magic. Build took 142.463 seconds and the complete build/smoke procedure 203.646 seconds on the warm builder. Integrated-browser checks on the packaged app matched nine independent TypeScript cases, including both strategies, regimes, baseline widths, slider/seed bounds and half-tie rounding; keyboard controls and 320/390/1440px layouts passed. These are functional results only: exact cold `make run`, repeated cold timing and independent review remain open.

On the earlier exact `a75b9524…` Dockerfile, a complete cold AMD64 run took 206.87 seconds and passed all functional checks. A later unchanged-source attempt failed during tool acquisition after 316.89 seconds, before compilation, following connection/low-throughput timeouts and a TLS disconnect. Earlier runs also recorded sub-three-minute results. These variable-network observations establish neither a reliable time ceiling nor current-build compliance. Cached build timings are not presented as cold results. Docker/BuildKit are preinstalled on the unchanged 2-CPU/2-GB VM; native AMD64 hardware performance remains unmeasured.

The build downloads required pinned Rust components with checksum-verified parallel ranges and uses the bundled linker. The Rust dashboard preserves controls, metrics, 500-seed comparisons, P&L/inventory views, tooltips and accessible keyboard interactions. TypeScript/native/Wasm comparisons and the original React UI remain available as developer tools. Download speeds remain environment-dependent. Docker/BuildKit are preinstalled, so this is not a pristine-machine installation test. Unrelated images, containers and volumes are preserved. Official venue integration, live opposing agents and independent review remain unverified. No live orders were sent. Neither local throughput nor simulator P&L establishes live trading performance.

## Historical engine benchmarks

These measurements describe the incumbent engine and recorded revisions from 5 December. They do not time the new default policy. Replacing per-point JSON with owned numeric arrays improved full replay transfer without changing the reference result shape. Native pipe and encoder measurements use separate workloads; their units and latency scopes must remain separate.

### Environment and provenance

| Parameter | Recorded value |
|---|---|
| Hardware | Apple Silicon, Mac15,12 |
| OS | macOS arm64 |
| Runtime | Node 22.17.0; pnpm 10.13.1 |
| Rust | 1.94.1, release mode; `wasm32-unknown-unknown` |
| Bindings | wasm-bindgen 0.2.130 |
| Measured incumbent revision | `f7d8e6d7017d8724a9f609d00770b9431829d8e3` |
| Previous JSON implementation | `ced91c5f0c47bf3d8dd7b3000f9d0fa6777ab374` |
| Measurement date | 5 December 2026 |

The timing results were captured before the repository-layout change. Strategy and replay algorithms were not changed by the split; builds and behavioral checks are rerun at the new paths. [Recorded metadata](benchmarks/results/metadata.json) identifies the exact versions and scope. Committed JSON files contain measured summaries; per-call replay arrays are omitted. No missing samples, confidence intervals or profiler traces are fabricated.

### Full replay latency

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

#### Why it improved

The original mixed-flow probe spent a median 64.88 µs in simulation plus JSON encoding, then another 62.08 µs parsing. The replacement sends numeric values directly through existing wasm-bindgen support and reconstructs the same object shape. No worker, unsafe memory view, cache or new application dependency was required.

A four-way prototype measured mixed medians of 128.83 µs for JSON Wasm, 103.25 for serde-wasm-bindgen, 25.75 for TypeScript and 8.21 for the direct numeric prototype. That prototype used a narrower binding than the final validated API; its 8.21 µs result is not presented as the final API's timing. [Candidate results](benchmarks/results/transfer-candidates.json) and [library decisions](docs/performance-library-notes.md) document the comparison.

### Aggregate simulation and throughput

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

### Native execution and backpressure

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

### Native encoder optimization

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

### Strategy outcomes and risk

![Adaptive and fixed-width mixed-flow mean P&L and worst drawdown](docs/assets/performance/strategy-risk.png)

Tuning used seeds 1000–1499. Evaluation uses unseen seeds 5000–5999, 360 one-lot orders/run and identical flow for each strategy. P&L is in ticks; there are no fees, latency or queue-priority effects. The fixed-2 strategy is the tightest spread; fixed-4 is the best fixed width on the mixed-flow tuning seeds.

| Default flow | Adaptive mean P&L | Fixed-2 mean | Fixed-4 mean | Adaptive worst drawdown | Fixed-2 drawdown | Fixed-4 drawdown |
|---|---:|---:|---:|---:|---:|---:|
| Mixed | 367 | 207 | 403 | **731** | 2,325 | 2,424 |
| Quiet | 614 | 522 | 632 | **111** | 400 | 371 |
| Toxic | −4 | −738 | −292 | **825** | 4,414 | 4,012 |

The fixed-4 baseline earns more mean P&L in default quiet/mixed flow. The adaptive strategy's advantage is risk, not universal profitability. Sustained toxic flow can make every trading width unprofitable; stepping back is a valid outcome.

The [machine-readable strategy evaluation](benchmarks/results/strategy.json) contains all eleven default/perturbed-market rows, full summary statistics and the exact toxic-flow expectation by width. It records the incumbent reference. Reproduce that no-fee/no-latency contract with `market-benchmark --reference --json`; the default CLI now evaluates the selected costed policy.

### Execution-cost sensitivity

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

For a future strategy comparison, [Avellaneda–Stoikov's original paper](https://math.nyu.edu/inmemoriam/avellaneda/HighFrequencyTrading.pdf) supplies an inventory-risk framework with quotes calibrated to execution probabilities. It is a candidate model, not a profit guarantee. An offline event-time challenger is now implemented and calibrated in the experiment below. It does not replace the native strategy or assume an undeclared wall-clock horizon.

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
.venv-charts/bin/python benchmarks/scripts/render_charts.py --submission
```
