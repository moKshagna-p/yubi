IMAGE := yubi
PORT ?= 8000

.PHONY: run test bench report dev

run:  ## build (runs the market-making tests), print the held-out benchmark, serve http://localhost:$(PORT)
	docker build -t $(IMAGE) . && docker run --rm -it -p $(PORT):8000 $(IMAGE)

test:  ## market-making tests run during the build; then the Python suite inside the container
	docker build -t $(IMAGE) . && docker run --rm $(IMAGE) pytest -q

bench:  ## local: market-making benchmark only (Node 22+)
	pnpm -C web benchmark

report:  ## bond engine: end-to-end pipeline and QuantLib benchmark, exits when done
	docker build -t $(IMAGE) . && docker run --rm $(IMAGE) python -m bondengine run

dev:  ## local: API on :$(PORT), Vite on :5173
	uv run python -m bondengine serve --port $(PORT) & API_PORT=$(PORT) pnpm -C web dev
