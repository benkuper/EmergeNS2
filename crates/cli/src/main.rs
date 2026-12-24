fn main() -> Result<(), Box<dyn std::error::Error>> {
    let spec = serde_json::from_reader(std::io::stdin())?;
    serde_json::to_writer(std::io::stdout(), &engine::simulate(spec, "native")?)?;
    Ok(())
}
