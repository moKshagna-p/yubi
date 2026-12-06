//! Dashboard state and charts share the same Rust engine as the native agent.
use crate::{
    INVENTORY_LIMIT,
    domain::strategy::{self, Strategy},
    replay::*,
};
use std::fmt::Write;

pub(crate) const BENCH_RUNS: u32 = 500;

pub(crate) struct Dashboard {
    pub strategy: Strategy,
    pub seed: u32,
    pub scenario: Scenario,
    pub market: Market,
    pub fixed: i64,
    pub inventory_view: bool,
    pub replay: strategy::StrategyReplay,
    pub bench: Benchmark,
}

impl Default for Dashboard {
    fn default() -> Self {
        Self {
            strategy: Strategy::default(),
            seed: 42,
            scenario: Scenario::Mixed,
            market: DEFAULT_MARKET,
            fixed: BEST_FIXED_SPREAD,
            inventory_view: false,
            replay: strategy::run_replay(
                42,
                Scenario::Mixed,
                DEFAULT_MARKET,
                BEST_FIXED_SPREAD,
                Strategy::default(),
            )
            .expect("default replay"),
            bench: strategy::benchmark(
                5000,
                BENCH_RUNS,
                Scenario::Mixed,
                DEFAULT_MARKET,
                BEST_FIXED_SPREAD,
                Strategy::default(),
            )
            .expect("default benchmark"),
        }
    }
}

impl Dashboard {
    pub fn recalculate(&mut self, market_changed: bool) -> Result<(), &'static str> {
        let replay = strategy::run_replay(
            self.seed,
            self.scenario,
            self.market,
            self.fixed,
            self.strategy,
        )?;
        if market_changed {
            self.bench = strategy::benchmark(
                5000,
                BENCH_RUNS,
                self.scenario,
                self.market,
                self.fixed,
                self.strategy,
            )?;
        }
        self.replay = replay;
        Ok(())
    }

    pub fn values(&self, index: usize) -> (f64, f64) {
        let p = &self.replay.points[index];
        if self.inventory_view {
            (p.adaptive_inventory as f64, p.baseline_inventory as f64)
        } else {
            (p.adaptive_pnl as f64 / 4.0, p.baseline_pnl as f64 / 4.0)
        }
    }

    pub fn range(&self) -> (f64, f64) {
        if self.inventory_view {
            return (-(INVENTORY_LIMIT as f64), INVENTORY_LIMIT as f64);
        }
        let (mut low, mut high) = (0.0_f64, 0.0_f64);
        for i in 0..self.replay.points.len() {
            let (a, b) = self.values(i);
            low = low.min(a).min(b);
            high = high.max(a).max(b);
        }
        let pad = ((high - low) * 0.12).max(1.0);
        (low - pad, high + pad)
    }

    pub fn chart(&self, width: f64, height: f64) -> String {
        let right = (width - 64.0).max(80.0);
        let bottom = (height - 34.0).max(60.0);
        let span = right - 16.0;
        let (low, high) = self.range();
        let y = |v: f64| bottom - (v - low) / (high - low) * (bottom - 18.0);
        let mut svg = format!(
            "<svg viewBox=\"0 0 {width} {height}\" aria-hidden=\"true\"><defs><clipPath id=\"plot-clip\"><rect x=\"16\" y=\"8\" width=\"{span}\" height=\"{bottom}\"/></clipPath></defs>"
        );
        let ticks: Vec<f64> = if self.inventory_view {
            (-3..=3).map(|i| f64::from(i * 4)).collect()
        } else {
            (0..=4)
                .map(|i| (low + (high - low) * f64::from(i) / 4.0).round())
                .collect()
        };
        let axis_x = right + 10.0;
        for value in ticks {
            let cap = self.inventory_view && value.abs() == INVENTORY_LIMIT as f64;
            write!(svg,"<line x1=\"16\" x2=\"{right}\" y1=\"{0:.2}\" y2=\"{0:.2}\" class=\"grid {1}\"/><text x=\"{axis_x}\" y=\"{0:.2}\" dy=\"4\" class=\"axis {1}\">{2}{3}</text>",y(value),if cap {"cap"}else{""},format_number(value,0),if cap {" cap"}else{""}).unwrap();
        }
        if !self.inventory_view {
            write!(
                svg,
                "<line x1=\"16\" x2=\"{right}\" y1=\"{0:.2}\" y2=\"{0:.2}\" class=\"zero\"/>",
                y(0.0)
            )
            .unwrap();
        }
        for (adaptive, class) in [(false, "fixed-line"), (true, "adaptive-line")] {
            let mut path = String::new();
            for i in 0..self.replay.points.len() {
                let (a, b) = self.values(i);
                let x = 16.0 + i as f64 / f64::from(REPLAY_EVENTS) * span;
                let yy = y(if adaptive { a } else { b });
                if i == 0 {
                    write!(path, "M{x:.2},{yy:.2}").unwrap();
                } else if self.inventory_view {
                    write!(path, "H{x:.2}V{yy:.2}").unwrap();
                } else {
                    write!(path, "L{x:.2},{yy:.2}").unwrap();
                }
            }
            write!(
                svg,
                "<path d=\"{path}\" class=\"{class}\" clip-path=\"url(#plot-clip)\"/>"
            )
            .unwrap();
        }
        let axis_y = height - 10.0;
        for event in [0, 60, 120, 180, 240, 300, 360] {
            if width < 600.0 && event % 120 != 0 {
                continue;
            }
            write!(
                svg,
                "<text x=\"{}\" y=\"{axis_y}\" text-anchor=\"middle\" class=\"axis\">{event}</text>",
                16.0 + f64::from(event) / 360.0 * span
            )
            .unwrap();
        }
        svg.push_str(&format!("<g id=\"crosshair\" visibility=\"hidden\"><line id=\"crosshair-x\" y1=\"8\" y2=\"{bottom}\" class=\"crosshair\"/><line id=\"crosshair-y\" x1=\"16\" x2=\"{right}\" class=\"crosshair\"/><circle id=\"crosshair-a\" r=\"4\" class=\"adaptive-dot\"/><circle id=\"crosshair-b\" r=\"3\" class=\"fixed-dot\"/></g></svg>"));
        svg
    }
}

pub(crate) fn parse_seed(text: &str) -> Option<u32> {
    let text = text.trim();
    if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    // Leading zeroes are accepted by the original seed input.
    text.trim_start_matches('0')
        .parse()
        .ok()
        .or_else(|| text.bytes().all(|b| b == b'0').then_some(0))
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn format_number(value: f64, digits: usize) -> String {
    use js_sys::{Array, Intl::NumberFormat, Object, Reflect};
    use wasm_bindgen::JsValue;
    let options = Object::new();
    for key in ["minimumFractionDigits", "maximumFractionDigits"] {
        Reflect::set(
            &options,
            &JsValue::from_str(key),
            &JsValue::from_f64(digits as f64),
        )
        .unwrap();
    }
    NumberFormat::new(&Array::of1(&JsValue::from_str("en-IN")), &options)
        .format()
        .call1(&JsValue::NULL, &JsValue::from_f64(value))
        .unwrap()
        .as_string()
        .unwrap()
        .replace('-', "−")
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn format_number(value: f64, digits: usize) -> String {
    let scale = 10_f64.powi(digits as i32);
    let raw = format!("{:.*}", digits, (value.abs() * scale).round() / scale);
    let mut parts = raw.split('.');
    let whole = parts.next().unwrap();
    let mut grouped = String::new();
    let len = whole.len();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (len - i == 3 || (len - i > 3 && (len - i - 3) % 2 == 0)) {
            grouped.push(',');
        }
        grouped.push(c);
    }
    if let Some(fraction) = parts.next() {
        grouped.push('.');
        grouped.push_str(fraction);
    }
    if value.is_sign_negative() && value != 0.0 {
        grouped.insert(0, '−');
    }
    grouped
}

#[cfg(target_arch = "wasm32")]
#[path = "dashboard_browser.rs"]
mod browser;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn seeds_preserve_boundaries_and_invalid_edits() {
        for (text, expected) in [
            ("42", Some(42)),
            ("0", Some(0)),
            (" 00042 ", Some(42)),
            ("000", Some(0)),
            ("4294967295", Some(u32::MAX)),
            ("4294967296", None),
            ("", None),
            ("-1", None),
            ("1.2", None),
            ("1e3", None),
            ("１２", None),
        ] {
            assert_eq!(parse_seed(text), expected, "{text}");
        }
    }
    #[test]
    fn indian_formatting_preserves_sign_precision_and_grouping() {
        assert_eq!(format_number(12345678.25, 2), "1,23,45,678.25");
        assert_eq!(format_number(-1234.0, 0), "−1,234");
        assert_eq!(format_number(0.0, 1), "0.0");
        assert_eq!(format_number(12.5, 0), "13");
        assert_eq!(format_number(-12.5, 0), "−13");
        let legacy = run_replay(314, Scenario::Mixed, DEFAULT_MARKET, BEST_FIXED_SPREAD);
        let rate = f64::from(legacy.adaptive.adverse) / f64::from(legacy.adaptive.fills) * 100.0;
        assert_eq!(rate, 12.5);
        assert_eq!(format_number(rate, 0), "13");
    }
    #[test]
    fn dashboard_uses_selected_engine_and_fixed_inventory_scale() {
        let mut d = Dashboard::default();
        let old = serde_json::to_value(&d.bench).unwrap();
        d.seed = u32::MAX;
        d.recalculate(false).unwrap();
        assert_eq!(serde_json::to_value(&d.bench).unwrap(), old);
        let replay = strategy::run_replay(
            u32::MAX,
            Scenario::Mixed,
            DEFAULT_MARKET,
            BEST_FIXED_SPREAD,
            d.strategy,
        )
        .unwrap();
        for (i, point) in replay.points.iter().enumerate() {
            assert_eq!(
                d.values(i),
                (
                    point.adaptive_pnl as f64 / 4.0,
                    point.baseline_pnl as f64 / 4.0
                )
            );
        }
        assert_eq!(
            d.values(REPLAY_EVENTS as usize),
            (
                d.replay.adaptive.net_quarters as f64 / 4.0,
                d.replay.baseline.net_quarters as f64 / 4.0,
            )
        );
        assert!(!d.chart(1000.0, 320.0).contains("NaN"));
        d.inventory_view = true;
        assert_eq!(d.range(), (-12.0, 12.0));
        assert!(d.chart(1000.0, 320.0).contains(" cap"));
        assert!(d.chart(1000.0, 320.0).contains("H"));
    }
}
