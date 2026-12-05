# Library and tool evaluation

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

