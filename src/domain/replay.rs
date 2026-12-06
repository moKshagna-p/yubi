use crate::{INVENTORY_LIMIT, quote_distances, update_recent_move};
use serde::{Deserialize, Serialize};

pub const REPLAY_EVENTS: u32 = 360;
pub const FIXED_SPREAD: i64 = 2;
// The best fixed width on mixed-flow tuning seeds 1000–1499.
pub const BEST_FIXED_SPREAD: i64 = 4;

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scenario {
    Mixed,
    Quiet,
    Stress,
}

pub const SCENARIOS: [Scenario; 3] = [Scenario::Mixed, Scenario::Quiet, Scenario::Stress];

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Market {
    pub informed_calm: f64,
    pub informed_volatile: f64,
    pub max_volatile_move: u32,
}

pub const DEFAULT_MARKET: Market = Market {
    informed_calm: 0.1,
    informed_volatile: 0.74,
    max_volatile_move: 9,
};

#[derive(Default)]
pub struct Ledger {
    pub(crate) cash: i64,
    pub(crate) inventory: i64,
    pub(crate) peak: i64,
    pub(crate) fills: u32,
    pub(crate) adverse: u32,
    pub(crate) markout: i64,
    pub(crate) high_water: i64,
    pub(crate) drawdown: i64,
}

impl Ledger {
    fn pnl(&self, mid: i64) -> i64 {
        self.cash + self.inventory * mid
    }

    fn apply_order(&mut self, order: i64, distance: i64, tolerance: i64, mid: i64, next_mid: i64) {
        let next_inventory = self.inventory - order;
        if distance <= tolerance && next_inventory.abs() <= INVENTORY_LIMIT {
            let fill_price = mid + order * distance;
            let markout = order * (fill_price - next_mid);
            self.cash += order * fill_price;
            self.inventory = next_inventory;
            self.peak = self.peak.max(next_inventory.abs());
            self.fills += 1;
            self.adverse += u32::from(markout < 0);
            self.markout += markout;
        }
        let pnl = self.pnl(next_mid);
        self.high_water = self.high_water.max(pnl);
        self.drawdown = self.drawdown.max(self.high_water - pnl);
    }
}

#[derive(Default)]
pub struct Point {
    pub(crate) event: u32,
    pub(crate) adaptive_pnl: i64,
    pub(crate) baseline_pnl: i64,
    pub(crate) adaptive_inventory: i64,
    pub(crate) baseline_inventory: i64,
    pub(crate) volatile: bool,
}

pub struct Replay {
    pub(crate) points: Vec<Point>,
    pub(crate) mid: i64,
    pub(crate) adaptive: Ledger,
    pub(crate) baseline: Ledger,
}

impl Replay {
    pub fn into_values(self) -> Vec<f64> {
        // Internal Wasm layout: mid, two 8-value ledgers, then 6 values per point.
        let mut values = Vec::with_capacity(17 + self.points.len() * 6);
        values.push(self.mid as f64);
        for ledger in [self.adaptive, self.baseline] {
            values.extend_from_slice(&[
                ledger.cash as f64,
                ledger.inventory as f64,
                ledger.peak as f64,
                ledger.fills as f64,
                ledger.adverse as f64,
                ledger.markout as f64,
                ledger.high_water as f64,
                ledger.drawdown as f64,
            ]);
        }
        for point in self.points {
            values.extend_from_slice(&[
                f64::from(point.event),
                point.adaptive_pnl as f64,
                point.baseline_pnl as f64,
                point.adaptive_inventory as f64,
                point.baseline_inventory as f64,
                f64::from(point.volatile),
            ]);
        }
        values
    }
}

/// Exogenous tape only: informed labels and generator regime state are never policy inputs.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PathEvent {
    pub mid: i64,
    pub next_mid: i64,
    pub order: i64,
    pub tolerance: i64,
    pub volatile: bool,
}

pub fn generate_path(
    mut seed: u32,
    scenario: Scenario,
    market: Market,
    events: u32,
) -> Vec<PathEvent> {
    let mut random = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f64::from(seed) / 4_294_967_296.0
    };
    let mut mid = 1000;
    let mut stressed = false;
    (0..events)
        .map(|_| {
            stressed = random() < if stressed { 0.91 } else { 0.035 };
            let volatile = match scenario {
                Scenario::Quiet => false,
                Scenario::Mixed => stressed,
                Scenario::Stress => true,
            };
            let direction = if random() < 0.5 { -1 } else { 1 };
            let informed = random()
                < if volatile {
                    market.informed_volatile
                } else {
                    market.informed_calm
                };
            let movement = if volatile {
                2 + (random() * (f64::from(market.max_volatile_move) - 1.0)) as i64
            } else {
                (random() * 3.0) as i64
            };
            let order = if informed {
                direction
            } else if random() < 0.5 {
                -1
            } else {
                1
            };
            let tolerance = if informed {
                movement
            } else {
                1 + (random() * 6.0) as i64
            };
            let next_mid = mid + direction * movement;
            let tick = PathEvent {
                mid,
                next_mid,
                order,
                tolerance,
                volatile,
            };
            mid = next_mid;
            tick
        })
        .collect()
}

fn simulate(
    seed: u32,
    scenario: Scenario,
    market: Market,
    fixed_spread: i64,
    mut record: impl FnMut(Point),
) -> (i64, Ledger, Ledger) {
    let mut adaptive = Ledger::default();
    let mut baseline = Ledger::default();
    let mut mid = 1000;
    let mut recent_move = 0.0;

    record(Point::default());
    for (index, tick) in generate_path(seed, scenario, market, REPLAY_EVENTS)
        .iter()
        .enumerate()
    {
        let event = index as u32 + 1;
        let (bid, ask) = quote_distances(recent_move, adaptive.inventory);
        let PathEvent {
            next_mid,
            order,
            tolerance,
            volatile,
            ..
        } = *tick;

        adaptive.apply_order(
            order,
            if order == 1 { ask } else { bid },
            tolerance,
            mid,
            next_mid,
        );
        baseline.apply_order(order, fixed_spread, tolerance, mid, next_mid);
        recent_move = update_recent_move(recent_move, mid, next_mid);
        mid = next_mid;
        record(Point {
            event,
            adaptive_pnl: adaptive.pnl(mid),
            baseline_pnl: baseline.pnl(mid),
            adaptive_inventory: adaptive.inventory,
            baseline_inventory: baseline.inventory,
            volatile,
        });
    }
    (mid, adaptive, baseline)
}

pub fn run_replay(seed: u32, scenario: Scenario, market: Market, fixed_spread: i64) -> Replay {
    let mut points = Vec::with_capacity(REPLAY_EVENTS as usize + 1);
    let (mid, adaptive, baseline) = simulate(seed, scenario, market, fixed_spread, |point| {
        points.push(point)
    });
    Replay {
        points,
        mid,
        adaptive,
        baseline,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Summary {
    pub(crate) mean: f64,
    pub(crate) sd: f64,
    pub(crate) ratio: f64,
    pub(crate) worst: i64,
    pub(crate) max_drawdown: i64,
    pub(crate) mean_drawdown: f64,
}

pub(crate) fn summarize(results: &[(i64, i64)]) -> Summary {
    let runs = results.len() as f64;
    let mean = results.iter().map(|&(pnl, _)| pnl as f64).sum::<f64>() / runs;
    let sd = (results
        .iter()
        .map(|&(pnl, _)| (pnl as f64 - mean).powi(2))
        .sum::<f64>()
        / (runs - 1.0))
        .sqrt();
    Summary {
        mean,
        sd,
        ratio: if sd > 0.0 { mean / sd } else { 0.0 },
        worst: results.iter().map(|&(pnl, _)| pnl).min().unwrap_or(0),
        max_drawdown: results
            .iter()
            .map(|&(_, drawdown)| drawdown)
            .max()
            .unwrap_or(0),
        mean_drawdown: results
            .iter()
            .map(|&(_, drawdown)| drawdown as f64)
            .sum::<f64>()
            / runs,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Benchmark {
    pub(crate) runs: u32,
    pub(crate) win_rate: f64,
    pub(crate) adaptive: Summary,
    pub(crate) baseline: Summary,
}

pub fn benchmark(
    first_seed: u32,
    runs: u32,
    scenario: Scenario,
    market: Market,
    fixed_spread: i64,
) -> Benchmark {
    let mut adaptive = Vec::with_capacity(runs as usize);
    let mut baseline = Vec::with_capacity(runs as usize);
    let mut wins = 0;
    for offset in 0..runs {
        let (mid, a, b) = simulate(
            first_seed.wrapping_add(offset),
            scenario,
            market,
            fixed_spread,
            |_| {},
        );
        wins += u32::from(a.pnl(mid) > b.pnl(mid));
        adaptive.push((a.pnl(mid), a.drawdown));
        baseline.push((b.pnl(mid), b.drawdown));
    }
    Benchmark {
        runs,
        win_rate: f64::from(wins) / f64::from(runs),
        adaptive: summarize(&adaptive),
        baseline: summarize(&baseline),
    }
}

pub fn toxic_edge(width: i64, market: Market) -> f64 {
    let ordinary = (7 - width).max(0) as f64 / 6.0 * width as f64;
    let informed = (2..=i64::from(market.max_volatile_move))
        .map(|movement| (movement - width).max(0))
        .sum::<i64>() as f64
        / (f64::from(market.max_volatile_move) - 1.0);
    (1.0 - market.informed_volatile) * ordinary - market.informed_volatile * informed
}

#[cfg(test)]
#[path = "replay_tests.rs"]
mod tests;
