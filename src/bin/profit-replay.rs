use quote_agent::adapters::experiment::{ExperimentRequest, experiment};
use std::error::Error;
use std::io::{self, BufRead, Read, Write};

fn main() -> Result<(), Box<dyn Error>> {
    let mut input = io::stdin().lock();
    let mut output = io::BufWriter::new(io::stdout().lock());
    loop {
        let mut line = String::new();
        if input.by_ref().take(16_000_001).read_line(&mut line)? == 0 {
            break;
        }
        if line.len() > 16_000_000 || !line.ends_with('\n') {
            return Err("Invalid experiment frame".into());
        }
        let request: ExperimentRequest = serde_json::from_str(&line)?;
        let result = experiment(request)?;
        serde_json::to_writer(&mut output, &result)?;
        writeln!(output)?;
        output.flush()?;
    }
    Ok(())
}
