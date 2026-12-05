use std::process::ExitCode;

fn main() -> ExitCode {
    match quote_agent::adapters::stdio::run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Quoting session stopped: {error}");
            ExitCode::FAILURE
        }
    }
}
