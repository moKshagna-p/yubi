"""System invariants, property-tested over random term sheets and yields."""
from datetime import date, timedelta
from decimal import Decimal

import numpy as np
import pytest
from hypothesis import assume, given, settings, strategies as st

from bondengine.bond import Bond
from bondengine.calendars import BDC, is_business_day
from bondengine.daycount import DayCount, add_months
from bondengine.pricing import Batch, analyze, bill_price, bill_yield, dirty_price, settlement_amount, solve_yield

CALS = ["IN", "US", "WKND"]


@st.composite
def bonds(draw, ex=True):
    freq = draw(st.sampled_from([1, 2, 4, 12]))
    maturity = draw(st.dates(date(2027, 1, 1), date(2060, 12, 31)))
    n = draw(st.integers(1, 40))
    issue = add_months(maturity, -(12 // freq) * n) - timedelta(days=draw(st.integers(0, 200)))
    return Bond(issue, maturity, draw(st.floats(0, 0.15)), freq, draw(st.sampled_from(list(DayCount)[3:] + [DayCount.ACT_365F])),
                calendar=draw(st.sampled_from(CALS)), bdc=draw(st.sampled_from(list(BDC))), eom=draw(st.booleans()),
                ex_days=draw(st.sampled_from([0, 5])) if ex else 0)


def settle_in(draw_frac: float, b: Bond) -> date:
    return b.issue + timedelta(days=int(draw_frac * ((b.maturity - b.issue).days - 1)))


yields = st.floats(-0.01, 0.40)


@settings(max_examples=800, deadline=None)
@given(b=bonds(), frac=st.floats(0, 1), y=yields)
def test_yield_price_round_trip(b, frac, y):
    s = settle_in(frac, b)
    assume(any(p.pay > s for p in b.periods))
    a = analyze(b, s, yield_=y)
    assert abs(analyze(b, s, clean=a.clean).yield_ - y) < 1e-9
    assert abs(a.clean - (a.dirty - a.accrued)) < 1e-12


@settings(max_examples=500, deadline=None)
@given(b=bonds(), frac=st.floats(0, 1), y=yields, dy=st.floats(1e-4, 0.05))
def test_price_strictly_decreasing_and_convex(b, frac, y, dy):
    s = settle_in(frac, b)
    assume(any(p.pay > s for p in b.periods))
    p0, p1, p2 = (analyze(b, s, yield_=y + k * dy).dirty for k in (0, 1, 2))
    assert p0 > p1 > p2
    assert p0 - p1 >= p1 - p2 - 1e-9  # convexity


@settings(max_examples=500, deadline=None)
@given(b=bonds(ex=False), frac=st.floats(0, 1), y=yields)
def test_risk_matches_finite_differences(b, frac, y):
    s = settle_in(frac, b)
    assume(any(p.pay > s for p in b.periods))
    h = 1e-5
    a = analyze(b, s, yield_=y)
    up, dn = analyze(b, s, yield_=y + h).dirty, analyze(b, s, yield_=y - h).dirty
    assert abs(a.modified - (dn - up) / (2 * h * a.dirty)) < 1e-5 * max(1, a.modified)
    assert abs(a.convexity - (up + dn - 2 * a.dirty) / (h * h * a.dirty)) < 1e-2 * max(1, a.convexity)
    assert a.macaulay <= (b.maturity - s).days / 365 * 1.02 + 0.02  # duration never exceeds life


@settings(max_examples=300, deadline=None)
@given(b=bonds())
def test_schedule_well_formed(b):
    ps = b.periods
    assert ps[0].start == b.issue and ps[-1].end == b.maturity
    assert all(p.start < p.end for p in ps)
    assert all(a.end == b_.start for a, b_ in zip(ps, ps[1:]))
    assert all(is_business_day(b.calendar, p.pay) or b.bdc is BDC.UNADJUSTED for p in ps)
    assert all(p.regular for p in ps[1:])  # only the front period may be a stub


@settings(max_examples=300, deadline=None)
@given(rate=st.floats(0.001, 0.15), freq=st.sampled_from([1, 2, 4, 12]), n=st.integers(1, 60), k=st.integers(0, 59))
def test_par_bond_prices_at_par_on_coupon_dates(rate, freq, n, k):
    mat = date(2050, 3, 15)
    issue = add_months(mat, -(12 // freq) * n)
    b = Bond(issue, mat, rate, freq, DayCount.ACT_ACT_ICMA, calendar="NULL")
    settle = b.coupon_dates[min(k, n - 1) - 1] if k else issue
    assume(settle < mat)
    a = analyze(b, settle, yield_=rate)
    assert abs(a.clean - 100) < 1e-9 and a.accrued == 0
    assert all(abs(b.coupon_amount(p) - 100 * rate / freq) < 1e-12 for p in b.periods)


def test_zero_coupon_duration_equals_life():
    b = Bond(date(2025, 1, 15), date(2035, 1, 15), 0.0, 2, DayCount.ACT_ACT_ICMA, calendar="NULL")
    a = analyze(b, date(2025, 1, 15), yield_=0.07)
    assert abs(a.macaulay - 10) < 1e-12
    assert abs(a.dirty - 100 / 1.035**20) < 1e-12


@settings(max_examples=100, deadline=None)
@given(st.lists(st.tuples(bonds(), st.floats(0, 1), yields), min_size=2, max_size=30))
def test_batch_is_bit_identical_to_scalar(cases):
    flows, ys = [], []
    for b, frac, y in cases:
        s = settle_in(frac, b)
        if any(p.pay > s for p in b.periods):
            flows.append(b.cashflows(s))
            ys.append(y)
    assume(len(flows) >= 2)
    batch = dirty_price(Batch.of(flows), np.array(ys))
    single = [dirty_price(Batch.of([f]), np.array([y]))[0] for f, y in zip(flows, ys)]
    # padding with zero flows must not perturb a single bit
    assert np.array_equal(batch, np.array(single))
    again = solve_yield(Batch.of(flows), batch)
    assert np.array_equal(again, solve_yield(Batch.of(flows), batch))  # deterministic


def test_ex_coupon_window():
    b = Bond(date(2020, 3, 7), date(2030, 3, 7), 0.0425, 2, DayCount.ACT_ACT_ICMA, calendar="WKND", ex_days=7)
    inside = analyze(b, date(2026, 3, 2), yield_=0.04)   # 3 bdays before Mar 9 payment (Mar 7 is a Saturday)
    before = analyze(b, date(2026, 2, 20), yield_=0.04)
    assert inside.ex_coupon and inside.accrued < 0
    assert not before.ex_coupon and before.accrued > 0
    assert inside.flows.dates[0] > date(2026, 3, 9)      # coupon goes to the seller


def test_amortizing_principal_sums_to_par():
    am = ((date(2028, 6, 30), 25.0), (date(2029, 6, 30), 25.0))
    b = Bond(date(2024, 6, 30), date(2030, 6, 30), 0.09, 1, DayCount.ACT_ACT_ICMA, calendar="NULL", amortization=am)
    f = b.cashflows(date(2024, 6, 30))
    coupons = sum(b.coupon_amount(p) for p in b.periods)
    assert abs(f.amounts.sum() - (100 + coupons)) < 1e-9
    assert [p.notional for p in b.periods] == [100, 100, 100, 100, 75, 50]


def test_yield_to_worst():
    calls = ((date(2028, 1, 15), 101.0), (date(2030, 1, 15), 100.0))
    b = Bond(date(2025, 1, 15), date(2035, 1, 15), 0.09, 2, DayCount.THIRTY_360_US, calendar="US", calls=calls)
    a = analyze(b, date(2026, 6, 1), yield_=0.06)  # premium bond: issuer calls
    assert set(a.yield_to_call) == {d for d, _ in calls}
    assert a.yield_to_worst < a.yield_ and a.yield_to_worst == min(a.yield_to_call.values())


def test_settlement_amount_exact_decimal():
    s = settlement_amount("50000000", 101.32745874820333, 3.3706111111111112)
    assert s == {"clean_price": Decimal("101.3275"), "principal": Decimal("50663750.00"),
                 "accrued_interest": Decimal("1685305.56"), "total": Decimal("52349055.56")}


@pytest.mark.parametrize("kw, msg", [
    (dict(freq=3), "freq"), (dict(coupon=7.18), "decimal"), (dict(maturity=date(2020, 1, 1)), "precede"),
    (dict(calendar="XX"), "calendar"), (dict(first_coupon=date(2026, 2, 3)), "grid"),
    (dict(amortization=((date(2026, 6, 15), 120.0),)), "amortization"), (dict(calls=((date(2026, 2, 1), 100.0),)), "call"),
])
def test_rejects_invalid_term_sheets(kw, msg):
    base = dict(issue=date(2025, 6, 15), maturity=date(2035, 6, 15), coupon=0.07)
    with pytest.raises(ValueError, match=msg):
        Bond(**(base | kw))


def test_rejects_unreachable_price_and_bad_settlement():
    b = Bond(date(2025, 6, 15), date(2035, 6, 15), 0.07)
    with pytest.raises(ValueError, match="no yield"):
        analyze(b, date(2026, 1, 1), clean=-5)
    with pytest.raises(ValueError, match="settlement"):
        analyze(b, date(2036, 1, 1), yield_=0.07)


def test_tbill_364_day_basis():
    # 91-day Indian T-bill at 6.50%: P = 100 / (1 + 0.065 * 91 / 364) = 100 / 1.01625
    s, m = date(2026, 12, 4), date(2027, 3, 5)
    assert bill_price(0.065, s, m) == pytest.approx(100 / 1.01625, abs=1e-12)
    assert bill_yield(bill_price(0.065, s, m), s, m) == pytest.approx(0.065, abs=1e-14)
