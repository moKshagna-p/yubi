"""End-to-end pipeline: load -> validate -> price -> fit curves -> spreads -> elasticity."""
from __future__ import annotations

import math
import statistics
from collections import defaultdict
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

import numpy as np

from .curve import Curve, fit_nelson_siegel, z_spread
from .demand import fit_constant_elasticity, fit_fill_probability
from .marketdata import Security, clean_quotes, load_quotes, load_rfqs, load_securities
from .pricing import Analytics, analyze
from .sample import MARKET

MIN_CURVE_BONDS = 4


def _padded(analytics: list[Analytics]) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    m = max(len(a.flows.amounts) for a in analytics)
    amt, t = np.zeros((len(analytics), m)), np.zeros((len(analytics), m))
    for i, a in enumerate(analytics):
        k = len(a.flows.amounts)
        amt[i, :k] = a.flows.amounts
        t[i, :k] = [(d - a.settlement).days / 365 for d in a.flows.dates]
    return amt, t, np.array([a.dirty for a in analytics]), np.array([a.modified for a in analytics])


def curve_points(c: Curve, max_t: float = 40) -> list[dict]:
    ts = np.round(np.concatenate([[0.25, 0.5], np.arange(1, max_t + 1)]), 2)
    return [{"t": float(t), "zero": float(z), "par": c.par_yield(float(t))} for t, z in zip(ts, c.zero(ts))]


def run(data: Path, as_of: datetime | None = None) -> dict:
    secs, sec_errors = load_securities(data / "securities.csv")
    quotes = load_quotes(data / "quotes.csv")
    as_of = as_of or max(q.ts for q in quotes if q.id in secs)
    trade = as_of.date()
    settle = {sid: s.bond.settlement_date(trade) for sid, s in secs.items()}
    accepted, rejected = clean_quotes(quotes, secs, as_of, settle)

    mids: dict[str, list[float]] = defaultdict(list)
    for q in accepted:
        mids[q.id].append(q.clean)

    rows, analytics, by_market = [], {}, defaultdict(list)
    for sid, px in sorted(mids.items()):
        s: Security = secs[sid]
        a = analyze(s.bond, settle[sid], clean=statistics.median(px))
        analytics[sid] = a
        by_market[MARKET[s.preset]].append(sid)

    curves, curve_out = {}, {}
    for mk, ids in by_market.items():
        sov = [i for i in ids if secs[i].rating == "SOV"]
        if len(sov) < MIN_CURVE_BONDS:
            continue
        c = fit_nelson_siegel(*_padded([analytics[i] for i in sov]))
        curves[mk] = c
        curve_out[mk] = {"beta": c.beta, "tau": c.tau, "rmse_bp": c.rmse_bp, "n_bonds": len(sov), "points": curve_points(c)}

    for mk, ids in by_market.items():
        zs = {}
        if mk in curves:
            amt, t, dirty, _ = _padded([analytics[i] for i in ids])
            zs = dict(zip(ids, z_spread(curves[mk], amt, t, dirty)))
        for sid in ids:
            s, a = secs[sid], analytics[sid]
            rows.append({
                "id": sid, "issuer": s.issuer, "rating": s.rating, "sector": s.sector, "preset": s.preset, "market": mk,
                "coupon": s.bond.coupon, "maturity": s.bond.maturity.isoformat(), "settlement": a.settlement.isoformat(),
                "clean": a.clean, "dirty": a.dirty, "accrued": a.accrued, "ytm": a.yield_, "ytw": a.yield_to_worst,
                "macaulay": a.macaulay, "modified": a.modified, "convexity": a.convexity, "dv01": a.dv01,
                "yield_elasticity": a.yield_elasticity, "ex_coupon": a.ex_coupon, "n_quotes": len(mids[sid]),
                "z_spread_bp": float(zs[sid]) * 1e4 if sid in zs else None,
                "callable": bool(s.bond.calls), "amortizing": bool(s.bond.amortization),
            })

    rfq = load_rfqs(data / "rfqs.csv") if (data / "rfqs.csv").exists() else None
    demand = None
    if rfq is not None:
        ce = fit_constant_elasticity(rfq["quote_price"], rfq["fair_price"], rfq["qty_filled"], rfq["qty_requested"])
        markup = (rfq["quote_price"] / rfq["fair_price"] - 1) * 1e4
        ff = fit_fill_probability(markup, rfq["qty_filled"] > 0)
        demand = {"constant_elasticity": asdict(ce), "fill_probability": asdict(ff), "n_rfqs": int(len(markup))}

    spreads = defaultdict(list)
    for r in rows:
        if r["z_spread_bp"] is not None and r["rating"] != "SOV":
            spreads[r["rating"]].append(r["z_spread_bp"])
    return {
        "as_of": as_of.isoformat(), "n_securities": len(secs), "security_errors": sec_errors,
        "quotes": {"total": len(quotes), "accepted": len(accepted), "rejected": rejected},
        "bonds": rows, "curves": curve_out,
        "spread_by_rating": {k: {"median_bp": statistics.median(v), "n": len(v)} for k, v in sorted(spreads.items())},
        "demand": demand,
    }


def finite(o):
    """JSON-safe: NaN/inf -> None."""
    if isinstance(o, float):
        return o if math.isfinite(o) else None
    if isinstance(o, dict):
        return {k: finite(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [finite(v) for v in o]
    return o
