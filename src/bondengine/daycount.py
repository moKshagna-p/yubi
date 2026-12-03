"""Day-count conventions. Pure functions over datetime.date; no floating state.

Definitions follow ISDA 2006 §4.16 / ICMA Rule 251 and match QuantLib 1.44
(verified in tests/test_quantlib_parity.py).
"""
from __future__ import annotations

import calendar as _cal
from datetime import date
from enum import StrEnum


class DayCount(StrEnum):
    ACT_360 = "ACT/360"
    ACT_365F = "ACT/365F"
    ACT_364 = "ACT/364"            # Indian T-bills
    ACT_ACT_ISDA = "ACT/ACT ISDA"
    ACT_ACT_ICMA = "ACT/ACT ICMA"  # US Treasuries, Indian corporate (SEBI actual/actual)
    THIRTY_360_US = "30/360 US"    # US corporates / agencies (with Feb EOM rule)
    THIRTY_360_BB = "30/360 BB"    # ISDA bond basis; Indian G-Secs
    THIRTY_E_360 = "30E/360"       # Eurobond basis


def add_months(d: date, months: int, eom: bool = False) -> date:
    """Shift by whole months, clamping to month end. With eom=True a month-end
    input stays at month end (the ICMA end-of-month rule)."""
    y, m = divmod(d.year * 12 + d.month - 1 + months, 12)
    m += 1
    last = _cal.monthrange(y, m)[1]
    if eom and d.day == _cal.monthrange(d.year, d.month)[1]:
        return date(y, m, last)
    return date(y, m, min(d.day, last))


def _last_of_feb(d: date) -> bool:
    return d.month == 2 and d.day == _cal.monthrange(d.year, 2)[1]


def days_30_360(dc: DayCount, d1: date, d2: date) -> int:
    y1, m1, dd1 = d1.year, d1.month, d1.day
    y2, m2, dd2 = d2.year, d2.month, d2.day
    if dc is DayCount.THIRTY_360_US:
        if _last_of_feb(d1):
            if _last_of_feb(d2):
                dd2 = 30
            dd1 = 30
        if dd2 == 31 and dd1 >= 30:
            dd2 = 30
        if dd1 == 31:
            dd1 = 30
    elif dc is DayCount.THIRTY_360_BB:
        if dd1 == 31:
            dd1 = 30
        if dd2 == 31 and dd1 >= 30:
            dd2 = 30
    elif dc is DayCount.THIRTY_E_360:
        dd1 = min(dd1, 30)
        dd2 = min(dd2, 30)
    else:
        raise ValueError(f"{dc} is not a 30/360 convention")
    return 360 * (y2 - y1) + 30 * (m2 - m1) + (dd2 - dd1)


def _act_act_isda(d1: date, d2: date) -> float:
    if d1 == d2:
        return 0.0
    if d1 > d2:
        return -_act_act_isda(d2, d1)
    yf = 0.0
    for y in range(d1.year, d2.year + 1):
        a = max(d1, date(y, 1, 1))
        b = min(d2, date(y + 1, 1, 1))
        yf += (b - a).days / (366 if _cal.isleap(y) else 365)
    return yf


def icma_periods(d1: date, d2: date, ref_end: date, freq: int, eom: bool, dc: DayCount = DayCount.ACT_ACT_ICMA) -> float:
    """Number of (possibly fractional) coupon periods in [d1, d2].

    Notional regular periods are generated backward from ``ref_end`` (the coupon
    date closing the period that contains d2); each overlap contributes
    overlap/period_length, measured in the convention's day count. Handles
    regular periods, partial periods (accrual, discount exponents) and short or
    long front stubs uniformly.
    """
    if d1 >= d2:
        return 0.0
    step = 12 // freq
    total, k = 0.0, 0
    end = ref_end
    while end > d1:
        start = add_months(ref_end, -step * (k + 1), eom)
        a, b = max(start, d1), min(end, d2)
        if b > a:
            total += _days(dc, a, b) / _days(dc, start, end)
        end, k = start, k + 1
    return total


def _days(dc: DayCount, d1: date, d2: date) -> int:
    if dc in (DayCount.THIRTY_360_US, DayCount.THIRTY_360_BB, DayCount.THIRTY_E_360):
        return days_30_360(dc, d1, d2)
    return (d2 - d1).days


def year_fraction(dc: DayCount, d1: date, d2: date, ref_end: date | None = None, freq: int | None = None, eom: bool = False) -> float:
    if dc is DayCount.ACT_360:
        return (d2 - d1).days / 360
    if dc is DayCount.ACT_365F:
        return (d2 - d1).days / 365
    if dc is DayCount.ACT_364:
        return (d2 - d1).days / 364
    if dc is DayCount.ACT_ACT_ISDA:
        return _act_act_isda(d1, d2)
    if dc is DayCount.ACT_ACT_ICMA:
        if ref_end is None or not freq:
            raise ValueError("ACT/ACT ICMA needs ref_end and freq")
        return icma_periods(d1, d2, ref_end, freq, eom) / freq
    return days_30_360(dc, d1, d2) / 360
