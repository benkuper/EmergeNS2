use model::{Reaction, RunSpec};
use serde_json::{Value, json};
fn recipe() -> RunSpec {
    serde_json::from_str(include_str!("../../../fixtures/decay.json")).unwrap()
}
fn study(s: &RunSpec, p: Value) -> Value {
    analysis::analyze(s, &p).unwrap()["evidence"].clone()
}
#[test]
fn cores_and_activity() {
    let mut s = recipe();
    let p = json!({"kind":"cores"});
    assert_eq!(study(&s, p.clone())["status"], "noWitnessWithinBudget");
    s.model.reactions[0].right = vec!["A".into(), "A".into()];
    s.model.reactions[0].reverse = 0.1;
    let mut extra = s.model.reactions[0].clone();
    extra.id = "duplicate".into();
    s.model.reactions.push(extra);
    let v = study(&s, p);
    let cores = v["cores"].as_array().unwrap();
    assert_eq!(cores.len(), 2);
    for c in cores {
        assert_eq!(c["reactions"].as_array().unwrap().len(), 1);
        assert_eq!(c["kinetic"]["margin"], 1.6);
        assert_eq!(c["activity"][0][1], 1.6)
    }
}
#[test]
fn roots_and_conservation() {
    let mut s = recipe();
    s.model.species[0].source = 3.;
    let p = json!({"kind":"steady"});
    let r = study(&s, p.clone());
    let a = &r["roots"][0];
    assert_eq!(a["stability"], "stable");
    assert!((a["point"][0].as_f64().unwrap() - 3.).abs() < 1e-8);
    s.model.species[0].source = 0.;
    let mut b = s.model.species[0].clone();
    b.initial = 0.;
    b.id = "B".into();
    s.model.species.push(b);
    s.model.reactions[0].right.push("B".into());
    s.model.reactions[0].reverse = 1.;
    let r = study(&s, p.clone());
    assert_eq!(r["rank"], 1);
    assert!((r["roots"][0]["point"][0].as_f64().unwrap() - 1.).abs() < 1e-8);
    s.model.reactions[0].rate = 1e-10;
    s.model.reactions[0].reverse = 1e-10;
    assert_eq!(study(&s, p)["roots"][0]["stability"], "marginal")
}
#[test]
fn escape() {
    let mut s = recipe();
    s.method = "ssa".into();
    s.model.volume = 10. / 6.02214076e17;
    let p = json!({"kind":"escape","trials":10,"level":0.2});
    let r = study(&s, p);
    assert!(r["censored"].as_u64().unwrap() > 0);
    for i in (0..10).rev() {
        let mut one = s.clone();
        one.seed = (42 + i).to_string();
        assert_eq!(
            study(&one, json!({"kind":"escape","trials":1,"level":0.2}))["trials"][0]["time"],
            r["trials"][i]["time"]
        )
    }
}
#[test]
fn path() {
    let mut s = recipe();
    s.model.species[0].initial = 0.;
    s.model.reactions.push(Reaction {
        id: "growth".into(),
        left: vec!["A".into(); 2],
        right: vec!["A".into(); 3],
        rate: 1.,
        reverse: 0.,
    });
    let r = study(&s, json!({"kind":"path","endpoint":1.}));
    let history = r["history"].as_array().unwrap();
    assert!(history.windows(2).all(|a| a[0].as_f64() > a[1].as_f64()));
    assert_eq!(r["converged"], true);
}
