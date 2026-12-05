# syntax=docker/dockerfile:1
FROM rust:1.94.1-slim-bookworm@sha256:cf9dd0ec73e75f827fe59123fff9dc65af1a1c8363c3c31ee8d7f8ad0b6a5fb2 AS market
WORKDIR /app
RUN rustup target add wasm32-unknown-unknown \
    && cargo install --locked wasm-bindgen-cli --version 0.2.130
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
COPY src/ ./src/
COPY scripts/build-wasm.sh ./scripts/build-wasm.sh
RUN cargo test --locked && cargo build --release --locked \
    && sh scripts/build-wasm.sh

FROM node:22.17.0-slim@sha256:b04ce4ae4e95b522112c2e5c52f781471a5cbc3b594527bcddedee9bc48c03a0 AS web
WORKDIR /app/web
COPY web/package.json web/pnpm-lock.yaml ./
RUN corepack enable pnpm && pnpm install --frozen-lockfile
COPY web/ ./
COPY tests/ /app/tests/
COPY benchmarks/scripts/ /app/benchmarks/scripts/
COPY benchmarks/results/profit-sensitivity.json /app/benchmarks/results/profit-sensitivity.json
COPY tools/ /app/tools/
COPY scripts/build-wasm.sh /app/scripts/build-wasm.sh
COPY --from=market /app/web/src/wasm/generated ./src/wasm/generated
COPY --from=market /app/target/release/quote-agent /usr/local/bin/quote-agent
ENV YUBI_MARKET_WASM_PREBUILT=1 RUST_QUOTE_AGENT=/usr/local/bin/quote-agent
RUN pnpm build && pnpm test && pnpm --silent benchmark > dist/benchmark.txt

FROM nginx:1.28.0-bookworm@sha256:552e7481ca93ffccd046aa658dbbed22caefbc09c66fa7cd247cbb90b8a5c609
COPY deploy/nginx.conf /etc/nginx/nginx.conf
COPY --from=web /app/web/dist /usr/share/nginx/html
COPY --from=market /app/target/release/quote-agent /usr/local/bin/quote-agent
USER nginx
EXPOSE 8080
ENTRYPOINT []
CMD ["sh", "-c", "cat /usr/share/nginx/html/benchmark.txt && exec nginx -g 'daemon off;'"]
