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
// Consume at most one jump per work unit. A future jump survives an observation.
pub fn ssa_until(
    rng: &mut Stream,
    pending: &mut Option<(f64, usize)>,
    hazards: &mut [f64],
    channels: &[Channel],
    x: &mut [f64],
    scale: f64,
    s: &RunSpec,
    events: &mut Vec<Jump>,
    time: f64,
    next: f64,
) -> Result<bool, String> {
    if pending.is_none() {
        let mut total = 0.;
        for (ch, a) in channels.iter().zip(hazards.iter_mut()) {
            let mut v = ch.rate * scale;
            for (pos, &i) in ch.left.iter().enumerate() {
                let prior = ch.left[..pos].iter().filter(|&&id| id == i).count() as f64;
                v *= (x[i] - prior).max(0.) / scale
            }
            total += v;
            *a = total
        }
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
            x[i] -= 1.
        }
    }
    for &i in &ch.right {
        if !s.model.species[i].fixed {
            x[i] += 1.
        }
    }
    events.push(Jump {
        time: when,
        channel: index,
    });
    *pending = None;
    Ok(false)
}
