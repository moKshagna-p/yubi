use quote_agent::adapters::benchmark::{report, strategy_report, write_report};
use quote_agent::domain::strategy::Strategy;
use std::error::Error;
use std::io::{self, Write};

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let mut json = false;
    let mut reference = false;
    let mut strategy = Strategy::default();
    let mut strategy_selected = false;
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" if !json => json = true,
            "--reference" if !reference => reference = true,
            "--strategy" if !strategy_selected => {
                strategy = Strategy::parse(args.next().ok_or("Missing strategy")?)?;
                strategy_selected = true;
            }
            _ => return Err("Usage: market-benchmark [--json] [--strategy withdraw-w16-b1-c3|incumbent] [--reference]".into()),
        }
    }
    if reference && strategy_selected {
        return Err("--reference cannot select a costed strategy".into());
    }
    let report = if reference {
        report()
    } else {
        strategy_report(strategy)?
    };
    let mut out = io::BufWriter::new(io::stdout().lock());
    if json {
        serde_json::to_writer_pretty(&mut out, &report)?;
        writeln!(out)?;
    } else {
        write_report(&mut out, &report)?;
    }
    out.flush()?;
    Ok(())
}
