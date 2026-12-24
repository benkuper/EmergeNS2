use model::{Channel, RunSpec};
use serde_json::{Value, json};
pub fn escape(s: &RunSpec, p: &Value) -> Result<Value, String> {
    let n = p["trials"].as_u64().unwrap_or(10);
    let level = p["level"].as_f64().ok_or("Missing lower boundary")?;
    if n == 0 || n > 128 || n as f64 * s.duration / s.step > 2000000. || level < 0. {
        return Err("Invalid boundary or trial budget".into());
    }
    let mut trials = vec![];
    let mut censored = 0;
    for i in 0..n {
        let mut spec = s.clone();
        spec.seed = (s.seed.parse::<u64>().unwrap() + i).to_string();
        let r = engine::simulate(spec, "analysis")?;
        let time = r.values[0].iter().position(|&x| x <= level).map(|j| r.t[j]);
        if time.is_none() {
            censored += 1
        }
        trials.push(json!({"index":i,"seed":r.spec.seed,"time":time}))
    }
    Ok(
        json!({"rule":"first recorded first-species value at or below boundary","censored":censored,"trials":trials}),
    )
}
pub fn path(s: &RunSpec, channels: &[Channel], p: &Value) -> Result<Value, String> {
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
    if b < 0. || a == b || f(a).abs() > 1e-7 || f(b).abs() > 1e-7 || df(a) >= 0. || df(b) <= 0. {
        return Err("Require a stable initial root and distinct unstable endpoint".into());
    }
    let n = 32usize;
    let dt = s.duration / n as f64;
    let mut x: Vec<_> = (0..=n).map(|i| a + (b - a) * i as f64 / n as f64).collect();
    let action = |x: &[f64]| {
        x.windows(2)
            .map(|v| 0.5 * dt * ((v[1] - v[0]) / dt - f(v[0])).powi(2))
            .sum::<f64>()
    };
    let mut history = vec![action(&x)];
    let mut residual = f64::INFINITY;
    for _ in 0..4000 {
        let mut g = vec![0.; n + 1];
        for i in 0..n {
            let v = (x[i + 1] - x[i]) / dt - f(x[i]);
            g[i] -= v * (1. + dt * df(x[i]));
            g[i + 1] += v
        }
        g[0] = 0.;
        g[n] = 0.;
        residual = g.iter().map(|v| v * v).sum::<f64>().sqrt();
        if residual < 1e-6 {
            break;
        }
        let mut accepted = false;
        for j in 0..24 {
            let y: Vec<_> = x
                .iter()
                .zip(&g)
                .map(|(v, d)| v - 0.5f64.powi(j) * d)
                .collect();
            if y.iter().all(|v| *v >= 0.) && action(&y) < *history.last().unwrap() {
                history.push(action(&y));
                x = y;
                accepted = true;
                break;
            }
        }
        if !accepted {
            break;
        }
    }
    if !residual.is_finite() || !history[0].is_finite() {
        return Err("Divergent action".into());
    }
    Ok(
        json!({"method":"fixed-time additive action","intervals":n,"path":x,"history":history,"residual":residual,"converged":residual<1e-6,"independentReview":false}),
    )
}
