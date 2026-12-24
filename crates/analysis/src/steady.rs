#[path = "eigenmodes.rs"]
mod eigenmodes;
#[path = "jacobian.rs"]
mod jacobian;
use engine::derivative;
pub(super) use jacobian::Jacobian;
use model::{Channel, RunSpec};
use nalgebra::{DMatrix as Matrix, DVector as Vector};
use serde_json::{Value, json};
type V = Vector<f64>;
type M = Matrix<f64>;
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
    for ch in channels.iter().filter(|ch| ch.rate > 0.) {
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
pub fn search(s: &RunSpec, channels: &[Channel]) -> Result<Value, String> {
    let b = basis(s, channels);
    let rank = b.ncols();
    if rank == 0 {
        return Err("No dynamic subspace".into());
    }
    let base = V::from_vec(s.model.species.iter().map(|x| x.initial).collect());
    let f = |x: &V| {
        let mut v = V::zeros(x.len());
        derivative(s, channels, x.as_slice(), v.as_mut_slice());
        v
    };
    let jacobian = Jacobian::new(s, channels);
    let jac = |x: &V| b.transpose() * jacobian.at(x) * &b;
    let mut roots: Vec<V> = vec![];
    let mut evidence = vec![];
    for scale in [1., 0., 0.1, 0.5, 2., 5., 10., 100.] {
        let target = if scale == 1. {
            base.clone()
        } else {
            V::from_element(base.len(), scale)
        };
        let mut x = &base + &b * (b.transpose() * (target - &base));
        if x.min() < -1e-12 {
            continue;
        }
        for _ in 0..60 {
            let residual = f(&x);
            if residual.iter().any(|a| !a.is_finite()) {
                break;
            }
            if residual.amax() < 1e-9 {
                if x.min() < -1e-12 || roots.iter().any(|v| (&x - v).amax() < 1e-6) {
                    break;
                }
                let clean = x.map(|a| a.max(0.));
                let error = f(&clean).amax();
                if error >= 1e-9 {
                    break;
                }
                let full = jacobian.at(&clean);
                let j = b.transpose() * &full * &b;
                if j.iter().any(|a| !a.is_finite()) {
                    break;
                }
                let Some(schur) = nalgebra::linalg::Schur::try_new(j.clone(), 1e-12, 5000) else {
                    break;
                };
                let spectrum = schur.complex_eigenvalues();
                if !spectrum.iter().all(|value| value.is_finite()) {
                    break;
                }
                let alpha = spectrum
                    .iter()
                    .map(|z| z.re)
                    .fold(f64::NEG_INFINITY, f64::max);
                let class = if alpha > 1e-7 {
                    "unstable"
                } else if alpha < -1e-7 {
                    "stable"
                } else {
                    "marginal"
                };
                let subspaces = &b * schur.unpack().0;
                let modes = eigenmodes::modes(&full, &b, &j, &spectrum);
                evidence.push(json!({
                    "point": clean.as_slice(),
                    "residual": error,
                    "stability": class,
                    "spectrum": spectrum.iter().map(|z| [z.re,z.im]).collect::<Vec<_>>(),
                    "schurBasis": subspaces.column_iter().map(|c| c.as_slice().to_vec()).collect::<Vec<_>>(),
                    "eigenmodes": modes,
                }));
                roots.push(clean);
                break;
            }
            let Some(delta) = jac(&x).lu().solve(&(-b.transpose() * &residual)) else {
                break;
            };
            let d = &b * delta;
            let mut accepted = false;
            for k in 0..24 {
                let trial = &x + &d * 0.5f64.powi(k);
                if trial.min() >= -1e-12 && f(&trial).norm() < residual.norm() {
                    x = trial;
                    accepted = true;
                    break;
                }
            }
            if !accepted {
                break;
            }
        }
    }
    Ok(
        json!({"algorithm":"projected damped Newton","jacobian":"analytical mass action","rank":rank,"starts":8,"complete":false,"roots":evidence,"status":if evidence.is_empty(){"noWitnessWithinBudget"}else{"witnessFound"}}),
    )
}
