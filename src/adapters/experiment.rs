//! Local experiment JSON boundary, separate from the single-prior-fill native protocol.
use crate::domain::execution::{ExecutionConfig, ExecutionResult, PolicyConfig, run_execution};
use crate::domain::policy::PolicyState;
use crate::replay::{Market, PathEvent, Scenario, generate_path};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExperimentRequest {
    seed: u32,
    mode: Scenario,
    market: Market,
    events: u32,
    execution: ExecutionConfig,
    #[serde(default)]
    policy: PolicyConfig,
    detail: bool,
    path: Option<Vec<PathEvent>>,
}

pub fn experiment(request: ExperimentRequest) -> Result<ExecutionResult, &'static str> {
    if !(1..=36_000).contains(&request.events)
        || !(0.0..=1.0).contains(&request.market.informed_calm)
        || !(0.0..=1.0).contains(&request.market.informed_volatile)
        || !(2..=100).contains(&request.market.max_volatile_move)
    {
        return Err("Invalid experiment market or horizon");
    }
    request.policy.validate()?;
    let path = request.path.unwrap_or_else(|| {
        generate_path(request.seed, request.mode, request.market, request.events)
    });
    if path.len() != request.events as usize {
        return Err("Path and declared horizon differ");
    }
    if let PolicyConfig::AvellanedaStoikov { horizon, .. } = request.policy
        && horizon != request.events
    {
        return Err("A-S horizon must equal declared event horizon");
    }
    let mut policy = PolicyState::new(request.policy, request.execution.fee_quarters)?;
    let mut result = run_execution(&path, &request.execution, &mut policy)?;
    if !request.detail {
        result.points.clear();
        result.fills.clear();
    }
    Ok(result)
}
