#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
sh scripts/build-wasm.sh
mkdir -p web/dist-rust/assets
cp web/rust/index.html web/dist-rust/index.html
cp web/rust/dashboard.css web/dist-rust/assets/dashboard.css
cp web/rust/fonts/*.woff2 web/dist-rust/assets/
cp web/rust/fonts/LICENSE web/dist-rust/assets/FONT-LICENSE.txt
cp web/src/wasm/generated/market.js web/src/wasm/generated/market_bg.wasm web/dist-rust/assets/
