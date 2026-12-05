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
