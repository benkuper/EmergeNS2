use engine::{Run, simulate};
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
fn euler_retries_a_negative_update_before_applying_the_feed() {
    let mut s = decay();
    let mut product = s.model.species[0].clone();
    product.id = "B".into();
    product.initial = 0.;
    s.model.species.push(product);
    s.model.reactions[0].right.push("B".into());
    s.model.reactions[0].rate = 125.;
    s.step = 0.01;
    s.duration = 0.015;
    s.every = 1;
    s.model.pulses.push(model::Pulse {
        speciesId: "A".into(),
        step: 1,
        amount: 1.,
    });

    let result = simulate(s, "test").unwrap();
    assert_eq!(result.t, [0., 0.01, 0.015]);
    assert_eq!(result.values[0][1], 1.28125);
    assert_eq!(result.values[1][1], 1.71875);
    assert_eq!(result.values[0][2] + result.values[1][2], 3.);
}

#[test]
fn an_unrecoverable_euler_step_preserves_state_and_explains_the_error() {
    let mut s = decay();
    s.model.reactions[0].rate = 1e20;
    s.step = 0.01;
    let mut run = Run::new(s, "test").unwrap();
    let message = run.advance(1).unwrap_err();
    assert!(message.contains("while stepping to 0.01 s"));
    assert!(message.contains("concentration of “Substrate” negative"));
    assert!(message.contains("Lower Step in Run settings"));
    assert_eq!(run.steps, 0);
    assert_eq!(run.out.values[0], [2.]);
    assert_eq!(run.advance(1).unwrap_err(), message);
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
