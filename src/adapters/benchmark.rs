//! Native presentation of the unchanged held-out evaluation used by the dashboard.
use crate::replay::{
    BEST_FIXED_SPREAD, DEFAULT_MARKET, FIXED_SPREAD, Market, REPLAY_EVENTS, SCENARIOS, Scenario,
    benchmark, toxic_edge,
};
use serde_json::{Value, json};
use std::io::{self, Write};
use std::time::Instant;

pub fn report() -> Value {
    build_report(None).expect("legacy reference benchmark")
}

pub fn strategy_report(strategy: crate::domain::strategy::Strategy) -> Result<Value, &'static str> {
    build_report(Some(strategy))
}

fn build_report(
    strategy: Option<crate::domain::strategy::Strategy>,
) -> Result<Value, &'static str> {
    let started = Instant::now();
    let markets = [
        ("default", DEFAULT_MARKET),
        (
            "more informed",
            Market {
                informed_calm: 0.2,
                informed_volatile: 0.9,
                ..DEFAULT_MARKET
            },
        ),
        (
            "less informed",
            Market {
                informed_calm: 0.05,
                informed_volatile: 0.5,
                ..DEFAULT_MARKET
            },
        ),
        (
            "bigger jumps",
            Market {
                max_volatile_move: 14,
                ..DEFAULT_MARKET
            },
        ),
    ];
    let mut rows = Vec::new();
    for (name, market) in markets {
        for scenario in SCENARIOS {
            if matches!(scenario, Scenario::Quiet) && name == "bigger jumps" {
                continue;
            }
            let evaluate = |fixed| -> Result<Value, &'static str> {
                if let Some(strategy) = strategy {
                    let mut value = serde_json::to_value(crate::domain::strategy::benchmark(
                        5000, 1000, scenario, market, fixed, strategy,
                    )?)
                    .unwrap();
                    for side in ["adaptive", "baseline"] {
                        for field in ["mean", "sd", "worst", "maxDrawdown", "meanDrawdown"] {
                            value[side][field] = json!(value[side][field].as_f64().unwrap() / 4.0);
                        }
                    }
                    Ok(value)
                } else {
                    Ok(
                        serde_json::to_value(benchmark(5000, 1000, scenario, market, fixed))
                            .unwrap(),
                    )
                }
            };
            rows.push(json!({
                "market": name, "scenario": scenario,
                "naive": evaluate(FIXED_SPREAD)?,
                "best": evaluate(BEST_FIXED_SPREAD)?,
            }));
        }
    }
    let mut report = json!({
        "method": { "firstSeed": 5000, "runs": 1000, "events": REPLAY_EVENTS,
            "fixedSpread": FIXED_SPREAD, "bestFixedSpread": BEST_FIXED_SPREAD,
            "assumptions": "one-lot orders; no fees or latency; P&L in ticks" },
        "replays": rows.len() * 2000, "rows": rows,
        "durationMs": started.elapsed().as_secs_f64() * 1000.0,
        "toxicEdge": (1..=10).map(|width| json!({"width": width, "expectedPnl": toxic_edge(width, DEFAULT_MARKET)})).collect::<Vec<_>>()
    });
    if let Some(strategy) = strategy {
        report["method"]["strategy"] = json!(strategy.name());
        report["method"]["execution"] = json!(crate::domain::strategy::PRIMARY_EXECUTION);
        report["method"]["assumptions"] = json!(
            "one-lot cancel/replace; fee 0.5 ticks/fill; activation/cancel delay 1 event; terminal close 2 ticks/lot plus fee; P&L in ticks"
        );
        report["method"]["promotionGatesPassed"] = json!(false);
        report["method"]["selection"] = json!("explicit user request; frozen gates unchanged");
    }
    Ok(report)
}

fn number(value: &Value, field: &str) -> f64 {
    value[field].as_f64().expect("serialized benchmark number")
}

pub fn write_report(out: &mut impl Write, report: &Value) -> io::Result<()> {
    if let Some(strategy) = report["method"]["strategy"].as_str() {
        writeln!(
            out,
            "Selected strategy: {strategy}. User-selected default: withdraw-w16-b1-c3; frozen promotion gates not passed."
        )?;
        writeln!(
            out,
            "Market-making benchmark: seeds 5000-5999, {REPLAY_EVENTS} events each; {}",
            report["method"]["assumptions"].as_str().unwrap()
        )?;
    } else {
        writeln!(
            out,
            "Market-making benchmark: seeds 5000-5999, {REPLAY_EVENTS} events each, one-lot orders, no fees or latency (P&L in ticks)"
        )?;
    }
    writeln!(
        out,
        "Baselines: fixed {FIXED_SPREAD}-tick (tightest) and fixed {BEST_FIXED_SPREAD}-tick (most profitable fixed width for mixed flow on tuning seeds 1000-1499)"
    )?;
    writeln!(
        out,
        "                         ---- mean P&L ----   -- adapt wins --  ---- mean/σ ----  ---- max drawdown ----"
    )?;
    writeln!(
        out,
        "market         flow       adapt  fix2   fix4    vs 2   vs 4   adapt  fix2   fix4    adapt   fix2   fix4"
    )?;
    for row in report["rows"].as_array().expect("benchmark rows") {
        let (a, n, b) = (
            &row["naive"]["adaptive"],
            &row["naive"]["baseline"],
            &row["best"]["baseline"],
        );
        writeln!(
            out,
            "{:<14} {:<7}{:>7.0}{:>7.0}{:>7.0}  {:>4.0}%{:>4.0}% {:>6.1}{:>6.1}{:>6.1} {:>7.0}{:>7.0}{:>7.0}",
            row["market"].as_str().unwrap(),
            row["scenario"].as_str().unwrap(),
            number(a, "mean"),
            number(n, "mean"),
            number(b, "mean"),
            (number(&row["naive"], "winRate") * 100.0).round(),
            (number(&row["best"], "winRate") * 100.0).round(),
            number(a, "ratio"),
            number(n, "ratio"),
            number(b, "ratio"),
            number(a, "maxDrawdown"),
            number(n, "maxDrawdown"),
            number(b, "maxDrawdown")
        )?;
    }
    let replays = report["replays"].as_u64().unwrap();
    let ms = number(report, "durationMs");
    writeln!(
        out,
        "{replays} replays in {ms:.0} ms, {:.2} µs per event (both strategies)",
        ms * 1000.0 / (replays as f64 * f64::from(REPLAY_EVENTS))
    )?;
    writeln!(
        out,
        "\nToxic flow, default market: exact expected P&L per order for a fixed width, before fees/latency. No width earns money, so the best is to stop trading:"
    )?;
    write!(out, "width  ")?;
    for row in report["toxicEdge"].as_array().unwrap() {
        write!(out, "{:>6}", row["width"].as_u64().unwrap())?;
    }
    write!(out, "\nedge   ")?;
    for row in report["toxicEdge"].as_array().unwrap() {
        write!(out, "{:>6.2}", number(row, "expectedPnl"))?;
    }
    writeln!(out)
}
