use super::execution::{Fill, Observation, Policy};
use crate::quote_distances;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Coverage {
    pub side: i64,
    pub distance: i64,
    pub exposures: u32,
    pub fills: u32,
    pub adverse_mean: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OverlayMode {
    CostFloor,
    Markout,
    Withdrawal,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OverlayConfig {
    pub mode: OverlayMode,
    pub window: usize,
    pub min_samples: usize,
    pub max_age: u32,
    pub buffer_quarters: i64,
    pub cooldown: u32,
    pub max_distance: i64,
    pub coverage: Vec<Coverage>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum PolicyConfig {
    Adaptive {},
    Fixed {
        distance: i64,
    },
    NoTrade {},
    Toxicity {
        overlay: OverlayConfig,
    },
    AvellanedaStoikov {
        gamma: f64,
        k: f64,
        variance: f64,
        horizon: u32,
        max_distance: i64,
        overlay: Option<OverlayConfig>,
    },
}

impl PolicyConfig {
    pub fn validate(&self) -> Result<(), &'static str> {
        let overlay = match self {
            Self::Fixed { distance } if !(1..=100).contains(distance) => {
                return Err("Invalid policy settings");
            }
            Self::Toxicity { overlay } => Some(overlay),
            Self::AvellanedaStoikov {
                gamma,
                k,
                variance,
                horizon,
                max_distance,
                overlay,
            } => {
                if !(0.0..=1.0).contains(gamma)
                    || !k.is_finite()
                    || !(0.001..=100.0).contains(k)
                    || !(0.0..=10_000.0).contains(variance)
                    || !(1..=36_000).contains(horizon)
                    || !(1..=12).contains(max_distance)
                {
                    return Err("Invalid event-time A-S settings");
                }
                overlay.as_ref()
            }
            _ => None,
        };
        if let Some(c) = overlay {
            if !(16..=32).contains(&c.window)
                || !(16..=c.window).contains(&c.min_samples)
                || !(1..=3600).contains(&c.max_age)
                || !(0..=16).contains(&c.buffer_quarters)
                || !(1..=100).contains(&c.cooldown)
                || !(1..=12).contains(&c.max_distance)
                || c.coverage.len() > 24
            {
                return Err("Invalid bounded toxicity settings");
            }
            for (i, b) in c.coverage.iter().enumerate() {
                if ![-1, 1].contains(&b.side)
                    || !(1..=12).contains(&b.distance)
                    || b.fills > b.exposures
                    || !b.adverse_mean.is_finite()
                    || b.adverse_mean.abs() > 1000.0
                    || c.coverage[..i]
                        .iter()
                        .any(|p| p.side == b.side && p.distance == b.distance)
                {
                    return Err("Invalid training coverage");
                }
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PolicyStatus {
    pub state: [String; 2],
    pub reason: [String; 2],
    pub estimate_quarters: [i64; 2],
    pub support: [u32; 2],
    pub observations: [u32; 2],
    pub reduce_only: [bool; 2],
}

pub struct PolicyState {
    config: PolicyConfig,
    fee: f64,
    samples: [VecDeque<(u32, i64, i64)>; 2],
    cooldown_until: [u32; 2],
    moves: VecDeque<f64>,
    log_half: f64,
    status: PolicyStatus,
}

/// Prices are ticks, variance ticks²/event, gamma 1/tick, k 1/tick, tau completed-event horizon.
pub fn as_distances(
    inventory: i64,
    gamma: f64,
    variance: f64,
    tau: u32,
    log_half: f64,
) -> [i64; 2] {
    let risk = gamma * variance * f64::from(tau);
    let half = risk / 2.0 + log_half;
    let shift = inventory as f64 * risk;
    [
        (half + shift).ceil().max(1.0) as i64,
        (half - shift).ceil().max(1.0) as i64,
    ]
}

impl PolicyState {
    pub fn new(config: PolicyConfig, fee_quarters: i64) -> Result<Self, &'static str> {
        config.validate()?;
        let log_half = match config {
            PolicyConfig::AvellanedaStoikov { gamma, k, .. } => {
                if gamma == 0.0 {
                    1.0 / k
                } else {
                    (gamma / k).ln_1p() / gamma
                }
            }
            _ => 0.0,
        };
        Ok(Self {
            config,
            fee: fee_quarters as f64 / 4.0,
            samples: Default::default(),
            cooldown_until: [0; 2],
            moves: VecDeque::new(),
            log_half,
            status: PolicyStatus::default(),
        })
    }
}

impl Policy for PolicyState {
    fn quote(&mut self, o: &Observation) -> [Option<i64>; 2] {
        self.status = PolicyStatus::default();
        let base = match &self.config {
            PolicyConfig::AvellanedaStoikov {
                gamma,
                variance,
                horizon,
                max_distance,
                ..
            } => {
                let variance = if self.moves.len() < 16 {
                    *variance
                } else {
                    let mean = self.moves.iter().sum::<f64>() / self.moves.len() as f64;
                    self.moves.iter().map(|m| (m - mean).powi(2)).sum::<f64>()
                        / (self.moves.len() - 1) as f64
                };
                let d = as_distances(
                    o.inventory,
                    *gamma,
                    variance,
                    horizon.saturating_sub(o.event - 1),
                    self.log_half,
                );
                for (i, distance) in d.into_iter().enumerate() {
                    if distance > *max_distance {
                        self.status.state[i] = "withdrawn".into();
                        self.status.reason[i] = "outsideCalibratedRange".into();
                    }
                }
                d.map(|distance| (distance <= *max_distance).then_some(distance))
            }
            PolicyConfig::Toxicity { .. } => {
                let (bid, ask) = quote_distances(o.recent_move, o.inventory);
                [Some(bid), Some(ask)]
            }
            PolicyConfig::Adaptive {} => {
                let (bid, ask) = quote_distances(o.recent_move, o.inventory);
                [Some(bid), Some(ask)]
            }
            PolicyConfig::Fixed { distance } => [Some(*distance); 2],
            PolicyConfig::NoTrade {} => [None; 2],
        };
        let overlay = match &self.config {
            PolicyConfig::Toxicity { overlay } => Some(overlay),
            PolicyConfig::AvellanedaStoikov { overlay, .. } => overlay.as_ref(),
            _ => None,
        };
        let Some(c) = overlay else {
            return base;
        };
        let mut quoted = base;
        for (i, side) in [1, -1].into_iter().enumerate() {
            if base[i].is_none() {
                continue;
            }
            self.samples[i].retain(|&(seq, _, _)| o.event - seq <= c.max_age);
            let buffer = c.buffer_quarters as f64 / 4.0;
            if c.mode == OverlayMode::CostFloor {
                quoted[i] = base[i].map(|d| {
                    d.max((self.fee + buffer).floor() as i64 + 1)
                        .min(c.max_distance)
                });
                self.status.state[i] = "quote".into();
                self.status.reason[i] = "costFloor".into();
                continue;
            }
            let estimate = |distance| {
                let coverage = c.coverage.iter().find(|b| {
                    b.side == side && b.distance == distance && b.exposures >= 100 && b.fills >= 16
                });
                let observations: Vec<_> = self.samples[i]
                    .iter()
                    .filter(|&&(_, d, _)| d == distance)
                    .collect();
                let empirical = observations.len() >= c.min_samples;
                let adverse = if empirical {
                    observations.iter().map(|&&(_, _, a)| a as f64).sum::<f64>()
                        / observations.len() as f64
                } else {
                    // Sparse/stale fallback V1: volatility floor plus a supported training prior.
                    (1.5 * o.recent_move)
                        .max(1.0)
                        .max(coverage.map_or(0.0, |b| b.adverse_mean))
                };
                (
                    adverse.max(0.0),
                    coverage.map_or(0, |b| b.exposures),
                    observations.len() as u32,
                    empirical,
                )
            };
            let mut chosen = None;
            let start = base[i].unwrap_or(1).min(c.max_distance);
            for distance in start..=c.max_distance {
                let (adverse, support, _, _) = estimate(distance);
                if distance as f64 - adverse - self.fee - buffer > 0.0 && support > 0 {
                    chosen = Some(distance);
                    break;
                }
            }
            let is_cooling = self.cooldown_until[i] > 0
                && (o.event < self.cooldown_until[i] || o.recent_move > 1.5);
            if c.mode == OverlayMode::Withdrawal && (chosen.is_none() || is_cooling) {
                if self.cooldown_until[i] == 0 {
                    self.cooldown_until[i] = o.event + c.cooldown;
                }
                quoted[i] = None;
                self.status.state[i] = "withdrawn".into();
                self.status.reason[i] = if is_cooling {
                    "cooldownOrMoving"
                } else {
                    "noSupportedEdge"
                }
                .into();
                if side * o.inventory < 0 {
                    // Reduce-only budget V1: at most two ticks estimated loss per one-lot action.
                    let reducing = (1..=c.max_distance).rev().find(|&distance| {
                        let (adverse, support, _, _) = estimate(distance);
                        support > 0 && distance as f64 - adverse - self.fee >= -2.0
                    });
                    if let Some(distance) = reducing {
                        quoted[i] = Some(distance);
                        self.status.reduce_only[i] = true;
                        self.status.state[i] = "reduceOnly".into();
                        self.status.reason[i] = "twoTickLossBudget".into();
                    }
                }
            } else {
                self.cooldown_until[i] = 0;
                quoted[i] = Some(chosen.unwrap_or(c.max_distance));
                self.status.state[i] = "quote".into();
                self.status.reason[i] = if chosen.is_some() {
                    "supportedEdge"
                } else {
                    "unsupportedFallback"
                }
                .into();
            }
            let (adverse, support, observations, empirical) =
                estimate(quoted[i].unwrap_or(c.max_distance));
            self.status.estimate_quarters[i] = (adverse * 4.0).ceil() as i64;
            self.status.support[i] = support;
            self.status.observations[i] = observations;
            if quoted[i].is_some() && !empirical && self.status.reason[i] == "supportedEdge" {
                self.status.reason[i] = "sparseOrStaleFallback".into();
            }
        }
        quoted
    }

    fn mature(&mut self, fill: &Fill) {
        let overlay = match &self.config {
            PolicyConfig::Toxicity { overlay } => Some(overlay),
            PolicyConfig::AvellanedaStoikov { overlay, .. } => overlay.as_ref(),
            _ => None,
        };
        if let Some(c) = overlay {
            let samples = &mut self.samples[usize::from(fill.side == -1)];
            samples.push_back((fill.maturity, fill.distance, fill.adverse_displacement));
            while samples.len() > c.window {
                samples.pop_front();
            }
        }
    }

    fn observe_move(&mut self, movement: i64) {
        self.moves.push_back(movement as f64);
        if self.moves.len() > 32 {
            self.moves.pop_front();
        }
    }

    fn status(&self) -> PolicyStatus {
        self.status.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_time_formula_rounds_outward_and_has_risk_neutral_limit() {
        let gamma = 0.1_f64;
        let k = 0.5;
        let log_half = (gamma / k).ln_1p() / gamma;
        // risk = 0.1 * 4 * 10 = 4; r = m - 8 at q=2; half spread = 3.823...
        assert_eq!(as_distances(2, gamma, 4.0, 10, log_half), [12, 1]);
        assert_eq!(as_distances(-2, gamma, 4.0, 10, log_half), [1, 12]);
        assert_eq!(as_distances(0, gamma, 0.0, 10, log_half), [2, 2]);
        for gamma in [0.0, 1e-12, 1e-8] {
            let half = if gamma == 0.0 {
                1.0 / k
            } else {
                (gamma / k).ln_1p() / gamma
            };
            assert!((half - 2.0).abs() < 1e-7);
            let d = as_distances(12, gamma, 0.0, 0, half);
            assert_eq!(d, [2, 2]);
        }
    }

    #[test]
    fn invalid_or_nonfinite_calibration_is_rejected() {
        for k in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(
                PolicyState::new(
                    PolicyConfig::AvellanedaStoikov {
                        gamma: 0.01,
                        k,
                        variance: 1.0,
                        horizon: 360,
                        max_distance: 9,
                        overlay: None,
                    },
                    2
                )
                .is_err()
            );
        }
    }
}
