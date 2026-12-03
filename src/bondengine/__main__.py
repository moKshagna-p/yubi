"""CLI: `python -m bondengine run|serve|generate|bench`."""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

from . import bench, engine, sample


def _summary(rep: dict, b: dict | None) -> str:
    q = rep["quotes"]
    lines = [
        f"as of {rep['as_of']}  |  securities {rep['n_securities']}  |  quotes {q['accepted']}/{q['total']} accepted",
        "rejected: " + (", ".join(f"{r['id']}:{r['reason']}" for r in q["rejected"]) or "none"),
        "",
        f"{'id':<22}{'rating':<7}{'clean':>10}{'ytm %':>9}{'ytw %':>9}{'mod dur':>9}{'conv':>9}{'z bp':>9}",
    ]
    for r in sorted(rep["bonds"], key=lambda r: (r["market"], r["maturity"])):
        z = f"{r['z_spread_bp']:9.1f}" if r["z_spread_bp"] is not None else f"{'-':>9}"
        lines.append(f"{r['id']:<22}{r['rating']:<7}{r['clean']:10.4f}{r['ytm'] * 100:9.4f}{r['ytw'] * 100:9.4f}{r['modified']:9.3f}{r['convexity']:9.2f}{z}")
    lines.append("")
    for mk, c in rep["curves"].items():
        lines.append(f"curve {mk}: NS beta={tuple(round(x, 5) for x in c['beta'])} tau={c['tau']:.3f} fit RMSE={c['rmse_bp']:.2f}bp on {c['n_bonds']} bonds")
    for k, v in rep["spread_by_rating"].items():
        lines.append(f"  spread {k:<4} median {v['median_bp']:7.1f} bp (n={v['n']})")
    if rep["demand"]:
        ce, ff = rep["demand"]["constant_elasticity"], rep["demand"]["fill_probability"]
        lines.append(f"demand elasticity eps={ce['epsilon']:.1f} (95% CI {ce['ci95'][0]:.1f}..{ce['ci95'][1]:.1f}, n={ce['n']}); "
                     f"optimal RFQ markup {ff['optimal_markup_bp']:.1f}bp at fill prob {ff['fill_prob_at_optimum']:.0%}")
    if b:
        lines += ["", f"benchmark ({b['n_bonds']:,} bonds, 1 thread, {b['env']['machine']}):",
                  f"  price from yield  {b['price_from_yield_bonds_per_sec']:>14,.0f} bonds/s",
                  f"  yield from price  {b['yield_from_price_bonds_per_sec']:>14,.0f} bonds/s",
                  f"  full risk         {b['full_risk_bonds_per_sec']:>14,.0f} bonds/s",
                  f"  single analyze    p50 {b['single_bond_analyze_us']['p50']:.0f}us  p99 {b['single_bond_analyze_us']['p99']:.0f}us"]
        if b.get("quantlib"):
            ql = b["quantlib"]
            lines.append(f"  vs QuantLib       price x{ql['speedup_price']:.1f}  yield x{ql['speedup_yield']:.1f}  max |diff| {ql['max_abs_price_diff']:.1e}")
    return "\n".join(lines)


def main() -> None:
    p = argparse.ArgumentParser(prog="bondengine")
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="price the sample market end to end, then benchmark")
    r.add_argument("--data", type=Path, default=Path("data/sample"))
    r.add_argument("--out", type=Path, default=Path("out"))
    r.add_argument("--bench-n", type=int, default=100_000)
    g = sub.add_parser("generate", help="write a synthetic market (seeded)")
    g.add_argument("--out", type=Path, default=Path("data/sample"))
    g.add_argument("--seed", type=int, default=7)
    b = sub.add_parser("bench")
    b.add_argument("-n", type=int, default=100_000)
    s = sub.add_parser("serve")
    s.add_argument("--port", type=int, default=8000)
    a = p.parse_args()

    if a.cmd == "run":
        t = time.perf_counter()
        rep = engine.finite(engine.run(a.data))
        bm = engine.finite(bench.run(a.bench_n)) if a.bench_n else None
        a.out.mkdir(parents=True, exist_ok=True)
        (a.out / "report.json").write_text(json.dumps(rep, indent=1, default=str))
        if bm:
            (a.out / "bench.json").write_text(json.dumps(bm, indent=1))
        print(_summary(rep, bm))
        print(f"\nwrote {a.out}/report.json{' and bench.json' if bm else ''} in {time.perf_counter() - t:.1f}s")
    elif a.cmd == "generate":
        sample.generate(a.out, seed=a.seed)
        print(f"wrote {a.out}")
    elif a.cmd == "bench":
        print(json.dumps(engine.finite(bench.run(a.n)), indent=1))
    elif a.cmd == "serve":
        import uvicorn
        uvicorn.run("bondengine.api:app", host="0.0.0.0", port=a.port)


if __name__ == "__main__":
    main()
