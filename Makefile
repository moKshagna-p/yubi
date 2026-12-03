IMAGE := yubi-bond-engine
PORT ?= 8000

.PHONY: run test report dev

run:  ## build, price the sample market, benchmark, then serve http://localhost:$(PORT)
	docker build -t $(IMAGE) . && docker run --rm -it -p $(PORT):8000 $(IMAGE)

test:  ## full suite inside the pinned container
	docker build -t $(IMAGE) . && docker run --rm $(IMAGE) pytest -q

report:  ## end-to-end run only, exits when done
	docker build -t $(IMAGE) . && docker run --rm $(IMAGE) python -m bondengine run

dev:  ## local: API on :8000, Vite on :5173
	uv run python -m bondengine serve & cd web && npm run dev
