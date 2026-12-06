use super::{Dashboard, format_number as fmt, parse_seed};
use crate::{INVENTORY_LIMIT, domain::strategy::Strategy, replay::*};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
};
use wasm_bindgen::{JsCast, prelude::*};
use web_sys::{Document, Element, HtmlInputElement, KeyboardEvent, MouseEvent};

thread_local! { static MOUNTED: Cell<bool> = const { Cell::new(false) }; }

fn el(document: &Document, id: &str) -> Element {
    document
        .get_element_by_id(id)
        .expect("dashboard template element")
}
fn text(document: &Document, id: &str, value: &str) {
    el(document, id).set_text_content(Some(value));
}
fn attr(document: &Document, id: &str, name: &str, value: &str) {
    el(document, id)
        .set_attribute(name, value)
        .expect("valid dashboard attribute");
}
fn input(document: &Document, id: &str) -> HtmlInputElement {
    el(document, id).unchecked_into()
}

fn tip(id: &str, title: &str, description: &str) -> String {
    format!(
        "<span class=\"help\"><button type=\"button\" class=\"tip-trigger\" popovertarget=\"tip-{id}\" aria-describedby=\"tip-{id}\">{title}</button><span id=\"tip-{id}\" class=\"tip\" popover><strong>{title}</strong>{description}</span></span>"
    )
}

fn stat(
    id: &str,
    title: &str,
    description: &str,
    adaptive: f64,
    fixed: f64,
    unit: &str,
    lower: bool,
) -> String {
    let diff = adaptive - fixed;
    let better = if lower { diff < 0.0 } else { diff > 0.0 };
    let delta = if diff.abs() > 1e-9 {
        format!(
            "<span class=\"delta {}\">{}{}</span>",
            if better { "good" } else { "bad" },
            if diff > 0.0 { "+" } else { "−" },
            fmt(diff.abs(), if unit == "/ 12" { 0 } else { 1 })
        )
    } else {
        String::new()
    };
    format!(
        "<div class=\"stat\">{}<div class=\"stat-value\">{}<small>{unit}</small></div><div class=\"stat-comparison\"><span>Fixed <b>{}</b></span>{delta}</div></div>",
        tip(id, title, description),
        fmt(adaptive, if unit == "ticks" { 1 } else { 0 }),
        fmt(fixed, if unit == "ticks" { 1 } else { 0 })
    )
}

fn refresh(document: &Document, d: &Dashboard) {
    let strategy_name = if d.strategy == Strategy::Finalist {
        "Experimental"
    } else {
        "Incumbent"
    };
    text(document, "strategy-label", strategy_name);
    text(document, "wins-label", &format!("{strategy_name} wins"));
    let (a, b) = (&d.bench.adaptive, &d.bench.baseline);
    let mut hero = String::new();
    for (id, title, av, bv, digits, description) in [
        (
            "hero-ratio",
            "Mean ÷ σ",
            a.ratio,
            b.ratio,
            1,
            "Average P&amp;L divided by its spread across runs: profit per unit of risk. Higher is better.",
        ),
        (
            "hero-drop",
            "Worst drop",
            a.max_drawdown as f64 / 4.0,
            b.max_drawdown as f64 / 4.0,
            0,
            "Largest fall from a previous high in any run, in ticks. Lower is better.",
        ),
        (
            "hero-pnl",
            "Mean P&amp;L",
            a.mean / 4.0,
            b.mean / 4.0,
            0,
            "Average terminal liquidated profit per run after fill fees and closing costs, in ticks.",
        ),
    ] {
        hero.push_str(&format!(
            "<div><dt>{}</dt><dd>{}</dd><dd>vs {}</dd></div>",
            tip(id, title, description),
            fmt(av, digits),
            fmt(bv, digits)
        ));
    }
    el(document, "hero-metrics").set_inner_html(&hero);
    text(
        document,
        "comparison",
        &format!("vs fixed {}-tick spread · 500 paired runs", d.fixed),
    );
    text(
        document,
        "informed-value",
        &format!("{}%", fmt(d.market.informed_volatile * 100.0, 0)),
    );
    text(
        document,
        "move-value",
        &format!("{} ticks", d.market.max_volatile_move),
    );
    text(
        document,
        "replay-subtitle",
        &format!("seed {} · {REPLAY_EVENTS} orders", d.seed),
    );
    let (last_a, last_b) = d.values(REPLAY_EVENTS as usize);
    let chart_digits = if d.inventory_view { 0 } else { 1 };
    text(document, "adaptive-last", &fmt(last_a, chart_digits));
    text(document, "fixed-last", &fmt(last_b, chart_digits));
    let chart_label = if d.inventory_view {
        format!(
            "Inventory in lots by order, capped at ±{INVENTORY_LIMIT}. Use left and right arrow keys to inspect orders."
        )
    } else {
        format!(
            "Net P&L in ticks by order. Selected strategy ends at {}, fixed spread at {}. Use left and right arrow keys to inspect orders.",
            fmt(last_a, 1),
            fmt(last_b, 1)
        )
    };
    attr(document, "replay-chart", "aria-label", &chart_label);
    draw_chart(document, d);
    attr(document, "chart-hover", "hidden", "");
    let (a, b) = (&d.replay.adaptive, &d.replay.baseline);
    let rate = |l: &crate::domain::execution::ExecutionResult| {
        if l.fill_count == 0 {
            0.0
        } else {
            l.fills.iter().filter(|f| f.gross_markout < 0).count() as f64 / f64::from(l.fill_count)
                * 100.0
        }
    };
    let stats = stat(
        "pnl",
        "P&amp;L",
        "Cash plus inventory marked at the last price, less fill fees; before terminal close.",
        d.replay.points.last().unwrap().adaptive_pnl as f64 / 4.0,
        d.replay.points.last().unwrap().baseline_pnl as f64 / 4.0,
        "ticks",
        false,
    ) + &stat(
        "drawdown",
        "Max drawdown",
        "Largest fall from a previous high.",
        a.drawdown_quarters as f64 / 4.0,
        b.drawdown_quarters as f64 / 4.0,
        "ticks",
        true,
    ) + &stat(
        "adverse",
        "Adverse fills",
        "Fills with a negative one-event gross markout.",
        rate(a),
        rate(b),
        "%",
        true,
    ) + &stat(
        "inventory",
        "Peak inventory",
        "Largest position held. Both stop at ±12 lots.",
        a.peak_inventory as f64,
        b.peak_inventory as f64,
        "/ 12",
        true,
    );
    el(document, "replay-stats").set_inner_html(&stats);
    let win = d.bench.win_rate * 100.0;
    text(document, "win-rate", &format!("{}%", fmt(win, 0)));
    attr(document, "win-bar", "style", &format!("width:{win}%"));
    let mut table = String::new();
    for (name, s, key) in [
        (strategy_name.to_string(), &d.bench.adaptive, "adaptive-key"),
        (
            format!("Fixed {}-tick", d.fixed),
            &d.bench.baseline,
            "fixed-key",
        ),
    ] {
        table.push_str(&format!("<tr><th scope=\"row\"><span><i class=\"{key}\"></i>{name}</span></th><td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>",fmt(s.mean/4.0,1),fmt(s.ratio,2),fmt(s.worst as f64/4.0,1),fmt(s.max_drawdown as f64/4.0,1)));
    }
    el(document, "benchmark-body").set_inner_html(&table);
    let scenario_tip = match d.scenario {
        Scenario::Mixed => "Calm trading with sudden volatile bursts.",
        Scenario::Quiet => "Calm throughout. Few informed traders.",
        Scenario::Stress => "Volatile throughout, informed traders everywhere.",
    };
    el(document, "scenario-help").set_inner_html(&tip("scenario", "Order flow", scenario_tip));
    let defaults = d.strategy == Strategy::default()
        && matches!(d.scenario, Scenario::Mixed)
        && d.fixed == BEST_FIXED_SPREAD
        && input(document, "seed").value() == "42"
        && d.market.informed_volatile == DEFAULT_MARKET.informed_volatile
        && d.market.max_volatile_move == DEFAULT_MARKET.max_volatile_move;
    if defaults {
        attr(document, "reset", "disabled", "");
    } else {
        el(document, "reset").remove_attribute("disabled").unwrap();
    }
}

fn recalculate(document: &Document, d: &mut Dashboard, market_changed: bool) {
    match d.recalculate(market_changed) {
        Ok(()) => {
            attr(document, "execution-error", "hidden", "");
            refresh(document, d);
        }
        Err(error) => {
            text(document, "execution-error", error);
            el(document, "execution-error")
                .remove_attribute("hidden")
                .unwrap();
        }
    }
}

fn draw_chart(document: &Document, d: &Dashboard) {
    let chart = el(document, "replay-chart");
    let rect = chart.get_bounding_client_rect();
    chart.set_inner_html(&d.chart(rect.width().max(160.0), rect.height().max(120.0)));
}

fn inspect(document: &Document, d: &Dashboard, index: usize) {
    let index = index.min(REPLAY_EVENTS as usize);
    let (a, b) = d.values(index);
    let (low, high) = d.range();
    let rect = el(document, "replay-chart").get_bounding_client_rect();
    let right = (rect.width() - 64.0).max(80.0);
    let bottom = (rect.height() - 34.0).max(60.0);
    let x = 16.0 + index as f64 / 360.0 * (right - 16.0);
    let y = |v: f64| bottom - (v - low) / (high - low) * (bottom - 18.0);
    attr(document, "crosshair", "visibility", "visible");
    for name in ["x1", "x2"] {
        attr(document, "crosshair-x", name, &x.to_string());
    }
    for name in ["y1", "y2"] {
        attr(document, "crosshair-y", name, &y(a).to_string());
    }
    for (id, v) in [("crosshair-a", a), ("crosshair-b", b)] {
        attr(document, id, "cx", &x.to_string());
        attr(document, id, "cy", &y(v).to_string());
    }
    text(
        document,
        "chart-hover",
        &format!(
            "Order {index} · {} {} · Fixed {}",
            d.strategy.name(),
            fmt(a, if d.inventory_view { 0 } else { 1 }),
            fmt(b, if d.inventory_view { 0 } else { 1 })
        ),
    );
    el(document, "chart-hover")
        .remove_attribute("hidden")
        .unwrap();
}

fn on(
    target: &web_sys::EventTarget,
    event: &str,
    callback: impl FnMut(web_sys::Event) + 'static,
) -> Result<(), JsValue> {
    let closure = Closure::wrap(Box::new(callback) as Box<dyn FnMut(web_sys::Event)>);
    target.add_event_listener_with_callback(event, closure.as_ref().unchecked_ref())?;
    // Registered once at mount; callbacks live for this document's lifetime.
    closure.forget();
    Ok(())
}

#[wasm_bindgen]
pub fn mount_dashboard() -> Result<(), JsValue> {
    if MOUNTED.with(Cell::get) {
        return Ok(());
    }
    let window =
        web_sys::window().ok_or_else(|| JsValue::from_str("Browser window unavailable"))?;
    let document = window
        .document()
        .ok_or_else(|| JsValue::from_str("Browser document unavailable"))?;
    let root = document
        .get_element_by_id("root")
        .ok_or_else(|| JsValue::from_str("Dashboard root unavailable"))?;
    root.set_inner_html(include_str!("../../web/rust/dashboard.html"));
    for (id, title, description) in [
        (
            "baseline",
            "Compare with",
            "4-tick is the most profitable fixed width for mixed flow on tuning seeds 1000–1499. 2-tick is the tightest spread.",
        ),
        (
            "informed",
            "Informed traders",
            "Share of orders in volatile bursts placed by traders who know the next move.",
        ),
        (
            "move",
            "Largest jump",
            "Biggest single price move during a volatile burst.",
        ),
        (
            "seed",
            "Seed",
            "Picks the orders. The same seed always replays the same orders.",
        ),
        (
            "ratio",
            "Mean ÷ σ",
            "Average P&amp;L divided by its spread across runs. A Sharpe-style consistency score.",
        ),
    ] {
        el(&document, &format!("{id}-help")).set_inner_html(&tip(id, title, description));
    }
    let state = Rc::new(RefCell::new(Dashboard::default()));
    refresh(&document, &state.borrow());
    {
        let document = document.clone();
        let state = state.clone();
        on(root.as_ref(), "input", move |event| {
            let Some(target) = event
                .target()
                .and_then(|t| t.dyn_into::<HtmlInputElement>().ok())
            else {
                return;
            };
            let mut d = state.borrow_mut();
            let mut market_changed = false;
            match target.id().as_str() {
                "seed" => {
                    let seed = parse_seed(&target.value());
                    attr(
                        &document,
                        "seed",
                        "aria-invalid",
                        if seed.is_some() { "false" } else { "true" },
                    );
                    if let Some(seed) = seed {
                        el(&document, "seed-error")
                            .remove_attribute("hidden")
                            .unwrap();
                        attr(&document, "seed-error", "hidden", "");
                        d.seed = seed;
                    } else {
                        el(&document, "seed-error")
                            .remove_attribute("hidden")
                            .unwrap();
                        el(&document, "reset").remove_attribute("disabled").unwrap();
                        return;
                    }
                }
                "informed" => {
                    let v = target.value_as_number();
                    if !v.is_finite() {
                        return;
                    }
                    let v = (v / 5.0).round() * 5.0;
                    d.market.informed_volatile = v.clamp(30.0, 95.0) / 100.0;
                    target.set_value(&(d.market.informed_volatile * 100.0).to_string());
                    market_changed = true;
                }
                "max-move" => {
                    let v = target.value_as_number();
                    if !v.is_finite() || !(4.0..=16.0).contains(&v) {
                        return;
                    }
                    d.market.max_volatile_move = v as u32;
                    market_changed = true;
                }
                _ => match target.name().as_str() {
                    "strategy" => {
                        let Ok(strategy) = Strategy::parse(&target.value()) else {
                            return;
                        };
                        d.strategy = strategy;
                        market_changed = true;
                    }
                    "scenario" => {
                        d.scenario = match target.value().as_str() {
                            "quiet" => Scenario::Quiet,
                            "stress" => Scenario::Stress,
                            _ => Scenario::Mixed,
                        };
                        market_changed = true;
                    }
                    "baseline" => {
                        d.fixed = if target.value() == "2" {
                            FIXED_SPREAD
                        } else {
                            BEST_FIXED_SPREAD
                        };
                        market_changed = true;
                    }
                    "view" => {
                        d.inventory_view = target.value() == "inventory";
                        refresh(&document, &d);
                        return;
                    }
                    _ => return,
                },
            }
            recalculate(&document, &mut d, market_changed);
        })?;
    }
    {
        let document = document.clone();
        let state = state.clone();
        let window = window.clone();
        on(root.as_ref(), "click", move |event| {
            let Some(target) = event.target().and_then(|t| t.dyn_into::<Element>().ok()) else {
                return;
            };
            let mut d = state.borrow_mut();
            match target.id().as_str() {
                "reset" => {
                    let view = d.inventory_view;
                    *d = Dashboard::default();
                    d.inventory_view = view;
                    input(&document, "seed").set_value("42");
                    input(&document, "informed").set_value("74");
                    input(&document, "max-move").set_value("9");
                    for (name, value) in [
                        ("scenario", "mixed"),
                        ("baseline", "4"),
                        ("strategy", crate::domain::strategy::DEFAULT_STRATEGY),
                    ] {
                        if let Ok(Some(radio)) = document
                            .query_selector(&format!("input[name='{name}'][value='{value}']"))
                        {
                            radio.unchecked_into::<HtmlInputElement>().set_checked(true);
                        }
                    }
                }
                "random" => {
                    let mut bytes = [0; 4];
                    match window
                        .crypto()
                        .and_then(|c| c.get_random_values_with_u8_array(&mut bytes).map(|_| ()))
                    {
                        Ok(()) => {}
                        Err(error) => {
                            web_sys::console::error_1(&error);
                            return;
                        }
                    }
                    d.seed = u32::from_le_bytes(bytes);
                    input(&document, "seed").set_value(&d.seed.to_string());
                    if let Err(error) = d.recalculate(false) {
                        text(&document, "execution-error", error);
                        el(&document, "execution-error")
                            .remove_attribute("hidden")
                            .unwrap();
                        return;
                    }
                }
                _ => return,
            }
            attr(&document, "seed", "aria-invalid", "false");
            attr(&document, "seed-error", "hidden", "");
            attr(&document, "execution-error", "hidden", "");
            refresh(&document, &d);
        })?;
    }
    {
        let document = document.clone();
        let state = state.clone();
        on(
            el(&document, "informed").as_ref(),
            "keydown",
            move |event| {
                let Ok(event) = event.dyn_into::<KeyboardEvent>() else {
                    return;
                };
                let mut d = state.borrow_mut();
                let v = d.market.informed_volatile * 100.0;
                let next = match event.key().as_str() {
                    "ArrowRight" | "ArrowUp" => ((v / 5.0).floor() + 1.0) * 5.0,
                    "ArrowLeft" | "ArrowDown" => ((v / 5.0).ceil() - 1.0) * 5.0,
                    "Home" => 30.0,
                    "End" => 95.0,
                    "PageUp" => v + 50.0,
                    "PageDown" => v - 50.0,
                    _ => return,
                };
                event.prevent_default();
                d.market.informed_volatile = next.clamp(30.0, 95.0) / 100.0;
                input(&document, "informed")
                    .set_value(&(d.market.informed_volatile * 100.0).to_string());
                recalculate(&document, &mut d, true);
            },
        )?;
    }
    let cursor = Rc::new(Cell::new(REPLAY_EVENTS as usize));
    {
        let document = document.clone();
        let state = state.clone();
        let cursor = cursor.clone();
        let chart = el(&document, "replay-chart");
        on(chart.as_ref(), "mousemove", move |event| {
            let Ok(event) = event.dyn_into::<MouseEvent>() else {
                return;
            };
            let rect = el(&document, "replay-chart").get_bounding_client_rect();
            if rect.width() <= 0.0 {
                return;
            }
            let x = f64::from(event.client_x()) - rect.left();
            let index = ((x - 16.0) / (rect.width() - 80.0).max(1.0) * 360.0)
                .round()
                .clamp(0.0, 360.0) as usize;
            cursor.set(index);
            inspect(&document, &state.borrow(), index);
        })?;
    }
    {
        let document = document.clone();
        let state = state.clone();
        let cursor = cursor.clone();
        let chart = el(&document, "replay-chart");
        on(chart.as_ref(), "keydown", move |event| {
            let Ok(event) = event.dyn_into::<KeyboardEvent>() else {
                return;
            };
            let i = match event.key().as_str() {
                "ArrowLeft" => cursor.get().saturating_sub(1),
                "ArrowRight" => (cursor.get() + 1).min(360),
                "Home" => 0,
                "End" => 360,
                "Escape" => {
                    attr(&document, "crosshair", "visibility", "hidden");
                    attr(&document, "chart-hover", "hidden", "");
                    return;
                }
                _ => return,
            };
            event.prevent_default();
            cursor.set(i);
            inspect(&document, &state.borrow(), i);
        })?;
    }
    {
        let document = document.clone();
        let chart = el(&document, "replay-chart");
        on(chart.as_ref(), "mouseleave", move |_| {
            attr(&document, "crosshair", "visibility", "hidden");
            attr(&document, "chart-hover", "hidden", "");
        })?;
    }
    {
        let document = document.clone();
        let state = state.clone();
        on(window.as_ref(), "resize", move |_| {
            draw_chart(&document, &state.borrow());
            attr(&document, "chart-hover", "hidden", "");
        })?;
    }
    MOUNTED.with(|mounted| mounted.set(true));
    Ok(())
}
