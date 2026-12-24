fn main() -> Result<(), Box<dyn std::error::Error>> {
    let spec = serde_json::from_reader(std::io::stdin())?;
    if let Some(request) = std::env::args().nth(1) {
        use std::io::Write;
        let stream = std::env::args().nth(2).as_deref() == Some("--stream");
        let output =
            analysis::analyze_with_progress(&spec, &serde_json::from_str(&request)?, |event| {
                if stream {
                    let mut out = std::io::stdout().lock();
                    writeln!(out, "{event}")
                        .and_then(|_| out.flush())
                        .map_err(|e| e.to_string())?;
                }
                Ok(())
            })?;
        serde_json::to_writer(std::io::stdout(), &output)?;
        if stream {
            writeln!(std::io::stdout())?;
        }
    } else {
        serde_json::to_writer(std::io::stdout(), &engine::simulate(spec, "native")?)?
    }
    Ok(())
}
