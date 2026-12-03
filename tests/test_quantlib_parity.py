"""Exact numerical parity with QuantLib 1.44 (independent C++ implementation)
across randomly generated term sheets. Calendar NULL (QuantLib NullCalendar)
so payment == accrual dates and both libraries discount on the same dates."""
from datetime import date, timedelta

import QuantLib as ql
from hypothesis import assume, given, settings, strategies as st

from bondengine.bond import Bond
from bondengine.calendars import BDC
from bondengine.daycount import DayCount, add_months, year_fraction
from bondengine.pricing import analyze

QL_DC = {
    DayCount.ACT_360: ql.Actual360(),
    DayCount.ACT_365F: ql.Actual365Fixed(),
    DayCount.ACT_ACT_ISDA: ql.ActualActual(ql.ActualActual.ISDA),
    DayCount.ACT_ACT_ICMA: ql.ActualActual(ql.ActualActual.ISMA),
    DayCount.THIRTY_360_US: ql.Thirty360(ql.Thirty360.USA),
    DayCount.THIRTY_360_BB: ql.Thirty360(ql.Thirty360.BondBasis),
    DayCount.THIRTY_E_360: ql.Thirty360(ql.Thirty360.European),
}
QL_FREQ = {1: ql.Annual, 2: ql.Semiannual, 4: ql.Quarterly, 12: ql.Monthly}


def qd(d: date) -> ql.Date:
    return ql.Date(d.day, d.month, d.year)


dates = st.dates(date(1995, 1, 1), date(2060, 12, 31))


@settings(max_examples=3000, deadline=None)
@given(dc=st.sampled_from([d for d in QL_DC if d is not DayCount.ACT_ACT_ICMA]), d1=dates, n=st.integers(0, 4000))
def test_day_count_matches_quantlib(dc, d1, n):
    d2 = d1 + timedelta(days=n)
    assert abs(year_fraction(dc, d1, d2) - QL_DC[dc].yearFraction(qd(d1), qd(d2))) < 1e-14


@st.composite
def bonds(draw):
    freq = draw(st.sampled_from([1, 2, 4, 12]))
    dc = draw(st.sampled_from(list(QL_DC)))
    # day <= 28 keeps month arithmetic identical (QuantLib Date-Period vs EOM rule)
    maturity = draw(st.dates(date(2027, 1, 1), date(2065, 12, 28)).filter(lambda d: d.day <= 28))
    n_periods = draw(st.integers(1, 60 if freq == 12 else 30 * freq // 2 + 1))
    step = 12 // freq
    grid_start = add_months(maturity, -step * n_periods)
    stub = draw(st.sampled_from(["regular", "short", "long"]))
    first = None
    if stub == "regular":
        issue = grid_start
    else:
        if n_periods < 2:
            issue = grid_start
        else:
            first = add_months(maturity, -step * (n_periods - 1))
            span = (first - grid_start).days
            off = draw(st.integers(1, span - 1))
            issue = grid_start + timedelta(days=off) if stub == "short" else grid_start - timedelta(days=off)
    coupon = draw(st.floats(0.0, 0.20).map(lambda x: round(x, 5)))
    ex_days = draw(st.sampled_from([0, 0, 7, 15]))
    return Bond(issue, maturity, coupon, freq, dc, calendar="NULL", bdc=BDC.UNADJUSTED, first_coupon=first, ex_days=ex_days, settle_days=0)


def ql_bond(b: Bond):
    sched = ql.Schedule(qd(b.issue), qd(b.maturity), ql.Period(QL_FREQ[b.freq]), ql.NullCalendar(), ql.Unadjusted, ql.Unadjusted,
                        ql.DateGeneration.Backward, False, qd(b.first_coupon) if b.first_coupon else ql.Date())
    return ql.FixedRateBond(0, 100.0, sched, [b.coupon], QL_DC[b.day_count], ql.Unadjusted, 100.0, qd(b.issue), ql.NullCalendar(),
                            ql.Period(b.ex_days, ql.Days), ql.NullCalendar(), ql.Unadjusted, False)


@settings(max_examples=1500, deadline=None)
@given(b=bonds(), frac=st.floats(0.0, 0.999), y=st.floats(-0.02, 0.30))
def test_price_risk_parity(b, frac, y):
    settle = b.issue + timedelta(days=int(frac * (b.maturity - b.issue).days))
    assume(settle < b.maturity)
    # Deliberate deviation: QuantLib returns 0 accrued when settling exactly on a
    # period start inside the ex-coupon window; we return the (economically
    # correct) negative accrued. Only reachable for stubs shorter than ex_days.
    assume(not (b.ex_days and any(p.start == settle for p in b.periods)))
    q = ql_bond(b)
    qs = qd(settle)
    ql.Settings.instance().evaluationDate = qs
    dc, f = QL_DC[b.day_count], QL_FREQ[b.freq]
    ours = analyze(b, settle, yield_=y)
    rate = ql.InterestRate(y, dc, ql.Compounded, f)
    assert abs(ours.accrued - ql.BondFunctions.accruedAmount(q, qs)) < 1e-10
    assert abs(ours.clean - ql.BondFunctions.cleanPrice(q, y, dc, ql.Compounded, f, qs)) < 1e-9
    assert abs(ours.modified - ql.BondFunctions.duration(q, rate, ql.Duration.Modified, qs)) < 1e-9
    assert abs(ours.macaulay - ql.BondFunctions.duration(q, rate, ql.Duration.Macaulay, qs)) < 1e-9
    assert abs(ours.convexity - ql.BondFunctions.convexity(q, rate, qs)) < 1e-7 * max(1, ours.convexity)
