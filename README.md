# Yubi Market Maker

[![CI](https://github.com/moKshagna-p/yubi/actions/workflows/ci.yml/badge.svg)](https://github.com/moKshagna-p/yubi/actions/workflows/ci.yml)

An inventory-aware market-making agent for **Problem 3: Adversarial Market-Making Agent** in the Yubi Engineering Campus Challenge. Rust powers the native quoting process and the WebAssembly replay engine; a React dashboard makes the strategy, risk limits and held-out comparisons inspectable.

The agent widens quotes as volatility rises, leans against inventory and disables the exposed side at ±12 lots. It is evaluated against fixed 2-tick and tuned 4-tick strategies on identical order flow. The adaptive strategy improves risk in the default market; the 4-tick baseline still earns more mean P&L in calm and mixed flow.

[Performance report](PERFORMANCE.md) · [Architecture](docs/architecture.md) · [Mock protocol](docs/protocol.md) · [Submission](SUBMISSION.md)

[Profit improvement plan](docs/profit-improvement-plan.html): research-backed proposals, implementation stages and evaluation gates. These strategy changes are not implemented.

![Full replay median and p99 latency: previous JSON Wasm, TypeScript and current Rust Wasm](docs/assets/performance/replay-latency.png)

The chart shows a matched local benchmark, including complete result construction and Wasm transfer. Methods, all scenarios, tails, limitations and machine-readable results are in [PERFORMANCE.md](PERFORMANCE.md).

## Quick start

With Docker and Make installed:

```sh
make run
```

The image builds and tests both native agents and the Rust/Wasm replay, prints the held-out evaluation, and serves the dashboard at **http://localhost:8000**. Change the host port with `make run PORT=8010`.

The full container build and the assignment's three-minute cold-start requirement remain unverified on the current machine because its Docker VM disk is full. Local build, tests and browser checks are verified; this limitation is tracked in the [submission checklist](docs/submission-checklist.md).

### Local development

Prerequisites: Rust/rustup, Node **22.17.0**, pnpm **10.13.1** and Make. `rust-toolchain.toml` selects Rust **1.94.1**, rustfmt, Clippy and the Wasm target. JavaScript and Cargo dependencies are locked; the Wasm CLI version is fixed.

```sh
make setup        # Install dependencies and wasm-bindgen CLI 0.2.130
make test         # Rust unit tests, both native agents, replay parity and CLI output
make build        # Release Rust executable and production dashboard
make dev          # Vite development server; open the URL it prints
```

Generated Wasm bindings live in ignored `web/src/wasm/generated/`; Cargo output lives in `target/`. Development, build, test and benchmark commands generate the bindings automatically. No Python API is required.

### Native agent

The agent is a sequential stdin/stdout process using the repository's local mock protocol:

```sh
cargo build --release --locked
printf '%s\n' '{"type":"tick","seq":1,"mid":1000,"inventory":0,"fill":null}' \
  | target/release/quote-agent
```

Expected response:

```json
{"ask":1002,"bid":998,"seq":1,"type":"quote"}
```

Every accepted tick flushes one quote. Invalid framing, sequence, inventory or fills stop the session. See the [complete wire contract and recovery rules](docs/protocol.md).

## Commands

| Command | Purpose |
|---|---|
| `make run` | Build/test the container, print the evaluation, serve the dashboard |
| `make setup` | Install pinned web dependencies and the Wasm CLI |
| `make build` | Build the release agent and dashboard |
| `make test` | Run Rust tests and the shared TypeScript/native/Wasm checks |
| `make lint` | Check Rust formatting, native/Wasm Clippy and web lint |
| `make bench` | Evaluate unseen seeds and perturbed markets |
| `make bench-replay` | Compare TypeScript and Rust/Wasm throughput and latency tails |
| `make bench-profit` | Emit net P&L, losses and drawdown under hypothetical per-fill costs as JSON |
| `make bench-agent` | Compare native throughput under continuous and paused readers |
| `make demo` | Start the loopback mock venue; continuous quiet/mixed/toxic tests at http://127.0.0.1:4317/live |
| `pnpm -C web --silent benchmark --json` | Emit the held-out strategy evaluation as JSON |

`make test` enables the native Rust executable. Running `pnpm -C web test` directly covers the TypeScript agent and Rust/Wasm replay; set `RUST_QUOTE_AGENT` to include native Rust parity.

## Continuous mock tests

Run `make demo` and open **http://127.0.0.1:4317/live**. Start runs all three market regimes together, with 100 fresh independent sessions per regime each round. Every full Rust/Wasm replay is checked against TypeScript on the same seed and the ±12-lot inventory ceiling is enforced. The view shows per-session net P&L, batch drawdown, losing-session rates, worst sessions, break-even cost per fill, the latest session path and rolling compute-latency/throughput measurements. Compare adaptive, fixed-4 and no-trade results. Select a hypothetical all-in execution cost of 0, 0.25, 0.5 or 1 tick per one-lot fill (0.5 by default). Both legs incur costs; drawdowns and charts use the selected cost.

These are cost sensitivities, not calibrated exchange economics. Open positions are marked at mid; terminal liquidation costs, quote delay, queue priority and execution slippage are not modeled. Sessions restart flat rather than forming a continuous trading account. Negative break-even cost means the batch lost money even before costs. `make bench-profit` reproduces the same analysis over seeds 5000–5999; [results and limitations](PERFORMANCE.md#execution-cost-sensitivity) explain the scope. No trading algorithm promises profit.

Stop ends measurement and retains the last completed results. Other tabs can observe the active run without starting competing benchmark loops. Closing the originating tab also stops its run. A failed check stops the run and keeps the failure visible. Each new run starts its seed sequence at 5000; windows hold at most 10,000 measured calls per engine/market. Warm-up, transport, validation, rendering and pacing are excluded from the compute timer; full replay construction and Wasm transfer are included. These are local repeated mock sessions, with no live orders.

## Repository layout

```text
Cargo.toml / Cargo.lock       Rust crate and exact dependency graph
src/
  lib.rs                     Public library facade
  main.rs                    Process entry point
  domain/
    quoting.rs               EWMA, rounding, distances and inventory limit
    replay.rs                Seeded flow, fills, ledgers and statistics
  adapters/
    stdio.rs                 Native framing, session validation and transport
    wasm.rs                  Validated WebAssembly exports
web/src/
  main.tsx                   Browser entry point
  app/                       Application loading and failure states
  features/market-making/    Dashboard and replay chart
  components/                Shared tooltip and UI controls
  wasm/                      Wasm adapter and ignored generated bindings
  reference/                 Independent TypeScript quote/replay oracle
  styles/                    Global styles and theme
  lib/                       Shared class-name utility
scripts/                     Build automation
tools/                       Mock venue and reference quote process
tests/
  agent/                     Wire protocol, fills and recovery
  replay/                    Invariants and Rust/Wasm parity
  benchmarks/                Command-output checks
benchmarks/
  scripts/                   Evaluation, timing and chart-generation commands
  results/                   Measured summaries and provenance
docs/                        Architecture, protocol and submission checklist
deploy/                      Static dashboard runtime configuration
PERFORMANCE.md               Methods, figures, exact values and limitations
SUBMISSION.md                Assignment write-up, within 800 words
```

The TypeScript replay and quoting implementation are retained as independent test oracles and performance baselines. They are not shipped as a second dashboard engine.

## Strategy and guarantees

- **Quote before observing the next event.** Width is `2 + round(1.5 × EWMA(|move|))`; the newest move has weight 0.2.
- **Reduce inventory exposure.** Quotes shift one tick per three lots held. A side is disabled if a one-lot fill would exceed ±12 lots.
- **Reconcile every fill.** A fill must match the previous quote and the reported inventory change. Sequence gaps and inconsistent state fail closed.
- **Verify numerical behavior.** Full replay points and ledgers match the TypeScript oracle exactly; aggregate floating-point statistics match within `1e-10` across regimes, seed boundaries and perturbed markets.

The simulator models one-lot execution without fees, latency, queue position or competing agents. No official Yubi wire specification, SDK or sandbox was supplied; tournament integration, reconnect/resync and cancellation remain unverified. No live orders are sent.

## Problem 1 archive

The original bond-pricing assignment is preserved separately on [`feat/bond-pricing-engine`](https://github.com/moKshagna-p/yubi/tree/feat/bond-pricing-engine), at the former `main` commit `551f24b270a0f369583f3326a0a75115d87a962c`. That branch retains its Python engine, datasets, tests, dashboard and original execution commands. `main` is dedicated to Problem 3.
