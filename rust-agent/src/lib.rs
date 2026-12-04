pub mod replay;

#[cfg(target_arch = "wasm32")]
mod wasm;

pub const INVENTORY_LIMIT: i64 = 12;

fn js_round(value: f64) -> i64 {
    // Math.round breaks ties toward +∞. Adding 0.5 first can round a value just below a tie up.
    let lower = value.floor();
    lower as i64 + i64::from(value - lower >= 0.5)
}

pub fn quote_distances(recent_move: f64, inventory: i64) -> (i64, i64) {
    let width = 2 + js_round(recent_move * 1.5);
    let skew = js_round(inventory as f64 / 3.0);
    ((width + skew).max(1), (width - skew).max(1))
}

pub fn update_recent_move(recent_move: f64, previous_mid: i64, mid: i64) -> f64 {
    0.8 * recent_move + 0.2 * (mid - previous_mid).abs() as f64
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
