#[path = "eigenmodes.rs"]
mod eigenmodes;
#[path = "jacobian.rs"]
mod jacobian;
#[path = "perturbations.rs"]
mod perturbations;
use engine::derivative;
pub(super) use jacobian::Jacobian;
use model::{Channel, RunSpec};
use nalgebra::{DMatrix as Matrix, DVector as Vector};
use serde_json::{Value, json};
type V = Vector<f64>;
type M = Matrix<f64>;
const RESIDUAL_TOLERANCE: f64 = 1e-9;
const BOUNDARY_TOLERANCE: f64 = 1e-12;
const STABILITY_TOLERANCE: f64 = 1e-7;
const MAX_SADDLES: usize = 4;

#[derive(Clone)]
struct Saddle {
    point: V,
    direction: V,
}

pub(super) fn basis(s: &RunSpec, channels: &[Channel]) -> M {
    let m = &s.model;
    let n = m.species.len();
    let mut cols: Vec<V> = vec![];
    let mut add = |mut v: V| {
        for (i, a) in m.species.iter().enumerate() {
            if a.fixed {
                v[i] = 0.
            }
        }
        for _ in 0..2 {
            for q in &cols {
                v -= q * q.dot(&v)
            }
        }
        if v.norm() > 1e-10 {
            cols.push(v.normalize())
        }
    };
    for ch in channels.iter().filter(|ch| {
        ch.rate > 0.
            && ch.left.iter().all(|&index| {
                let species = &m.species[index];
                !species.fixed || species.initial > 0.
            })
    }) {
        let mut v = V::zeros(n);
        for &i in &ch.left {
            v[i] -= 1.
        }
        for &i in &ch.right {
            v[i] += 1.
        }
        add(v)
    }
    for (i, a) in m.species.iter().enumerate() {
        if a.source > 0. || a.sink > 0. {
            let mut v = V::zeros(n);
            v[i] = 1.;
            add(v)
        }
    }
    if cols.is_empty() {
        M::zeros(n, 0)
    } else {
        M::from_columns(&cols)
    }
}

fn newton(mut x: V, b: &M, drift: &impl Fn(&V) -> V, jac: &impl Fn(&V) -> M) -> Option<V> {
    for _ in 0..60 {
        let residual = drift(&x);
        if residual.iter().any(|a| !a.is_finite()) {
            return None;
        }
        let error = residual.amax();
        if error == 0. {
            return Some(x);
        }
        let j = jac(&x);
        if j.iter().any(|a| !a.is_finite()) {
            return None;
        }
        let delta = j.lu().solve(&(-b.transpose() * &residual))?;
        let direction = b * delta;
        if direction.iter().any(|a| !a.is_finite()) {
            return None;
        }
        // A small drift alone can occur far from equilibrium when rates are slow.
        if error < RESIDUAL_TOLERANCE
            && direction
                .iter()
                .zip(x.iter())
                .all(|(d, x)| d.abs() <= 1e-9 + 8. * f64::EPSILON * x.abs())
        {
            return Some(x);
        }
        let norm = (residual / error).norm_squared();
        x = (0..24).find_map(|k| {
            let trial = &x + &direction * 0.5f64.powi(k);
            if trial.min() < -BOUNDARY_TOLERANCE || trial.iter().any(|a| !a.is_finite()) {
                return None;
            }
            let residual = drift(&trial);
            (residual.iter().all(|a| a.is_finite()) && (residual / error).norm_squared() < norm)
                .then_some(trial)
        })?;
    }
    None
}

fn feasible_step(x: &V, direction: &V) -> f64 {
    x.iter()
        .zip(direction.iter())
        .filter(|&(_, d)| *d < 0.)
        .map(|(x, d)| x.max(0.) / -d)
        .fold(1., f64::min)
}

fn implicit_step(x: &V, dt: f64, b: &M, residual: &V, jacobian: &M) -> Option<V> {
    // Scale (I / dt - J) delta = f to avoid overflow for very small or large steps.
    let scale = dt.min(1.);
    let mut system = jacobian * -scale;
    for i in 0..system.nrows() {
        system[(i, i)] += scale / dt;
    }
    if system.iter().any(|value| !value.is_finite()) {
        return None;
    }
    let delta = system.lu().solve(&(b.transpose() * (residual * scale)))?;
    let trial = x + b * delta;
    (trial.min() >= -BOUNDARY_TOLERANCE && trial.iter().all(|value| value.is_finite()))
        .then_some(trial)
}

/// Follow the drift with adaptive, linearly implicit Euler steps to seed Newton.
/// Fast decay modes do not impose an explicit Euler step limit.
fn relax(mut x: V, b: &M, drift: &impl Fn(&V) -> V, jac: &impl Fn(&V) -> M, budget: usize) -> V {
    let first_drift = drift(&x);
    let mut dt = (x.amax().max(1.) / first_drift.amax()).min(f64::MAX);
    for _ in 0..budget {
        let residual = drift(&x);
        if residual.iter().any(|a| !a.is_finite()) || residual.amax() == 0. || dt * 0.5 == 0. {
            break;
        }
        let j = jac(&x);
        let try_step = || {
            let coarse = implicit_step(&x, dt, b, &residual, &j)?;
            let half = dt * 0.5;
            let mid = implicit_step(&x, half, b, &residual, &j)?;
            let fine = implicit_step(&mid, half, b, &drift(&mid), &jac(&mid))?;
            Some((coarse, fine))
        };
        let Some((coarse, fine)) = try_step() else {
            dt *= 0.5;
            continue;
        };
        let error = coarse
            .iter()
            .zip(fine.iter())
            .zip(x.iter())
            .map(|((&coarse, &fine), &before)| {
                (fine - coarse).abs() / (1e-8 + 0.02 * fine.abs().max(before.abs()))
            })
            .fold(0., f64::max);
        if error <= 1. {
            x = fine;
        }
        dt = (dt * (0.9 / error.sqrt()).clamp(0.25, 2.)).min(f64::MAX);
    }
    x
}

pub fn search(s: &RunSpec, channels: &[Channel]) -> Result<Value, String> {
    let b = basis(s, channels);
    let rank = b.ncols();
    if rank == 0 {
        return Err("No dynamic subspace".into());
    }
    let base = V::from_vec(s.model.species.iter().map(|x| x.initial).collect());
    let drift = |x: &V| {
        let mut v = V::zeros(x.len());
        derivative(s, channels, x.as_slice(), v.as_mut_slice());
        v
    };
    let jacobian = Jacobian::new(s, channels);
    let jac = |x: &V| b.transpose() * jacobian.at(x) * &b;
    let mut roots: Vec<V> = vec![];
    let mut evidence = vec![];
    let mut starts = 0;
    let mut try_start = |x: V, saddles: &mut Vec<Saddle>| {
        if x.min() < -BOUNDARY_TOLERANCE || x.iter().any(|a| !a.is_finite()) {
            return false;
        }
        starts += 1;
        let Some(x) = newton(x, &b, &drift, &jac) else {
            return false;
        };
        let clean = x.map(|a| a.max(0.));
        if roots.iter().any(|v| (&clean - v).amax() < 1e-6) {
            return false;
        }
        let residual = drift(&clean);
        let error = residual.amax();
        if residual.iter().any(|a| !a.is_finite()) || error >= RESIDUAL_TOLERANCE {
            return false;
        }
        let full = jacobian.at(&clean);
        let j = b.transpose() * &full * &b;
        if j.iter().any(|a| !a.is_finite()) {
            return false;
        }
        let Some(schur) = nalgebra::linalg::Schur::try_new(j.clone(), 1e-12, 5000) else {
            return false;
        };
        let spectrum = schur.complex_eigenvalues();
        if !spectrum.iter().all(|value| value.is_finite()) {
            return false;
        }
        let alpha = spectrum
            .iter()
            .map(|z| z.re)
            .fold(f64::NEG_INFINITY, f64::max);
        let class = if alpha > STABILITY_TOLERANCE {
            "unstable"
        } else if alpha < -STABILITY_TOLERANCE {
            "stable"
        } else {
            "marginal"
        };
        let subspaces = &b * schur.unpack().0;
        let modes = eigenmodes::modes(&full, &b, &j, &spectrum);
        let mut growing = spectrum
            .iter()
            .enumerate()
            .filter(|&(_, value)| value.re > STABILITY_TOLERANCE);
        if saddles.len() < MAX_SADDLES
            && let Some((index, eigenvalue)) = growing.next()
            && eigenvalue.im == 0.
            && growing.next().is_none()
            && let Some(mode) = &modes[index]
        {
            saddles.push(Saddle {
                point: clean.clone(),
                direction: V::from_vec(mode.real.clone()),
            });
        }
        evidence.push(json!({
            "point": clean.as_slice(),
            "residual": error,
            "stability": class,
            "spectrum": spectrum.iter().map(|z| [z.re,z.im]).collect::<Vec<_>>(),
            "speciesResponses": perturbations::responses(s, &b, &full, alpha),
            "schurBasis": subspaces.column_iter().map(|c| c.as_slice().to_vec()).collect::<Vec<_>>(),
            "eigenmodes": modes.iter().map(|mode| mode.as_ref().map(eigenmodes::Mode::evidence)).collect::<Vec<_>>(),
        }));
        roots.push(clean);
        class == "stable"
    };

    let project = |x: &V| &base + &b * (b.transpose() * (x - &base));
    let standard_starts = [0., 0.1, 0.5, 2., 5., 10., 100.]
        .into_iter()
        .map(|scale| project(&V::from_element(base.len(), scale)));
    let mut guesses = vec![base.clone()];
    for x in standard_starts {
        if x.min() >= -BOUNDARY_TOLERANCE
            && x.iter().all(|a| a.is_finite())
            && !guesses.contains(&x)
        {
            guesses.push(x);
        }
    }
    let mut found_stable = false;
    let mut saddles = Vec::new();
    for x in &guesses {
        found_stable |= try_start(x.clone(), &mut saddles);
    }
    if !found_stable {
        found_stable = guesses.into_iter().any(|x| {
            let relaxed = relax(x.map(|value| value.max(0.)), &b, &drift, &jac, 256);
            relaxed != x && try_start(project(&relaxed), &mut saddles)
        });
    }
    if !found_stable {
        let budget = (1024 / rank).min(256);
        for axis in b.column_iter() {
            // Perturb in both directions so symmetric starts can reach distinct basins.
            let scale = base
                .iter()
                .zip(axis.iter())
                .filter(|&(_, component)| *component != 0.)
                .map(|(&value, _)| value)
                .fold(1., f64::max);
            for sign in [-1., 1.] {
                let direction = axis * (sign * scale);
                let x = &base + &direction * feasible_step(&base, &direction);
                if x != base {
                    let relaxed = relax(x, &b, &drift, &jac, budget);
                    found_stable |= try_start(project(&relaxed), &mut saddles);
                }
            }
            if found_stable {
                break;
            }
        }
    }
    // A saddle with one growing direction can border two distinct attractors.
    // Explore both sides even when the initial guesses already found a stable root.
    for index in 0..MAX_SADDLES {
        let Some(Saddle { point, direction }) = saddles.get(index).cloned() else {
            break;
        };
        let scale = point.amax().max(1.);
        for sign in [-1., 1.] {
            let offset = &direction * (sign * scale);
            let x = &point + &offset * (0.25 * feasible_step(&point, &offset));
            if x != point {
                let relaxed = relax(x, &b, &drift, &jac, 256);
                try_start(project(&relaxed), &mut saddles);
            }
        }
    }
    Ok(
        json!({"algorithm":"projected damped Newton","jacobian":"analytical mass action","rank":rank,"starts":starts,"complete":false,"roots":evidence,"status":if evidence.is_empty(){"noWitnessWithinBudget"}else{"witnessFound"}}),
    )
}
