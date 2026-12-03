"""CSV market data: term sheets, quotes, RFQs. Every row is validated at the
boundary; bad quotes are rejected with a reason instead of poisoning the curve."""
from __future__ import annotations

import csv
import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np

from .bond import PRESETS, Bond
from .calendars import BDC
from .daycount import DayCount
from .pricing import Batch, solve_yield


@dataclass(frozen=True)
class Security:
    bond: Bond
    preset: str
    issuer: str
    rating: str
    sector: str


def _pairs(s: str) -> tuple[tuple[date, float], ...]:
    """'2028-06-30:25;2029-06-30:25' -> ((date, 25.0), ...)"""
    if not s.strip():
        return ()
    return tuple((date.fromisoformat(d), float(v)) for d, v in (x.split(":") for x in s.split(";")))


def parse_security(row: dict[str, str]) -> Security:
    preset = row["preset"].strip()
    if preset not in PRESETS:
        raise ValueError(f"unknown preset {preset!r}; one of {sorted(PRESETS)}")
    kw = dict(PRESETS[preset])
    opt = lambda k: (row.get(k) or "").strip()  # noqa: E731
    if opt("freq"):
        kw["freq"] = int(opt("freq"))
    if opt("day_count"):
        kw["day_count"] = DayCount(opt("day_count"))
    if opt("calendar"):
        kw["calendar"] = opt("calendar")
    if opt("bdc"):
        kw["bdc"] = BDC(opt("bdc"))
    if opt("ex_days"):
        kw["ex_days"] = int(opt("ex_days"))
    bond = Bond(
        issue=date.fromisoformat(row["issue"]), maturity=date.fromisoformat(row["maturity"]),
        coupon=float(row["coupon_pct"]) / 100, first_coupon=date.fromisoformat(opt("first_coupon")) if opt("first_coupon") else None,
        amortization=_pairs(opt("amortization")), calls=_pairs(opt("calls")), id=row["id"].strip(), **kw,
    )
    return Security(bond, preset, opt("issuer"), opt("rating"), opt("sector"))


def load_securities(path: Path) -> tuple[dict[str, Security], list[dict]]:
    out, errors = {}, []
    with open(path, newline="") as f:
        for i, row in enumerate(csv.DictReader(f), start=2):
            try:
                s = parse_security(row)
                if s.bond.id in out:
                    raise ValueError("duplicate id")
                out[s.bond.id] = s
            except (ValueError, KeyError) as e:
                errors.append({"line": i, "id": row.get("id"), "reason": str(e)})
    return out, errors


@dataclass
class Quote:
    ts: datetime
    id: str
    side: str          # bid | ask | trade
    clean: float
    qty: float
    yield_: float = math.nan


def load_quotes(path: Path) -> list[Quote]:
    with open(path, newline="") as f:
        return [Quote(datetime.fromisoformat(r["ts"]), r["id"].strip(), r["side"].strip().lower(), _num(r["clean_price"]), _num(r["qty"]))
                for r in csv.DictReader(f)]


def _num(s: str) -> float:
    try:
        return float(s)
    except (TypeError, ValueError):
        return math.nan


def clean_quotes(quotes: list[Quote], secs: dict[str, Security], as_of: datetime, settle: dict[str, date],
                 max_age: timedelta = timedelta(days=1), mad_k: float = 6.0) -> tuple[list[Quote], list[dict]]:
    """Reject: unknown id, bad side, non-finite/non-positive values, stale, matured,
    unsolvable yield, crossed markets, and per-bond robust yield outliers (fat fingers)."""
    ok, rejected = [], []

    def reject(q: Quote, why: str) -> None:
        rejected.append({"ts": q.ts.isoformat(), "id": q.id, "side": q.side, "clean": q.clean, "reason": why})

    by_id: dict[str, list[Quote]] = {}
    for q in quotes:
        if q.id not in secs:
            reject(q, "unknown_id")
        elif q.side not in ("bid", "ask", "trade"):
            reject(q, "bad_side")
        elif not (math.isfinite(q.clean) and q.clean > 0 and math.isfinite(q.qty) and q.qty > 0):
            reject(q, "invalid_value")
        elif q.ts > as_of:
            reject(q, "future_timestamp")
        elif as_of - q.ts > max_age:
            reject(q, "stale")
        elif settle[q.id] >= secs[q.id].bond.maturity:
            reject(q, "matured")
        else:
            by_id.setdefault(q.id, []).append(q)

    for sid, qs in by_id.items():
        flows = secs[sid].bond.cashflows(settle[sid])
        b = Batch.of([flows] * len(qs))
        ys = solve_yield(b, np.array([q.clean + flows.accrued for q in qs]))
        good = []
        for q, y in zip(qs, ys):
            q.yield_ = float(y)
            (good.append(q) if math.isfinite(y) else reject(q, "no_yield"))
        if len(good) >= 3:
            ys = np.array([q.yield_ for q in good])
            med = np.median(ys)
            mad = max(np.median(np.abs(ys - med)) * 1.4826, 0.0005)  # floor 5bp: tight books are not outliers
            keep = [q for q in good if abs(q.yield_ - med) <= mad_k * mad]
            for q in good:
                if q not in keep:
                    reject(q, "outlier")
            good = keep
        # crossed book: compare the live (latest) bid and ask, not stale intraday levels
        bid = max((q for q in good if q.side == "bid"), key=lambda q: q.ts, default=None)
        ask = max((q for q in good if q.side == "ask"), key=lambda q: q.ts, default=None)
        if bid and ask and bid.clean > ask.clean:
            reject(bid, "crossed")
            reject(ask, "crossed")
            good = [q for q in good if q is not bid and q is not ask]
        ok.extend(good)
    return ok, rejected


def load_rfqs(path: Path) -> dict[str, np.ndarray]:
    with open(path, newline="") as f:
        rows = list(csv.DictReader(f))
    cols = ("quote_price", "fair_price", "qty_requested", "qty_filled")
    data = {c: np.array([_num(r[c]) for r in rows]) for c in cols}
    data["id"] = np.array([r["id"] for r in rows])
    return data
