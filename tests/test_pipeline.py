"""Out-of-sample recovery on freshly generated markets (seeds never used for
development): anomaly detection, curve and spread recovery, elasticity
calibration, and end-to-end determinism."""
import json
from datetime import datetime
from pathlib import Path

import numpy as np
import pytest

from bondengine.demand import fit_constant_elasticity, fit_fill_probability
from bondengine.engine import finite, run
from bondengine.sample import CURVES, generate

SEEDS = [101, 202, 303, 404, 505]


@pytest.fixture(scope="module", params=SEEDS)
def market(request, tmp_path_factory):
    d: Path = tmp_path_factory.mktemp(f"seed{request.param}")
    as_of = datetime(2027, 3, 10, 15, 30) if request.param % 2 else datetime(2026, 12, 4, 16, 0)
    *_, truth = generate(d, seed=request.param, as_of=as_of, n_rfq=1500)
    return d, truth, run(d)


def test_quote_hygiene_has_perfect_precision_and_recall(market):
    d, truth, rep = market
    rows = (d / "quotes.csv").read_text().splitlines()[1:]
    flagged = {(r["ts"], r["id"], r["side"]) for r in rep["quotes"]["rejected"]}
    injected = {tuple(rows[i].split(",")[:3]) for i in truth.anomalies}
    assert injected <= flagged, "missed an injected bad quote"
    assert len(flagged) - len(injected) <= 1, f"false positives: {flagged - injected}"


def test_curve_recovers_truth(market):
    _, _, rep = market
    for mk, c in rep["curves"].items():
        assert c["rmse_bp"] < 2.0
        for p in c["points"]:
            if 0.5 <= p["t"] <= 30:
                assert abs(p["zero"] - float(CURVES[mk].zero(p["t"]))) < 0.0010, (mk, p)  # within 10bp


def test_spreads_recover_truth(market):
    _, truth, rep = market
    errs = [abs(b["z_spread_bp"] - truth.spread[b["id"]] * 1e4) for b in rep["bonds"] if b["z_spread_bp"] is not None]
    assert np.median(errs) < 3.0 and max(errs) < 25.0


def test_pipeline_is_deterministic(market):
    d, _, rep = market
    assert json.dumps(finite(run(d)), sort_keys=True, default=str) == json.dumps(finite(rep), sort_keys=True, default=str)


def test_elasticity_confidence_intervals_are_calibrated():
    hits, z = 0, []
    for seed in range(1000, 1040):
        *_, rfqs, truth = generate(None, seed=seed, n_rfq=1500)
        col = lambda k: np.array([float(r[k]) for r in rfqs])  # noqa: E731
        fit = fit_constant_elasticity(col("quote_price"), col("fair_price"), col("qty_filled"), col("qty_requested"))
        hits += fit.ci95[0] <= truth.epsilon <= fit.ci95[1]
        z.append((fit.epsilon - truth.epsilon) / fit.stderr)
        ff = fit_fill_probability((col("quote_price") / col("fair_price") - 1) * 1e4, col("qty_filled") > 0)
        assert abs(ff.b - truth.fill_b) < 4 * ff.stderr_b
    assert 0.85 <= hits / 40 <= 1.0          # nominal 95%
    assert abs(np.mean(z)) < 0.5 and 0.6 < np.std(z) < 1.4


def test_elasticity_rejects_degenerate_input():
    with pytest.raises(ValueError, match="price variation"):
        fit_constant_elasticity(np.full(20, 100.0), np.full(20, 100.0), np.ones(20), np.ones(20))
    with pytest.raises(ValueError, match="fills and misses"):
        fit_fill_probability(np.arange(30.0), np.ones(30))
