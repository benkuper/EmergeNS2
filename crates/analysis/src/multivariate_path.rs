use crate::steady::{Jacobian, basis};
use model::{Channel, RunSpec};
use nalgebra::{DMatrix, DVector, linalg::Schur};
use serde_json::{Value, json};

type Vector = DVector<f64>;
const ROOT_TOLERANCE: f64 = 1e-7;
const GRADIENT_TOLERANCE: f64 = 1e-6;

fn spectrum(matrix: DMatrix<f64>) -> Result<Vec<[f64; 2]>, String> {
    if !matrix.iter().all(|value| value.is_finite()) {
        return Err("Endpoint Jacobian overflow".into());
    }
    let schur = Schur::try_new(matrix, 1e-12, 5000).ok_or("Endpoint spectrum did not converge")?;
    let spectrum: Vec<_> = schur
        .complex_eigenvalues()
        .iter()
        .map(|z| [z.re, z.im])
        .collect();
    if spectrum.iter().flatten().all(|value| value.is_finite()) {
        Ok(spectrum)
    } else {
        Err("Endpoint spectrum is non-finite".into())
    }
}

pub(super) fn path(
    spec: &RunSpec,
    channels: &[Channel],
    endpoint: &[Value],
    intervals: usize,
    bend: f64,
) -> Result<Value, String> {
    let model = &spec.model;
    if spec.method != "euler"
        || model
            .species
            .iter()
            .filter(|species| !species.fixed)
            .count()
            > 8
        || endpoint.len() != model.species.len()
    {
        return Err("Vector paths require Euler, up to eight dynamic species and one endpoint value per species".into());
    }
    let start = Vector::from_iterator(model.species.len(), model.species.iter().map(|s| s.initial));
    let end = Vector::from_vec(
        endpoint
            .iter()
            .map(|v| {
                v.as_f64()
                    .filter(|x| x.is_finite() && *x >= 0.)
                    .ok_or("Endpoint concentrations must be finite and nonnegative")
            })
            .collect::<Result<Vec<_>, _>>()?,
    );
    if model
        .species
        .iter()
        .enumerate()
        .any(|(i, s)| s.fixed && end[i] != start[i])
    {
        return Err("Endpoint changes a fixed concentration".into());
    }
    let basis = basis(spec, channels);
    let rank = basis.ncols();
    if rank == 0 || (&end - &start).amax() <= 1e-9 {
        return Err("Require a nonzero dynamic subspace and distinct endpoints".into());
    }
    let transpose = basis.transpose();
    let delta = &end - &start;
    let end_coords = &transpose * &delta;
    let compatibility_error = (&basis * &end_coords - &delta).amax();
    if compatibility_error > 1e-10 {
        return Err("Endpoint is outside the initial compatibility class".into());
    }
    let drift = |x: &Vector| {
        let mut d = Vector::zeros(x.len());
        engine::derivative(spec, channels, x.as_slice(), d.as_mut_slice());
        d
    };
    let jacobian = Jacobian::new(spec, channels);
    let projected_jacobian = |x: &Vector| &transpose * jacobian.at(x) * &basis;
    let start_drift = drift(&start);
    let end_drift = drift(&end);
    for derivative in [&start_drift, &end_drift] {
        if derivative.iter().any(|v| !v.is_finite()) || derivative.amax() > ROOT_TOLERANCE {
            return Err("Require two steady endpoints".into());
        }
    }
    let start_spectrum = spectrum(projected_jacobian(&start))?;
    let end_spectrum = spectrum(projected_jacobian(&end))?;
    if start_spectrum.iter().any(|z| z[0] >= -ROOT_TOLERANCE)
        || end_spectrum.iter().any(|z| z[0].abs() <= ROOT_TOLERANCE)
        || end_spectrum
            .iter()
            .filter(|z| z[0] > ROOT_TOLERANCE)
            .count()
            != 1
    {
        return Err(
            "Require a stable initial root and exactly one unstable endpoint direction".into(),
        );
    }

    // Interior nodes are stored in the dynamic subspace. The endpoints
    // retain the exact values supplied by the user.
    let dt = spec.duration / intervals as f64;
    let m = intervals + 1;
    let full_path = |coords: &[Vector]| {
        let mut points = Vec::with_capacity(m);
        points.push(start.clone());
        points.extend(coords[1..intervals].iter().map(|z| &start + &basis * z));
        points.push(end.clone());
        points
    };
    let defects = |points: &[Vector]| {
        points
            .windows(2)
            .map(|pair| (&pair[1] - &pair[0]) / dt - drift(&pair[0]))
            .collect::<Vec<_>>()
    };
    let action =
        |residuals: &[Vector]| 0.5 * dt * residuals.iter().map(Vector::norm_squared).sum::<f64>();
    let mut coords: Vec<_> = (0..m)
        .map(|i| {
            let t = i as f64 / intervals as f64;
            &end_coords * (t + bend * (std::f64::consts::PI * t).sin())
        })
        .collect();
    let mut points = full_path(&coords);
    let valid_path = |points: &[Vector]| {
        points
            .iter()
            .all(|p| p.iter().all(|x| x.is_finite() && *x >= 0.))
    };
    if !valid_path(&points) {
        return Err("Initial path violates nonnegative concentrations".into());
    }
    let mut residuals = defects(&points);
    let mut history = vec![action(&residuals)];
    let (norm, termination) = loop {
        // Differentiate the full-space action with respect to the
        // projected interior coordinates without differentiating endpoints.
        let mut gradient = vec![Vector::zeros(rank); m];
        for i in 1..intervals {
            let full = &residuals[i - 1]
                - &residuals[i]
                - dt * jacobian.at(&points[i]).transpose() * &residuals[i];
            gradient[i] = &transpose * full;
        }
        let norm = gradient
            .iter()
            .map(Vector::norm_squared)
            .sum::<f64>()
            .sqrt();
        if !norm.is_finite() || !history[0].is_finite() {
            return Err("Non-finite action or gradient".into());
        }
        if norm < GRADIENT_TOLERANCE {
            break (norm, "converged");
        }
        if history.len() > 1000 {
            break (norm, "iterationLimit");
        }
        for j in 0..rank {
            let mut column: Vec<_> = gradient.iter().map(|g| g[j]).collect();
            super::precondition(&mut column, dt);
            for (g, value) in gradient.iter_mut().zip(column) {
                g[j] = value;
            }
        }
        let next = (0..24).find_map(|attempt| {
            let step = 0.5f64.powi(attempt);
            let candidate: Vec<_> = coords
                .iter()
                .zip(&gradient)
                .map(|(z, g)| z - step * g)
                .collect();
            let next_points = full_path(&candidate);
            if !valid_path(&next_points) {
                return None;
            }
            let next_residuals = defects(&next_points);
            let value = action(&next_residuals);
            (value.is_finite() && value < *history.last().unwrap()).then_some((
                candidate,
                next_points,
                next_residuals,
                value,
            ))
        });
        let Some((candidate, next_points, next_residuals, value)) = next else {
            break (norm, "lineSearchStalled");
        };
        coords = candidate;
        points = next_points;
        residuals = next_residuals;
        history.push(value);
    };
    Ok(json!({
        "method":"fixed-time additive action", "intervals":intervals, "bend":bend,
        "variables":model.species.iter().map(|s| &s.id).collect::<Vec<_>>(),
        "rank":rank, "path":points.iter().map(|x| x.as_slice()).collect::<Vec<_>>(),
        "compatibilityError":compatibility_error,
        "startSpectrum":start_spectrum,"endpointSpectrum":end_spectrum,
        "startResidual":start_drift.amax(),"endpointResidual":end_drift.amax(),
        "history":history,"residual":norm,"termination":termination,
        "converged":termination=="converged","independentReview":false
    }))
}
