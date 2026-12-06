**Submission Header:** Problem 3 – Adversarial Market-Making Agent<br>
**Candidate Name:** Mokshagna Reddy<br>
**Institution & Roll Identifier:** Vellore Institute Of Technology Chennai | 23BCE1997<br>
**GitHub Repository Link:** https://github.com/moKshagna-p/yubi<br>
**Target Commit Hash:** `5c4f94bb9d4cf3c84cb94e3216c88b3832bffb86` (tested implementation). The final documentation snapshot SHA accompanies the coordinator submission.

## 1. Problem Definition

Earn spreads while controlling inventory and adverse selection. Measure profit, drawdown, costs and runtime together. Synthetic results cannot guarantee live returns.

## 2. Solution Approach with Use Case

1. Run `make run`: build, test, evaluate and serve http://localhost:8000.
2. Select experimental/incumbent quotes; compare fixed 2/4-tick baselines on identical tapes.
3. Change market/seed controls; inspect P&L, inventory, drawdown and adverse fills.

Default `withdraw-w16-b1-c3` adds causal markouts, learned training coverage, widening, withdrawal and bounded reduce-only quotes. A 16-fill window bounds memory; a three-event cooldown controls re-entry. The incumbent remains selectable.

## 3. User Interface Design

Rust/Wasm provides controls, metrics, responsive P&L/inventory charts and 500 paired runs. Replay shows net marked value; benchmarks include closing costs. Keyboard inspection, tooltips, validation and loading errors are supported. React/comparison tools remain optional.

## 4. System Architecture & Technical Approach

Rust separates quoting, policy, seeded tapes and execution. Incumbent width is `2 + round(1.5 × EWMA(|move|))`, with newest-move weight 0.2 and one-tick skew/three lots. Policies receive completed observations without hidden informed labels or future orders.

Integer quarter-tick accounting uses `netQ = cashQ + 4 × inventory × mid − feesQ`. Active/pending orders reserve capacity; liquidation charges remaining inventory once. Dashboard/benchmark assumptions are 0.5 tick/fill, one-event activation/cancel delays and a 2-tick close penalty/lot plus fee. Native stdio replaces immediately and matures confirmed fills next tick; delayed cancellations are unavailable.

Sequential sessions avoid locks; owned Wasm buffers retain reference results. Dependencies/images/tools are pinned. Production needs no Node/pnpm/Python.

## 5. Invariants, Concurrency & Edge Conditions

Enforce ±12 inventory, pending-order reservations, one-lot fills, fill/inventory reconciliation, fee/close identities and deterministic seeds. Independent TypeScript/native/Wasm ledgers match exactly; aggregate tolerances are 1e−10.

Tests cover causal prefixes, estimator maturity/expiry, withdrawal, reduce-only actions, cancel/fill races, seed bounds, malformed/nonfinite JSON, UTF-8 and 4,096-byte framing. Invalid input fails closed; accepted quotes flush. 25 Rust/98 optional checks pass without skips; browser checks cover nine oracle cases, keyboard and mobile.

## 6. Empirical Benchmarks & Performance Metrics

Frozen final evaluation: 5,000 sessions/regime, seeds 1000000–1004999, 360 events/session; training/validation are disjoint. Mean terminal net P&L, ticks/session:

![Frozen terminal net P&L by regime with incumbent and finalist](docs/assets/performance/finalist-outcomes.png)

| Flow | Incumbent | Finalist | Paired improvement 95% CI |
|---|---:|---:|---|
| Quiet | 416.33 | 439.94 | [21.86, 25.32] |
| Mixed | 121.36 | 165.25 | [39.75, 48.11] |
| Toxic | −269.36 | −15.04 | [243.89, 264.59] |

10,000 paired session-bootstrap resamples preserve shared indices. Environment: Apple M3/Mac15,12, macOS arm64, Rust 1.94.1 release/Wasm, Node 22.17.0, pnpm 10.13.1. Mixed native offline p99: incumbent/finalist 84.83/312.00 µs for whole-response JSON transfer/parse; candidate per-quote latency is unmeasured.

![Warm build and complete verification durations with cold limitation](docs/assets/performance/build-verification.png)

Final AMD64 build/tests/image load: 142.46 seconds with warm caches; build plus smoke checks: 203.65 seconds. VM: 2 CPUs/2 GB, ARM64 host with AMD64 emulation. Historical cold run: 365.719 seconds, before integration. Final-source cold timing and three-minute compliance remain unverified. [Methods and records](PERFORMANCE.md).

## 7. Trade-Off Analysis & Scalability Limits

Quiet drawdown is 1.80× incumbent against a 1.10× ceiling; offline runtime gates failed and toxic mean remains negative. Default selection leaves this evidence unchanged. Independent review and venue/live-opponent compatibility remain outstanding.

At 10× demand, main-thread simulation/SVG may bottleneck; measured demand would justify worker batches. Partition independent sessions under reader backpressure while preserving flushing. Venue fees, queue priority and multi-lot execution remain uncalibrated.

## 8. AI Assistance Audit Log

OpenAI Codex only (candidate-confirmed); current audit: GPT-6.1-Sol. AI omitted the stronger baseline. A 1–12 width sweep exposed fixed-4 and corrected the profit claim. Intl formatting/regression checks fixed a reproduced half-even percentage error.
