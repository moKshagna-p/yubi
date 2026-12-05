IMAGE := yubi-market-maker
PORT ?= 8000

.PHONY: run setup build test lint bench bench-replay bench-profit bench-agent demo dev

run:  ## Build, test, print the held-out benchmark and serve http://localhost:$(PORT)
	docker build -t $(IMAGE) . && docker run --rm -p $(PORT):8080 $(IMAGE)

setup:  ## Install pinned dependencies and Wasm tooling
	cargo install --locked wasm-bindgen-cli --version 0.2.130
	pnpm -C web install --frozen-lockfile

build:  ## Build the release agent and dashboard
	cargo build --release --locked
	pnpm -C web build

test:  ## Rust unit tests, both native agents and Rust/Wasm replay parity
	cargo test --locked
	cargo build --release --locked
	RUST_QUOTE_AGENT="$(CURDIR)/target/release/quote-agent" pnpm -C web test

lint:  ## Rust formatting, native/Wasm Clippy and web lint
	cargo fmt --check
	cargo clippy --locked --all-targets -- -D warnings
	cargo clippy --locked --lib --target wasm32-unknown-unknown -- -D warnings
	pnpm -C web lint

bench:  ## Held-out strategy evaluation
	pnpm -C web benchmark

bench-replay:  ## Matched TypeScript/Rust-Wasm timing, including transfer costs
	pnpm -C web --silent benchmark:replay

bench-profit:  ## Hypothetical execution-cost sensitivity on seeds 5000–5999 (JSON)
	@pnpm -C web --silent benchmark:profit

bench-agent: build  ## Native throughput, latency and reader backpressure
	pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning ../benchmarks/scripts/quote-agents.mjs --bounded-load

demo: build  ## Local mock venue at http://127.0.0.1:4317
	pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning ../tools/mock-venue/server.mjs

dev:  ## Dashboard development server
	pnpm -C web dev
