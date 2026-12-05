use serde_json::Value;
use std::error::Error;
use std::io::{self, BufRead, BufWriter, Read, Write};
use std::process::ExitCode;

const INVENTORY_LIMIT: i64 = 12;
const MAX_FRAME_BYTES: usize = 4096;
const INVALID_TICK: &str = "Invalid tick or unexpected sequence";
const INVALID_FILL: &str = "Fill does not match the preceding quote";

fn safe_integer(value: &Value) -> Option<i64> {
    const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;
    let number = value.as_f64()?;
    (number.abs() <= MAX_SAFE_INTEGER && number.fract() == 0.0).then_some(number as i64)
}

fn js_round(value: f64) -> i64 {
    // Math.round breaks ties toward +∞. Adding 0.5 first can round a value just below a tie up.
    let lower = value.floor();
    lower as i64 + i64::from(value - lower >= 0.5)
}

#[derive(Default)]
struct Session {
    seq: i64,
    mid: Option<i64>,
    recent_move: f64,
    inventory: i64,
    bid: Option<i64>,
    ask: Option<i64>,
}

impl Session {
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

        // Keep the arithmetic order from web/src/quoting.ts, including the two EWMA products.
        if let Some(previous_mid) = self.mid {
            self.recent_move = 0.8 * self.recent_move + 0.2 * (mid - previous_mid).abs() as f64;
        }
        let width = 2 + js_round(self.recent_move * 1.5);
        let skew = js_round(inventory as f64 / 3.0);
        let bid = mid - (width + skew).max(1);
        let ask = mid + (width - skew).max(1);

        self.seq = seq;
        self.mid = Some(mid);
        self.inventory = inventory;
        self.bid = (inventory < INVENTORY_LIMIT && bid > 0).then_some(bid);
        self.ask = (inventory > -INVENTORY_LIMIT).then_some(ask);
        Ok(())
    }
}

fn run() -> Result<(), Box<dyn Error>> {
    let mut input = io::stdin().lock();
    let mut output = BufWriter::new(io::stdout().lock());
    let mut line = Vec::with_capacity(MAX_FRAME_BYTES + 1);
    let mut session = Session::default();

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

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Quoting session stopped: {error}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::js_round;

    #[test]
    fn matches_math_round_at_and_around_ties() {
        for (input, expected) in [
            (-2.5, -2),
            ((-0.5_f64).next_down(), -1),
            (-0.5, 0),
            ((-0.5_f64).next_up(), 0),
            (0.5_f64.next_down(), 0),
            (0.5, 1),
            (0.5_f64.next_up(), 1),
            (1.5, 2),
        ] {
            assert_eq!(js_round(input), expected, "{input}");
        }
    }
}
