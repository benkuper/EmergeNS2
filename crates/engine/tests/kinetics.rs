use engine::simulate;
use model::RunSpec;
fn decay() -> RunSpec {
    serde_json::from_str(include_str!("../../../fixtures/decay.json")).unwrap()
}
#[test]
fn source_sink_and_fixed() {
    let mut s = decay();
    s.model.reactions.clear();
    s.model.species[0].source = 4.;
    s.model.species[0].sink = 2.;
    assert_eq!(
        simulate(s.clone(), "test").unwrap().values[0].last(),
        Some(&2.)
    );
    s.model.species[0].fixed = true;
    s.model.species[0].sink = 0.;
    assert_eq!(simulate(s, "test").unwrap().values[0].last(), Some(&2.))
}
#[test]
fn repeated_and_pulse() {
    let mut s = decay();
    s.model.reactions[0].left.push("A".into());
    s.every = 1;
    s.model.pulses.push(model::Pulse {
        speciesId: "A".into(),
        step: 1,
        amount: 1.,
    });
    assert_eq!(simulate(s, "test").unwrap().values[0][1], 2.992)
}
#[test]
fn reversible() {
    let mut s = decay();
    let mut b = s.model.species[0].clone();
    b.id = "B".into();
    b.initial = 0.;
    s.model.species.push(b);
    s.model.reactions[0].right.push("B".into());
    s.model.reactions[0].reverse = 1.;
    s.duration = 12.;
    let r = simulate(s, "test").unwrap();
    for (a, b) in r.values[0].iter().zip(&r.values[1]) {
        assert!((a + b - 2.).abs() < 1e-12)
    }
    assert!((r.values[0].last().unwrap() - 1.).abs() < 1e-9)
}
