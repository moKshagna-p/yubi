//! Offline one-lot cancel/replace model. This does not extend the stdio wire contract.
use crate::{INVENTORY_LIMIT, replay::PathEvent, update_recent_move};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExecutionConfig {
    pub fee_quarters: i64,
    pub close_ticks: i64,
    pub activation_delay: u32,
    pub cancel_delay: u32,
}

impl ExecutionConfig {
    pub fn validate(&self) -> Result<(), &'static str> {
        if ![0, 1, 2, 4].contains(&self.fee_quarters)
            || ![0, 1, 2, 4].contains(&self.close_ticks)
            || ![0, 1, 3].contains(&self.activation_delay)
            || ![0, 1, 3].contains(&self.cancel_delay)
        {
            return Err("Invalid hypothetical execution settings");
        }
        Ok(())
    }
}

pub use super::policy::PolicyConfig;
use super::policy::PolicyStatus;

/// Only completed observations reach a policy; no order, tolerance, future mid or hidden regime.
pub struct Observation {
    pub event: u32,
    pub mid: i64,
    pub inventory: i64,
    pub recent_move: f64,
}

pub trait Policy {
    fn quote(&mut self, observation: &Observation) -> [Option<i64>; 2];
    fn mature(&mut self, _fill: &Fill) {}
    fn observe_move(&mut self, _movement: i64) {}
    fn status(&self) -> PolicyStatus {
        PolicyStatus::default()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Fill {
    pub side: i64, // +1 buys, -1 sells; all entries are one lot.
    pub price: i64,
    pub reference_mid: i64,
    pub fill_mid: i64,
    pub submitted: u32,
    pub event: u32,
    pub distance: i64,
    pub fee_quarters: i64,
    pub maturity: u32,
    pub maturity_mid: i64,
    pub gross_markout: i64,
    pub adverse_displacement: i64,
    pub diagnostic_maturity: u32,
    pub diagnostic_mid: Option<i64>,
    pub reduce_only: bool,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionPoint {
    pub event: u32,
    pub mid: i64,
    pub cash_quarters: i64,
    pub fees_quarters: i64,
    pub inventory: i64,
    pub gross_quarters: i64,
    pub net_quarters: i64,
    pub reserved_bid: i64,
    pub reserved_ask: i64,
    pub quoted: [Option<i64>; 2],
    pub policy: PolicyStatus,
}

#[derive(Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Exposure {
    pub side: i64,
    pub distance: i64,
    pub orders: u32,
    pub fills: u32,
    pub adverse_sum: i64,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionResult {
    pub accounting: String,
    pub cash_quarters: i64,
    pub fees_quarters: i64,
    pub inventory: i64,
    pub peak_inventory: i64,
    pub gross_quarters: i64,
    pub net_quarters: i64,
    pub liquidated_quarters: i64,
    pub close_price: Option<i64>,
    pub close_fee_quarters: i64,
    pub terminal_inventory: i64,
    pub drawdown_quarters: i64,
    pub terminal_drawdown_quarters: i64,
    pub submitted: u32,
    pub withdrawn_sides: u32,
    pub exposed_sides: u32,
    pub cap_blocks: u32,
    pub unsupported_quotes: u32,
    pub fallback_quotes: u32,
    pub reduce_only_submitted: u32,
    pub fill_count: u32,
    pub fills: Vec<Fill>,
    pub exposure: Vec<Exposure>,
    pub points: Vec<ExecutionPoint>,
}

struct Order {
    side: i64,
    price: i64,
    reference_mid: i64,
    distance: i64,
    submitted: u32,
    active: u32,
    cancel: Option<u32>,
    reduce_only: bool,
}

pub fn validate_path(path: &[PathEvent]) -> Result<(), &'static str> {
    if path.is_empty() || path.len() > 36_000 {
        return Err("Execution requires 1 to 36,000 events");
    }
    for (i, tick) in path.iter().enumerate() {
        if !(1..=1_000_000_000).contains(&tick.mid)
            || !(1..=1_000_000_000).contains(&tick.next_mid)
            || ![-1, 1].contains(&tick.order)
            || !(0..=100).contains(&tick.tolerance)
            || (i > 0 && path[i - 1].next_mid != tick.mid)
        {
            return Err("Invalid or discontinuous execution path");
        }
    }
    Ok(())
}

pub fn run_execution(
    path: &[PathEvent],
    config: &ExecutionConfig,
    policy: &mut impl Policy,
) -> Result<ExecutionResult, &'static str> {
    config.validate()?;
    validate_path(path)?;
    let mut orders: Vec<Order> = Vec::new();
    let mut fills: Vec<Fill> = Vec::new();
    let mut exposure: Vec<Exposure> = Vec::new();
    let mut points = Vec::with_capacity(path.len());
    let (mut cash, mut fees, mut inventory, mut peak) = (0, 0, 0_i64, 0);
    let (mut high, mut drawdown) = (0, 0);
    let (mut submitted, mut withdrawn_sides, mut exposed_sides, mut cap_blocks) = (0, 0, 0, 0);
    let (mut unsupported_quotes, mut fallback_quotes, mut reduce_only_submitted) = (0, 0, 0);
    let mut recent_move = 0.0;
    for (index, tick) in path.iter().enumerate() {
        let event = index as u32 + 1;
        let quoted = policy.quote(&Observation {
            event,
            mid: tick.mid,
            inventory,
            recent_move,
        });
        let status = policy.status();
        // Cancellation is acknowledged before this event's order only after its declared delay.
        for order in &mut orders {
            order.cancel.get_or_insert(event + config.cancel_delay);
        }
        orders.retain(|order| order.cancel.is_none_or(|cancel| cancel > event));
        for (side_index, (side, distance)) in [1, -1].into_iter().zip(quoted).enumerate() {
            let Some(distance) = distance else {
                withdrawn_sides += 1;
                continue;
            };
            if !(1..=1_000_000).contains(&distance) {
                return Err("Invalid policy distance");
            }
            let reserved = orders.iter().filter(|order| order.side == side).count() as i64;
            // Reserve all active AND pending orders, including cancels not yet acknowledged.
            if side * inventory + reserved >= INVENTORY_LIMIT
                || (status.reduce_only[side_index] && side * inventory + reserved >= 0)
            {
                cap_blocks += 1;
                continue;
            }
            unsupported_quotes += u32::from(status.reason[side_index] == "unsupportedFallback");
            fallback_quotes += u32::from(status.reason[side_index] == "sparseOrStaleFallback");
            reduce_only_submitted += u32::from(status.reduce_only[side_index]);
            let price = tick.mid - side * distance;
            if !(1..=1_000_000_000).contains(&price) {
                continue;
            }
            orders.push(Order {
                side,
                price,
                reference_mid: tick.mid,
                distance,
                submitted: event,
                active: event + config.activation_delay,
                cancel: None,
                reduce_only: status.reduce_only[side_index],
            });
            submitted += 1;
        }
        orders.retain(|o| !o.reduce_only || o.side * inventory < 0);
        let mut seen = [false; 2];
        for order in orders.iter().filter(|order| order.active <= event) {
            seen[usize::from(order.side == -1)] = true;
            let distance = order.side * (tick.mid - order.price);
            if let Some(bucket) = exposure
                .iter_mut()
                .find(|b| b.side == order.side && b.distance == distance)
            {
                bucket.orders += 1;
            } else {
                exposure.push(Exposure {
                    side: order.side,
                    distance,
                    orders: 1,
                    fills: 0,
                    adverse_sum: 0,
                });
            }
        }
        exposed_sides += seen.into_iter().map(u32::from).sum::<u32>();
        // One incoming one-lot order can consume at most one active quote; oldest first.
        if let Some(i) = orders.iter().position(|order| {
            order.active <= event
                && order.side == -tick.order
                && order.side * (tick.mid - order.price) <= tick.tolerance
        }) {
            let order = orders.remove(i);
            inventory += order.side;
            if inventory.abs() > INVENTORY_LIMIT {
                return Err("Inventory reservation failed");
            }
            cash -= order.side * order.price * 4;
            fees += config.fee_quarters;
            peak = peak.max(inventory.abs());
            let distance = order.side * (tick.mid - order.price);
            let bucket = exposure
                .iter_mut()
                .find(|b| b.side == order.side && b.distance == distance)
                .unwrap();
            bucket.fills += 1;
            bucket.adverse_sum += -order.side * (tick.next_mid - order.reference_mid);
            fills.push(Fill {
                side: order.side,
                price: order.price,
                reference_mid: order.reference_mid,
                fill_mid: tick.mid,
                submitted: order.submitted,
                event,
                distance: order.distance,
                fee_quarters: config.fee_quarters,
                maturity: event,
                maturity_mid: tick.next_mid,
                gross_markout: order.side * (tick.next_mid - order.price),
                adverse_displacement: -order.side * (tick.next_mid - order.reference_mid),
                diagnostic_maturity: event + 4,
                diagnostic_mid: None,
                reduce_only: order.reduce_only,
            });
            // One-event markout becomes available after completing this event, before the next quote.
            policy.mature(fills.last().unwrap());
        }
        for fill in fills.iter_mut().rev().take(5) {
            if fill.diagnostic_maturity == event {
                fill.diagnostic_mid = Some(tick.next_mid);
            }
        }
        let gross = cash + inventory * tick.next_mid * 4;
        let net = gross - fees;
        high = high.max(net);
        drawdown = drawdown.max(high - net);
        let reserved_bid = orders.iter().filter(|o| o.side == 1).count() as i64;
        let reserved_ask = orders.len() as i64 - reserved_bid;
        if inventory + reserved_bid > INVENTORY_LIMIT || inventory - reserved_ask < -INVENTORY_LIMIT
        {
            return Err("Effective plus pending inventory exceeds cap");
        }
        points.push(ExecutionPoint {
            event,
            mid: tick.next_mid,
            cash_quarters: cash,
            fees_quarters: fees,
            inventory,
            gross_quarters: gross,
            net_quarters: net,
            reserved_bid,
            reserved_ask,
            quoted,
            policy: status,
        });
        policy.observe_move(tick.next_mid - tick.mid);
        recent_move = update_recent_move(recent_move, tick.mid, tick.next_mid);
    }
    let mid = path.last().unwrap().next_mid;
    let gross = cash + inventory * mid * 4;
    let net = gross - fees;
    let close_fee = inventory.abs() * config.fee_quarters;
    let close_price = (inventory != 0).then_some(mid - inventory.signum() * config.close_ticks);
    if close_price.is_some_and(|price| price < 1) {
        return Err("Terminal close price is outside price bounds");
    }
    let liquidated = net - inventory.abs() * config.close_ticks * 4 - close_fee;
    exposure.sort_by_key(|bucket| (bucket.side, bucket.distance));
    Ok(ExecutionResult {
        accounting: "quarterTickLedgerV1".into(),
        cash_quarters: cash,
        fees_quarters: fees,
        inventory,
        peak_inventory: peak,
        gross_quarters: gross,
        net_quarters: net,
        liquidated_quarters: liquidated,
        close_price,
        close_fee_quarters: close_fee,
        terminal_inventory: 0,
        drawdown_quarters: drawdown,
        terminal_drawdown_quarters: drawdown.max(high - liquidated),
        submitted,
        withdrawn_sides,
        exposed_sides,
        cap_blocks,
        unsupported_quotes,
        fallback_quotes,
        reduce_only_submitted,
        fill_count: fills.len() as u32,
        fills,
        exposure,
        points,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::policy::PolicyState;
    use crate::replay::{DEFAULT_MARKET, SCENARIOS, generate_path, run_replay};

    fn config(fee_quarters: i64, delay: u32) -> ExecutionConfig {
        ExecutionConfig {
            fee_quarters,
            close_ticks: 2,
            activation_delay: delay,
            cancel_delay: delay,
        }
    }

    #[test]
    fn zero_cost_reproduces_every_legacy_point_and_final_account() {
        for scenario in SCENARIOS {
            for seed in [0, 42, 5000, u32::MAX] {
                let path = generate_path(seed, scenario, DEFAULT_MARKET, 360);
                let legacy = run_replay(seed, scenario, DEFAULT_MARKET, 4).into_values();
                for (policy, offset, pnl_offset, inv_offset) in [
                    (PolicyConfig::Adaptive {}, 1, 1, 3),
                    (PolicyConfig::Fixed { distance: 4 }, 9, 2, 4),
                ] {
                    let result = run_execution(
                        &path,
                        &config(0, 0),
                        &mut PolicyState::new(policy.clone(), 0).unwrap(),
                    )
                    .unwrap();
                    assert_eq!(result.cash_quarters, legacy[offset] as i64 * 4);
                    assert_eq!(result.inventory, legacy[offset + 1] as i64);
                    assert_eq!(result.fills.len(), legacy[offset + 3] as usize);
                    assert_eq!(result.drawdown_quarters, legacy[offset + 7] as i64 * 4);
                    for (i, point) in result.points.iter().enumerate() {
                        assert_eq!(
                            point.gross_quarters,
                            legacy[17 + (i + 1) * 6 + pnl_offset] as i64 * 4
                        );
                        assert_eq!(
                            point.inventory,
                            legacy[17 + (i + 1) * 6 + inv_offset] as i64
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn fees_charge_both_legs_and_terminal_close_once() {
        let path = [
            PathEvent {
                mid: 100,
                next_mid: 100,
                order: -1,
                tolerance: 2,
                volatile: false,
            },
            PathEvent {
                mid: 100,
                next_mid: 100,
                order: 1,
                tolerance: 2,
                volatile: false,
            },
        ];
        for fee in [0, 1, 2, 4] {
            let r = run_execution(
                &path,
                &config(fee, 0),
                &mut PolicyState::new(PolicyConfig::Fixed { distance: 2 }, fee).unwrap(),
            )
            .unwrap();
            assert_eq!(r.cash_quarters, 16);
            assert_eq!(r.fees_quarters, fee * 2);
            assert_eq!(r.liquidated_quarters, 16 - fee * 2);
            assert_eq!(r.close_fee_quarters, 0);
            let r = run_execution(
                &path[..1],
                &config(fee, 0),
                &mut PolicyState::new(PolicyConfig::Fixed { distance: 2 }, fee).unwrap(),
            )
            .unwrap();
            assert_eq!(r.net_quarters, 8 - fee);
            assert_eq!(r.close_price, Some(98));
            assert_eq!(r.close_fee_quarters, fee);
            assert_eq!(r.liquidated_quarters, -2 * fee);
        }
    }

    struct Withdraw;
    impl Policy for Withdraw {
        fn quote(&mut self, o: &Observation) -> [Option<i64>; 2] {
            if o.event == 1 {
                [Some(1), None]
            } else {
                [None; 2]
            }
        }
    }

    #[test]
    fn withdrawal_cannot_retract_a_fill_before_cancel_acknowledgment() {
        let path = [
            PathEvent {
                mid: 100,
                next_mid: 100,
                order: -1,
                tolerance: 0,
                volatile: false,
            },
            PathEvent {
                mid: 100,
                next_mid: 99,
                order: -1,
                tolerance: 2,
                volatile: false,
            },
        ];
        for delay in [0, 1, 3] {
            let mut c = config(2, 0);
            c.cancel_delay = delay;
            let r = run_execution(&path, &c, &mut Withdraw).unwrap();
            assert_eq!(r.fills.len(), usize::from(delay > 0));
        }
        let r = run_execution(&path, &config(2, 1), &mut Withdraw).unwrap();
        assert_eq!(r.fills.len(), 1, "a pending activation can race withdrawal");
        assert_eq!(r.fills[0].submitted, 1);
        assert_eq!(r.fills[0].event, 2);
    }

    #[test]
    fn active_pending_and_canceling_orders_never_overshoot_cap() {
        let path = vec![
            PathEvent {
                mid: 100,
                next_mid: 100,
                order: -1,
                tolerance: 100,
                volatile: false
            };
            100
        ];
        for activation_delay in [0, 1, 3] {
            for cancel_delay in [0, 1, 3] {
                let c = ExecutionConfig {
                    activation_delay,
                    cancel_delay,
                    ..config(2, 0)
                };
                let r = run_execution(
                    &path,
                    &c,
                    &mut PolicyState::new(PolicyConfig::Fixed { distance: 1 }, 2).unwrap(),
                )
                .unwrap();
                assert!(r.peak_inventory <= INVENTORY_LIMIT);
                for p in r.points {
                    assert!(p.inventory + p.reserved_bid <= INVENTORY_LIMIT);
                    assert!(p.inventory - p.reserved_ask >= -INVENTORY_LIMIT);
                }
            }
        }
    }

    #[test]
    fn completed_markouts_have_correct_sign_and_diagnostic_maturity() {
        let path = vec![
            PathEvent {
                mid: 100,
                next_mid: 100,
                order: -1,
                tolerance: 2,
                volatile: false
            };
            6
        ];
        let r = run_execution(
            &path,
            &config(1, 0),
            &mut PolicyState::new(PolicyConfig::Fixed { distance: 2 }, 1).unwrap(),
        )
        .unwrap();
        assert_eq!(r.fills[0].gross_markout, 2);
        assert_eq!(r.fills[0].adverse_displacement, 0);
        assert_eq!(r.fills[0].diagnostic_maturity, 5);
        assert_eq!(r.fills[0].diagnostic_mid, Some(100));
        assert_eq!(r.fills[2].diagnostic_mid, None);
    }
}
