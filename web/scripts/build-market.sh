#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

artifacts=.codex/problem3-rust
generated="$artifacts/generated"
if [ "${YUBI_MARKET_WASM_PREBUILT:-0}" = 1 ]; then
    test -s "$generated/market.js" && test -s "$generated/market.d.ts" && test -s "$generated/market_bg.wasm"
    exit $?
fi

version=0.2.130
if [ "$(wasm-bindgen --version 2>/dev/null || true)" != "wasm-bindgen $version" ]; then
    echo "The market replay build requires wasm-bindgen CLI $version on PATH." >&2
    echo "Install it with cargo install --locked wasm-bindgen-cli --version $version" >&2
    exit 1
fi

cargo build --release --locked --lib --target wasm32-unknown-unknown \
    --manifest-path rust-agent/Cargo.toml --target-dir "$artifacts/target"
wasm-bindgen --target web --out-dir "$generated" --out-name market \
    "$artifacts/target/wasm32-unknown-unknown/release/quote_agent.wasm"
