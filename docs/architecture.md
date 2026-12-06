# Architecture

One Rust domain library serves two execution environments. The native agent owns a sequential quoting session. The dashboard calls the same quote calculations through a Wasm replay, with an independent TypeScript implementation checking parity.

```mermaid
flowchart LR
  Tick[Mock venue tick] --> Native[Native agent: framing and state validation]
  Native --> Math[Rust quote math]
  Math --> Quote[Flushed quote response]
  Seed[Seed and market settings] --> Replay[Rust seeded replay]
  Replay --> Math
  Replay --> Buffer[Owned numeric replay buffer]
  Replay --> UI[Rust/Wasm dashboard: DOM and SVG]
  Buffer --> Adapter[Optional TypeScript comparison adapter]
  Replay --> Stats[Aggregate statistics]
  Stats --> Bench[Held-out benchmark CLI]
  Oracle[TypeScript oracle] -. parity tests .-> Replay
```

## Module boundaries

`src/lib.rs` exposes the domain and adapters and preserves the existing public quote helpers and replay API. `src/main.rs` selects the requested strategy and maps the stdio result to an exit status. Implementation files are grouped by responsibility:

- `src/domain/`: quote arithmetic, seeded tapes, causal policy state and quarter-tick execution/statistics. `strategy.rs` selects the frozen finalist by default; `finalist-policy.json` preserves its exact training configuration.
- `src/adapters/`: native stream/session validation and Wasm bindings. Conditional compilation selects the applicable adapter.
- `src/adapters/dashboard*.rs`: Rust dashboard state, browser events and responsive SVG charts.
- `src/adapters/benchmark.rs` and `src/bin/market-benchmark.rs`: native held-out evaluation.
- `web/rust/`: production HTML/CSS, font assets and the small module loader.
- `web/src/app/`: preserved optional React application loading and error presentation.
- `web/src/features/market-making/`: dashboard and replay chart.
- `web/src/wasm/`: the frontend adapter and ignored generated bindings.
- `web/src/reference/`: the independent TypeScript oracle.
- `benchmarks/scripts/`: timing/evaluation commands and chart generation; `benchmarks/results/` stores recorded evidence.
- `tools/`: local mock venue and reference quote process.
- `tests/agent/`, `tests/replay/`, `tests/benchmarks/`: protocol, domain/parity and command-output checks.

## Domain and transport

`src/domain/quoting.rs` implements the ±12-lot limit, JavaScript-compatible rounding, quote distances and the exponentially weighted average of absolute price moves. Quote width is `2 + round(1.5 × recentMove)`, and inventory skew is `round(inventory / 3)`. Bid and ask distances stay at least one tick from mid.

`src/adapters/stdio.rs` owns framing and session state. It validates finite safe integers, the next sequence number, mid-price bounds, fill prices and inventory reconciliation before updating the strategy. UTF-8 LF/CRLF payloads are bounded at 4,096 bytes. Each accepted tick immediately flushes a response; invalid input ends the process. See [protocol.md](protocol.md).

`src/domain/replay.rs` uses an unsigned 32-bit LCG and fixed random-draw order. It forms quotes from completed events before generating the next order and price move. Both strategies receive the same orders. Cash, inventory, fill count, adverse fills, markout, high-water P&L and drawdown are recorded separately.

## Wasm ownership and layout

`src/adapters/wasm.rs` validates market settings, scenario names and benchmark counts. A full replay returns one owned `Float64Array` through wasm-bindgen: final mid, two eight-value ledgers, then six values per point. The optional JavaScript comparison adapter reconstructs the established incumbent object shape. The production Rust dashboard reads execution results directly inside Wasm and converts integer quarter ticks to display ticks; it does not change the legacy packed layout. The array is copied out of Wasm memory, so later allocations cannot invalidate earlier results; the regression suite verifies this.

This removes string formatting and JSON parsing for the 361-point replay. The small configuration and aggregate outputs continue to use JSON. The [performance report](../PERFORMANCE.md) compares that boundary against the previous JSON implementation and other candidates.

## Dashboard and runtime

Rust/Wasm event handlers select finalist/incumbent strategy, market regime, seed, baseline, informed share and jump size. Replays update the P&L/inventory chart and KPI cards; aggregate comparisons use 500 paired seeds. Both strategies use the frozen primary execution assumptions: 0.5-tick fees, one-event activation/cancellation delays and terminal close at 2 ticks/lot plus fee. Replay charts show net marked value; benchmark summaries include closing costs. Wasm loading failures display an error instead of an empty page. The interface supports native radio-keyboard navigation, labeled controls and reduced motion.

The production container builds Rust and Wasm without Node or pnpm, runs all 25 native Rust checks and the native held-out evaluation, assembles static assets and serves them through unprivileged Nginx on port 8080. The release `quote-agent`, `profit-replay` and `market-benchmark` executables are included. `make test-reference` retains all 98 TypeScript/native/Wasm checks (95 original plus three default-policy checks) as optional validation. The original React/Vite UI remains available through `make dev-reference` and `make build-reference`. The separate mock-venue server binds only to loopback and starts local agent processes; it is not the production dashboard server.

## Checks and limits

Tests cover deterministic seeds, exact point/ledger parity, aggregate tolerances, seed wraparound, all market regimes, parameter extremes, inventory caps, P&L and drawdown identities, malformed streams and fresh-process recovery. The TypeScript oracle remains intentionally independent.

The finalist is a user-selected default despite failed risk/runtime gates; no frozen promotion result changed. Native stdio maps only confirmed prior fills and completed one-event markouts into the same policy, with immediate replacement and no pending orders. See [protocol.md](protocol.md) for the event clock bound and the distinction from offline execution. Original React, packed replay and mock/speed comparison tools explicitly retain the incumbent.

There is one sequential session per agent process and no shared replay state. Thread pools, unsafe zero-copy views, caching, multi-lot execution and an official venue adapter are outside the current design. The latest pre-integration cold AMD64 run passed functionality in 365.719 seconds, above 180; final-source cold timing and independent review remain outstanding; see the [submission checklist](submission-checklist.md).

## Continuous local measurement

The loopback mock venue exposes `/live` for quiet, mixed and toxic replay sessions. One active SSE connection runs paired Rust/Wasm and TypeScript batches sequentially, sharing identical seeds and alternating engine order. The server validates complete results and inventory bounds before publishing a round. Histories are bounded to 10,000 timings per engine/market; response backpressure and client disconnects are respected.

Read-only `/live-status` allows other tabs to observe the same run. A same-site POST to `/live-stop` aborts it. The ordinary native walkthrough and speed test share the one-active-test guard, so they do not run alongside the live replay loop. The production static dashboard does not host these development endpoints.
