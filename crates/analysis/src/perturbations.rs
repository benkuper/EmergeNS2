use super::{M, STABILITY_TOLERANCE, V};
use model::RunSpec;
use nalgebra::linalg::Schur;

pub(super) fn responses(s: &RunSpec, basis: &M, jacobian: &M, leading: f64) -> Vec<&'static str> {
    let scale = jacobian.amax().max(f64::MIN_POSITIVE);
    let scaled = jacobian / scale;
    let projection = basis * basis.transpose();
    s.model
        .species
        .iter()
        .enumerate()
        .map(|(i, species)| {
            if species.fixed {
                return "fixed";
            }
            let mut initial = V::zeros(jacobian.nrows());
            initial[i] = 1.;
            if (projection.column(i) - &initial).amax() > 1e-10 {
                return "conserved";
            }
            if leading < -STABILITY_TOLERANCE {
                return "returns";
            }
            let rank = basis.ncols();
            let mut directions = vec![initial];
            // The Krylov subspace of this coordinate contains the modes it can excite,
            // including generalized eigenvectors. Work in species coordinates so exact
            // zero couplings are not lost in a basis change.
            for k in 0..rank - 1 {
                let mut next = &scaled * &directions[k];
                for _ in 0..2 {
                    for direction in &directions {
                        next -= direction * direction.dot(&next);
                    }
                }
                let norm = next.norm();
                if norm <= 1e-12 {
                    break;
                }
                directions.push(next / norm);
            }
            let growth = if directions.len() == rank {
                leading
            } else {
                let q = M::from_columns(&directions);
                let reachable = q.transpose() * &scaled * q;
                let Some(schur) = Schur::try_new(reachable, 1e-12, 5000) else {
                    return "unknown";
                };
                let spectrum = schur.complex_eigenvalues();
                if !spectrum.iter().all(|value| value.is_finite()) {
                    return "unknown";
                }
                spectrum
                    .iter()
                    .map(|value| value.re)
                    .fold(f64::NEG_INFINITY, f64::max)
                    * scale
            };
            if growth > STABILITY_TOLERANCE {
                "leaves"
            } else if growth < -STABILITY_TOLERANCE {
                "returns"
            } else {
                "marginal"
            }
        })
        .collect()
}
