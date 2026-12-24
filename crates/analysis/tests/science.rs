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
    let recorded = analysis::recorded_cores(&s, &[0., 0.1], &[vec![20., 1.]]).unwrap();
    assert_eq!(
        recorded["cores"][0]["activity"],
        json!([[0., -20.], [0.1, 0.9]])
    );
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

#[test]
fn refinement_against_newton() {
    let s: RunSpec = serde_json::from_str(include_str!("../../../fixtures/path.json")).unwrap();
    let rows: Vec<Value> =
        serde_json::from_str(include_str!("../../../docs/review/refinement.json")).unwrap();
    assert_eq!(rows.len(), 9);
    for row in rows {
        let n = row["intervals"].as_u64().unwrap() as usize;
        let r = study(
            &s,
            json!({"kind":"path","endpoint":1,"intervals":n,"bend":row["bend"]}),
        );
        let x = r["path"].as_array().unwrap();
        assert_eq!(x.len(), n + 1);
        assert_eq!(x[0], 0.);
        assert_eq!(x[n], 1.);
        assert_eq!(r["termination"], "converged");
        let done = r["history"]
            .as_array()
            .unwrap()
            .last()
            .unwrap()
            .as_f64()
            .unwrap();
        assert!((done - row["action"].as_f64().unwrap()).abs() < 1e-6);
        let h = 2. / n as f64;
        let point = |i: usize| x[i].as_f64().unwrap();
        let defect = |i: usize| (point(i + 1) - point(i)) / h + point(i) * (1. - point(i));
        let residual = (1..n)
            .map(|i| (defect(i - 1) - (1. + h * (2. * point(i) - 1.)) * defect(i)).powi(2))
            .sum::<f64>()
            .sqrt();
        assert!(residual < 1e-6);
        assert!((r["residual"].as_f64().unwrap() - residual).abs() < 1e-8);
    }
    for p in [json!({"intervals":33}), json!({"bend":0.5})] {
        let mut bad = p;
        bad["kind"] = json!("path");
        bad["endpoint"] = json!(1.);
        assert!(analysis::analyze(&s, &bad).is_err());
    }
}

#[test]
fn histogram_and_shard_replay() {
    let mut s = recipe();
    s.method = "ssa".into();
    s.model.volume = 10. / 6.02214076e17;
    let request = json!({"kind":"escape","trials":12,"level":0.2,"bins":4});
    let mut events = vec![];
    let result = analysis::analyze_with_progress(&s, &request, |p| {
        events.push(p.clone());
        Ok(())
    })
    .unwrap();
    let all = &result["evidence"];
    assert_eq!(events.len(), 12);
    for (i, event) in events.iter().enumerate() {
        let count = event["histogram"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_u64().unwrap())
            .sum::<u64>();
        assert_eq!(count + event["censored"].as_u64().unwrap(), i as u64 + 1);
    }
    assert_eq!(events[11]["histogram"], all["histogram"]);
    for start in [8, 4, 0] {
        let part = study(
            &s,
            json!({"kind":"escape","trials":4,"startIndex":start,"level":0.2}),
        );
        assert_eq!(
            part["trials"].as_array().unwrap(),
            &all["trials"].as_array().unwrap()[start..start + 4]
        );
    }
    assert_eq!(
        analysis::analyze_with_progress(&s, &request, |_| Err("cancelled".into())).unwrap_err(),
        "cancelled"
    );
}

#[test]
fn boundary_observation() {
    let mut s = recipe();
    let mut b = s.model.species[0].clone();
    b.initial = 0.;
    b.id = "B".to_string();
    b.source = 1.;
    s.model.species.push(b);
    let mut request = json!({"kind":"escape","direction":"atLeast","level":2.,"speciesId":"B","trials":1,"bins":2});
    let end = study(&s, request.clone());
    assert_eq!(end["histogram"], json!([0, 1]));
    assert_eq!(end["trials"][0]["time"], s.duration);
    request["level"] = json!(0);
    let start = study(&s, request.clone());
    assert_eq!(start["histogram"], json!([1, 0]));
    assert_eq!(start["trials"][0]["time"], 0.);
    request["level"] = json!(9);
    assert_eq!(study(&s, request.clone())["censored"], 1);
    s.equilibrium = Some(0.1);
    assert!(analysis::analyze(&s, &request).is_err());
    s.equilibrium = None;
    request["speciesId"] = json!("Z");
    assert!(analysis::analyze(&s, &request).is_err());
}
