mod core_flows;
mod cores;
mod steady;
mod studies;
use model::RunSpec;
use serde_json::{Value, json};
pub fn analyze(s: &RunSpec, request: &Value) -> Result<Value, String> {
    analyze_with_progress(s, request, |_| Ok(()))
}
pub fn analyze_with_progress(
    s: &RunSpec,
    request: &Value,
    progress: impl FnMut(&Value) -> Result<(), String>,
) -> Result<Value, String> {
    let channels = s.compile()?;
    let kind = request["kind"].as_str();
    if kind != Some("pac") && (!s.model.exchanges.is_empty() || !s.model.pulses.is_empty()) {
        return Err("Analysis requires an autonomous, single patch model".into());
    }
    if !matches!(kind, Some("pac" | "cores"))
        && (s.model.species.len() > 32 || s.model.reactions.len() > 128)
    {
        return Err("Analysis budget: 32 species and 128 reactions".into());
    }
    let evidence = match kind {
        Some("steady") => steady::search(s, &channels)?,
        Some("cores") => cores::search(s, cores::Search::Study, |_| Ok(()))?,
        Some("pac") => cores::search(s, cores::Search::Pac, progress)?,
        Some("escape") => studies::escape(s, request, progress)?,
        Some("path") => studies::path(s, &channels, request)?,
        _ => return Err("Unknown analysis".into()),
    };
    Ok(json!({"spec":s,"request":request,"version":"preview.1","evidence":evidence}))
}

pub fn recorded_cores(s: &RunSpec, times: &[f64], values: &[Vec<f64>]) -> Result<Value, String> {
    s.compile()?;
    if !s.model.exchanges.is_empty() {
        return Err("RAC activity requires a single patch run".into());
    }
    if times.is_empty()
        || times.iter().any(|t| !t.is_finite() || *t < 0.)
        || times.windows(2).any(|pair| pair[0] >= pair[1])
        || values.len() != s.model.species.len()
        || values.iter().any(|column| {
            column.len() != times.len() || column.iter().any(|x| !x.is_finite() || *x < 0.)
        })
    {
        return Err("Invalid recorded samples".into());
    }
    cores::search(s, cores::Search::Recorded((times, values)), |_| Ok(()))
}
