use model::{Channel, Manifest, RunSpec};
pub struct Run {
    pub out: Manifest,
    channels: Vec<Channel>,
    state: Vec<f64>,
    dx: Vec<f64>,
    pub steps: u64,
    pulses: std::collections::BTreeMap<u64, Vec<(usize, f64)>>,
    pub time: f64,
}
pub fn derivative(spec: &RunSpec, channels: &[Channel], x: &[f64], dx: &mut [f64]) {
    for (i, s) in spec.model.species.iter().enumerate() {
        dx[i] = s.source - s.sink * x[i]
    }
    for ch in channels {
        let v = ch.left.iter().fold(ch.rate, |a, &i| a * x[i]);
        for &i in &ch.left {
            dx[i] -= v
        }
        for &i in &ch.right {
            dx[i] += v
        }
    }
    for (i, s) in spec.model.species.iter().enumerate() {
        if s.fixed {
            dx[i] = 0.
        }
    }
}
impl Run {
    pub fn new(spec: RunSpec, provider: &str) -> Result<Self, String> {
        let channels = spec.compile()?;
        let state: Vec<_> = spec.model.species.iter().map(|s| s.initial).collect();
        let dx = vec![0.; state.len()];
        let mut pulses = std::collections::BTreeMap::new();
        for p in &spec.model.pulses {
            pulses.entry(p.step as u64).or_insert_with(Vec::new).push((
                spec.model
                    .species
                    .iter()
                    .position(|s| s.id == p.speciesId)
                    .unwrap(),
                p.amount,
            ));
        }
        let out = Manifest {
            spec,
            provider: provider.into(),
            engine: env!("CARGO_PKG_VERSION").into(),
            termination: "running".into(),
            t: vec![0.],
            values: state.iter().map(|&v| vec![v]).collect(),
        };
        Ok(Self {
            out,
            channels,
            state,
            dx,
            steps: 0,
            pulses,
            time: 0.,
        })
    }
    pub fn advance(&mut self, n: u32) -> Result<f64, String> {
        let s = &self.out.spec;
        for _ in 0..n {
            if self.time >= s.duration {
                break;
            }
            let next = ((self.steps + 1) as f64 * s.step).min(s.duration);
            derivative(s, &self.channels, &self.state, &mut self.dx);
            for (i, v) in self.state.iter_mut().enumerate() {
                *v += self.dx[i] * (next - self.time);
                if !v.is_finite() || *v < 0. {
                    return Err(format!(
                        "Invalid concentration for {} at {} s. Reduce step.",
                        s.model.species[i].id, next
                    ));
                }
            }
            self.time = next;
            self.steps += 1;
            if let Some(changes) = self.pulses.remove(&self.steps) {
                for (i, a) in changes {
                    self.state[i] += a;
                    if !self.state[i].is_finite() {
                        return Err("Pulse overflow".into());
                    }
                }
            }
            if self.steps % s.every as u64 == 0 || next >= s.duration {
                self.out.t.push(next);
                for (col, v) in self.out.values.iter_mut().zip(&self.state) {
                    col.push(*v)
                }
            }
        }
        if self.time >= s.duration {
            self.out.termination = "horizon".into()
        }
        Ok(self.time / s.duration)
    }
}
pub fn simulate(spec: RunSpec, provider: &str) -> Result<Manifest, String> {
    let mut r = Run::new(spec, provider)?;
    while r.advance(1024)? < 1. {}
    Ok(r.out)
}
#[test]
fn decay() {
    let mut s: RunSpec =
        serde_json::from_str(include_str!("../../../fixtures/decay.json")).unwrap();
    let error = |s: RunSpec| {
        let r = simulate(s, "native").unwrap();
        r.t.iter()
            .zip(&r.values[0])
            .map(|(t, y)| (y - 2. * (-t).exp()).abs())
            .fold(0., f64::max)
    };
    let coarse = error(s.clone());
    assert!(coarse < 0.0004);
    s.step /= 2.;
    assert!(error(s) < 0.51 * coarse)
}
