//! User-selected default; frozen profit-v1 promotion gates remain failed/outstanding.
use super::{
    execution::{ExecutionConfig, ExecutionResult, run_execution},
    policy::{PolicyConfig, PolicyState},
};
#[cfg(any(target_arch = "wasm32", test))]
use crate::replay::Point;
use crate::replay::{self, Benchmark, Market, REPLAY_EVENTS, Scenario};

pub const DEFAULT_STRATEGY: &str = "withdraw-w16-b1-c3";
pub const PRIMARY_EXECUTION: ExecutionConfig = ExecutionConfig {
    fee_quarters: 2,
    close_ticks: 2,
    activation_delay: 1,
    cancel_delay: 1,
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Strategy {
    #[default]
    Finalist,
    Incumbent,
}

impl Strategy {
    pub fn parse(name: &str) -> Result<Self, &'static str> {
        match name {
            DEFAULT_STRATEGY => Ok(Self::Finalist),
            "incumbent" => Ok(Self::Incumbent),
            _ => Err("Unknown strategy: use withdraw-w16-b1-c3 or incumbent"),
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Finalist => DEFAULT_STRATEGY,
            Self::Incumbent => "incumbent",
        }
    }

    pub fn policy(self) -> PolicyConfig {
        match self {
            Self::Finalist => serde_json::from_str(include_str!("finalist-policy.json"))
                .expect("frozen finalist policy JSON"),
            Self::Incumbent => PolicyConfig::Adaptive {},
        }
    }
}

impl Default for PolicyConfig {
    fn default() -> Self {
        Strategy::default().policy()
    }
}

fn execute(
    path: &[replay::PathEvent],
    config: PolicyConfig,
) -> Result<ExecutionResult, &'static str> {
    run_execution(
        path,
        &PRIMARY_EXECUTION,
        &mut PolicyState::new(config, PRIMARY_EXECUTION.fee_quarters)?,
    )
}

/// Monetary values remain in the execution engine's quarter ticks; inventory is lots.
#[cfg(any(target_arch = "wasm32", test))]
pub(crate) struct StrategyReplay {
    pub points: Vec<Point>,
    pub adaptive: ExecutionResult,
    pub baseline: ExecutionResult,
}

#[cfg(any(target_arch = "wasm32", test))]
pub(crate) fn run_replay(
    seed: u32,
    scenario: Scenario,
    market: Market,
    fixed: i64,
    strategy: Strategy,
) -> Result<StrategyReplay, &'static str> {
    let path = replay::generate_path(seed, scenario, market, REPLAY_EVENTS);
    let adaptive = execute(&path, strategy.policy())?;
    let baseline = execute(&path, PolicyConfig::Fixed { distance: fixed })?;
    let mut points = Vec::with_capacity(path.len() + 1);
    points.push(Point::default());
    for ((a, b), tick) in adaptive.points.iter().zip(&baseline.points).zip(&path) {
        points.push(Point {
            event: a.event,
            adaptive_pnl: a.net_quarters,
            baseline_pnl: b.net_quarters,
            adaptive_inventory: a.inventory,
            baseline_inventory: b.inventory,
            volatile: tick.volatile,
        });
    }
    Ok(StrategyReplay {
        points,
        adaptive,
        baseline,
    })
}

/// Same paired tape and execution assumptions for both sides; terminal close included.
pub fn benchmark(
    first_seed: u32,
    runs: u32,
    scenario: Scenario,
    market: Market,
    fixed: i64,
    strategy: Strategy,
) -> Result<Benchmark, &'static str> {
    if !(2..=10_000).contains(&runs) {
        return Err("Benchmarks require 2 to 10,000 runs");
    }
    let mut adaptive = Vec::with_capacity(runs as usize);
    let mut baseline = Vec::with_capacity(runs as usize);
    let mut wins = 0;
    for offset in 0..runs {
        let path = replay::generate_path(
            first_seed.wrapping_add(offset),
            scenario,
            market,
            REPLAY_EVENTS,
        );
        let a = execute(&path, strategy.policy())?;
        let b = execute(&path, PolicyConfig::Fixed { distance: fixed })?;
        wins += u32::from(a.liquidated_quarters > b.liquidated_quarters);
        adaptive.push((a.liquidated_quarters, a.terminal_drawdown_quarters));
        baseline.push((b.liquidated_quarters, b.terminal_drawdown_quarters));
    }
    Ok(Benchmark {
        runs,
        win_rate: f64::from(wins) / f64::from(runs),
        adaptive: replay::summarize(&adaptive),
        baseline: replay::summarize(&baseline),
    })
}
