"""Term sheet -> coupon schedule -> cash flows.

Conventions (street / ICMA, and QuantLib-compatible):
* Schedule is generated backward from maturity; the first period may be a short
  or long front stub (``first_coupon``). Accrual uses unadjusted dates, payments
  are rolled with ``bdc`` on ``calendar``.
* Coupon = notional * rate * yf(period); ACT/ACT ICMA regular periods give
  exactly rate/freq.
* Discount exponents count coupon periods on unadjusted dates (freq * yf).
* Amortizing bonds pay principal on coupon dates; coupons accrue on the
  outstanding notional. Quotes are per 100 of outstanding notional.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from functools import cached_property

import numpy as np

from .calendars import BDC, CALENDARS, adjust, advance
from .daycount import DayCount, add_months, icma_periods, year_fraction

FREQS = (1, 2, 4, 12)


@dataclass(frozen=True)
class Period:
    start: date
    end: date          # unadjusted accrual end (= coupon date)
    pay: date          # adjusted payment date
    regular: bool
    notional: float    # outstanding during the period, per 100 original face
    k: int             # end date = maturity rolled back k periods


@dataclass(frozen=True)
class Bond:
    issue: date
    maturity: date
    coupon: float                    # annual rate, decimal (0.0718 = 7.18%)
    freq: int = 2
    day_count: DayCount = DayCount.ACT_ACT_ICMA
    calendar: str = "IN"
    bdc: BDC = BDC.FOLLOWING
    eom: bool = False
    first_coupon: date | None = None
    redemption: float = 100.0        # per 100 notional at maturity
    settle_days: int = 1
    ex_days: int = 0                 # ex-coupon period, business days before payment
    amortization: tuple[tuple[date, float], ...] = ()  # (coupon date, principal per 100 original face)
    calls: tuple[tuple[date, float], ...] = ()         # (coupon date, call price per 100 outstanding)
    id: str = field(default="", compare=False)

    def __post_init__(self) -> None:
        if self.freq not in FREQS:
            raise ValueError(f"freq must be one of {FREQS}")
        if not self.issue < self.maturity:
            raise ValueError("issue must precede maturity")
        if not 0 <= self.coupon < 1:
            raise ValueError("coupon must be a decimal rate in [0, 1)")
        if self.calendar not in CALENDARS:
            raise ValueError(f"calendar must be one of {CALENDARS}")
        if self.redemption <= 0 or self.settle_days < 0 or self.ex_days < 0:
            raise ValueError("redemption > 0, settle_days >= 0, ex_days >= 0 required")
        dates = set(self.coupon_dates)
        if self.first_coupon is not None and self.first_coupon not in dates:
            raise ValueError("first_coupon must lie on the regular grid rolled back from maturity")
        if any(d not in dates or d == self.maturity for d, _ in self.amortization):
            raise ValueError("amortization dates must be coupon dates before maturity")
        if sum(a for _, a in self.amortization) >= 100 or any(a <= 0 for _, a in self.amortization):
            raise ValueError("amortization amounts must be positive and total < 100")
        if any(d not in dates or p <= 0 for d, p in self.calls):
            raise ValueError("call dates must be coupon dates with positive prices")

    @property
    def step(self) -> int:
        return 12 // self.freq

    @property
    def _eom(self) -> bool:
        return self.eom and (self.maturity + timedelta(days=1)).month != self.maturity.month

    @cached_property
    def coupon_dates(self) -> tuple[date, ...]:
        """Unadjusted coupon dates, ascending, ending at maturity."""
        out, k = [], 0
        stop = self.first_coupon or self.issue
        while True:
            d = add_months(self.maturity, -self.step * k, self._eom)
            if d < stop or (d == stop and self.first_coupon is None):
                break
            out.append(d)
            k += 1
            if d == self.first_coupon:
                break
        return tuple(reversed(out))

    @cached_property
    def periods(self) -> tuple[Period, ...]:
        amort = dict(self.amortization)
        out, start, notional = [], self.issue, 100.0
        n = len(self.coupon_dates)
        for i, end in enumerate(self.coupon_dates):
            k = n - 1 - i
            regular = add_months(self.maturity, -self.step * (k + 1), self._eom) == start
            out.append(Period(start, end, adjust(self.calendar, end, self.bdc), regular, notional, k))
            notional -= amort.get(end, 0.0)
            start = end
        return tuple(out)

    def yf(self, d1: date, d2: date, p: Period) -> float:
        """Year fraction of [d1, d2] inside period p under the bond's convention."""
        if self.day_count is DayCount.ACT_ACT_ICMA:
            if p.regular:
                return (d2 - d1).days / (p.end - p.start).days / self.freq
            return icma_periods(d1, d2, self.maturity, p.k, self.freq, self._eom) / self.freq
        return year_fraction(self.day_count, d1, d2)

    def coupon_amount(self, p: Period) -> float:
        return p.notional * self.coupon * self.yf(p.start, p.end, p)

    def settlement_date(self, trade: date) -> date:
        return advance(self.calendar, trade, self.settle_days)

    def ex_coupon(self, p: Period, settle: date) -> bool:
        return self.ex_days > 0 and advance(self.calendar, p.pay, -self.ex_days) <= settle

    def cashflows(self, settle: date, horizon: date | None = None, horizon_price: float | None = None) -> "Flows":
        """Cash flows strictly after ``settle``. With ``horizon`` (a call date) the
        bond is treated as redeemed there at ``horizon_price`` per 100 outstanding."""
        if not self.issue <= settle < self.maturity:
            raise ValueError(f"settlement {settle} outside [issue {self.issue}, maturity {self.maturity})")
        amort = dict(self.amortization)
        dates, amounts, expo = [], [], []
        accrued, e, current = 0.0, 0.0, None
        for p in self.periods:
            if p.pay <= settle:
                continue
            if current is None:  # period containing settlement
                current = p
                end = min(settle, p.end)
                if self.ex_coupon(p, settle):
                    accrued = -p.notional * self.coupon * self.yf(end, p.end, p)
                elif end > p.start:
                    accrued = p.notional * self.coupon * self.yf(p.start, end, p)
                # DSC = E - A (SIFMA / QuantLib): differs from yf(settle, end) under 30/360
                e = self.freq * (self.yf(p.start, p.end, p) - self.yf(p.start, end, p)) if settle < p.end else 0.0
            else:
                e += self.freq * self.yf(p.start, p.end, p)
            cpn = 0.0 if (p is current and self.ex_coupon(p, settle)) else self.coupon_amount(p)
            last = p.end in (horizon, self.maturity)
            if p.end == horizon:
                principal = horizon_price * p.notional / 100
            elif last:
                principal = self.redemption * p.notional / 100
            else:
                principal = amort.get(p.end, 0.0)
            if cpn or principal:
                dates.append(p.pay)
                amounts.append(cpn + principal)
                expo.append(e)
            if last:
                break
        assert current is not None
        scale = 100.0 / current.notional  # quote per 100 outstanding
        return Flows(tuple(dates), np.array(amounts) * scale, np.array(expo), accrued * scale, self.freq)


@dataclass(frozen=True)
class Flows:
    dates: tuple[date, ...]
    amounts: np.ndarray    # per 100 outstanding notional
    exponents: np.ndarray  # coupon periods from settlement (unadjusted dates)
    accrued: float         # per 100 outstanding; negative when trading ex-coupon
    freq: int



# Market convention presets. Values a term sheet does not override come from here.
PRESETS: dict[str, dict] = {
    "IN_GSEC": dict(freq=2, day_count=DayCount.THIRTY_360_BB, calendar="IN", bdc=BDC.FOLLOWING, settle_days=1),
    "IN_SDL": dict(freq=2, day_count=DayCount.THIRTY_360_BB, calendar="IN", bdc=BDC.FOLLOWING, settle_days=1),
    "IN_CORP": dict(freq=1, day_count=DayCount.ACT_ACT_ICMA, calendar="IN", bdc=BDC.FOLLOWING, settle_days=1),
    "US_TSY": dict(freq=2, day_count=DayCount.ACT_ACT_ICMA, calendar="US", bdc=BDC.FOLLOWING, settle_days=1, eom=True),
    "US_CORP": dict(freq=2, day_count=DayCount.THIRTY_360_US, calendar="US", bdc=BDC.FOLLOWING, settle_days=1, eom=True),
    "EUROBOND": dict(freq=1, day_count=DayCount.THIRTY_E_360, calendar="WKND", bdc=BDC.FOLLOWING, settle_days=2),
    "UK_GILT": dict(freq=2, day_count=DayCount.ACT_ACT_ICMA, calendar="WKND", bdc=BDC.FOLLOWING, settle_days=1, ex_days=7),
}
