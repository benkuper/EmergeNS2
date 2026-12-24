#[path = "multivariate_path.rs"]
mod multivariate_path;
use model::{Channel, RunSpec};
use serde_json::{Value, json};

fn count(p: &Value, name: &str, default: u64) -> Result<u64, String> {
    match p.get(name) {
        None => Ok(default),
        Some(v) => v
            .as_u64()
            .ok_or_else(|| format!("Expected an unsigned integer for {name}")),
    }
}

pub fn escape(
    s: &RunSpec,
    p: &Value,
    mut progress: impl FnMut(&Value) -> Result<(), String>,
) -> Result<Value, String> {
    let n = count(p, "trials", 10)?;
    let bins = count(p, "bins", 10)?;
    let first = count(p, "startIndex", 0)?;
    let level = p["level"].as_f64().ok_or("Missing boundary")?;
    let species = match p.get("speciesId") {
        None => 0,
        Some(id) => s
            .model
            .species
            .iter()
            .position(|a| id == &a.id)
            .ok_or("Unknown boundary species")?,
    };
    let below = match p.get("direction").and_then(Value::as_str) {
        None if p.get("direction").is_none() => true,
        Some("atMost") => true,
        Some("atLeast") => false,
        _ => return Err("Choose atMost or atLeast".into()),
    };
    if !(1..=128).contains(&n)
        || !(1..=128).contains(&bins)
        || first > u32::MAX as u64
        || n as f64 * (s.duration / s.step).ceil() > 2_000_000.
        || level < 0.
    {
        return Err("Invalid boundary or trial budget".into());
    }
    if s.equilibrium.is_some() {
        return Err("Disable equilibrium stopping to observe the full escape horizon".into());
    }
    let base = s.seed.parse::<u64>().map_err(|_| "Invalid seed")?;
    if (base + first + n - 1).to_string().len() > 19 {
        return Err("Trial seed exceeds the 19-digit limit".into());
    }
    let mut trials = Vec::with_capacity(n as usize);
    let mut censored = 0;
    let mut histogram = vec![0u64; bins as usize];
    for i in first..first + n {
        let mut spec = s.clone();
        spec.seed = (base + i).to_string();
        let r = engine::simulate(spec, "analysis")?;
        let time = r.values[species]
            .iter()
            .position(|&x| if below { x <= level } else { x >= level })
            .map(|j| r.t[j]);
        if let Some(t) = time {
            let bin = ((t / s.duration * bins as f64) as usize).min(histogram.len() - 1);
            histogram[bin] += 1;
        } else {
            censored += 1;
        }
        let trial = json!({"index":i,"seed":r.spec.seed,"time":time,"censored":time.is_none()});
        progress(
            &json!({"event":"trial","trial":trial,"completed":trials.len()+1,"total":n,
            "histogram":histogram,"censored":censored}),
        )?;
        trials.push(trial);
    }
    Ok(json!({
        "rule":"first recorded sample including time zero",
        "speciesId":s.model.species[species].id,
        "direction":if below {"atMost"} else {"atLeast"},
        "level":level, "horizon":s.duration, "binWidth":s.duration / bins as f64,
        "histogram":histogram,"censored":censored,"trials":trials
    }))
}

// Solve the fixed-endpoint negative second difference system for a descent
// direction. This keeps fine meshes from requiring vanishingly small steps.
fn precondition(g: &mut [f64], dt: f64) {
    let n = g.len() - 1;
    for i in 1..n {
        g[i] = dt * g[i] + g[i - 1] * (i - 1) as f64 / i as f64;
    }
    for i in (1..n).rev() {
        g[i] = (g[i] + g[i + 1]) * i as f64 / (i + 1) as f64;
    }
}

pub fn path(s: &RunSpec, channels: &[Channel], p: &Value) -> Result<Value, String> {
    let n = count(p, "intervals", 32)?;
    let bend = match p.get("bend") {
        None => 0.,
        Some(v) => v.as_f64().ok_or("Invalid bend")?,
    };
    if !matches!(n, 32 | 64 | 128) || bend.abs() > 0.3 {
        return Err("Choose 32, 64 or 128 intervals and a bend between -0.3 and 0.3".into());
    }
    let n = n as usize;
    if let Some(endpoint) = p["endpoint"].as_array() {
        return multivariate_path::path(s, channels, endpoint, n, bend);
    }
    if s.model.species.len() != 1 || s.model.species[0].fixed || s.method != "euler" {
        return Err("Path preview requires one autonomous Euler variable".into());
    }
    let a = s.model.species[0].initial;
    let b = p["endpoint"].as_f64().ok_or("Missing saddle")?;
    let f = |x: f64| {
        let mut d = [0.];
        engine::derivative(s, channels, &[x], &mut d);
        d[0]
    };
    let df = |x: f64| (f(x + 1e-6) - f(x - 1e-6)) / 2e-6;
    if b < 0.
        || a == b
        || ![f(a), f(b), df(a), df(b)].iter().all(|v| v.is_finite())
        || f(a).abs() > 1e-7
        || f(b).abs() > 1e-7
        || df(a) >= 0.
        || df(b) <= 0.
    {
        return Err("Require a stable initial root and distinct unstable endpoint".into());
    }
    let accelerated = n > 32 || bend != 0.;
    let dt = s.duration / n as f64;
    let mut x: Vec<_> = (0..=n)
        .map(|i| {
            let t = i as f64 / n as f64;
            a + (b - a) * (t + bend * (std::f64::consts::PI * t).sin())
        })
        .collect();
    x[n] = b;
    let action = |x: &[f64]| {
        x.windows(2)
            .map(|v| 0.5 * dt * ((v[1] - v[0]) / dt - f(v[0])).powi(2))
            .sum::<f64>()
    };
    let mut history = vec![action(&x)];
    let mut g = vec![0.; n + 1];
    let (residual, termination) = loop {
        g.fill(0.);
        for i in 0..n {
            let v = (x[i + 1] - x[i]) / dt - f(x[i]);
            g[i] -= v * (1. + dt * df(x[i]));
            g[i + 1] += v
        }
        g[0] = 0.;
        g[n] = 0.;
        let norm = g.iter().map(|v| v * v).sum::<f64>().sqrt();
        if !norm.is_finite() || !history[0].is_finite() {
            return Err("Divergent action".into());
        }
        if norm < 1e-6 {
            break (norm, "converged");
        }
        if history.len() > 4000 {
            break (norm, "iterationLimit");
        }
        if accelerated {
            precondition(&mut g, dt);
        }
        let mut accepted = false;
        for j in 0..24 {
            let y: Vec<_> = x
                .iter()
                .zip(&g)
                .map(|(v, d)| v - 0.5f64.powi(j) * d)
                .collect();
            if y.iter().all(|v| *v >= 0. && v.is_finite()) {
                let next = action(&y);
                if next < *history.last().unwrap() {
                    history.push(next);
                    x = y;
                    accepted = true;
                    break;
                }
            }
        }
        if !accepted {
            break (norm, "lineSearchStalled");
        }
    };
    Ok(
        json!({"method":"fixed-time additive action","intervals":n,"bend":bend,
        "preconditioned":accelerated,"path":x,"history":history,"residual":residual,
        "termination":termination,"converged":residual<1e-6,"independentReview":false}),
    )
}
