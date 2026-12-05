#[cfg(not(target_arch = "wasm32"))]
pub mod stdio;

#[cfg(target_arch = "wasm32")]
mod wasm;
