use model::{RunSpec, Species};
use serde_json::{Value, json};

fn fixture(file: &str) -> RunSpec {
    serde_json::from_str(if file == "conserved" {
        include_str!("../../../fixtures/conserved-path.json")
    } else {
        include_str!("../../../fixtures/path.json")
    })
    .unwrap()
}

fn run(spec: &RunSpec, endpoint: Value, bend: f64) -> Value {
    analysis::analyze(
        spec,
        &json!({"kind":"path","endpoint":endpoint,"intervals":64,"bend":bend}),
    )
    .unwrap()["evidence"]
        .clone()
}

#[test]
fn conserved_path_respects_the_original_equations() {
    let spec = fixture("conserved");
    let result = run(&spec, json!([0.25, 0.75]), 0.2);
    assert_eq!(result["rank"], 1);
    assert_eq!(result["converged"], true);
    let path = result["path"].as_array().unwrap();
    assert_eq!(path[0], json!([0., 1.]));
    assert_eq!(path[64], json!([0.25, 0.75]));
    for point in path {
        let a = point[0].as_f64().unwrap();
        let b = point[1].as_f64().unwrap();
        assert!(a >= 0. && b >= 0. && (a + b - 1.).abs() < 1e-12);
    }
    let history = result["history"].as_array().unwrap();
    let h = 2. / 64.;
    // In this fixture f_B = -f_A. Evaluate the full action from the scalar
    // equation for A and the known conservation law.
    let action = path
        .windows(2)
        .map(|p| {
            let a = p[0][0].as_f64().unwrap();
            let next = p[1][0].as_f64().unwrap();
            let f = (16. / 3.) * a * a * (1. - a) - a;
            h * ((next - a) / h - f).powi(2)
        })
        .sum::<f64>();
    assert!((history.last().unwrap().as_f64().unwrap() - action).abs() < 1e-12);
    assert!(history.windows(2).all(|w| w[1].as_f64() < w[0].as_f64()));
    assert!(result["endpointSpectrum"][0][0].as_f64().unwrap() > 0.);
    for endpoint in [
        json!([0.25, 0.74]),
        json!([0.75, 0.25]),
        json!([0.25, -0.75]),
        json!([0.25]),
    ] {
        let request = json!({"kind":"path","endpoint":endpoint});
        assert!(analysis::analyze(&spec, &request).is_err());
    }
}

#[test]
fn separable_saddle_agrees_with_scalar_reference() {
    let mut spec = fixture("scalar");
    let scalar = run(&spec, json!(1.), -0.2);
    spec.model.species.extend((1..=8).map(|i| Species {
        id: format!("B{i}"),
        name: format!("B{i}"),
        initial: 2.,
        fixed: false,
        source: 4.,
        sink: 2.,
    }));
    spec.model.species.push(Species {
        id: "F".into(),
        name: "F".into(),
        initial: 7.,
        fixed: true,
        source: 0.,
        sink: 0.,
    });
    let mut endpoint: Vec<_> = spec.model.species.iter().map(|s| s.initial).collect();
    endpoint[0] = 1.;
    let target = json!(endpoint);
    let vector = run(&spec, target.clone(), -0.2);
    assert_eq!(vector["rank"], 9);
    assert_eq!(vector["converged"], true);
    for (a, row) in scalar["path"]
        .as_array()
        .unwrap()
        .iter()
        .zip(vector["path"].as_array().unwrap())
    {
        assert!((a.as_f64().unwrap() - row[0].as_f64().unwrap()).abs() < 1e-5);
        assert_eq!(row.as_array().unwrap()[1..], target.as_array().unwrap()[1..]);
    }
    *endpoint.last_mut().unwrap() = 6.;
    assert!(analysis::analyze(&spec, &json!({"kind":"path","endpoint":endpoint})).is_err());
}

#[test]
fn analytical_spectrum_handles_large_values_and_repeated_species() {
    let mut spec = fixture("scalar");
    spec.model.reactions.clear();
    let a = &mut spec.model.species[0];
    a.initial = 1e14;
    a.source = 2e14;
    a.sink = 2.;
    let result = analysis::analyze(&spec, &json!({"kind":"steady"})).unwrap();
    let root = &result["evidence"]["roots"][0];
    // A perturbation of 1e-6 is rounded away at this concentration.
    assert_eq!(root["spectrum"][0][0], -2.);
    assert_eq!(root["stability"], "stable");
    spec = fixture("scalar");
    let result = analysis::analyze(&spec, &json!({"kind":"steady"})).unwrap();
    let root = &result["evidence"]["roots"][0];
    assert_eq!(root["point"][0], 0.);
    assert_eq!(root["spectrum"][0][0], -1.);
}
