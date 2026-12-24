use wasm_bindgen::prelude::*;
#[wasm_bindgen]
pub fn analyze(spec: &str, request: &str) -> Result<String, String> {
    let s = serde_json::from_str(spec).map_err(|e| e.to_string())?;
    let p = serde_json::from_str(request).map_err(|e| e.to_string())?;
    Ok(analysis::analyze(&s, &p)?.to_string())
}
#[wasm_bindgen]
pub fn recorded_cores(spec: &str, samples: &str) -> Result<String, String> {
    let spec = serde_json::from_str(spec).map_err(|e| e.to_string())?;
    let (times, values): (Vec<f64>, Vec<Vec<f64>>) =
        serde_json::from_str(samples).map_err(|e| e.to_string())?;
    Ok(analysis::recorded_cores(&spec, &times, &values)?.to_string())
}
#[wasm_bindgen]
pub fn compile_euler_sweep(spec: &str) -> Result<String, String> {
    let spec: model::RunSpec = serde_json::from_str(spec).map_err(|e| e.to_string())?;
    if spec.method != "euler"
        || spec.equilibrium.is_some()
        || !spec.model.pulses.is_empty()
        || !spec.model.exchanges.is_empty()
    {
        return Err("Use Euler without feeds, diffusion or equilibrium stopping".into());
    }
    let channels = spec.compile()?;
    Ok(serde_json::json!({ "channels": channels, "engine": engine::VERSION }).to_string())
}
#[wasm_bindgen]
pub struct Simulation(engine::Run);
#[wasm_bindgen]
impl Simulation {
    #[wasm_bindgen(constructor)]
    pub fn new(input: &str) -> Result<Simulation, String> {
        let spec = serde_json::from_str(input).map_err(|e| e.to_string())?;
        Ok(Self(engine::Run::new(spec, "browser")?))
    }
    pub fn advance(&mut self, n: u32) -> Result<f64, String> {
        self.0.advance(n)
    }
    pub fn checkpoint(&self) -> String {
        self.0.checkpoint()
    }
    pub fn restore(text: &str) -> Result<Simulation, String> {
        Ok(Self(engine::Run::restore(text)?))
    }
    pub fn result(&self) -> String {
        serde_json::to_string(&self.0.out).unwrap()
    }
    pub fn sample(&self) -> String {
        let out = &self.0.out;
        let values: Vec<_> = out.values.iter().map(|column| column.last()).collect();
        serde_json::json!({ "time": out.t.last(), "values": values }).to_string()
    }
}
