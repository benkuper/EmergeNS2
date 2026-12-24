use engine::{input_digest, simulate};
#[test]
fn digest_ignores_labels_and_revision_but_keeps_rates() {
    let mut s: model::RunSpec =
        serde_json::from_str(include_str!("../../../fixtures/decay.json")).unwrap();
    let hash = input_digest(&s);
    s.model.revision += 1;
    s.model.species[0].name = "Alias".to_owned();
    assert_eq!(hash, input_digest(&s));
    s.model.reactions[0].rate = 0.;
    assert_ne!(hash, input_digest(&s));
    s.equilibrium = Some(1e-8);
    let result = simulate(s, "test").unwrap();
    assert_eq!(result.termination, "equilibrium");
    assert_eq!(result.t, vec![0.])
}
