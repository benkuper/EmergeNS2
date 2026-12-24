use model::{Channel, Jump, RunSpec};
#[derive(serde::Serialize, serde::Deserialize)]
pub struct Stream(pub u64);
impl Stream {
    fn uniform(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9E3779B97F4A7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
        (((z ^ (z >> 31)) >> 12) as f64 + 0.5) / 4503599627370496.
    }
    pub fn normal(&mut self) -> f64 {
        (-2. * self.uniform().ln()).sqrt() * (std::f64::consts::TAU * self.uniform()).cos()
    }
}
struct Propensity {
    factors: Vec<(usize, f64)>,
    cached: Option<f64>,
}

// Track channels that depend on each changing reactant. The cumulative
// sums still use model order to preserve seeded selection and rounding.
pub(super) struct Dependencies {
    by_species: Vec<Vec<usize>>,
    propensities: Vec<Propensity>,
    cumulative_valid: bool,
}

impl Dependencies {
    pub(super) fn new(spec: &RunSpec, channels: &[Channel]) -> Self {
        let mut by_species = vec![vec![]; spec.model.species.len()];
        let propensities = channels
            .iter()
            .enumerate()
            .map(|(index, channel)| {
                let factors = channel
                    .left
                    .iter()
                    .enumerate()
                    .map(|(pos, &species)| {
                        let prior = channel.left[..pos]
                            .iter()
                            .filter(|&&id| id == species)
                            .count();
                        if prior == 0 && !spec.model.species[species].fixed {
                            by_species[species].push(index);
                        }
                        (species, prior as f64)
                    })
                    .collect();
                Propensity {
                    factors,
                    cached: None,
                }
            })
            .collect();
        Self {
            by_species,
            propensities,
            cumulative_valid: false,
        }
    }

    fn invalidate(&mut self, species: usize) {
        for &channel in &self.by_species[species] {
            self.propensities[channel].cached = None;
            self.cumulative_valid = false;
        }
    }

    fn cumulative(
        &mut self,
        channels: &[Channel],
        state: &[f64],
        scale: f64,
        sums: &mut [f64],
    ) -> f64 {
        if self.cumulative_valid {
            return sums.last().copied().unwrap_or_default();
        }
        let mut total = 0.;
        for ((channel, propensity), sum) in channels.iter().zip(&mut self.propensities).zip(sums) {
            let value = propensity.cached.get_or_insert_with(|| {
                propensity
                    .factors
                    .iter()
                    .fold(channel.rate * scale, |value, &(i, prior)| {
                        value * ((state[i] - prior).max(0.) / scale)
                    })
            });
            total += *value;
            *sum = total;
        }
        self.cumulative_valid = true;
        total
    }
}

// Consume at most one jump per work unit. A future jump survives an observation.
pub fn ssa_until(
    rng: &mut Stream,
    pending: &mut Option<(f64, usize)>,
    hazards: &mut [f64],
    dependencies: &mut Dependencies,
    channels: &[Channel],
    x: &mut [f64],
    scale: f64,
    s: &RunSpec,
    events: &mut Vec<Jump>,
    time: f64,
    next: f64,
) -> Result<bool, String> {
    if pending.is_none() {
        let total = dependencies.cumulative(channels, x, scale, hazards);
        if total == 0. {
            return Ok(true);
        }
        if !total.is_finite() {
            return Err("Non-finite propensity".into());
        }
        let start = events.last().map_or(time, |e| time.max(e.time));
        let when = start - rng.uniform().ln() / total;
        if !when.is_finite() {
            return Ok(true);
        }
        if when <= start {
            return Err("Unresolvable event time".into());
        }
        let target = rng.uniform() * total;
        *pending = Some((
            when,
            hazards
                .partition_point(|&v| v <= target)
                .min(channels.len() - 1),
        ))
    }
    let (when, index) = pending.unwrap();
    if when > next {
        return Ok(true);
    }
    if events.len() >= 100000 {
        return Err("Event budget exhausted (100000)".into());
    }
    let ch = &channels[index];
    for &i in &ch.left {
        if !s.model.species[i].fixed {
            x[i] -= 1.;
            dependencies.invalidate(i);
        }
    }
    for &i in &ch.right {
        if !s.model.species[i].fixed {
            x[i] += 1.;
            dependencies.invalidate(i);
        }
    }
    events.push(Jump {
        time: when,
        channel: index,
    });
    *pending = None;
    Ok(false)
}
