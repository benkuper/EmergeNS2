use serde::{Deserialize, Serialize};
use std::collections::HashSet;
macro_rules! record {
 ($name:ident {$($field:ident:$ty:ty),*})=>{
 #[derive(Debug,Clone,Deserialize,Serialize)]
 #[serde(deny_unknown_fields)]
 pub struct $name {$(pub $field:$ty),*}
 }
}
record!(Species {
    id: String,
    name: String,
    initial: f64,
    fixed: bool,
    source: f64,
    sink: f64
});
record!(Reaction{id:String,left:Vec<String>,right:Vec<String>,rate:f64,reverse:f64});
#[allow(non_snake_case)]
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Pulse {
    pub speciesId: String,
    pub step: u32,
    pub amount: f64,
}
record!(Model{pulses:Vec<Pulse>,revision:u32,unit:String,volume:f64,species:Vec<Species>,reactions:Vec<Reaction>});
record!(RunSpec {
    version: u32,
    model: Model,
    method: String,
    seed: String,
    duration: f64,
    step: f64,
    every: u32
});
record!(Manifest{spec:RunSpec,provider:String,engine:String,termination:String,t:Vec<f64>,values:Vec<Vec<f64>>});
pub struct Channel {
    pub left: Vec<usize>,
    pub right: Vec<usize>,
    pub rate: f64,
}
fn valid_id(id: &str) -> bool {
    id.len() <= 64
        && id.starts_with(|c: char| c.is_ascii_alphabetic())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}
impl RunSpec {
    pub fn compile(&self) -> Result<Vec<Channel>, String> {
        let m = &self.model;
        let count = (self.duration / self.step).ceil();
        if self.version != 1
            || self.method != "euler"
            || self.every == 0
            || self.duration <= 0.
            || self.step <= 0.
            || !count.is_finite()
            || count > 10_000_000.
            || count / self.every as f64 > 9997.
            || m.volume <= 0.
            || m.unit != "µM"
            || m.species.is_empty()
            || m.species.len() > 1000
            || m.reactions.len() > 10000
            || self.seed.len() > 19
            || self.seed.parse::<u64>().map(|n| n.to_string()).ok() != Some(self.seed.clone())
        {
            return Err("Check units, method, seed and limits (10M steps, 9999 samples)".into());
        }
        if m.pulses.len() > 1024
            || m.pulses.iter().any(|p| {
                p.amount < 0.
                    || p.step == 0
                    || !m.species.iter().any(|s| s.id == p.speciesId && !s.fixed)
            })
        {
            return Err("Invalid feed".into());
        }
        let mut ids = HashSet::new();
        for s in &m.species {
            if !valid_id(&s.id)
                || !ids.insert(&s.id)
                || s.name.trim().is_empty()
                || s.name.chars().count() > 80
                || [s.initial, s.source, s.sink]
                    .iter()
                    .any(|v| !v.is_finite() || *v < 0.)
            {
                return Err(format!("Invalid species {}", s.id));
            }
        }
        let mut channels = vec![];
        for r in &m.reactions {
            if !valid_id(&r.id)
                || !ids.insert(&r.id)
                || r.left.len() > 16
                || r.right.len() > 16
                || (r.left.is_empty() && r.right.is_empty())
                || r.rate < 0.
                || r.reverse < 0.
            {
                return Err(format!("Invalid reaction {}", r.id));
            }
            let indices = |side: &[String]| {
                side.iter()
                    .map(|id| {
                        m.species
                            .iter()
                            .position(|s| &s.id == id)
                            .ok_or_else(|| format!("Unknown species {id}"))
                    })
                    .collect::<Result<Vec<_>, String>>()
            };
            let (left, right) = (indices(&r.left)?, indices(&r.right)?);
            if r.reverse > 0. {
                channels.push(Channel {
                    left: right.clone(),
                    right: left.clone(),
                    rate: r.reverse,
                })
            }
            channels.push(Channel {
                left,
                right,
                rate: r.rate,
            })
        }
        Ok(channels)
    }
}
#[test]
fn contracts() {
    let spec: RunSpec = serde_json::from_str(include_str!("../../../fixtures/decay.json")).unwrap();
    assert!(spec.compile().is_ok());
    let bad: RunSpec =
        serde_json::from_str(include_str!("../../../fixtures/invalid.json")).unwrap();
    assert!(bad.compile().is_err());
}
