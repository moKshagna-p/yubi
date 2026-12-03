"""Holiday calendars and business-day adjustment.

US uses SIFMA-style government-bond rules (rule-based, any year). India uses
fixed national holidays plus a data file of exchange-declared floating holidays
(src/bondengine/data/holidays_in.txt) because festival dates are lunar and are
announced yearly by RBI/NSE, not derivable by rule.
"""
from __future__ import annotations

from datetime import date, timedelta
from enum import StrEnum
from functools import cache
from importlib.resources import files


class BDC(StrEnum):
    UNADJUSTED = "Unadjusted"
    FOLLOWING = "Following"
    MODIFIED_FOLLOWING = "ModifiedFollowing"
    PRECEDING = "Preceding"


def easter(y: int) -> date:
    """Gregorian Easter Sunday (Anonymous Gregorian algorithm)."""
    a, b, c = y % 19, y // 100, y % 100
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return date(y, month, day + 1)


def _nth_weekday(y: int, m: int, weekday: int, n: int) -> date:
    """n-th (1-based) weekday of a month; n=-1 means last."""
    if n > 0:
        d = date(y, m, 1)
        return d + timedelta(days=(weekday - d.weekday()) % 7 + 7 * (n - 1))
    d = date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)
    return d - timedelta(days=(d.weekday() - weekday) % 7)


def _observed(d: date) -> date:
    return d + timedelta(days={5: -1, 6: 1}.get(d.weekday(), 0))


@cache
def _us_holidays(y: int) -> frozenset[date]:
    h = {
        _nth_weekday(y, 1, 0, 3),   # MLK
        _nth_weekday(y, 2, 0, 3),   # Presidents
        _nth_weekday(y, 5, 0, -1),  # Memorial
        _observed(date(y, 7, 4)),
        _nth_weekday(y, 9, 0, 1),   # Labor
        _nth_weekday(y, 10, 0, 2),  # Columbus
        _nth_weekday(y, 11, 3, 4),  # Thanksgiving
        _observed(date(y, 12, 25)),
    }
    gf = easter(y) - timedelta(days=2)
    if not (gf.month == 4 and gf.day <= 7):  # SIFMA: early close only when it is jobs-report Friday
        h.add(gf)
    vet = date(y, 11, 11)
    if vet.weekday() != 5:  # Veterans Day: Sunday -> Monday, Saturday not moved
        h.add(_observed(vet))
    ny = date(y, 1, 1)
    if ny.weekday() != 5:  # SIFMA: Sat New Year is not moved to Fri Dec 31
        h.add(_observed(ny))
    if y >= 2022:
        h.add(_observed(date(y, 6, 19)))  # Juneteenth
    return frozenset(h)


@cache
def _in_floating() -> frozenset[date]:
    text = files("bondengine.data").joinpath("holidays_in.txt").read_text()
    return frozenset(date.fromisoformat(l.split("#")[0].strip()) for l in text.splitlines() if l.split("#")[0].strip())


@cache
def _in_holidays(y: int) -> frozenset[date]:
    fixed = {date(y, 1, 26), date(y, 4, 14), date(y, 5, 1), date(y, 8, 15), date(y, 10, 2), date(y, 12, 25), easter(y) - timedelta(days=2)}
    return frozenset(fixed | {d for d in _in_floating() if d.year == y})


_NO_HOLIDAYS = lambda y: frozenset()  # noqa: E731
_RULES = {"IN": _in_holidays, "US": _us_holidays, "WKND": _NO_HOLIDAYS}
CALENDARS = (*_RULES, "NULL")  # WKND: weekends only; NULL: every day is a business day


def is_business_day(cal: str, d: date) -> bool:
    if cal == "NULL":
        return True
    return d.weekday() < 5 and d not in _RULES[cal](d.year)


def adjust(cal: str, d: date, bdc: BDC) -> date:
    if bdc is BDC.UNADJUSTED:
        return d
    step = -1 if bdc is BDC.PRECEDING else 1
    a = d
    while not is_business_day(cal, a):
        a += timedelta(days=step)
    if bdc is BDC.MODIFIED_FOLLOWING and a.month != d.month:
        return adjust(cal, d, BDC.PRECEDING)
    return a


def advance(cal: str, d: date, bdays: int) -> date:
    """Move by n business days (n may be negative); n=0 rolls forward to a business day."""
    step = 1 if bdays >= 0 else -1
    d = adjust(cal, d, BDC.FOLLOWING if step > 0 else BDC.PRECEDING)
    for _ in range(abs(bdays)):
        d += timedelta(days=step)
        while not is_business_day(cal, d):
            d += timedelta(days=step)
    return d
