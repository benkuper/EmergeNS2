use model::{Reaction, RunSpec};
use serde_json::{Value, json};

fn ring() -> RunSpec {
    serde_json::from_str(include_str!("../../../fixtures/conserved-ring.json")).unwrap()
}

fn steady(spec: &RunSpec) -> Value {
    analysis::analyze(spec, &json!({"kind":"steady"})).unwrap()["evidence"].clone()
}

#[test]
fn right_modes_respect_conservation_and_complex_spectrum() {
    let report = steady(&ring());
    assert_eq!(report["rank"], 2);
    let root = &report["roots"][0];
    assert_eq!(root["stability"], "stable");
    let modes = root["eigenmodes"].as_array().unwrap();
    assert_eq!(modes.len(), 2);
    let mut imaginary = Vec::new();
    for mode in modes {
        let lambda = |part| mode["eigenvalue"][part].as_f64().unwrap();
        assert!((lambda(0_usize) + 1.5).abs() < 1e-10);
        assert!((lambda(1_usize).abs() - 3f64.sqrt() / 2.).abs() < 1e-10);
        imaginary.push(lambda(1_usize));
        let coord = |part: &str, index: usize| mode[part][index].as_f64().unwrap();
        let re: Vec<_> = (0..4).map(|i| coord("real", i)).collect();
        let im: Vec<_> = (0..4).map(|i| coord("imaginary", i)).collect();
        for v in [&re, &im] {
            assert_eq!(v[3], 0.);
            assert!(v.iter().sum::<f64>().abs() < 1e-10);
        }
        let norm: f64 = re.iter().chain(&im).map(|x| x * x).sum();
        assert!((norm - 1.).abs() < 1e-10);
        // dA/dt = C-A, dB/dt = A-B, dC/dt = B-C.
        for (i, p) in [2, 0, 1].into_iter().enumerate() {
            assert!(
                (re[p] - re[i] - (lambda(0_usize) * re[i] - lambda(1_usize) * im[i])).abs() < 1e-9
            );
            assert!(
                (im[p] - im[i] - (lambda(0_usize) * im[i] + lambda(1_usize) * re[i])).abs() < 1e-9
            );
        }
        assert!(mode["residual"].as_f64().unwrap() < 1e-9);
    }
    assert!(imaginary[0] * imaginary[1] < 0.);
}

#[test]
fn repeated_root_modes_are_independent_when_available() {
    let mut spec = ring();
    spec.model.species.truncate(2);
    spec.model.reactions.clear();
    for species in &mut spec.model.species {
        species.initial = 0.;
        species.sink = 1.;
    }
    let report = steady(&spec);
    let root = &report["roots"][0];
    let modes = root["eigenmodes"].as_array().unwrap();
    assert_eq!(modes.len(), 2);
    let dot = (0..2)
        .map(|i| modes[0]["real"][i].as_f64().unwrap() * modes[1]["real"][i].as_f64().unwrap())
        .sum::<f64>();
    assert!(dot.abs() < 1e-10);

    spec.model.reactions.push(Reaction {
        id: "coupling".into(),
        left: vec!["A".into()],
        right: vec!["A".into(), "B".into()],
        rate: 1.,
        reverse: 0.,
    });
    let defective = steady(&spec);
    let root = &defective["roots"][0];
    assert_eq!(root["spectrum"], json!([[-1., 0.], [-1., 0.]]));
    assert_eq!(root["stability"], "stable");
    let modes = root["eigenmodes"].as_array().unwrap();
    assert_eq!(modes.iter().filter(|v| !v.is_null()).count(), 1);
    let mode = modes.iter().find(|v| !v.is_null()).unwrap();
    assert!(mode["real"][0].as_f64().unwrap().abs() < 1e-9);
    assert!((mode["real"][1].as_f64().unwrap().abs() - 1.).abs() < 1e-9);
}
