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

## Completion audit and replay transfer optimization (5 December 2026)

All three original implementation steps were committed at `55c265e`. The first audit found full chart replays slower than TypeScript: the JSON boundary spent a median 64.88 µs simulating/encoding and another 62.08 µs parsing. The implementation now transfers an owned `Float64Array` through the existing wasm-bindgen support. The JavaScript adapter reconstructs the same complete replay object, including every point and both ledgers. No new application dependency, unsafe memory view, worker, cache or change to quoting mathematics was added. Configuration and small aggregate summaries retain JSON; they are not the measured bottleneck.

### Matched before/after results

Mac15,12 Apple Silicon, macOS arm64, Node 22.17.0, Rust 1.94.1 release, wasm-bindgen 0.2.130, pnpm 10.13.1. All three engines run in the same process with rotating order, identical seeds 5000–14999, default market settings, fixed-4 baseline, 360 events and full 361-point results. Warm-up: 1,000 calls/engine/scenario. Two passes of 10,000 calls/engine/scenario include transfer, object reconstruction, allocation/GC and scheduling; builds/module initialization are excluded. All engines' complete results are checked against the TypeScript oracle before timing.

Repeat-pass call latency (µs):

| Scenario | TypeScript median / p99 / p99.9 | Previous JSON Wasm | Current typed-array Wasm |
|---|---:|---:|---:|
| Mixed | 26.25 / 122.75 / 155.54 | 132.54 / 202.54 / 244.50 | 11.75 / 15.79 / 90.00 |
| Quiet | 27.29 / 120.25 / 155.08 | 131.96 / 206.17 / 256.46 | 11.42 / 15.00 / 115.42 |
| Toxic | 24.00 / 117.79 / 167.87 | 132.00 / 212.13 / 363.96 | 11.04 / 14.83 / 101.92 |

Across both passes, median replay latency improved 11.1–12.0× versus JSON Wasm and 2.2–2.4× versus TypeScript. GC/scheduling tails remain variable: first-pass mixed current p99 was 50.29 µs and p99.9 142.88 µs. Both passes favored the current implementation at median, p99 and p99.9 in all three scenarios; these are local measurements, not latency guarantees.

The committed `pnpm -C web --silent benchmark:replay` repeats the TypeScript/current comparison and emits environment, raw timings, throughput and percentiles. It uses alternating engine order, 200 replay warm-ups and five batch warm-ups, then 10,000 calls and 32 pairs of 1,000-run batches per scenario. Two passes favored Wasm in all 192 aggregate batch pairs. Repeat mixed median: 27.34 ms TypeScript versus 5.79 ms Wasm. Full replay median/p99: 25.92/94.88 µs versus 11.46/15.00 µs. Batch p99/p99.9 are maxima of only 32 samples and should not be treated as high-confidence tail estimates. Held-out profitability outputs remain unchanged; the 22,000-run CLI workload took 123 ms.

### Libraries and tooling considered

The following are workload-specific decisions. Only the JSON, serde-wasm-bindgen, typed-array, LTO and Binaryen candidates were benchmarked; the other rows are compatibility/design assessments from their primary documentation, not measured speed claims.

| Option | Result / decision |
|---|---|
| [wasm-bindgen numeric slices](https://wasm-bindgen.github.io/wasm-bindgen/reference/types/boxed-number-slices.html) | Selected. Existing dependency returns an owned typed-array copy. A fixed numeric replay schema needs no general serializer or new runtime library. |
| [serde-wasm-bindgen 0.6.5](https://github.com/RReverser/serde-wasm-bindgen) | Prototyped with the same release replay. Mixed median 103.25 µs versus JSON 128.83, TypeScript 25.75 and typed-array 8.21 µs in that four-way probe. Better than JSON here, still much slower than the direct array path. No application dependency added. |
| [js-sys typed arrays](https://wasm-bindgen.github.io/wasm-bindgen/api/js_sys/struct.Float64Array.html) | Explicit JS object/array construction or memory views are available, but numeric return slices already provide safe ownership. Avoid extra per-field calls and manual memory lifetimes. |
| [serde_json / gloo-utils JSON](https://wasm-bindgen.github.io/wasm-bindgen/reference/arbitrary-data-with-serde.html) | Retain for small config/summary outputs and the native wire parser. Remove the large replay JSON output and its unused Serde implementations. |
| [postcard](https://docs.rs/postcard/latest/postcard/), [bincode](https://docs.rs/crate/bincode/latest), [rkyv](https://rkyv.org/) | Binary serialization is useful for general/persistent payloads. This numeric-only in-process result can use typed arrays directly; these formats would add schema/decoder work in JavaScript. Not benchmarked or installed. |
| [Binaryen 132.0.0 / wasm-opt](https://github.com/WebAssembly/binaryen) | Two rotating-order release probes with `-O3` did not improve replay medians: repeat mixed raw Wasm call 9.88 versus 9.12 µs without it. It shrank the module to 71,720 from 87,378 bytes, but was not added to the build for this runtime-speed task. |
| [Cargo fat LTO, one codegen unit](https://doc.rust-lang.org/cargo/reference/profiles.html) | Same two probes: repeat mixed raw call 9.42 versus 9.12 µs; small/mixed aggregate differences. Keep default release settings. |
| [wasm-bindgen-rayon](https://github.com/RReverser/wasm-bindgen-rayon) | Threads require worker/shared-memory setup and cross-origin isolation. They do not remove the original serialization cost and add deployment/coordination complexity for these small calls. Not added. |
| [wee_alloc](https://github.com/rustwasm/wee_alloc) | Its documented focus is small code size, explicitly trading allocation speed. No measured allocator bottleneck warrants replacing Rust's allocator. |
| [tsify](https://github.com/madonoharu/tsify) | Generates types and uses JSON or serde-wasm-bindgen transport. It does not itself remove this measured transfer bottleneck. Existing generated bindings plus parity tests cover the small interface. |

### Cleanup and verification

Removed unused replay Serde implementations and eight unreferenced UI components: CardTitle, CardDescription, CardAction, CardFooter, AlertAction, NativeSelectOptGroup, TableFooter and TableCaption. Repository-wide caller searches found no consumers; the TypeScript/build checks validate the remaining imports. The TypeScript replay and quote agent remain active parity oracles and benchmark baselines, not dead code. No Python code was changed.

All 76 shared tests pass with the native Rust agent enabled, alongside Rust formatting, native/Wasm Clippy with warnings denied, unit tests and the production build. Expanded parity includes extreme market settings and four widths; an ownership regression test keeps earlier replay outputs alive through later Wasm allocations. Existing lint has only two fast-refresh warnings in `main.tsx`.

Full-image verification and the three-minute end-to-end limit remain blocked by Colima's full container disk; no images/volumes were pruned or VM resized. Candidate details are supplied. Reviewer access, final SHA/report convention, applicable Sunday deadline, earlier AI engine versions, official venue compatibility and independent review remain outstanding as documented in README.
