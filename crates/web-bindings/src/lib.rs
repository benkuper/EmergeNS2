use wasm_bindgen::prelude::*;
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
}
