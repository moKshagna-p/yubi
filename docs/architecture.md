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
  Buffer --> Adapter[TypeScript Wasm adapter]
  Adapter --> UI[React dashboard]
  Replay --> Stats[Aggregate statistics]
  Stats --> Bench[Held-out benchmark CLI]
  Oracle[TypeScript oracle] -. parity tests .-> Replay
```

## Domain and transport

`src/lib.rs` implements the ±12-lot limit, JavaScript-compatible rounding, quote distances and the exponentially weighted average of absolute price moves. Quote width is `2 + round(1.5 × recentMove)`, and inventory skew is `round(inventory / 3)`. Bid and ask distances stay at least one tick from mid.

`src/main.rs` owns framing and session state. It validates finite safe integers, the next sequence number, mid-price bounds, fill prices and inventory reconciliation before updating the strategy. UTF-8 LF/CRLF payloads are bounded at 4,096 bytes. Each accepted tick immediately flushes a response; invalid input ends the process. See [protocol.md](protocol.md).

`src/replay.rs` uses an unsigned 32-bit LCG and fixed random-draw order. It forms quotes from completed events before generating the next order and price move. Both strategies receive the same orders. Cash, inventory, fill count, adverse fills, markout, high-water P&L and drawdown are recorded separately.

## Wasm ownership and layout

`src/wasm.rs` validates market settings, scenario names and benchmark counts. A full replay returns one owned `Float64Array` through wasm-bindgen: final mid, two eight-value ledgers, then six values per point. The JavaScript adapter reconstructs the established object shape. The array is copied out of Wasm memory, so later allocations cannot invalidate earlier results; the regression suite verifies this.

This removes string formatting and JSON parsing for the 361-point replay. The small configuration and aggregate outputs continue to use JSON. The [performance report](../PERFORMANCE.md) compares that boundary against the previous JSON implementation and other candidates.

## Dashboard and runtime

React controls select market regime, seed, baseline, informed share and jump size. Replays update the P&L/inventory chart and KPI cards; aggregate comparisons use 500 unseen seeds. Wasm loading failures display an error instead of an empty page. The interface supports native radio-keyboard navigation, labeled controls and reduced motion.

The production container builds Rust and Wasm, runs the shared checks, builds static assets and serves them through unprivileged Nginx on port 8080. The release `quote-agent` executable is also included. Local development uses Vite without a backend API. The separate mock-venue server binds only to loopback and starts local agent processes; it is not the production dashboard server.

## Checks and limits

Tests cover deterministic seeds, exact point/ledger parity, aggregate tolerances, seed wraparound, all market regimes, parameter extremes, inventory caps, P&L and drawdown identities, malformed streams and fresh-process recovery. The TypeScript oracle remains intentionally independent.

There is one sequential session per agent process and no shared replay state. Thread pools, unsafe zero-copy views, caching, multi-lot execution and an official venue adapter are outside the current design. Full-image runtime verification and independent review remain outstanding; see the [submission checklist](submission-checklist.md).
