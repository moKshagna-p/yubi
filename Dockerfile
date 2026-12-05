# syntax=docker/dockerfile:1
# Base images pinned by digest; Python deps pinned by uv.lock, JS deps by pnpm-lock.yaml.

FROM rust:1.94.1-slim-bookworm@sha256:cf9dd0ec73e75f827fe59123fff9dc65af1a1c8363c3c31ee8d7f8ad0b6a5fb2 AS market
WORKDIR /
RUN rustup target add wasm32-unknown-unknown \
    && cargo install --locked wasm-bindgen-cli --version 0.2.130
COPY rust-agent/ ./rust-agent/
COPY web/scripts/build-market.sh ./web/scripts/build-market.sh
RUN cargo test --locked --manifest-path rust-agent/Cargo.toml \
    && cargo build --release --locked --manifest-path rust-agent/Cargo.toml \
    && sh web/scripts/build-market.sh

FROM node:22.17.0-slim@sha256:b04ce4ae4e95b522112c2e5c52f781471a5cbc3b594527bcddedee9bc48c03a0 AS web
WORKDIR /web
COPY web/package.json web/pnpm-lock.yaml ./
RUN corepack enable pnpm && pnpm install --frozen-lockfile
COPY web/ ./
COPY tests/*.mjs /tests/
COPY --from=market /.codex/problem3-rust/generated /.codex/problem3-rust/generated
COPY --from=market /rust-agent/target/release/quote-agent /usr/local/bin/quote-agent
ENV YUBI_MARKET_WASM_PREBUILT=1
ENV RUST_QUOTE_AGENT=/usr/local/bin/quote-agent
# Market-making tests gate the build; the held-out benchmark is printed again at container start.
RUN pnpm build && pnpm test && pnpm --silent benchmark > dist/benchmark.txt && cat dist/benchmark.txt

FROM ghcr.io/astral-sh/uv:0.9.8@sha256:08f409e1d53e77dfb5b65c788491f8ca70fe1d2d459f41c89afa2fcbef998abe AS uv

FROM python:3.12.12-slim@sha256:f3fa41d74a768c2fce8016b98c191ae8c1bacd8f1152870a3f9f87d350920b7c
COPY --from=uv /uv /bin/uv
WORKDIR /app
ENV UV_FROZEN=1 UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never PYTHONUNBUFFERED=1
COPY pyproject.toml uv.lock .python-version README.md ./
RUN uv sync --frozen --no-install-project
COPY src ./src
RUN uv sync --frozen
COPY tests ./tests
COPY data ./data
COPY --from=web /web/dist ./web/dist
COPY --from=market /rust-agent/target/release/quote-agent /usr/local/bin/quote-agent
ENV PATH=/app/.venv/bin:$PATH
RUN useradd --create-home app && chown app /app && chown -R app /app/data
USER app
EXPOSE 8000
# Print the market-making benchmark, then serve the dashboard and API.
CMD ["sh", "-c", "cat web/dist/benchmark.txt && exec python -m bondengine serve --port 8000"]
