use engine::Run;
use model::RunSpec;
use serde_json::Value;

#[test]
fn caches_preserve_seeded_channels_and_pending_jumps() {
    let spec: RunSpec =
        serde_json::from_str(include_str!("../../../fixtures/ssa-dependencies.json")).unwrap();
    let reference: Value = serde_json::from_str(include_str!(
        "../../../fixtures/ssa-dependencies-reference.json"
    ))
    .unwrap();
    let direct = engine::simulate(spec.clone(), "test").unwrap();
    let mut run = Run::new(spec, "test").unwrap();
    let mut checkpoints_with_pending_jump = 0;
    for _ in 0..500 {
        let progress = run.advance(3).unwrap();
        let checkpoint = run.checkpoint();
        assert!(!checkpoint.contains("\"dependencies\""));
        let saved: Value = serde_json::from_str(&checkpoint).unwrap();
        if !saved["pending"].is_null() {
            checkpoints_with_pending_jump += 1;
        }
        run = Run::restore(&checkpoint).unwrap();
        if progress == 1. {
            break;
        }
    }
    assert!(checkpoints_with_pending_jump > 0);
    let result = serde_json::to_value(run.out).unwrap();
    assert_eq!(result, serde_json::to_value(direct).unwrap());
    assert_eq!(result["digest"], reference["digest"]);
    for field in ["t", "values"] {
        fn normalize(value: &Value) -> Value {
            if let Some(items) = value.as_array() {
                Value::Array(items.iter().map(normalize).collect())
            } else {
                serde_json::json!(value.as_f64().unwrap())
            }
        }
        assert_eq!(
            normalize(&result[field]),
            normalize(&reference[field]),
            "{field}"
        );
    }
    let events = result["events"].as_array().unwrap();
    let expected = reference["events"].as_array().unwrap();
    assert_eq!(events.len(), 80);
    for (event, ref_event) in events.iter().zip(expected) {
        assert_eq!(event["channel"], ref_event["channel"]);
        assert!(
            (event["time"].as_f64().unwrap() - ref_event["time"].as_f64().unwrap()).abs() < 1e-12
        );
    }
}

#[test]
fn restore_rebuilds_buffers_and_rejects_inconsistent_state() {
    let spec: RunSpec =
        serde_json::from_str(include_str!("../../../fixtures/ssa-dependencies.json")).unwrap();
    let mut paused = Run::new(spec.clone(), "test").unwrap();
    paused.advance(9).unwrap();
    let original: Value = serde_json::from_str(&paused.checkpoint()).unwrap();
    let mut altered = original.clone();
    altered["channels"] = serde_json::json!([]);
    altered["hazards"] = serde_json::json!([]);
    altered["dx"] = serde_json::json!([]);
    let mut restored = Run::restore(&altered.to_string()).unwrap();
    while restored.advance(256).unwrap() < 1. {}
    let direct = engine::simulate(spec, "test").unwrap();
    assert_eq!(
        serde_json::to_value(restored.out).unwrap(),
        serde_json::to_value(direct).unwrap()
    );
    for name in ["time", "state", "pending", "values", "digest"] {
        let mut invalid = original.clone();
        match name {
            "time" => invalid["time"] = serde_json::json!(-1.),
            "state" => invalid["state"][0] = serde_json::json!(-2.),
            "pending" => invalid["pending"] = serde_json::json!([2., 1000]),
            "values" => invalid["out"]["values"][0] = serde_json::json!([]),
            "digest" => invalid["out"]["digest"] = serde_json::json!("unrelated"),
            _ => unreachable!(),
        }
        assert!(
            Run::restore(&invalid.to_string()).is_err(),
            "accepted {name}"
        );
    }
}

#[test]
fn concentration_checkpoint_keeps_the_rest_of_the_feed_schedule() {
    let mut spec: RunSpec =
        serde_json::from_str(include_str!("../../../fixtures/decay.json")).unwrap();
    spec.model.pulses = vec![
        model::Pulse {
            speciesId: "A".into(),
            step: 2,
            amount: 1.,
        },
        model::Pulse {
            speciesId: "A".into(),
            step: 8,
            amount: 3.,
        },
    ];
    let mut run = Run::new(spec.clone(), "test").unwrap();
    run.advance(5).unwrap();
    let mut saved: Value = serde_json::from_str(&run.checkpoint()).unwrap();
    // A previous serialization may contain cached pulse entries.
    saved["pulses"] = serde_json::json!({});
    let mut restored = Run::restore(&saved.to_string()).unwrap();
    while restored.advance(256).unwrap() < 1. {}
    let direct = engine::simulate(spec, "test").unwrap();
    assert_eq!(restored.out.values, direct.values);
    assert_eq!(restored.out.t, direct.t);
}
