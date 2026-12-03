"""Seeded synthetic market generator: term sheets, noisy quotes with injected
anomalies, and RFQs with a known demand elasticity. Ground truth is returned so
tests can measure recovery (curve error, anomaly precision/recall, elasticity
coverage) on out-of-sample seeds, never on hand-picked data."""
from __future__ import annotations

import csv
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np

from .bond import PRESETS, Bond
from .curve import Curve
from .daycount import add_months

CURVES = {  # Nelson-Siegel (b0, b1, b2), tau
    "IN": Curve((0.0705, -0.0150, -0.0060), 2.2, 0.0),
    "US": Curve((0.0470, -0.0060, 0.0120), 1.8, 0.0),
    "UK": Curve((0.0480, -0.0040, 0.0060), 2.5, 0.0),
}
MARKET = {"IN_GSEC": "IN", "IN_SDL": "IN", "IN_CORP": "IN", "US_TSY": "US", "US_CORP": "US", "UK_GILT": "UK", "EUROBOND": "UK"}
RATING_SPREAD_BP = {"SOV": 0, "SDL": 35, "AAA": 70, "AA+": 105, "AA": 140, "A": 230, "BBB": 320}


@dataclass
class Truth:
    spread: dict[str, float] = field(default_factory=dict)      # true Z-spread per bond (decimal)
    anomalies: set[int] = field(default_factory=set)            # row indices of injected bad quotes
    epsilon: float = 0.0
    fill_a: float = 0.0
    fill_b: float = 0.0


def _true_dirty(bond: Bond, settle: date, z_curve: Curve, spread: float) -> tuple[float, float, float]:
    f = bond.cashflows(settle)
    t = np.array([(d - settle).days / 365 for d in f.dates])
    pv = f.amounts * np.exp(-(z_curve.zero(t) + spread) * t)
    return float(pv.sum()), f.accrued, float((pv * t).sum() / pv.sum())


def generate(out: Path | None = None, seed: int = 7, as_of: datetime = datetime(2026, 12, 4, 16, 0), n_rfq: int = 3000) -> tuple[list[dict], list[dict], list[dict], Truth]:
    rng = np.random.default_rng(seed)
    trade = as_of.date()
    secs, truth = [], Truth()

    def add(preset: str, rating: str, years: float, coupon: float, issuer: str, sector: str, **extra) -> None:
        p = PRESETS[preset]
        step = 12 // p["freq"]
        maturity = add_months(trade, int(round(years * 12 / step)) * step) + timedelta(days=int(rng.integers(-12, 12)))
        tenor_at_issue = years + float(rng.integers(1, 6))
        issue = add_months(maturity, -int(round(tenor_at_issue * 12 / step)) * step)
        if extra.pop("stub", False):  # odd first coupon: issue lands off-grid
            issue -= timedelta(days=int(rng.integers(20, step * 30 - 20)))
        row = dict(id=f"{issuer[:6].upper().replace(' ', '')}-{coupon * 100:.2f}-{maturity.year}", preset=preset, issuer=issuer, rating=rating, sector=sector,
                   issue=issue.isoformat(), maturity=maturity.isoformat(), coupon_pct=f"{coupon * 100:.4f}", first_coupon="", amortization="", calls="", ex_days="")
        row.update({k: v for k, v in extra.items()})
        while any(s["id"] == row["id"] for s in secs):
            row["id"] += "X"
        secs.append(row)

    curve_in = CURVES["IN"]
    for yrs in (1, 2, 3, 4, 5, 6, 7, 9, 10, 12, 14, 19, 24, 29, 39):
        add("IN_GSEC", "SOV", yrs, round(curve_in.par_yield(yrs) + rng.normal(0, 0.004), 4), "GOI", "Sovereign")
    for yrs in (3, 5, 8, 10, 15):
        add("IN_SDL", "SDL", yrs, round(curve_in.par_yield(yrs) + 0.0035, 4), f"SDL {['MH', 'TN', 'KA', 'GJ', 'UP'][yrs % 5]}", "State")
    corp = [("HDFC Bank", "AAA", "Banking"), ("NTPC", "AAA", "Power"), ("REC Ltd", "AAA", "NBFC"), ("Bajaj Fin", "AAA", "NBFC"),
            ("Tata Steel", "AA+", "Metals"), ("Shriram Fin", "AA+", "NBFC"), ("Piramal Cap", "AA", "NBFC"), ("Vedanta", "AA", "Metals"),
            ("Muthoot Fin", "AA+", "NBFC"), ("Aditya Birla", "AAA", "NBFC"), ("IIFL Fin", "AA", "NBFC"), ("Navi Fin", "A", "NBFC"),
            ("Kogta Fin", "A", "NBFC"), ("Vivriti Cap", "A", "NBFC"), ("Ugro Cap", "BBB", "NBFC")]
    for i, (name, rating, sector) in enumerate(corp):
        yrs = float(rng.choice([1, 2, 3, 3, 5, 5, 7, 10]))
        cpn = round(curve_in.par_yield(yrs, 1) + RATING_SPREAD_BP[rating] / 1e4 + rng.normal(0, 0.003), 4)
        extra = {}
        if i % 5 == 1 and yrs >= 3:  # staggered redemption (sinking fund); dates fixed up below
            extra["amortization"] = "pending"
        if i % 4 == 2 and yrs >= 3:
            extra["call_years"] = 2
        add("IN_CORP", rating, yrs, cpn, name, sector, stub=(i % 3 == 0), **extra)
    curve_us = CURVES["US"]
    for yrs in (1, 2, 3, 5, 7, 10, 20, 30):
        add("US_TSY", "SOV", yrs, round(curve_us.par_yield(yrs) + rng.normal(0, 0.003), 4), "US Treasury", "Sovereign")
    for name, rating in (("Apple", "AAA"), ("JPMorgan", "AA"), ("Ford", "BBB"), ("Verizon", "A")):
        add("US_CORP", rating, float(rng.choice([3, 5, 7, 10])), round(curve_us.par_yield(5) + RATING_SPREAD_BP[rating] / 1e4, 4), name, "Corporate")
    for yrs in (2, 8, 25):
        add("UK_GILT", "SOV", yrs, round(CURVES["UK"].par_yield(yrs) + rng.normal(0, 0.003), 4), "UK Gilt", "Sovereign")

    # fix up amortization/call dates onto each bond's real coupon grid
    from .marketdata import parse_security
    for s in secs:
        call_years = s.pop("call_years", None)
        bond = parse_security({**s, "amortization": "", "calls": ""}).bond
        grid = [d for d in bond.coupon_dates if d > trade + timedelta(days=200)][:-1]
        if s["amortization"] and len(grid) >= 3:
            s["amortization"] = f"{grid[-2].isoformat()}:30;{grid[-1].isoformat()}:30"
        else:
            s["amortization"] = ""
        if call_years and len(grid) >= 2:
            s["calls"] = f"{grid[len(grid) // 2].isoformat()}:101;{grid[-1].isoformat()}:100"

    quotes = []
    for s in secs:
        sec = parse_security(s)
        b = sec.bond
        settle = b.settlement_date(trade)
        mk = MARKET[s["preset"]]
        spread = RATING_SPREAD_BP[s["rating"]] / 1e4 + (rng.normal(0, 0.0015) if s["rating"] not in ("SOV",) else 0.0)
        truth.spread[b.id] = spread
        dirty, accrued, dur = _true_dirty(b, settle, CURVES[mk], spread)
        mid = dirty - accrued
        half = mid * dur * (0.0002 + 0.0006 * (s["rating"] not in ("SOV", "SDL")))  # half spread in price
        for k in range(int(rng.integers(3, 7))):
            side = ["bid", "ask", "trade"][k % 3]
            px = mid + {"bid": -half, "ask": half, "trade": 0}[side] + rng.normal(0, mid * dur * 0.00005)
            ts = as_of - timedelta(minutes=int(rng.integers(5, 400)))
            quotes.append(dict(ts=ts.isoformat(), id=b.id, side=side, clean_price=f"{px:.4f}", qty=str(int(rng.choice([5, 10, 25, 50, 100])) * 10_00_000)))

    # inject anomalies at random rows
    def inject(row: dict) -> None:
        truth.anomalies.add(len(quotes))
        quotes.append(row)
    for _ in range(3):
        q = dict(quotes[int(rng.integers(len(quotes)))])
        q["clean_price"] = f"{float(q['clean_price']) * float(rng.choice([10, 0.1, 1.08, 0.92])):.4f}"   # fat finger
        inject(q)
    q = dict(quotes[int(rng.integers(len(quotes)))]); q["ts"] = (as_of - timedelta(days=4)).isoformat(); inject(q)   # stale
    q = dict(quotes[0]); q["clean_price"] = "-101.5"; inject(q)                                                        # negative
    q = dict(quotes[1]); q["id"] = "UNKNOWN-ISIN"; inject(q)                                                          # unknown
    q = dict(quotes[2]); q["qty"] = ""; inject(q)                                                                       # missing qty
    order = rng.permutation(len(quotes))
    remap = {int(old): new for new, old in enumerate(order)}
    quotes = [quotes[i] for i in order]
    truth.anomalies = {remap[i] for i in truth.anomalies}

    # RFQs on Indian corporates: fill ~ logistic(markup), filled size ~ constant elasticity
    truth.epsilon, truth.fill_a, truth.fill_b = float(rng.uniform(-180, -60)), 1.2, -0.11
    corp_ids = [s["id"] for s in secs if s["preset"] == "IN_CORP"]
    rfqs = []
    for _ in range(n_rfq):
        sid = corp_ids[int(rng.integers(len(corp_ids)))]
        fair = float(rng.uniform(97, 103))
        markup_bp = float(rng.uniform(0, 45))
        quote = fair * (1 + markup_bp / 1e4)
        req = float(rng.choice([1, 2, 5, 10, 25])) * 1e7
        filled = rng.random() < 1 / (1 + np.exp(-(truth.fill_a + truth.fill_b * markup_bp)))
        qty = req * (quote / fair) ** truth.epsilon * np.exp(rng.normal(0, 0.12)) if filled else 0.0
        rfqs.append(dict(id=sid, quote_price=f"{quote:.6f}", fair_price=f"{fair:.6f}", qty_requested=f"{req:.0f}", qty_filled=f"{qty:.0f}"))

    if out is not None:
        out.mkdir(parents=True, exist_ok=True)
        for name, rows in (("securities.csv", secs), ("quotes.csv", quotes), ("rfqs.csv", rfqs)):
            with open(out / name, "w", newline="") as f:
                w = csv.DictWriter(f, fieldnames=list(rows[0]))
                w.writeheader()
                w.writerows(rows)
    return secs, quotes, rfqs, truth
