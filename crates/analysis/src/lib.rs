mod cores;
mod steady;
mod studies;
use model::RunSpec;
use serde_json::{Value, json};
pub fn analyze(s: &RunSpec, request: &Value) -> Result<Value, String> {
    let channels = s.compile()?;
    if !s.model.exchanges.is_empty() || !s.model.pulses.is_empty() {
        return Err("Analysis requires an autonomous, single patch model".into());
    }
    if s.model.species.len() > 32 || s.model.reactions.len() > 128 {
        return Err("Analysis budget: 32 species and 128 reactions".into());
    }
    let evidence = match request["kind"].as_str() {
        Some("steady") => steady::search(s, &channels)?,
        Some("cores") => cores::search(s)?,
        Some("escape") => studies::escape(s, request)?,
        Some("path") => studies::path(s, &channels, request)?,
        _ => return Err("Unknown analysis".into()),
    };
    Ok(json!({"spec":s,"request":request,"version":"preview.1","evidence":evidence}))
}
