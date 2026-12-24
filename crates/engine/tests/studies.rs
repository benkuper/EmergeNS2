use engine::{Run, simulate};
use model::RunSpec;
fn recipe(method: &str) -> RunSpec {
    let mut s: RunSpec =
        serde_json::from_str(include_str!("../../../fixtures/decay.json")).unwrap();
    s.method = method.into();
    s.model.volume = 10. / 6.02214076e17;
    s.duration = 1.;
    s.step = 0.01;
    s.every = 10;
    s
}
#[test]
fn pending_restart_and_no_events() {
    let mut s = recipe("ssa");
    let mut r = Run::new(s.clone(), "test").unwrap();
    r.advance(1).unwrap();
    let mut resumed = Run::restore(&r.checkpoint()).unwrap();
    resumed.advance(500).unwrap();
    let direct = simulate(s.clone(), "test").unwrap();
    assert_eq!(
        serde_json::to_string(&resumed.out).unwrap(),
        serde_json::to_string(&direct).unwrap()
    );
    s.model.species[0].initial = 0.;
    assert!(simulate(s, "test").unwrap().events.is_empty())
}
#[test]
fn ensembles() {
    for method in ["ssa", "noise"] {
        let mut s = recipe(method);
        let mut data = vec![];
        for i in 0..2048 {
            s.seed = i.to_string();
            data.push(
                *simulate(s.clone(), "test").unwrap().values[0]
                    .last()
                    .unwrap(),
            )
        }
        let mean = data.iter().sum::<f64>() / 2048.;
        let variance = data.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / 2047.;
        let (mu, var, band) = if method == "ssa" {
            let p = (-1f64).exp();
            (2. * p, 0.2 * p * (1. - p), 0.006)
        } else {
            let m = 2. * 0.99f64.powi(100);
            (m, m * m * 0.01f64.exp_m1(), 0.001)
        };
        assert!((mean - mu).abs() < 4. * (var / 2048.).sqrt());
        assert!((variance - var).abs() < band)
    }
}
#[test]
fn diffusion() {
    let mut s = recipe("euler");
    s.model.reactions.clear();
    let mut b = s.model.species[0].clone();
    b.id = "B".into();
    b.initial = 0.;
    s.model.species.push(b);
    s.model.exchanges = vec![model::Exchange {
        a: 0,
        b: 1,
        va: 1.,
        vb: 3.,
        k: 1.,
    }];
    let r = simulate(s.clone(), "test").unwrap();
    for (a, b) in r.values[0].iter().zip(&r.values[1]) {
        assert!((a + 3. * b - 2.).abs() < 1e-12)
    }
    assert!(r.values[1][1] > 0.);
    s.step = 2.;
    assert!(s.compile().is_err())
}
