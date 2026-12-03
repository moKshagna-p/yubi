"""HTTP API + static dashboard. Every request body is validated by pydantic and
by the Bond constructor; domain errors become 422s with the reason."""
from __future__ import annotations

import os
import tempfile
from datetime import date
from decimal import Decimal
from pathlib import Path

import numpy as np
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, model_validator

from . import bench, engine
from .bond import PRESETS, Bond
from .calendars import BDC, CALENDARS
from .daycount import DayCount
from .pricing import Batch, analyze, dirty_price, settlement_amount

DATA = Path(os.environ.get("BONDENGINE_DATA", Path(__file__).resolve().parents[2] / "data" / "sample"))
WEB = Path(os.environ.get("BONDENGINE_WEB", Path(__file__).resolve().parents[2] / "web" / "dist"))

app = FastAPI(title="Yubi Bond Pricing Engine", version="1.0.0")


@app.exception_handler(ValueError)
async def _value_error(_: Request, e: ValueError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": str(e)})


class TermSheet(BaseModel):
    preset: str = "IN_GSEC"
    issue: date
    maturity: date
    coupon_pct: float = Field(ge=0, lt=100)
    freq: int | None = None
    day_count: DayCount | None = None
    calendar: str | None = None
    bdc: BDC | None = None
    eom: bool | None = None
    first_coupon: date | None = None
    ex_days: int | None = Field(default=None, ge=0, le=60)
    settle_days: int | None = Field(default=None, ge=0, le=10)
    redemption: float = Field(default=100.0, gt=0)
    amortization: list[tuple[date, float]] = []
    calls: list[tuple[date, float]] = []

    def build(self) -> Bond:
        if self.preset not in PRESETS:
            raise ValueError(f"unknown preset {self.preset!r}")
        kw = dict(PRESETS[self.preset])
        for k in ("freq", "day_count", "calendar", "bdc", "eom", "ex_days", "settle_days"):
            if getattr(self, k) is not None:
                kw[k] = getattr(self, k)
        return Bond(issue=self.issue, maturity=self.maturity, coupon=self.coupon_pct / 100, first_coupon=self.first_coupon,
                    redemption=self.redemption, amortization=tuple(map(tuple, self.amortization)), calls=tuple(map(tuple, self.calls)), **kw)


class PriceRequest(BaseModel):
    bond: TermSheet
    trade_date: date | None = None
    settlement: date | None = None
    yield_pct: float | None = Field(default=None, gt=-50, lt=1000)
    clean: float | None = Field(default=None, gt=0, lt=10_000)
    face_value: Decimal = Field(default=Decimal("10000000"), gt=0, le=Decimal("1e13"))

    @model_validator(mode="after")
    def _one_input(self):
        if (self.yield_pct is None) == (self.clean is None):
            raise ValueError("provide exactly one of yield_pct or clean")
        return self


@app.get("/api/meta")
def meta() -> dict:
    return {"presets": {k: {kk: str(vv) for kk, vv in v.items()} for k, v in PRESETS.items()},
            "day_counts": [d.value for d in DayCount], "calendars": list(CALENDARS), "bdcs": [b.value for b in BDC]}


@app.post("/api/price")
def price(req: PriceRequest) -> dict:
    bond = req.bond.build()
    settle = req.settlement or bond.settlement_date(req.trade_date or date.today())
    a = analyze(bond, settle, yield_=None if req.yield_pct is None else req.yield_pct / 100, clean=req.clean)
    f = a.flows
    v = (1 + a.yield_ / bond.freq) ** -f.exponents
    grid = np.linspace(max(a.yield_ - 0.03, -0.5 * bond.freq * 0.99), a.yield_ + 0.03, 61)
    curve = dirty_price(Batch.of([f] * len(grid)), grid) - f.accrued
    periods = {p.pay: p for p in bond.periods}
    return engine.finite({
        "settlement": settle.isoformat(), "yield_pct": a.yield_ * 100, "clean": a.clean, "dirty": a.dirty, "accrued": a.accrued,
        "macaulay": a.macaulay, "modified": a.modified, "convexity": a.convexity, "dv01": a.dv01,
        "yield_elasticity": a.yield_elasticity, "ex_coupon": a.ex_coupon,
        "ytw_pct": a.yield_to_worst * 100, "yield_to_call": {d.isoformat(): y * 100 for d, y in a.yield_to_call.items()},
        "settlement_amount": {k: str(x) for k, x in settlement_amount(req.face_value, a.clean, a.accrued).items()},
        "cashflows": [{"date": d.isoformat(), "amount": float(x), "pv": float(x * vv), "periods": float(e),
                       "accrual_start": periods[d].start.isoformat() if d in periods else None,
                       "regular": periods[d].regular if d in periods else None}
                      for d, x, vv, e in zip(f.dates, f.amounts, v, f.exponents)],
        "price_yield": [{"yield_pct": float(y * 100), "clean": float(c)} for y, c in zip(grid, curve)],
        "schedule": [{"start": p.start.isoformat(), "end": p.end.isoformat(), "pay": p.pay.isoformat(), "regular": p.regular, "notional": p.notional}
                     for p in bond.periods],
    })


_report_cache: dict = {}


@app.get("/api/report")
def report() -> dict:
    if "sample" not in _report_cache:
        _report_cache["sample"] = engine.finite(engine.run(DATA))
    return _report_cache["sample"]


@app.post("/api/report")
async def report_upload(securities: UploadFile = File(...), quotes: UploadFile = File(...), rfqs: UploadFile | None = File(None)) -> dict:
    """Run the full pipeline on user-supplied CSVs (same schema as data/sample)."""
    with tempfile.TemporaryDirectory() as d:
        for name, up in (("securities.csv", securities), ("quotes.csv", quotes), ("rfqs.csv", rfqs)):
            if up is not None:
                body = await up.read()
                if len(body) > 20_000_000:
                    raise HTTPException(413, f"{name} exceeds 20 MB")
                if body:  # browsers send an empty part for an unused optional file input
                    (Path(d) / name).write_bytes(body)
        try:
            return engine.finite(engine.run(Path(d)))
        except (KeyError, ValueError) as e:
            raise HTTPException(422, f"could not process upload: {e}") from e


@app.post("/api/benchmark")
def run_benchmark(n: int = 20_000) -> dict:
    if not 100 <= n <= 200_000:
        raise HTTPException(422, "n must be in [100, 200000]")
    return engine.finite(bench.run(n, ql_sample=min(n, 1000)))


@app.get("/api/health")
def health() -> dict:
    return {"ok": True}


if WEB.exists():
    app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
