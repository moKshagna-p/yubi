# Problem 3 Rust implementation plan

Use one Rust library for Problem 3 quote calculations and market simulation. The native agent uses it for quote execution, and the React dashboard and benchmark command use its WebAssembly build. Keep the Python bond desk and the existing dashboard interface.

## 1. Establish the execution baseline

- Bring the checked local wire hardening and quote-encoding optimization onto the Rust branch in their own commits.
- Verify the Rust executable and TypeScript reference with the shared quote-agent suite. The UTF-8 LF/CRLF wire contract, 4,096-byte limit, quote flush, fill reconciliation and fail-closed behavior are acceptance checks.

## 2. Share the Problem 3 domain

- Extract inventory limits, quote distances, EWMA and JavaScript-compatible rounding to the Rust library. Keep tick parsing, session validation and stdio in the agent.
- Port seeded order generation, fills, ledgers, P&L, drawdown, multi-seed summaries and the toxic-flow formula from the TypeScript replay. Use the same unsigned 32-bit seed arithmetic and random draw order.
- Keep the TypeScript replay as the parity oracle. Compare full replay points and ledgers and check aggregate results within floating-point tolerance across all three scenarios, both fixed baselines, perturbed markets and the 32-bit seed boundaries.

## 3. Use the Rust domain in the dashboard and benchmark

- Build the replay library for WebAssembly with version-matched wasm-bindgen tooling. Keep generated files out of Git. Document how to build from a clean checkout and wire the existing build, development, test and benchmark commands to the generated module.
- Keep the dashboard controls, chart, summary fields and held-out seed ranges. Make both the UI and CLI benchmark call the Rust replay. Verify loading from the built dashboard and surface an initialization error if WebAssembly fails to load.
- Run the full shared test suite with the Rust executable, the WebAssembly parity checks, the held-out benchmark, and the dashboard build. Verify that Rust agent startup and mock venue commands remain usable.

Official Yubi integration still requires the wire specification or SDK and a sandbox.

## Local build and verification

Use Rust 1.94.1, Node 22.17.0 and pnpm. The Docker build installs its own WebAssembly tools.

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked wasm-bindgen-cli --version 0.2.130
pnpm -C web install --frozen-lockfile
cargo build --release --locked --manifest-path rust-agent/Cargo.toml
RUST_QUOTE_AGENT="$PWD/rust-agent/target/release/quote-agent" pnpm -C web test
pnpm -C web build
pnpm -C web benchmark
```

The web commands generate bindings and the Wasm module under `.codex/problem3-rust/generated`. `make dev` still launches the existing API and Vite. From a Git checkout, the native mock venue uses the release executable at `rust-agent/target/release/quote-agent`.

## Completion audit (5 December 2026)

All three implementation steps were already committed at `55c265e`. A fresh audit passed Rust formatting/unit tests, all 75 shared tests with the native Rust agent enabled, full replay parity, the production build, and held-out profitability checks. The 22,000-run CLI workload took 118 ms on this host; this isolated number is not a matched speedup claim.

`pnpm -C web --silent benchmark:replay` now compares the unchanged TypeScript oracle with release Rust/Wasm on identical inputs, alternating engine order. It includes serialization and parsing, excludes loading/building, warms both engines, and emits raw timings plus latency percentiles. Two sequential passes each measured 32 paired 1,000-run batches and 10,000 full replay calls per scenario. Wasm won every aggregate batch pair in both passes. These are local timings, not exchange-latency guarantees.

Repeat-pass medians and p99s (TypeScript → Rust/Wasm):

| Scenario | 1,000-run batch median (ms) | Full replay median (µs) | Full replay p99 (µs) |
|---|---:|---:|---:|
| Mixed | 28.59 → 6.03 | 26.38 → 136.17 | 61.08 → 309.12 |
| Quiet | 29.61 → 5.62 | 27.37 → 136.00 | 45.67 → 263.54 |
| Toxic | 26.59 → 5.45 | 24.88 → 138.29 | 67.67 → 356.08 |

The aggregate speedup does not carry over to the full replay API: formatting and parsing 361 chart points dominates the Wasm call. A separate 10,000-call mixed-flow probe measured median simulation-plus-encoding at 64.88 µs and JSON parsing alone at 62.08 µs. This is an explicit tradeoff of the small JSON adapter. Repeat p99.9 full replay latency ranged from 95–234 µs for TypeScript and 385–2348 µs for Wasm; garbage collection and scheduling tails are included. Batch p99/p99.9 are merely maxima with 32 samples, not reliable high-tail estimates.

Native execution used the existing harness: seed 9000, five runs, 2,000 warm-up and 20,000 measured ticks/run, bursts bounded at 2,048 outstanding ticks. Rust/TypeScript pooled continuous throughput was 1,010,243/343,915 quotes/s, p99 2.29/8.22 ms, p99.9 2.61/9.11 ms. With an 8 ms reader pause per measured burst: 206,225/202,613 quotes/s, p99 10.69/12.21 ms, p99.9 10.88/17.39 ms. Single-tick stressed p99 was 12.13/36.71 µs, p99.9 27.88/66.63 µs. Quotes are validated against the same trace. Rejection timing also completed. Environment: Mac15,12 Apple Silicon, macOS arm64, Node 22.17.0, Rust 1.94.1, pnpm 10.13.1.

The Docker definition now runs Rust unit tests, enables both native agents in shared tests and includes the release agent in the final image. Full-image verification is blocked by Colima's full container disk (28 MB free); no pruning or resize was performed. The three-minute end-to-end mandate remains unverified. The four-page assignment PDF was read in full. README maps the applicable submission requirements and the candidate details and outstanding reviewer access, freeze/deadline and official venue prerequisites. `SUBMISSION.md` follows all eight required sections within 800 words.

No changes to Problem 1, live orders, new branches/worktrees, delegation or PRs were made. Independent review remains outstanding.
