**Submission Header:** Problem 3 – Adversarial Market-Making Agent
**Candidate Name:** Mokshagna Reddy
**Institution & Roll Identifier:** Vellore Institute Of Technology Chennai | 23BCE1997
**GitHub Repository Link:** https://github.com/moKshagna-p/yubi (private; confirm reviewer access)
**Target Commit Hash:** _[Fill the frozen implementation SHA before submission]_

## 1. Problem Definition
Earn spreads from ordinary orders while limiting adverse-selection losses and inventory exposure. Sustained informed flow can make every trading width unprofitable; profitability is measured across unseen simulated markets, not promised in every regime.

## 2. Solution Approach with Use Case
1. Run `make run`: build, test, print the held-out evaluation and open http://localhost:8000.
2. Compare adaptive quotes with fixed 2-tick and tuned 4-tick baselines on identical orders.
3. Change flow, seed, informed share and jump size; inspect P&L, inventory, drawdown and adverse fills.

Before observing each order, width is `2 + round(1.5 × EWMA(|move|))`; EWMA weights the newest move by 0.2. Inventory shifts quotes one tick per three lots. Wider quotes during volatile bursts sacrifice fills to reduce toxic execution. A ±12-lot cap disables the exposed side.

## 3. User Interface Design
React controls, KPI cards, P&L/inventory charts and a 500-seed comparison use Rust/Wasm. Initialization failures display an error. A separate loopback mock venue demonstrates fills, inventory limits and execution speed.

## 4. System Architecture & Technical Approach
`src/domain/quoting.rs` shares quote math between the native sequential agent and replay. `src/domain/replay.rs` generates seeded LCG orders, regime changes, one-lot fills, cash/inventory ledgers and sample-statistic summaries. Quotes use completed events only; hidden market parameters never reach the strategy. `src/adapters/wasm.rs` exposes the replay through `web/src/wasm/market.ts` to the dashboard and CLI. The unchanged TypeScript replay is the parity oracle. Lockfiles and exact dependencies/base-image digests pin builds; README documents tool setup and the mock wire contract.

## 5. Invariants, Concurrency & Edge Conditions
Tests enforce |inventory| ≤12, one-lot fills, fill/inventory reconciliation, cash + inventory × mid P&L, recomputed drawdown and deterministic seeds. Full Rust/Wasm points and ledgers match TypeScript exactly; aggregates match within 1e−10 across regimes, perturbed markets, both baselines and 32-bit seed boundaries.

Both native agents face fragmented UTF-8, LF/CRLF, the 4,096-byte payload bound, malformed/nonfinite JSON, skipped sequences, unquoted fills, both caps and fresh-process recovery. Invalid input fails closed; accepted quotes flush immediately. Each process owns one sequential session; replays share no mutable state. Verification: 82 shared tests and Rust rounding tests pass.

## 6. Empirical Benchmarks & Performance Metrics
Apple Silicon Mac15,12; macOS arm64; Rust 1.94.1 release/Wasm, Node 22.17.0, pnpm 10.13.1. Tuning seeds 1000–1499; evaluation 5000–5999, 360 orders/run, no fees/latency. Adaptive / fixed-2 / fixed-4 mean P&L (ticks):

| Flow | Mean P&L | Maximum drawdown |
|---|---|---|
| Mixed | 367 / 207 / 403 | 731 / 2325 / 2424 |
| Quiet | 614 / 522 / 632 | 111 / 400 / 371 |
| Toxic | −4 / −738 / −292 | 825 / 4414 / 4012 |

`pnpm -C web --silent benchmark:replay` alternates matched engine order. Two passes, each 32 paired 1,000-run batches/scenario, favor Wasm in every pair. Repeat mixed batch median: TypeScript 27.34 ms versus Wasm 5.79 ms. Full 361-point replay median/p99: 25.92/94.88 µs versus 11.46/15.00 µs (10,000 calls); transfer/object reconstruction included, initialization excluded. Native bounded-load throughput: Rust 1.01M versus TypeScript 344k quotes/s; p99 2.29 versus 8.22 ms. With 8 ms reader pauses: 206k versus 203k quotes/s; p99 10.69 versus 12.21 ms. PERFORMANCE.md gives figures, methods and reproduction commands.

## 7. Trade-Off Analysis & Scalability Limits
Rules stay explainable; unseen markets test generalization. Fixed-4 earns more in default calm/mixed flow; adaptive improves risk, not universal profit. Replays transfer compact numeric arrays, preserving complete chart results without JSON. At 10× replay demand, JavaScript object reconstruction and main-thread rendering are likely bottlenecks; move batches to a worker if measured demand warrants it. Native pipes/reader pauses dominate execution throughput; partition independent sessions before changing per-quote flush semantics. Separate cost sensitivity deducts hypothetical per-fill haircuts; venue fees, queue priority, latency and multi-lot execution remain unmodeled.

Official integration needs the venue specification/SDK and sandbox; reconnect/resync/cancellation and live opposing agents remain unverified. Full Docker initialization and the PDF's three-minute requirement remain unverified because Colima is full. Independent review remains outstanding.

## 8. AI Assistance Audit Log
Recorded utilities: OpenAI Codex and Claude Code; this audit uses GPT-6.1-Sol. Earlier engine versions require confirmation. An AI comparison omitted the stronger fixed-width baseline. Testing widths 1–12 exposed fixed-4's higher mean profit; adding it corrected the claim to risk-adjusted performance. An AI sweep also reused Node's cached strategy module; unique module paths exposed differing results and corrected tuning.
