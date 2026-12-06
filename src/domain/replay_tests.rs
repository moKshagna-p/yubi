use super::*;

#[test]
fn deterministic_replays_preserve_every_inventory_cash_fill_and_drawdown_identity() {
    for scenario in SCENARIOS {
        assert_eq!(
            run_replay(42, scenario, DEFAULT_MARKET, FIXED_SPREAD).into_values(),
            run_replay(42, scenario, DEFAULT_MARKET, FIXED_SPREAD).into_values()
        );
        assert_ne!(
            run_replay(42, scenario, DEFAULT_MARKET, FIXED_SPREAD).into_values(),
            run_replay(43, scenario, DEFAULT_MARKET, FIXED_SPREAD).into_values()
        );
        for seed in [0, u32::MAX].into_iter().chain(1..=24) {
            let r = run_replay(seed, scenario, DEFAULT_MARKET, FIXED_SPREAD);
            assert_eq!(r.points.len(), REPLAY_EVENTS as usize + 1);
            for (adaptive, ledger) in [(true, &r.adaptive), (false, &r.baseline)] {
                let mut inventory = 0_i64;
                let mut fills = 0;
                let mut peak = 0;
                let mut high = 0;
                let mut drawdown = 0;
                for p in &r.points {
                    let (inv, pnl) = if adaptive {
                        (p.adaptive_inventory, p.adaptive_pnl)
                    } else {
                        (p.baseline_inventory, p.baseline_pnl)
                    };
                    assert!((inv - inventory).abs() <= 1);
                    fills += (inv - inventory).unsigned_abs() as u32;
                    inventory = inv;
                    peak = peak.max(inv.abs());
                    high = high.max(pnl);
                    drawdown = drawdown.max(high - pnl);
                }
                assert_eq!(ledger.inventory, inventory);
                assert_eq!(ledger.fills, fills);
                assert_eq!(ledger.peak, peak);
                assert!(peak <= INVENTORY_LIMIT);
                assert!(ledger.adverse <= fills);
                assert_eq!(ledger.drawdown, drawdown);
                let last = r.points.last().unwrap();
                assert_eq!(
                    if adaptive {
                        last.adaptive_pnl
                    } else {
                        last.baseline_pnl
                    },
                    ledger.cash + ledger.inventory * r.mid
                );
            }
        }
    }
}

fn markets() -> [Market; 4] {
    [
        DEFAULT_MARKET,
        Market {
            informed_calm: 0.2,
            informed_volatile: 0.9,
            ..DEFAULT_MARKET
        },
        Market {
            informed_calm: 0.05,
            informed_volatile: 0.5,
            ..DEFAULT_MARKET
        },
        Market {
            max_volatile_move: 14,
            ..DEFAULT_MARKET
        },
    ]
}

#[test]
fn held_out_perturbed_markets_preserve_both_baseline_risk_contracts() {
    for market in markets() {
        for scenario in SCENARIOS {
            let b = benchmark(9000, 200, scenario, market, FIXED_SPREAD);
            assert!(b.adaptive.mean > b.baseline.mean);
            assert!(b.win_rate > 0.5);
            assert!(b.adaptive.max_drawdown < b.baseline.max_drawdown);
            let b = benchmark(9000, 200, scenario, market, BEST_FIXED_SPREAD);
            assert!(b.adaptive.max_drawdown < b.baseline.max_drawdown);
            assert!(b.adaptive.worst > b.baseline.worst);
            if !matches!(scenario, Scenario::Stress) {
                assert!(b.adaptive.ratio > 1.5 * b.baseline.ratio);
            }
        }
    }
}

#[test]
fn fixed_baseline_is_rederived_from_original_tuning_seeds() {
    let best = (1..=12)
        .max_by(|a, b| {
            benchmark(1000, 500, Scenario::Mixed, DEFAULT_MARKET, *a)
                .baseline
                .mean
                .total_cmp(
                    &benchmark(1000, 500, Scenario::Mixed, DEFAULT_MARKET, *b)
                        .baseline
                        .mean,
                )
        })
        .unwrap();
    assert_eq!(best, BEST_FIXED_SPREAD);
}

#[test]
fn toxic_flow_formula_matches_simulation_without_retuning() {
    for width in 1..=12 {
        let exact = toxic_edge(width, DEFAULT_MARKET);
        assert!(exact <= 0.0);
        let observed = benchmark(9000, 200, Scenario::Stress, DEFAULT_MARKET, width)
            .baseline
            .mean
            / f64::from(REPLAY_EVENTS);
        assert!(
            (observed - exact).abs() < 0.25,
            "width {width}: {observed} vs {exact}"
        );
    }
    assert!(
        toxic_edge(
            4,
            Market {
                informed_volatile: 0.5,
                ..DEFAULT_MARKET
            }
        ) > 0.0
    );
}
