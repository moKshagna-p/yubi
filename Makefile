IMAGE := yubi-market-maker
PORT ?= 8000
PLATFORM ?= linux/amd64

.PHONY: run setup build test lint bench bench-replay bench-profit bench-agent bench-experiment demo dev

run:  ## Build, test, print the held-out benchmark and serve http://localhost:$(PORT)
	docker build --platform $(PLATFORM) -t $(IMAGE) . && docker run --platform $(PLATFORM) --rm -p $(PORT):8080 $(IMAGE)

setup:  ## Install pinned dependencies and Wasm tooling
	cargo install --locked wasm-bindgen-cli --version 0.2.130

build:  ## Build the release agent and dashboard
	cargo build --release --locked --bins
	sh scripts/build-dashboard.sh

test:  ## Native Rust unit, protocol, invariant and held-out benchmark checks
	cargo test --locked

lint:  ## Rust formatting, native/Wasm Clippy and web lint
	cargo fmt --check
	cargo clippy --locked --all-targets -- -D warnings
	cargo clippy --locked --lib --target wasm32-unknown-unknown -- -D warnings

bench:  ## Held-out strategy evaluation
	cargo run --release --locked --bin market-benchmark

.PHONY: setup-reference test-reference lint-reference build-reference dev-reference
setup-reference: setup  ## Optional TypeScript oracle, comparison demos and original React UI
	pnpm -C web install --frozen-lockfile

test-reference: build  ## Preserve the complete Rust/Wasm/TypeScript comparison suite
	RUST_QUOTE_AGENT="$(CURDIR)/target/release/quote-agent" RUST_PROFIT_REPLAY="$(CURDIR)/target/release/profit-replay" YUBI_MARKET_WASM_PREBUILT=1 pnpm -C web test

lint-reference:
	pnpm -C web lint

build-reference: build
	YUBI_MARKET_WASM_PREBUILT=1 pnpm -C web build

dev-reference:
	pnpm -C web dev

bench-replay:  ## Matched TypeScript/Rust-Wasm timing, including transfer costs
	pnpm -C web --silent benchmark:replay

bench-profit:  ## Hypothetical execution-cost sensitivity on seeds 5000–5999 (JSON)
	@pnpm -C web --silent benchmark:profit

bench-agent: build  ## Native throughput, latency and reader backpressure
	pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning ../benchmarks/scripts/quote-agents.mjs --bounded-load

demo: build  ## Local mock venue at http://127.0.0.1:4317
	pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning ../tools/mock-venue/server.mjs

dev:  ## Dashboard development server
	$(MAKE) run

bench-experiment:  ## Local frozen profit experiment: STAGE=train|validate|final|sensitivities|connected
	pnpm -C web --silent benchmark:experiment $(STAGE)
