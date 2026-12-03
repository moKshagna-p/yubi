# syntax=docker/dockerfile:1
# Base images pinned by digest; Python deps pinned by uv.lock, JS deps by package-lock.json.

FROM node:22.17.0-slim@sha256:b04ce4ae4e95b522112c2e5c52f781471a5cbc3b594527bcddedee9bc48c03a0 AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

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
ENV PATH=/app/.venv/bin:$PATH
RUN useradd --create-home app && chown -R app /app
USER app
EXPOSE 8000
# Price the sample market end to end + benchmark, then serve the dashboard and API.
CMD ["sh", "-c", "python -m bondengine run --bench-n 100000 && exec python -m bondengine serve --port 8000"]
