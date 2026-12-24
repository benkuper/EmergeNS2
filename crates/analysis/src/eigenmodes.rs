use nalgebra::{Complex, DMatrix, DVector, linalg::SVD};
use serde_json::{Value, json};

type RealMatrix = DMatrix<f64>;
type C = Complex<f64>;

/// Return one residual-checked right eigenvector per available mode.
/// A repeated eigenvalue can have fewer eigenvectors than its multiplicity.
pub(super) fn modes(
    full: &RealMatrix,
    basis: &RealMatrix,
    projected: &RealMatrix,
    spectrum: &DVector<C>,
) -> Vec<Value> {
    let n = projected.ncols();
    let mut result = vec![Value::Null; n];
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
        let indices: Vec<_> = (index..n).filter(|&j| spectrum[j] == eigenvalue).collect();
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
            result[slot] = json!({
                "eigenvalue":[eigenvalue.re,eigenvalue.im],
                "real":vector.iter().map(|z|z.re).collect::<Vec<_>>(),
                "imaginary":vector.iter().map(|z|z.im).collect::<Vec<_>>(),
                "residual":residual,
                "scaledResidual":scaled_residual
            });
        }
    }
    result
}
