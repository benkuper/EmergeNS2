use model::{Channel, Manifest, RunSpec};
mod random;
use sha2::{Digest, Sha256};
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_EULER_SPLITS: u32 = 32;
pub fn input_digest(s: &RunSpec) -> String {
    let mut copy = s.clone();
    copy.model.revision = 0;
    for a in &mut copy.model.species {
        a.name.clear()
    }
    let bytes = serde_json::to_vec(&copy).unwrap();
    format!("{:x}", Sha256::digest(bytes))
}
use random::{Dependencies, Stream, ssa_until};
#[derive(serde::Serialize, serde::Deserialize)]
pub struct Run {
    rng: Stream,
    pending: Option<(f64, usize)>,
    hazards: Vec<f64>,
    #[serde(skip)]
    dependencies: Option<Dependencies>,
    scale: f64,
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
    for edge in &spec.model.exchanges {
        let flow = edge.k * (x[edge.b] - x[edge.a]);
        dx[edge.a] += flow / edge.va;
        dx[edge.b] -= flow / edge.vb;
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

struct ConcentrationError {
    species: usize,
    value: f64,
}

impl ConcentrationError {
    fn message(&self, spec: &RunSpec, time: f64) -> String {
        let name = &spec.model.species[self.species].name;
        if self.value.is_finite() {
            let step = spec.step;
            format!(
                "Simulation stopped while stepping to {time} s. The {step} s time step would make the concentration of “{name}” negative. Lower Step in Run settings and try again."
            )
        } else {
            format!(
                "Simulation stopped while stepping to {time} s because the concentration calculation for “{name}” exceeded the numeric range. Check its starting concentration and rates, or lower Step in Run settings."
            )
        }
    }
}

fn concentration_step(
    state: &mut [f64],
    dx: &mut [f64],
    dt: f64,
    mut adjust: impl FnMut(usize, f64) -> f64,
) -> Result<(), ConcentrationError> {
    for (i, (&value, delta)) in state.iter().zip(dx.iter_mut()).enumerate() {
        let next = adjust(i, value + *delta * dt);
        if !next.is_finite() || next < 0. {
            return Err(ConcentrationError {
                species: i,
                value: next,
            });
        }
        *delta = next;
    }
    state.copy_from_slice(dx);
    Ok(())
}

fn euler_substep(
    spec: &RunSpec,
    channels: &[Channel],
    state: &mut [f64],
    dx: &mut [f64],
    dt: f64,
    remaining_splits: &mut u32,
) -> Result<(), ConcentrationError> {
    derivative(spec, channels, state, dx);
    match concentration_step(state, dx, dt, |_, value| value) {
        Err(error) if error.value.is_finite() && *remaining_splits > 0 && dt * 0.5 > 0. => {
            *remaining_splits -= 1;
            let half = dt * 0.5;
            euler_substep(spec, channels, state, dx, half, remaining_splits)?;
            euler_substep(spec, channels, state, dx, dt - half, remaining_splits)
        }
        result => result,
    }
}

impl Run {
    pub fn new(spec: RunSpec, provider: &str) -> Result<Self, String> {
        let mut channels = spec.compile()?;
        let scale = if spec.method == "ssa" {
            spec.model.volume * 6.02214076e17
        } else {
            1.
        };
        let rng = Stream(spec.seed.parse().unwrap());
        if spec.method == "ssa" {
            for (i, s) in spec.model.species.iter().enumerate() {
                if !(1e-12..=1e15).contains(&scale) || s.initial * scale > 1e15 {
                    return Err("SSA requires a smaller volume. Try 1e-16 L".into());
                }
                if s.source > 0. {
                    channels.push(Channel {
                        left: vec![],
                        right: vec![i],
                        rate: s.source,
                    })
                }
                if s.sink > 0. {
                    channels.push(Channel {
                        left: vec![i],
                        right: vec![],
                        rate: s.sink,
                    })
                }
            }
        }
        let state: Vec<_> = spec.model.species.iter().map(|s| s.initial).collect();
        let mut state = state;
        if spec.method == "ssa" {
            for v in &mut state {
                *v = (*v * scale).round()
            }
        }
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
            digest: input_digest(&spec),
            precision: "f64".into(),
            rng: if spec.method == "euler" {
                "none"
            } else {
                "splitmix64-v1"
            }
            .into(),
            spec,
            provider: provider.into(),
            engine: VERSION.into(),
            termination: "running".into(),
            t: vec![0.],
            values: state.iter().map(|&v| vec![v / scale]).collect(),
            events: vec![],
        };
        Ok(Self {
            rng,
            pending: None,
            hazards: vec![0.; channels.len()],
            dependencies: None,
            scale,
            out,
            channels,
            state,
            dx,
            steps: 0,
            pulses,
            time: 0.,
        })
    }
    pub fn checkpoint(&self) -> String {
        serde_json::to_string(self).unwrap()
    }
    pub fn restore(text: &str) -> Result<Self, String> {
        let mut run: Self = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if run.out.engine != VERSION {
            return Err("Incompatible checkpoint".into());
        }
        let base = Self::new(run.out.spec.clone(), &run.out.provider)?;
        run.check_checkpoint(&base)?;
        // Only scientific state and outputs survive a checkpoint. Derive
        // executable buffers and remaining pulse definitions from the recipe.
        run.channels = base.channels;
        run.hazards = base.hazards;
        run.dx = base.dx;
        run.pulses = base
            .pulses
            .into_iter()
            .filter(|(step, _)| *step > run.steps)
            .collect();
        Ok(run)
    }

    fn check_checkpoint(&self, base: &Self) -> Result<(), String> {
        let run = &self.out;
        let spec = &run.spec;
        let state_ok = self.state.len() == base.state.len()
            && self
                .state
                .iter()
                .zip(&spec.model.species)
                .zip(&base.state)
                .all(|((&value, species), initial)| {
                    value.is_finite()
                        && value >= 0.
                        && (!species.fixed || value == *initial)
                        && (spec.method != "ssa" || value.fract() == 0.)
                });
        if !state_ok
            || self.scale != base.scale
            || run.digest != base.out.digest
            || run.rng != base.out.rng
            || run.precision != base.out.precision
        {
            return Err("Checkpoint state or model digest is inconsistent".into());
        }
        let max_steps = (spec.duration / spec.step).ceil() as u64 + 1;
        if self.steps > max_steps
            || self.time != (self.steps as f64 * spec.step).min(spec.duration)
            || !matches!(
                run.termination.as_str(),
                "running" | "equilibrium" | "horizon"
            )
            || (run.termination == "horizon") != (self.time == spec.duration)
            || (run.termination == "equilibrium" && spec.equilibrium.is_none())
        {
            return Err("Checkpoint clock or termination is inconsistent".into());
        }
        let observations = run.t.len();
        if run.t.first() != Some(&0.)
            || observations > 10_000
            || run.t.iter().any(|t| !t.is_finite() || *t > self.time)
            || run.t.windows(2).any(|p| p[0] >= p[1])
            || (run.termination != "running" && run.t.last() != Some(&self.time))
            || run.values.len() != base.out.values.len()
            || run
                .values
                .iter()
                .zip(&base.out.values)
                .any(|(column, initial)| {
                    column.len() != observations
                        || column.first() != initial.first()
                        || column.iter().any(|x| !x.is_finite() || *x < 0.)
                })
        {
            return Err("Checkpoint observations are inconsistent".into());
        }
        if spec.method == "ssa" {
            let next = ((self.steps + 1) as f64 * spec.step).min(spec.duration);
            if run.events.len() > 100_000
                || run.events.iter().any(|event| {
                    !event.time.is_finite()
                        || event.time <= 0.
                        || event.time > next
                        || event.channel >= base.channels.len()
                })
                || run
                    .events
                    .windows(2)
                    .any(|events| events[0].time >= events[1].time)
                || self.pending.is_some_and(|(time, channel)| {
                    !time.is_finite()
                        || time <= self.time
                        || run.events.last().is_some_and(|event| time <= event.time)
                        || channel >= base.channels.len()
                })
            {
                return Err("Checkpoint event history is inconsistent".into());
            }
        } else if self.pending.is_some() || !run.events.is_empty() {
            return Err("Unexpected events in a concentration checkpoint".into());
        }
        Ok(())
    }
    pub fn advance(&mut self, n: u32) -> Result<f64, String> {
        let s = &self.out.spec;
        for _ in 0..n {
            if self.out.termination == "equilibrium" {
                return Ok(1.);
            }
            if self.time >= s.duration {
                break;
            }
            let next = ((self.steps + 1) as f64 * s.step).min(s.duration);
            if s.method == "ssa" {
                let dependencies = self
                    .dependencies
                    .get_or_insert_with(|| Dependencies::new(s, &self.channels));
                if !ssa_until(
                    &mut self.rng,
                    &mut self.pending,
                    &mut self.hazards,
                    dependencies,
                    &self.channels,
                    &mut self.state,
                    self.scale,
                    s,
                    &mut self.out.events,
                    self.time,
                    next,
                )? {
                    continue;
                }
            } else {
                derivative(s, &self.channels, &self.state, &mut self.dx);
                if let Some(tol) = s.equilibrium {
                    if self.dx.iter().all(|d| d.abs() <= tol) {
                        if self.out.t.last() != Some(&self.time) {
                            self.out.t.push(self.time);
                            for (col, x) in self.out.values.iter_mut().zip(&self.state) {
                                col.push(*x)
                            }
                        }
                        self.out.termination = "equilibrium".into();
                        return Ok(1.);
                    }
                }
                let dt = next - self.time;
                if s.method == "noise" {
                    let mut rng = Stream(self.rng.0);
                    concentration_step(&mut self.state, &mut self.dx, dt, |i, value| {
                        if s.model.species[i].fixed {
                            value
                        } else {
                            value * (0.1 * dt.sqrt() * rng.normal() - 0.005 * dt).exp()
                        }
                    })
                    .map_err(|error| error.message(s, next))?;
                    self.rng = rng;
                } else if let Err(error) =
                    concentration_step(&mut self.state, &mut self.dx, dt, |_, value| value)
                {
                    let half = dt * 0.5;
                    if !error.value.is_finite() || half == 0. {
                        return Err(error.message(s, next));
                    }
                    // Retry the whole interval before committing its state or applying feeds.
                    let mut state = self.state.clone();
                    let mut remaining_splits = MAX_EULER_SPLITS - 1;
                    for substep in [half, dt - half] {
                        euler_substep(
                            s,
                            &self.channels,
                            &mut state,
                            &mut self.dx,
                            substep,
                            &mut remaining_splits,
                        )
                        .map_err(|error| error.message(s, next))?;
                    }
                    self.state = state;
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
                    col.push(*v / self.scale)
                }
            }
        }
        if self.out.termination == "equilibrium" {
            return Ok(1.);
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
