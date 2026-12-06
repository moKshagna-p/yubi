use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let result = (|| {
        let strategy = match args.as_slice() {
            [] => quote_agent::domain::strategy::Strategy::default(),
            [flag, name] if flag == "--strategy" => {
                quote_agent::domain::strategy::Strategy::parse(name)?
            }
            _ => return Err("Usage: quote-agent [--strategy withdraw-w16-b1-c3|incumbent]".into()),
        };
        quote_agent::adapters::stdio::run_with_strategy(strategy)
    })();
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Quoting session stopped: {error}");
            ExitCode::FAILURE
        }
    }
}
