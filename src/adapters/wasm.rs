use crate::{INVENTORY_LIMIT, replay::*};
use serde::Serialize;
use serde_json::json;
use wasm_bindgen::prelude::*;

fn encode(value: impl Serialize) -> Result<String, JsValue> {
    serde_json::to_string(&value).map_err(|error| JsValue::from_str(&error.to_string()))
}

#[wasm_bindgen]
pub fn strategy_config() -> Result<String, JsValue> {
    use crate::domain::strategy::{DEFAULT_STRATEGY, PRIMARY_EXECUTION, Strategy};
    encode(
        json!({"defaultStrategy": DEFAULT_STRATEGY, "policy": Strategy::default().policy(),
        "execution": PRIMARY_EXECUTION, "promotionGatesPassed": false,
        "selection": "explicit user request"}),
    )
}

fn scenario(name: &str) -> Result<Scenario, JsValue> {
    match name {
        "mixed" => Ok(Scenario::Mixed),
        "quiet" => Ok(Scenario::Quiet),
        "stress" => Ok(Scenario::Stress),
        _ => Err(JsValue::from_str("Unknown replay scenario")),
    }
}

fn market(informed_calm: f64, informed_volatile: f64, max_move: u32) -> Result<Market, JsValue> {
    if !(0.0..=1.0).contains(&informed_calm)
        || !(0.0..=1.0).contains(&informed_volatile)
        || !(2..=100).contains(&max_move)
    {
        return Err(JsValue::from_str("Invalid market settings"));
    }
    Ok(Market {
        informed_calm,
        informed_volatile,
        max_volatile_move: max_move,
    })
}

#[wasm_bindgen]
pub fn market_config() -> Result<String, JsValue> {
    encode(json!({
        "inventoryLimit": INVENTORY_LIMIT,
        "scenarios": SCENARIOS,
        "replayEvents": REPLAY_EVENTS,
        "fixedSpread": FIXED_SPREAD,
        "bestFixedSpread": BEST_FIXED_SPREAD,
        "defaultMarket": DEFAULT_MARKET
    }))
}

#[wasm_bindgen]
pub fn simulate_replay(
    seed: u32,
    mode: &str,
    informed_calm: f64,
    informed_volatile: f64,
    max_move: u32,
    fixed_spread: u32,
) -> Result<Vec<f64>, JsValue> {
    Ok(run_replay(
        seed,
        scenario(mode)?,
        market(informed_calm, informed_volatile, max_move)?,
        i64::from(fixed_spread),
    )
    .into_values())
}

#[wasm_bindgen]
pub fn simulate_benchmark(
    first_seed: u32,
    runs: u32,
    mode: &str,
    informed_calm: f64,
    informed_volatile: f64,
    max_move: u32,
    fixed_spread: u32,
) -> Result<String, JsValue> {
    if !(2..=10_000).contains(&runs) {
        return Err(JsValue::from_str("Benchmarks require 2 to 10,000 runs"));
    }
    encode(benchmark(
        first_seed,
        runs,
        scenario(mode)?,
        market(informed_calm, informed_volatile, max_move)?,
        i64::from(fixed_spread),
    ))
}

#[wasm_bindgen]
pub fn market_toxic_edge(
    width: u32,
    informed_calm: f64,
    informed_volatile: f64,
    max_move: u32,
) -> Result<f64, JsValue> {
    Ok(toxic_edge(
        i64::from(width),
        market(informed_calm, informed_volatile, max_move)?,
    ))
}

/// Offline experiments use a versioned JSON ledger, leaving the legacy packed buffer intact.
#[wasm_bindgen]
pub fn simulate_execution(request: &str) -> Result<String, JsValue> {
    let request =
        serde_json::from_str(request).map_err(|error| JsValue::from_str(&error.to_string()))?;
    encode(crate::adapters::experiment::experiment(request).map_err(JsValue::from_str)?)
}
