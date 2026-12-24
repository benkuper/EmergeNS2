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
record!(Exchange {
    a: usize,
    b: usize,
    va: f64,
    vb: f64,
    k: f64
});
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Model {
    pub pulses: Vec<Pulse>,
    pub revision: u32,
    pub unit: String,
    pub volume: f64,
    pub species: Vec<Species>,
    pub reactions: Vec<Reaction>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub exchanges: Vec<Exchange>,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RunSpec {
    pub version: u32,
    pub model: Model,
    pub method: String,
    pub seed: String,
    pub duration: f64,
    pub step: f64,
    pub every: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub equilibrium: Option<f64>,
}
record!(Jump {
    time: f64,
    channel: usize
});
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub spec: RunSpec,
    pub provider: String,
    #[serde(default)]
    pub digest: String,
    #[serde(default)]
    pub precision: String,
    #[serde(default)]
    pub rng: String,
    pub engine: String,
    pub termination: String,
    pub t: Vec<f64>,
    pub values: Vec<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub events: Vec<Jump>,
}
#[derive(Serialize, Deserialize)]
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
        if self.equilibrium.is_some_and(|tol| {
            tol <= 0. || !tol.is_finite() || self.method != "euler" || !m.pulses.is_empty()
        }) {
            return Err(
                "Equilibrium stopping requires autonomous Euler and a positive tolerance".into(),
            );
        }
        if self.version != 1
            || !matches!(self.method.as_str(), "euler" | "noise" | "ssa")
            || (!m.exchanges.is_empty() && self.method != "euler")
            || (self.method == "ssa" && !m.pulses.is_empty())
            || self.every == 0
            || self.every > i32::MAX as u32
            || m.revision > i32::MAX as u32
            || !self.step.is_finite()
            || !self.duration.is_finite()
            || !m.volume.is_finite()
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
                !p.amount.is_finite()
                    || p.amount < 0.
                    || p.step > i32::MAX as u32
                    || p.step == 0
                    || !m.species.iter().any(|s| s.id == p.speciesId && !s.fixed)
            })
        {
            return Err("Invalid feed".into());
        }
        let mut outgoing = vec![0.; m.species.len()];
        if m.exchanges.len() > 5000 {
            return Err("Too many edges".into());
        }
        let mut volumes = vec![None; m.species.len()];
        for e in &m.exchanges {
            if e.a >= outgoing.len()
                || e.b >= outgoing.len()
                || e.a == e.b
                || m.species[e.a].fixed
                || m.species[e.b].fixed
                || ![e.va, e.vb, e.k].iter().all(|v| v.is_finite())
                || e.va <= 0.
                || e.vb <= 0.
                || e.k < 0.
            {
                return Err("Invalid diffusion edge".into());
            }
            // An amount is concentration times volume. One endpoint must
            // have one volume across all of its incident edges.
            for (index, volume) in [(e.a, e.va), (e.b, e.vb)] {
                if volumes[index].replace(volume).is_some_and(|v| v != volume) {
                    return Err("Inconsistent patch volume".into());
                }
            }
            outgoing[e.a] += e.k / e.va;
            outgoing[e.b] += e.k / e.vb;
        }
        if outgoing.iter().any(|a| a * self.step > 1.) {
            return Err("Unstable diffusion step".into());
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
                || !r.rate.is_finite()
                || !r.reverse.is_finite()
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

#[test]
fn invalid_scientific_numbers() {
    let source: RunSpec =
        serde_json::from_str(include_str!("../../../fixtures/decay.json")).unwrap();
    for x in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        let mut s = source.clone();
        s.model.reactions[0].reverse = x;
        assert!(s.compile().is_err());
        let mut s = source.clone();
        s.model.volume = x;
        assert!(s.compile().is_err());
        let mut s = source.clone();
        s.model.pulses.push(Pulse {
            speciesId: "A".into(),
            step: 1,
            amount: x,
        });
        assert!(s.compile().is_err());
        let mut s = source.clone();
        s.step = x;
        assert!(s.compile().is_err());
    }
}

#[test]
fn diffusion_requires_consistent_dynamic_volumes() {
    let mut s: RunSpec =
        serde_json::from_str(include_str!("../../../fixtures/decay.json")).unwrap();
    for name in ["B", "C"] {
        let mut item = s.model.species[0].clone();
        item.id = name.to_string();
        s.model.species.push(item);
    }
    s.model.exchanges = vec![
        Exchange {
            a: 0,
            b: 1,
            va: 1.,
            vb: 2.,
            k: 0.1,
        },
        Exchange {
            a: 1,
            b: 2,
            va: 2.,
            vb: 3.,
            k: 0.2,
        },
    ];
    assert!(s.compile().is_ok());
    s.model.exchanges[1].va = 3.;
    assert!(s.compile().is_err());
    s.model.exchanges[1].va = 2.;
    s.model.species[1].fixed = true;
    assert!(s.compile().is_err());
    s.model.species[1].fixed = false;
    s.model.exchanges[1].a = 2;
    assert!(s.compile().is_err());
    s.model.exchanges[1].a = 1;
    s.model.exchanges[1].k = f64::NAN;
    assert!(s.compile().is_err());
}
