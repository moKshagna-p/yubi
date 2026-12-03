"""Throughput/latency benchmark with a QuantLib baseline and a parity check.

Architecture under test: "build once, price many". Term sheets -> cash flows is
done once per (bond, settlement date); every market tick then reprices the whole
book through the vectorized kernel in fixed-size chunks (bounded memory).
"""
from __future__ import annotations

import os
import platform
import time
from datetime import date, timedelta

import numpy as np

from .bond import Bond
from .calendars import BDC
from .daycount import DayCount, add_months
from .pricing import Batch, analyze, dirty_price, risk, solve_yield

CHUNK = 4096
DCS = [DayCount.ACT_ACT_ICMA, DayCount.THIRTY_360_BB, DayCount.THIRTY_360_US, DayCount.THIRTY_E_360, DayCount.ACT_365F]


def random_book(n: int, settle: date, seed: int = 0) -> list[Bond]:
    rng = np.random.default_rng(seed)
    out = []
    for i in range(n):
        freq = int(rng.choice([1, 2, 2, 2, 4]))
        mat = settle + timedelta(days=int(rng.integers(200, 365 * 30)))
        mat = mat.replace(day=min(mat.day, 28))
        issue = add_months(mat, -(12 // freq) * int(rng.integers(1, 60)) - 12 * 1) - timedelta(days=int(rng.integers(0, 60)))
        issue = min(issue, settle)
        out.append(Bond(issue, mat, round(float(rng.uniform(0.0, 0.12)), 4), freq, DCS[i % len(DCS)], calendar="NULL", bdc=BDC.UNADJUSTED, settle_days=0))
    return out


def _pct(xs: list[float], q: float) -> float:
    return float(np.percentile(xs, q))


def run(n: int = 100_000, ql_sample: int = 2_000) -> dict:
    settle = date(2026, 12, 7)
    book = random_book(n, settle)
    t0 = time.perf_counter()
    flows = [b.cashflows(settle) for b in book]
    t_build = time.perf_counter() - t0

    order = np.argsort([len(f.amounts) for f in flows], kind="stable")  # similar lengths per chunk -> little padding
    chunks = [Batch.of([flows[i] for i in order[k:k + CHUNK]]) for k in range(0, n, CHUNK)]
    rng = np.random.default_rng(1)
    ys = [rng.uniform(0.0, 0.15, len(c.freq)) for c in chunks]

    def timed(fn, reps=3):
        best = float("inf")
        for _ in range(reps):
            t = time.perf_counter()
            out = fn()
            best = min(best, time.perf_counter() - t)
        return best, out

    t_price, prices = timed(lambda: [dirty_price(c, y) for c, y in zip(chunks, ys)])
    t_yield, solved = timed(lambda: [solve_yield(c, p) for c, p in zip(chunks, prices)])
    t_risk, _ = timed(lambda: [risk(c, y) for c, y in zip(chunks, ys)])
    roundtrip = max(float(np.nanmax(np.abs(s - y))) for s, y in zip(solved, ys))

    lat = []
    for b in book[:2000]:
        t = time.perf_counter()
        analyze(b, settle, yield_=0.07)
        lat.append((time.perf_counter() - t) * 1e6)

    out = {
        "env": {"python": platform.python_version(), "numpy": np.__version__, "machine": platform.machine(),
                "processor": platform.processor() or platform.machine(), "cpus": os.cpu_count(), "threads": 1},
        "n_bonds": n, "chunk": CHUNK,
        "cashflow_build_us_per_bond": t_build / n * 1e6,
        "price_from_yield_bonds_per_sec": n / t_price,
        "yield_from_price_bonds_per_sec": n / t_yield,
        "full_risk_bonds_per_sec": n / t_risk,
        "yield_roundtrip_max_abs_err": roundtrip,
        "single_bond_analyze_us": {"p50": _pct(lat, 50), "p99": _pct(lat, 99), "max": max(lat)},
    }
    try:
        out["quantlib"] = _quantlib_baseline(book[:ql_sample], settle, n / t_price, n / t_yield)
    except ImportError:
        out["quantlib"] = None
    return out


def _quantlib_baseline(book: list[Bond], settle: date, our_price_rate: float, our_yield_rate: float) -> dict:
    import QuantLib as ql

    qdc = {DayCount.ACT_ACT_ICMA: ql.ActualActual(ql.ActualActual.ISMA), DayCount.THIRTY_360_BB: ql.Thirty360(ql.Thirty360.BondBasis),
           DayCount.THIRTY_360_US: ql.Thirty360(ql.Thirty360.USA), DayCount.THIRTY_E_360: ql.Thirty360(ql.Thirty360.European),
           DayCount.ACT_365F: ql.Actual365Fixed()}
    qf = {1: ql.Annual, 2: ql.Semiannual, 4: ql.Quarterly, 12: ql.Monthly}
    qd = lambda d: ql.Date(d.day, d.month, d.year)  # noqa: E731
    qs = qd(settle)
    ql.Settings.instance().evaluationDate = qs
    bonds = []
    for b in book:
        sch = ql.Schedule(qd(b.issue), qd(b.maturity), ql.Period(qf[b.freq]), ql.NullCalendar(), ql.Unadjusted, ql.Unadjusted, ql.DateGeneration.Backward, False)
        bonds.append((ql.FixedRateBond(0, 100.0, sch, [b.coupon], qdc[b.day_count]), qdc[b.day_count], qf[b.freq]))
    y = 0.07
    t = time.perf_counter()
    ql_px = [ql.BondFunctions.cleanPrice(q, y, dc, ql.Compounded, f, qs) for q, dc, f in bonds]
    t_price = time.perf_counter() - t
    t = time.perf_counter()
    for (q, dc, f), px in zip(bonds, ql_px):
        ql.BondFunctions.bondYield(q, ql.BondPrice(px, ql.BondPrice.Clean), dc, ql.Compounded, f, qs, 1e-12, 200)
    t_yield = time.perf_counter() - t
    ours = [analyze(b, settle, yield_=y).clean for b in book]
    rate_p, rate_y = len(book) / t_price, len(book) / t_yield
    return {"n": len(book), "price_bonds_per_sec": rate_p, "yield_bonds_per_sec": rate_y,
            "speedup_price": our_price_rate / rate_p, "speedup_yield": our_yield_rate / rate_y,
            "max_abs_price_diff": max(abs(a - b) for a, b in zip(ours, ql_px))}
