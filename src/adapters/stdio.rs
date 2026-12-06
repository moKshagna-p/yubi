use crate::domain::{
    execution::{Fill, Observation, Policy},
    policy::PolicyState,
    strategy::{PRIMARY_EXECUTION, Strategy},
};
use crate::{INVENTORY_LIMIT, quote_distances, update_recent_move};
use serde_json::Value;
use std::error::Error;
use std::io::{self, BufRead, BufWriter, Read, Write};

const MAX_FRAME_BYTES: usize = 4096;
const INVALID_TICK: &str = "Invalid tick or unexpected sequence";
const INVALID_FILL: &str = "Fill does not match the preceding quote";

fn safe_integer(value: &Value) -> Option<i64> {
    const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;
    let number = value.as_f64()?;
    (number.abs() <= MAX_SAFE_INTEGER && number.fract() == 0.0).then_some(number as i64)
}

struct Session {
    seq: i64,
    mid: Option<i64>,
    recent_move: f64,
    inventory: i64,
    bid: Option<i64>,
    ask: Option<i64>,
    policy: Option<PolicyState>,
}

impl Session {
    fn new(strategy: Strategy) -> Result<Self, &'static str> {
        Ok(Self {
            seq: 0,
            mid: None,
            recent_move: 0.0,
            inventory: 0,
            bid: None,
            ask: None,
            policy: if strategy == Strategy::Incumbent {
                None
            } else {
                Some(PolicyState::new(
                    strategy.policy(),
                    PRIMARY_EXECUTION.fee_quarters,
                )?)
            },
        })
    }

    fn apply_tick(&mut self, tick: &Value) -> Result<(), &'static str> {
        let seq = safe_integer(&tick["seq"]).ok_or(INVALID_TICK)?;
        let mid = safe_integer(&tick["mid"]).ok_or(INVALID_TICK)?;
        let inventory = safe_integer(&tick["inventory"]).ok_or(INVALID_TICK)?;
        if tick["type"].as_str() != Some("tick")
            || seq != self.seq + 1
            || !(1..=1_000_000_000).contains(&mid)
            || inventory.abs() > INVENTORY_LIMIT
        {
            return Err(INVALID_TICK);
        }

        let fill_delta = match tick.get("fill") {
            Some(Value::Null) => 0,
            Some(fill) => {
                let price = safe_integer(&fill["price"]).ok_or(INVALID_FILL)?;
                match fill["side"].as_str() {
                    Some("bid") if self.bid == Some(price) => 1,
                    Some("ask") if self.ask == Some(price) => -1,
                    _ => return Err(INVALID_FILL),
                }
            }
            None => return Err(INVALID_FILL),
        };
        if inventory != self.inventory + fill_delta {
            return Err("Inventory does not reconcile");
        }

        // Keep the arithmetic order from web/src/reference/quoting.ts, including the two EWMA products.
        if let Some(previous_mid) = self.mid {
            self.recent_move = update_recent_move(self.recent_move, previous_mid, mid);
        }
        let quoted = if let Some(policy) = &mut self.policy {
            let event = u32::try_from(seq)
                .ok()
                .filter(|&e| e <= u32::MAX - 100)
                .ok_or("Candidate event horizon exhausted; start a fresh session")?;
            if let Some(previous_mid) = self.mid {
                let movement = mid - previous_mid;
                if fill_delta != 0 {
                    let price = safe_integer(&tick["fill"]["price"]).ok_or(INVALID_FILL)?;
                    // The next tick completes the prior one-event markout; no hidden tape inputs.
                    policy.mature(&Fill {
                        side: fill_delta,
                        price,
                        reference_mid: previous_mid,
                        fill_mid: previous_mid,
                        submitted: event - 1,
                        event: event - 1,
                        distance: fill_delta * (previous_mid - price),
                        fee_quarters: PRIMARY_EXECUTION.fee_quarters,
                        maturity: event - 1,
                        maturity_mid: mid,
                        gross_markout: fill_delta * (mid - price),
                        adverse_displacement: -fill_delta * movement,
                        diagnostic_maturity: event + 3,
                        diagnostic_mid: None,
                        reduce_only: false,
                    });
                }
                policy.observe_move(movement);
            }
            policy.quote(&Observation {
                event,
                mid,
                inventory,
                recent_move: self.recent_move,
            })
        } else {
            let (bid, ask) = quote_distances(self.recent_move, inventory);
            [Some(bid), Some(ask)]
        };
        let bid = quoted[0].map(|distance| mid - distance);
        let ask = quoted[1].map(|distance| mid + distance);

        self.seq = seq;
        self.mid = Some(mid);
        self.inventory = inventory;
        self.bid = bid.filter(|&price| inventory < INVENTORY_LIMIT && price > 0);
        self.ask = ask.filter(|_| inventory > -INVENTORY_LIMIT);
        Ok(())
    }
}

pub fn run() -> Result<(), Box<dyn Error>> {
    run_with_strategy(Strategy::default())
}

pub fn run_with_strategy(strategy: Strategy) -> Result<(), Box<dyn Error>> {
    let mut input = io::stdin().lock();
    let mut output = BufWriter::new(io::stdout().lock());
    let mut line = Vec::with_capacity(MAX_FRAME_BYTES + 1);
    let mut session = Session::new(strategy)?;

    while input
        .by_ref()
        .take((MAX_FRAME_BYTES + 1) as u64)
        .read_until(b'\n', &mut line)?
        != 0
    {
        if line.ends_with(b"\n") {
            line.pop();
        } else if line.len() <= MAX_FRAME_BYTES {
            return Err("Incomplete frame".into());
        } else if !line.ends_with(b"\r") {
            return Err("Frame too large".into());
        } else {
            // At the payload limit, a trailing CR only fits as part of CRLF.
            match input.fill_buf()?.first() {
                Some(b'\n') => input.consume(1),
                Some(_) => return Err("Frame too large".into()),
                None => return Err("Incomplete frame".into()),
            }
        }
        let payload = line.strip_suffix(b"\r").unwrap_or(&line);
        if payload.contains(&b'\r') {
            return Err("Invalid frame delimiter".into());
        }
        let text = std::str::from_utf8(payload).map_err(|_| "Invalid UTF-8")?;
        let tick = serde_json::from_str(text).map_err(|_| "Invalid JSON")?;
        session.apply_tick(&tick)?;
        writeln!(
            output,
            "{{\"ask\":{},\"bid\":{},\"seq\":{},\"type\":\"quote\"}}",
            Value::from(session.ask),
            Value::from(session.bid),
            session.seq,
        )?;
        output.flush()?;
        line.clear();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn candidate_event_clock_fails_closed_before_overflow_without_limiting_incumbent() {
        for strategy in [Strategy::Finalist, Strategy::Incumbent] {
            let mut session = Session::new(strategy).unwrap();
            session.seq = i64::from(u32::MAX - 101);
            let mut tick =
                json!({"type":"tick","seq":session.seq + 1,"mid":1000,"inventory":0,"fill":null});
            session.apply_tick(&tick).unwrap();
            tick["seq"] = json!(session.seq + 1);
            if strategy == Strategy::Finalist {
                assert!(
                    session
                        .apply_tick(&tick)
                        .unwrap_err()
                        .contains("horizon exhausted")
                );
                assert_eq!(session.seq, i64::from(u32::MAX - 100));
            } else {
                session.apply_tick(&tick).unwrap();
            }
        }
    }
}
