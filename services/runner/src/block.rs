use sha2::{Digest, Sha256};
use wasmi::{Config, Engine, Linker, Module, Store, StoreLimitsBuilder};
pub fn run(bytes: &[u8], digest: &str, values: &[f64]) -> Result<f64, Box<dyn std::error::Error>> {
    if bytes.len() > 1048576 || format!("{:x}", Sha256::digest(bytes)) != digest {
        return Err("Unapproved module".into());
    }
    if values.len() > 10000 || values.iter().any(|x| !x.is_finite()) {
        return Err("Invalid block".into());
    }
    let mut config = Config::default();
    config.consume_fuel(true);
    let engine = Engine::new(&config);
    let module = Module::new(&engine, bytes)?;
    if module.imports().next().is_some() {
        return Err("No imports allowed".into());
    }
    let limits = StoreLimitsBuilder::new()
        .memory_size(4194304)
        .memories(1)
        .tables(1)
        .table_elements(128)
        .build();
    let mut store = Store::new(&engine, limits);
    store.limiter(|s| s);
    store.set_fuel(2000000)?;
    let instance = Linker::new(&engine)
        .instantiate(&mut store, &module)?
        .ensure_no_start(&mut store)?;
    let offset = instance
        .get_typed_func::<(), i32>(&store, "buffer")?
        .call(&mut store, ())?;
    let input: Vec<u8> = values.iter().flat_map(|x| x.to_le_bytes()).collect();
    instance
        .get_memory(&store, "memory")
        .ok_or("Missing memory")?
        .write(&mut store, offset as usize, &input)?;
    let metric = instance
        .get_typed_func::<i32, f64>(&store, "analyze")?
        .call(&mut store, values.len() as i32)?;
    if !metric.is_finite() {
        return Err("Nonfinite result".into());
    }
    Ok(metric)
}
#[test]
fn rejects_unapproved() {
    assert!(
        run(b"test", "unknown", &[])
            .unwrap_err()
            .to_string()
            .contains("Unapproved")
    )
}
