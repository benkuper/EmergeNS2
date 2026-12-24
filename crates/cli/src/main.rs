fn main() -> Result<(), Box<dyn std::error::Error>> {
    let spec = serde_json::from_reader(std::io::stdin())?;
    if let Some(request) = std::env::args().nth(1) {
        let output = analysis::analyze(&spec, &serde_json::from_str(&request)?)?;
        serde_json::to_writer(std::io::stdout(), &output)?
    } else {
        serde_json::to_writer(std::io::stdout(), &engine::simulate(spec, "native")?)?
    }
    Ok(())
}
