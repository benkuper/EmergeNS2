use nalgebra::{Complex, DMatrix, DVector, linalg::SVD};
use serde_json::{Value, json};

type RealMatrix = DMatrix<f64>;
type C = Complex<f64>;

pub(super) struct Mode {
    eigenvalue: C,
    pub real: Vec<f64>,
    imaginary: Vec<f64>,
    residual: f64,
    scaled_residual: f64,
}

impl Mode {
    pub(super) fn evidence(&self) -> Value {
        json!({
            "eigenvalue": [self.eigenvalue.re, self.eigenvalue.im],
            "real": self.real,
            "imaginary": self.imaginary,
            "residual": self.residual,
            "scaledResidual": self.scaled_residual
        })
    }
}

/// Return one residual-checked right eigenvector per available mode.
/// A repeated eigenvalue can have fewer eigenvectors than its multiplicity.
pub(super) fn modes(
    full: &RealMatrix,
    basis: &RealMatrix,
    projected: &RealMatrix,
    spectrum: &DVector<C>,
) -> Vec<Option<Mode>> {
    let n = projected.ncols();
    let mut result: Vec<_> = (0..n).map(|_| None).collect();
    if !full.iter().all(|v| v.is_finite()) || !spectrum.iter().all(|v| v.is_finite()) {
        return result;
    }
    let scale = projected.amax().max(f64::MIN_POSITIVE);
    let scale_full = full.amax().max(scale);
    let scaled = projected.map(|v| C::new(v / scale, 0.));
    let full_scaled = full.map(|v| C::new(v / scale_full, 0.));
    let transform = basis.map(|v| C::new(v, 0.));
    let mut assigned = vec![false; n];
    for (index, &eigenvalue) in spectrum.iter().enumerate() {
        if assigned[index] {
            continue;
        }
        // A numerically split repeated eigenvalue still needs independent directions.
        let indices: Vec<_> = (index..n)
            .filter(|&j| {
                let other = spectrum[j];
                !assigned[j]
                    && (other - eigenvalue).norm() <= 1e-10 * eigenvalue.norm().max(other.norm())
            })
            .collect();
        for &j in &indices {
            assigned[j] = true;
        }

        // Use the smallest singular directions of the shifted matrix.
        // Scaling before factorization keeps the checks in a usable range.
        let mut shifted = scaled.clone();
        let normalized = eigenvalue / scale;
        if !normalized.is_finite() {
            continue;
        }
        for j in 0..n {
            shifted[(j, j)] -= normalized;
        }
        let Some(svd) = SVD::try_new(shifted, false, true, 1e-12, 2000) else {
            continue;
        };
        let Some(right) = svd.v_t else { continue };
        for (offset, &slot) in indices.iter().enumerate() {
            let eigenvalue = spectrum[slot];
            let column = n - 1 - offset;
            // Do not turn a non-null singular direction into an eigenmode.
            if svd.singular_values[column] > 1e-8 || !svd.singular_values[column].is_finite() {
                break;
            }
            let mut vector = &transform * right.row(column).adjoint();
            let norm = vector.norm();
            if !norm.is_finite() || norm <= 0. {
                continue;
            }
            vector /= C::new(norm, 0.);
            // Fix a reproducible phase by making the largest component real.
            let Some(pivot) = vector
                .iter()
                .copied()
                .max_by(|a, b| a.norm_sqr().total_cmp(&b.norm_sqr()))
            else {
                continue;
            };
            vector *= pivot.conj() / pivot.norm();
            let scaled_residual =
                (&full_scaled * &vector - &vector * (eigenvalue / scale_full)).norm();
            let residual = scaled_residual * scale_full;
            if !residual.is_finite() || scaled_residual > 1e-8 {
                continue;
            }
            result[slot] = Some(Mode {
                eigenvalue,
                real: vector.iter().map(|z| z.re).collect(),
                imaginary: vector.iter().map(|z| z.im).collect(),
                residual,
                scaled_residual,
            });
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numerically_split_eigenvalues_use_independent_directions() {
        let full = RealMatrix::from_diagonal(&DVector::from_vec(vec![2., 2., -1.]));
        let basis = RealMatrix::identity(3, 3);
        let spectrum = DVector::from_vec(vec![
            C::new(2. + 2e-12, 0.),
            C::new(2. + 3e-12, 0.),
            C::new(-1., 0.),
        ]);
        let result = modes(&full, &basis, &full, &spectrum);
        let a = result[0].as_ref().unwrap();
        let b = result[1].as_ref().unwrap();
        let overlap: f64 = a.real.iter().zip(&b.real).map(|(x, y)| x * y).sum();
        assert!(overlap.abs() < 1e-10);
        assert!(a.residual < 1e-10 && b.residual < 1e-10);
    }
}
