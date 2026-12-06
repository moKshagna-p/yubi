# Yubi Market Maker

**Quote the spread. Measure adverse selection. Step back when the evidence runs out.**

A Rust implementation of **Problem 3: Adversarial Market-Making Agent** for the Yubi Engineering Campus Challenge. One domain library powers a native quoting process, a costed execution simulator and a Rust/WebAssembly dashboard. An independent TypeScript engine checks the results.

[Run it](#run-it) · [Performance and methods](PERFORMANCE.md) · [Architecture](docs/architecture.md) · [Wire protocol](docs/protocol.md) · [Submission](SUBMISSION.md)

![Frozen held-out mean terminal net P&L for incumbent and experimental finalist across quiet, mixed and toxic flow](docs/assets/performance/finalist-outcomes.png)

The selected default is **`withdraw-w16-b1-c3`**, the validation-selected experimental finalist. It combines incumbent volatility/inventory quotes with completed markouts, training coverage, withdrawal and bounded reduce-only actions. The incumbent remains selectable. [Frozen data and uncertainty](PERFORMANCE.md#profit-improvement-experiment-v1-5-december-2026) include all baselines and failed gates.

| At a glance | Verified behavior |
|---|---|
| Position limit | ±12 lots; offline reservations include active and pending orders |
| Accounting | Integer quarter ticks; fees and terminal closing costs charged explicitly |
| Production | Rust native agent, native benchmark and Rust/Wasm dashboard |
| Checks | 16 Rust unit/invariant/UI-state + 9 native integration; 98 optional comparison checks; zero skips |
| Default selection | Explicit user selection; frozen promotion gates remain failed or outstanding |

## Run it

With Docker and Make installed:

```sh
make run
```

Open **http://localhost:8000**. The command builds and tests an AMD64 image, evaluates sample data, prints the benchmark and serves the dashboard through unprivileged Nginx. The production build needs **no Node, pnpm or Python**. Use `make run PORT=8010` to change the host port or `PLATFORM=linux/arm64` for ARM64.

![Verified warm AMD64 build duration, complete verification duration and test counts, with cold timing limitation](docs/assets/performance/build-verification.png)

The latest final-source build took **142.46 seconds with warm caches**; build plus runtime verification took **203.65 seconds**. The latest fully cold run, before default integration, took **365.719 seconds**. The assignment's three-minute cold initialization requirement remains unverified. [Timing scope and machine-readable evidence](PERFORMANCE.md#verification-and-limits) keep those measurements separate.

## Inspect the behavior

The dashboard opens with the experimental strategy selected. Switch to **Incumbent**, choose quiet/mixed/toxic flow, adjust informed participation and jump size, or replay a specific seed. Compare with fixed 2-tick and 4-tick quotes; inspect P&L, inventory, adverse fills, drawdown and 500 paired runs. Keyboard navigation, chart inspection, tooltips, seed validation and mobile layouts are supported.

The replay chart shows **net marked P&L before terminal close**. The benchmark table includes **terminal liquidation**. Both selected strategies and fixed baselines receive identical tapes and execution assumptions: 0.5 tick/fill, one-event activation/cancel delays, and a 2-tick close penalty per remaining lot plus fee.

The native stdio process has a smaller contract: immediate replacement and at most one confirmed fill from the preceding quote. The next tick matures that fill's markout. Its fixed fee estimate matches the frozen policy; the wire does not model pending-order acknowledgments. See the [mapping, validation and recovery rules](docs/protocol.md).

## What the results establish

The frozen final experiment used **5,000 sessions per regime**, selected after disjoint training and validation. Mixed-flow mean terminal net improved, and toxic losses fell substantially. Toxic mean P&L remained negative. Quiet maximum drawdown increased to **1.80×** the incumbent, exceeding the **1.10×** gate. Every matched offline runtime comparison failed its budget.

The user selected the finalist as default on 6 December. That choice does not change the frozen evidence. **Independent review and native candidate per-quote latency remain outstanding.** Official venue integration and live opposing-agent performance are unverified; no live orders have been sent.

## Local development

`rust-toolchain.toml` selects Rust **1.94.1**, formatting, Clippy and the Wasm target. Bindings use wasm-bindgen **0.2.130**. Cargo dependencies, JavaScript reference dependencies, image digests and downloaded tool archives are pinned.

```sh
make setup       # Install the pinned wasm-bindgen CLI
make build       # Release native executables and Rust/Wasm dashboard
make test        # Rust unit, invariant, protocol and benchmark checks
make lint        # Formatting plus native/Wasm Clippy with warnings denied
make bench       # Selected costed strategy, seeds 5000–5999
```

Generated bindings, dashboard bundles and Cargo output remain ignored. `make test` and `make bench` run without Node or Wasm tooling. `make dev` uses the Docker-backed production dashboard.

### Native protocol

```sh
cargo build --release --locked
printf '%s\n' '{"type":"tick","seq":1,"mid":1000,"inventory":0,"fill":null}' \
  | target/release/quote-agent
```

```json
{"ask":1004,"bid":996,"seq":1,"type":"quote"}
```

Each accepted tick flushes a quote. Invalid framing, sequence, price, fill or inventory reconciliation stops the session. Start a fresh process to reset state.

| Selection | Command |
|---|---|
| Original native policy | `target/release/quote-agent --strategy incumbent` |
| Costed incumbent benchmark | `target/release/market-benchmark --strategy incumbent` |
| Original no-fee/no-delay evaluation | `target/release/market-benchmark --reference` |
| Selected costed JSON report | `target/release/market-benchmark --json` |

Offline `profit-replay` and Wasm `simulate_execution` default to the finalist when `policy` is omitted. An explicit `{ "kind": "adaptive" }` selects the incumbent. Unsupported fields and invalid settings are rejected.

## Independent references and comparison tools

The original React UI, packed Wasm replay API, TypeScript engine and mock venue remain available. These comparisons explicitly retain the incumbent so historical parity and performance measurements keep their meaning. Optional tools require Node **22.17.0** and pnpm **10.13.1**.

| Command | Purpose |
|---|---|
| `make setup-reference` | Install pinned optional dependencies |
| `make test-reference` | Run all 98 TypeScript/native/Wasm checks |
| `make build-reference` / `make dev-reference` | Build or open the original React UI |
| `make lint-reference` | Lint optional web/reference tools |
| `make bench-replay` | Compare incumbent TypeScript and Wasm workloads |
| `make bench-agent` | Compare incumbent native/TypeScript quotes under reader backpressure |
| `make bench-profit` | Evaluate hypothetical per-fill cost sensitivity |
| `make demo` | Loopback walkthrough, speed tests and continuous mock at port 4317 |

### Continuous mock tests

The continuous mock runs fresh independent sessions, validates complete ledgers against TypeScript and retains bounded timing histories. Start/stop and client disconnects control the single active run. Its marked-at-mid cost sensitivity has no delayed execution or terminal-close model; it is separate from the finalist experiment. [Full methods](PERFORMANCE.md#execution-cost-sensitivity) explain the difference.

Frozen experiment commands refuse to overwrite evidence and verify their recorded source/config hashes. The current integration intentionally differs from that frozen source. Inspect the stored experiment instead of rerunning final seeds to tune the policy.

## Code map

| Path | Responsibility |
|---|---|
| `src/domain/quoting.rs` | EWMA, inventory skew, quote distances and cap |
| `src/domain/policy.rs` | Causal toxicity state, withdrawal and event-time challengers |
| `src/domain/execution.rs` | Quarter-tick ledgers, delayed orders, reservations and closing costs |
| `src/domain/strategy.rs` | Default selection and paired execution evaluation |
| `src/domain/finalist-policy.json` | Exact frozen finalist configuration and training coverage |
| `src/adapters/stdio.rs` | Bounded framing, validation, session state and immediate flushing |
| `src/adapters/dashboard*.rs` | Rust browser events, metrics and responsive SVG charts |
| `src/adapters/benchmark.rs` | Native benchmark reports |
| `web/rust/` | Production template, CSS, licensed fonts and loader |
| `web/src/reference/` | Independent TypeScript oracle |
| `tests/` | Protocol, numerical parity, invariants, defaults and CLI checks |
| `benchmarks/results/` | Recorded measurements, assumptions and provenance |

[Architecture](docs/architecture.md) explains the execution paths. [Performance](PERFORMANCE.md) contains uncertainty, failed gates and historical engine benchmarks. [SUBMISSION.md](SUBMISSION.md) follows the assignment's eight-section, 800-word format. The [submission checklist](docs/submission-checklist.md) tracks the remaining freeze, access and coordinator steps.

Problem 1 remains archived on [`feat/bond-pricing-engine`](https://github.com/moKshagna-p/yubi/tree/feat/bond-pricing-engine), at former `main` commit `551f24b270a0f369583f3326a0a75115d87a962c`. This checkout addresses Problem 3.
