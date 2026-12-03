"""HTTP boundary: validation, error mapping, and upload of out-of-sample data."""
from pathlib import Path

from fastapi.testclient import TestClient

from bondengine.api import app
from bondengine.sample import generate

client = TestClient(app)
GSEC = {"preset": "IN_GSEC", "issue": "2024-06-15", "maturity": "2034-06-15", "coupon_pct": 7.18}


def test_price_round_trip_and_settlement_amount():
    r = client.post("/api/price", json={"bond": GSEC, "settlement": "2026-12-04", "yield_pct": 6.95, "face_value": "50000000"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["settlement_amount"]["total"] == "52349055.56"
    back = client.post("/api/price", json={"bond": GSEC, "settlement": "2026-12-04", "clean": body["clean"]}).json()
    assert abs(back["yield_pct"] - 6.95) < 1e-9
    assert len(body["cashflows"]) == 16 and len(body["price_yield"]) == 61


def test_validation_errors_are_422_with_reason():
    bad = [
        {"bond": GSEC, "settlement": "2026-12-04"},                                         # neither yield nor price
        {"bond": GSEC, "settlement": "2026-12-04", "yield_pct": 7, "clean": 100},           # both
        {"bond": {**GSEC, "freq": 3}, "settlement": "2026-12-04", "yield_pct": 7},          # bad frequency
        {"bond": {**GSEC, "preset": "XX"}, "settlement": "2026-12-04", "yield_pct": 7},     # unknown preset
        {"bond": GSEC, "settlement": "2040-01-01", "yield_pct": 7},                         # after maturity
        {"bond": GSEC, "settlement": "2026-12-04", "clean": 0.0001},                        # below price at the 1000% yield cap
    ]
    for body in bad:
        r = client.post("/api/price", json=body)
        assert r.status_code == 422, (body, r.text)


def test_report_and_upload(tmp_path: Path):
    assert client.get("/api/report").json()["quotes"]["accepted"] > 0
    generate(tmp_path, seed=999, n_rfq=500)
    files = {n: (f"{n}.csv", (tmp_path / f"{n}.csv").read_bytes(), "text/csv") for n in ("securities", "quotes", "rfqs")}
    r = client.post("/api/report", files=files)
    assert r.status_code == 200, r.text
    assert len(r.json()["bonds"]) > 40
    r = client.post("/api/report", files={"securities": ("s.csv", b"garbage", "text/csv"), "quotes": ("q.csv", b"x", "text/csv")})
    assert r.status_code == 422
