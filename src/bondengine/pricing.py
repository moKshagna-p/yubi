"""Vectorized price/yield/risk kernel.

Dirty price per 100:  P(y) = sum_i CF_i * (1 + y/f) ** -e_i
where e_i is the coupon-period exponent from Flows. The same kernel serves one
bond (N=1) and a million, so scalar and batch results are bit-identical.

Yield solving is safeguarded Newton: P is strictly decreasing and convex in y
for positive cash flows, so a bisection bracket guarantees convergence and
Newton gives quadratic speed. Fixed iteration order => deterministic output.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

import numpy as np

from .bond import Bond, Flows

Y_MIN_FACTOR = -0.99   # lower yield bound as a multiple of freq (keeps 1+y/f > 0)
Y_MAX = 10.0           # 1000% upper bound
TOL = 1e-15          # relative yield step
PRICE_TOL = 1e-11    # absolute price per 100 (~1e-13 in yield)


@dataclass(frozen=True)
class Batch:
    """Cash flows padded to a dense (N, M) matrix. Zero-padded amounts add nothing."""
    amounts: np.ndarray
    exponents: np.ndarray
    accrued: np.ndarray
    freq: np.ndarray

    @classmethod
    def of(cls, flows: list[Flows]) -> "Batch":
        n, m = len(flows), max(len(f.amounts) for f in flows)
        a, e = np.zeros((n, m)), np.zeros((n, m))
        for i, f in enumerate(flows):
            a[i, : len(f.amounts)] = f.amounts
            e[i, : len(f.exponents)] = f.exponents
        return cls(a, e, np.array([f.accrued for f in flows]), np.array([f.freq for f in flows], dtype=float))


def rowsum(x: np.ndarray) -> np.ndarray:
    """Left-to-right row sums. numpy's pairwise sum regroups additions by row
    length, so zero-padding a bond into a wider batch could change the last bit;
    fixed-order accumulation makes x + 0.0 exact and results batch-invariant."""
    s = x[:, 0].copy()
    for j in range(1, x.shape[1]):
        s += x[:, j]
    return s


def dirty_price(b: Batch, y: np.ndarray) -> np.ndarray:
    base = 1.0 + y / b.freq
    return rowsum(b.amounts * base[:, None] ** -b.exponents)


def _price_and_slope(b: Batch, y: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    base = 1.0 + y / b.freq
    pv = b.amounts * base[:, None] ** -b.exponents
    return rowsum(pv), -rowsum(pv * b.exponents) / (b.freq * base)


def solve_yield(b: Batch, dirty: np.ndarray, max_iter: int = 200) -> np.ndarray:
    dirty = np.asarray(dirty, dtype=float)
    lo, hi = Y_MIN_FACTOR * b.freq, np.full_like(dirty, Y_MAX)
    p_lo, p_hi = dirty_price(b, lo), dirty_price(b, hi)
    bad = ~((p_hi <= dirty) & (dirty <= p_lo)) | ~np.isfinite(dirty)
    # first Newton step taken from y = 0 (closed form), a good start for any curve level
    with np.errstate(divide="ignore", invalid="ignore"):
        y = (rowsum(b.amounts) - dirty) / (rowsum(b.amounts * b.exponents) / b.freq)
    y = np.clip(np.nan_to_num(y, nan=0.05), 0.5 * lo, 1.0)
    for _ in range(max_iter):
        p, dp = _price_and_slope(b, y)
        g = p - dirty
        # Converged rows are frozen: at the root float noise flips sign(g), which
        # would collapse the bracket and force a bisection jump away from it.
        conv = np.abs(g) <= PRICE_TOL
        lo = np.where(g > 0, y, lo)   # price too high -> yield too low
        hi = np.where(g > 0, hi, y)
        with np.errstate(divide="ignore", invalid="ignore"):
            y_new = y - g / dp
        outside = ~((y_new > lo) & (y_new < hi))
        y_new = np.where(conv, y, np.where(outside, 0.5 * (lo + hi), y_new))
        done = conv | (np.abs(y_new - y) <= TOL * (1 + np.abs(y)))
        y = y_new
        if done.all():
            break
    return np.where(bad, np.nan, y)


@dataclass(frozen=True)
class Risk:
    dirty: np.ndarray
    clean: np.ndarray
    macaulay: np.ndarray   # years
    modified: np.ndarray   # years
    convexity: np.ndarray  # years^2
    dv01: np.ndarray       # price change per 100 for -1bp


def risk(b: Batch, y: np.ndarray) -> Risk:
    f = b.freq
    base = 1.0 + y / f
    pv = b.amounts * base[:, None] ** -b.exponents
    p = rowsum(pv)
    mac = rowsum(pv * b.exponents) / (p * f)
    mod = mac / base
    conv = rowsum(pv * b.exponents * (b.exponents + 1)) / (p * f**2 * base**2)
    return Risk(p, p - b.accrued, mac, mod, conv, mod * p * 1e-4)


@dataclass
class Analytics:
    settlement: date
    yield_: float
    clean: float
    dirty: float
    accrued: float
    macaulay: float
    modified: float
    convexity: float
    dv01: float
    yield_elasticity: float          # (dP/dy)(y/P): % price move per % yield move
    ex_coupon: bool
    flows: Flows
    yield_to_call: dict[date, float] = field(default_factory=dict)

    @property
    def yield_to_worst(self) -> float:
        return min([self.yield_, *self.yield_to_call.values()])


def analyze(bond: Bond, settle: date, *, yield_: float | None = None, clean: float | None = None) -> Analytics:
    """Price from yield, or yield from clean price, plus risk and yield-to-call."""
    if (yield_ is None) == (clean is None):
        raise ValueError("pass exactly one of yield_ or clean")
    flows = bond.cashflows(settle)
    b = Batch.of([flows])
    if yield_ is None:
        y = solve_yield(b, np.array([clean + flows.accrued]))
        if np.isnan(y[0]):
            raise ValueError(f"no yield in [{Y_MIN_FACTOR * bond.freq:.2f}, {Y_MAX}] reproduces clean price {clean}")
    else:
        if not yield_ > Y_MIN_FACTOR * bond.freq:
            raise ValueError("yield too negative for this compounding frequency")
        y = np.array([float(yield_)])
    r = risk(b, y)
    dirty = float(r.dirty[0])
    ytc = {}
    for d, px in bond.calls:
        p = next(p for p in bond.periods if p.end == d)
        if p.pay > settle:
            cb = Batch.of([bond.cashflows(settle, horizon=d, horizon_price=px)])
            ytc[d] = float(solve_yield(cb, np.array([dirty]))[0])
    cur = next(p for p in bond.periods if p.pay > settle)
    return Analytics(
        settlement=settle, yield_=float(y[0]), clean=float(r.clean[0]), dirty=dirty, accrued=flows.accrued,
        macaulay=float(r.macaulay[0]), modified=float(r.modified[0]), convexity=float(r.convexity[0]),
        dv01=float(r.dv01[0]), yield_elasticity=float(-r.modified[0] * y[0]),
        ex_coupon=bond.ex_coupon(cur, settle), flows=flows, yield_to_call=ytc,
    )


_PAISA = Decimal("0.01")


def settlement_amount(face_value: Decimal | int | str, clean: float, accrued: float, price_dp: int = 4) -> dict[str, Decimal]:
    """Exact settlement consideration. Clean price is rounded to the quote tick
    (4 dp, FIMMDA/NDS-OM), then principal and interest are rounded to the paisa/cent
    half-up separately, as on Indian and US settlement systems."""
    fv = Decimal(face_value)
    px = Decimal(repr(clean)).quantize(Decimal(1).scaleb(-price_dp), ROUND_HALF_UP)
    principal = (fv * px / 100).quantize(_PAISA, ROUND_HALF_UP)
    interest = (fv * Decimal(repr(accrued)) / 100).quantize(_PAISA, ROUND_HALF_UP)
    return {"clean_price": px, "principal": principal, "accrued_interest": interest, "total": principal + interest}


def bill_price(y: float, settle: date, maturity: date, basis: int = 364) -> float:
    """Money-market bill price per 100 (Indian T-bill: basis 364; CP/CD: 365)."""
    return 100.0 / (1.0 + y * (maturity - settle).days / basis)


def bill_yield(price: float, settle: date, maturity: date, basis: int = 364) -> float:
    return (100.0 / price - 1.0) * basis / (maturity - settle).days
