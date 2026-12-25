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
    assert_eq!(study(&s, p.clone())["status"], "noPac");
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
        json!([[0., 0.], [0.1, 0.9]])
    );
}

#[test]
fn exact_pac_search_exceeds_the_old_flux_support_model_and_result_caps() {
    let mut s = recipe();
    let base = s.model.species[0].clone();
    s.model.species = (0..42)
        .map(|i| model::Species {
            id: format!("A{i}"),
            ..base.clone()
        })
        .collect();
    let reaction = |j, left, right, rate| Reaction {
        id: format!("r{j}"),
        left,
        right,
        rate,
        reverse: 0.,
    };
    s.model.reactions = (0..5)
        .map(|i| reaction(i, vec![format!("A{i}")], vec![format!("A{}", i + 1)], 1.))
        .collect();
    s.model.reactions.push(reaction(
        5,
        vec!["A5".into(); 13],
        vec!["A0".into(); 14],
        1.,
    ));
    s.model
        .reactions
        .extend((6..42).map(|i| reaction(i, vec![format!("A{i}")], vec![format!("A{i}"); 2], 1.)));
    s.model
        .reactions
        .extend((42..130).map(|i| reaction(i, vec!["A0".into()], vec!["A0".into()], 0.)));

    let report = study(&s, json!({"kind": "pac"}));
    assert_eq!(report["complete"], true);
    let found = report["cores"].as_array().unwrap();
    assert_eq!(found.len(), 37);
    let ring = &found[36];
    assert_eq!(ring["species"].as_array().unwrap().len(), 6);
    assert_eq!(
        ring["exactFlows"],
        json!(["83", "82", "81", "80", "79", "6"])
    );
    assert_eq!(ring["exactMargin"], "1");

    s.model.reactions.truncate(6);
    s.model.reactions[5].right.pop();
    let report = study(&s, json!({"kind": "pac"}));
    assert_eq!(report["complete"], true);
    assert_eq!(report["status"], "noPac");
}
#[test]
fn five_reaction_pacs_in_a_larger_network() {
    let mut s = recipe();
    let base = s.model.species[0].clone();
    s.model.species.clear();
    s.model.reactions.clear();
    for prefix in ["A", "B"] {
        let id = |suffix: &str| format!("{prefix}{suffix}");
        for (suffix, initial) in [
            ("1", 1.),
            ("2", 0.75),
            ("d", 1.3125),
            ("f1", 0.4375),
            ("f2", 0.34375),
            ("food", 1.),
            ("waste", 0.),
        ] {
            s.model.species.push(model::Species {
                id: id(suffix),
                initial,
                ..base.clone()
            });
        }
        for (i, (left, right)) in [
            (vec!["2", "food"], vec!["f2"]),
            (vec!["waste", "d"], vec!["f2"]),
            (vec!["1", "1"], vec!["d"]),
            (vec!["1", "food"], vec!["f1"]),
            (vec!["waste", "2"], vec!["f1"]),
        ]
        .into_iter()
        .enumerate()
        {
            s.model.reactions.push(Reaction {
                id: format!("{prefix}r{i}"),
                left: left.into_iter().map(id).collect(),
                right: right.into_iter().map(id).collect(),
                rate: 1.,
                reverse: 1.,
            });
        }
    }

    let result = study(&s, json!({"kind":"pac"}));
    let cores = result["cores"].as_array().unwrap();
    assert_eq!(result["truncated"], false);
    assert_eq!(cores.len(), 2);
    for (core, prefix) in cores.iter().zip(["A", "B"]) {
        assert_eq!(
            core["species"],
            json!(["1", "2", "d", "f1", "f2"].map(|id| format!("{prefix}{id}")))
        );
        assert_eq!(core["flows"], json!([7., -6., -5., 9., -8.]));
        assert!(core["activity"].is_null());
    }

    let values: Vec<_> = s
        .model
        .species
        .iter()
        .map(|species| vec![0., species.initial])
        .collect();
    let recorded = analysis::recorded_cores(&s, &[0., 1.], &values).unwrap();
    let recorded = recorded["cores"].as_array().unwrap();
    assert_eq!(recorded.len(), 2);
    for core in recorded {
        assert_eq!(core["activity"], json!([[0., 0.], [1., 0.03125]]));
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
    assert_eq!(
        r["roots"][0]["speciesResponses"],
        json!(["conserved", "conserved"])
    );
    s.model.reactions[0].rate = 1e-10;
    s.model.reactions[0].reverse = 1e-10;
    assert_eq!(study(&s, p)["roots"][0]["stability"], "marginal")
}
#[test]
fn steady_search_breaks_symmetry_to_find_stable_states() {
    let mut s = recipe();
    s.model.species[0].initial = 0.5;
    s.model.species.push(model::Species {
        id: "B".into(),
        ..s.model.species[0].clone()
    });
    s.model.reactions = [("growA", "A", "B"), ("growB", "B", "A")]
        .map(|(id, product, other)| Reaction {
            id: id.into(),
            left: vec![product.into(), product.into(), other.into()],
            right: vec![product.into(); 3],
            rate: 1.,
            reverse: 0.,
        })
        .into();
    let report = study(&s, json!({"kind":"steady"}));
    let roots = report["roots"].as_array().unwrap();
    assert_eq!(report["rank"], 1);
    assert_eq!(roots.len(), 3);
    assert_eq!(roots[0]["stability"], "unstable");
    for (a, b) in [(1., 0.), (0., 1.)] {
        assert!(
            roots.iter().any(|root| {
                root["stability"] == "stable"
                    && (root["point"][0].as_f64().unwrap() - a).abs() < 1e-8
                    && (root["point"][1].as_f64().unwrap() - b).abs() < 1e-8
            }),
            "{roots:?}"
        );
    }
}

#[test]
fn steady_search_finds_both_attractors_when_one_is_found_by_the_initial_guesses() {
    let mut s = recipe();
    s.model.species[0].initial = 0.9;
    s.model.species.push(model::Species {
        id: "B".into(),
        initial: 0.1,
        ..s.model.species[0].clone()
    });
    s.model.reactions = ["A", "B"]
        .map(|id| Reaction {
            id: format!("grow{id}"),
            left: vec![id.into()],
            right: vec![id.into(); 2],
            rate: 1.,
            reverse: 1.,
        })
        .into();
    s.model.reactions.push(Reaction {
        id: "compete".into(),
        left: vec!["A".into(), "B".into()],
        right: vec![],
        rate: 2.,
        reverse: 0.,
    });

    let report = study(&s, json!({"kind":"steady"}));
    let roots = report["roots"].as_array().unwrap();
    let stable: Vec<_> = roots
        .iter()
        .filter(|root| root["stability"] == "stable")
        .collect();
    assert_eq!(stable.len(), 2, "{roots:?}");
    for (a, b) in [(1., 0.), (0., 1.)] {
        assert!(stable.iter().any(|root| {
            root["residual"].as_f64().unwrap() < 1e-9
                && (root["point"][0].as_f64().unwrap() - a).abs() < 1e-8
                && (root["point"][1].as_f64().unwrap() - b).abs() < 1e-8
        }));
    }
}

#[test]
fn one_species_responses_distinguish_exciting_a_mode_from_appearing_in_it() {
    let mut s = recipe();
    s.model.species[0].initial = 0.;
    s.model.species.extend([
        model::Species {
            id: "B".into(),
            sink: 1.,
            ..s.model.species[0].clone()
        },
        model::Species {
            id: "F".into(),
            fixed: true,
            ..s.model.species[0].clone()
        },
    ]);
    s.model.reactions[0].right = vec!["A".into(); 2];
    s.model.reactions[0].reverse = 1.;
    for (from, to, expected) in [("A", "B", "returns"), ("B", "A", "leaves")] {
        s.model.reactions.truncate(1);
        s.model.reactions.push(Reaction {
            id: "couple".into(),
            left: vec![from.into()],
            right: vec![from.into(), to.into()],
            rate: 1.,
            reverse: 0.,
        });
        let report = study(&s, json!({"kind":"steady"}));
        let unstable = report["roots"]
            .as_array()
            .unwrap()
            .iter()
            .find(|root| root["stability"] == "unstable")
            .unwrap();
        assert_eq!(unstable["point"], json!([0., 0., 0.]));
        assert_eq!(
            unstable["speciesResponses"],
            json!(["leaves", expected, "fixed"])
        );
    }
}

#[test]
fn steady_search_checks_concentration_convergence_for_slow_rates() {
    let mut s = recipe();
    s.model.reactions.clear();
    s.model.species[0].source = 3e-10;
    s.model.species[0].sink = 1e-10;
    let report = study(&s, json!({"kind":"steady"}));
    let roots = report["roots"].as_array().unwrap();
    assert_eq!(roots.len(), 1, "{roots:?}");
    assert!((roots[0]["point"][0].as_f64().unwrap() - 3.).abs() < 1e-8);
}

#[test]
fn steady_search_relaxes_toward_a_root_outside_the_starting_scales() {
    let mut s = recipe();
    s.model.species[0].initial = 0.1;
    let reaction = &mut s.model.reactions[0];
    reaction.right = vec!["A".into(); 2];
    reaction.reverse = 1e-4;
    let report = study(&s, json!({"kind":"steady"}));
    let roots = report["roots"].as_array().unwrap();
    assert!(
        roots.iter().any(|root| {
            root["stability"] == "stable"
                && (root["point"][0].as_f64().unwrap() - 10_000.).abs() < 1e-7
        }),
        "{roots:?}"
    );
}

#[test]
fn steady_search_reaches_a_slow_attractor_in_a_stiff_network() {
    let mut s = recipe();
    s.model.species[0].initial = 0.1;
    s.model.species.push(model::Species {
        id: "B".into(),
        initial: 0.,
        source: 25.,
        sink: 100.,
        ..s.model.species[0].clone()
    });
    let reaction = &mut s.model.reactions[0];
    reaction.right = vec!["A".into(); 2];
    reaction.rate = 0.01;
    reaction.reverse = 1e-6;
    let report = study(&s, json!({"kind":"steady"}));
    let roots = report["roots"].as_array().unwrap();
    let stable = roots
        .iter()
        .find(|root| root["stability"] == "stable")
        .unwrap_or_else(|| panic!("Missing slow attractor: {roots:?}"));
    assert!((stable["point"][0].as_f64().unwrap() - 10_000.).abs() < 1e-7);
    assert!((stable["point"][1].as_f64().unwrap() - 0.25).abs() < 1e-9);
}

#[test]
fn zero_chemostat_does_not_add_a_marginal_mode() {
    let mut s = recipe();
    s.model.species[0].source = 3.;
    s.model.species.extend([
        model::Species {
            id: "B".into(),
            initial: 4.,
            source: 0.,
            ..s.model.species[0].clone()
        },
        model::Species {
            id: "F".into(),
            initial: 0.,
            fixed: true,
            source: 0.,
            ..s.model.species[0].clone()
        },
    ]);
    s.model.reactions.push(Reaction {
        id: "blocked".into(),
        left: vec!["A".into(), "F".into()],
        right: vec!["B".into(), "F".into()],
        rate: 1.,
        reverse: 0.,
    });

    let report = study(&s, json!({"kind":"steady"}));
    assert_eq!(report["rank"], 1);
    assert_eq!(report["roots"][0]["point"], json!([3., 4., 0.]));
    assert_eq!(report["roots"][0]["stability"], "stable");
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
