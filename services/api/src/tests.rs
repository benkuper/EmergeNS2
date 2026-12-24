use super::*;
use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use sha2::{Digest, Sha256};
use tower::ServiceExt;
async fn call(
    l: &Lab,
    user: &str,
    method: &str,
    url: &str,
    key: &str,
    spec: &str,
) -> (u16, Vec<u8>) {
    request(l, user, method, url, key, spec, None).await
}

async fn request(
    l: &Lab,
    user: &str,
    method: &str,
    url: &str,
    key: &str,
    spec: &str,
    cursor: Option<&str>,
) -> (u16, Vec<u8>) {
    let mut builder = Request::builder();
    if let Some(cursor) = cursor {
        builder = builder.header("Last-Event-ID", cursor);
    }
    let req = builder
        .method(method)
        .uri(format!("/api/v1/jobs{url}"))
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {user}"))
        .header("Idempotency-Key", key)
        .body(Body::from(spec.to_owned()))
        .unwrap();
    let res = app(l.clone()).oneshot(req).await.unwrap();
    (
        res.status().as_u16(),
        to_bytes(res.into_body(), 12_000_000)
            .await
            .unwrap()
            .to_vec(),
    )
}
#[tokio::test]
#[ignore = "Requires disposable PostgreSQL via DATABASE_URL"]
async fn durable_lab() {
    let db = api::database().await;
    let lab = Lab {
        db: db.clone(),
        users: HashMap::from([("alice".into(), "a".into()), ("bob".into(), "b".into())]),
    };
    let s = include_str!("../../../fixtures/decay.json");
    let key = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos()
        .to_string();
    assert_eq!(call(&lab, "bad", "POST", "", &key, s).await.0, 401);
    for invalid in [
        "[]".to_string(),
        format!("[{s},{{}}]"),
        format!("[{s},{s},{s},{s},{s}]"),
    ] {
        assert_eq!(call(&lab, "alice", "POST", "", &key, &invalid).await.0, 422);
    }
    let (status, body) = call(&lab, "alice", "POST", "", &key, s).await;
    assert_eq!(status, 202);
    let url = format!(
        "/{}",
        serde_json::from_slice::<Value>(&body).unwrap()["id"]
            .as_str()
            .unwrap()
    );
    assert_eq!(call(&lab, "alice", "POST", "", &key, s).await.1, body);
    assert_eq!(
        call(&lab, "alice", "POST", "", &key, &s.replace("42", "43"))
            .await
            .0,
        409
    );
    let (id, old, data) = api::claim(&db).await.unwrap().unwrap();
    assert_eq!(url, format!("/{id}"));
    sqlx::query("UPDATE jobs SET lease=now()-interval '1 second' WHERE id=$1")
        .bind(&id)
        .execute(&db)
        .await
        .unwrap();
    let (_, new, _) = api::claim(&db).await.unwrap().unwrap();
    assert!(!api::perform(&db, &id, old, data.clone()).await.unwrap());
    assert!(api::perform(&db, &id, new, data).await.unwrap());
    for path in ["", "/result", "/chunks/samples", "/events"] {
        let p = url.clone() + path;
        assert_eq!(call(&lab, "bob", "GET", &p, "", "").await.0, 404);
        let (code, b) = call(&lab, "alice", "GET", &p, "", "").await;
        assert_eq!(code, 200);
        if path == "/events" {
            assert!(String::from_utf8(b).unwrap().contains("completed"))
        } else if path == "/result" {
            let r: model::Manifest = serde_json::from_slice(&b).unwrap();
            assert_eq!(r.provider, "lab");
            assert_eq!(r.values, engine::simulate(r.spec, "native").unwrap().values)
        }
    }
    check_replay(&lab, &url, &id).await;
    assert_eq!(call(&lab, "bob", "DELETE", &url, "", "").await.0, 404);
    assert_eq!(call(&lab, "alice", "DELETE", &url, "", "").await.0, 204);
    check_storage_failure(&lab, &key, s).await;
    let (code, _) = call(&lab, "alice", "POST", "", &key, s).await;
    assert_eq!(code, 202);
    for expected in 1..=3 {
        let (id, attempt, _) = api::claim(&db).await.unwrap().unwrap();
        assert_eq!(attempt, expected);
        sqlx::query("UPDATE jobs SET lease=now()-interval '1 second' WHERE id=$1")
            .bind(&id)
            .execute(&db)
            .await
            .unwrap();
        api::sweep(&db).await.unwrap();
        if expected == 3 {
            assert!(api::claim(&db).await.unwrap().is_none());
            let url = format!("/{id}");
            let status: Value =
                serde_json::from_slice(&call(&lab, "alice", "GET", &url, "", "").await.1).unwrap();
            assert_eq!(status["state"], "failed");
            assert_eq!(status["reason"], "Worker retries exhausted");
            assert_eq!(call(&lab, "alice", "DELETE", &url, "", "").await.0, 204);
        }
    }
    assert_eq!(call(&lab, "alice", "GET", &url, "", "").await.0, 404);
    for suffix in ["1", "2", "3"] {
        let (code, _) = call(&lab, "alice", "POST", "", &(key.clone() + suffix), s).await;
        assert_eq!(code, if suffix == "3" { 429 } else { 202 })
    }
    let (id, n, data) = api::claim(&db).await.unwrap().unwrap();
    assert_eq!(
        call(&lab, "alice", "POST", &format!("/{id}/cancel"), "", "")
            .await
            .0,
        204
    );
    assert!(!api::perform(&db, &id, n, data).await.unwrap());
    sqlx::query("UPDATE jobs SET expires=now() WHERE request_key LIKE $1 AND owner='a'")
        .bind(key.clone() + "%")
        .execute(&db)
        .await
        .unwrap();
    for suffix in ["", "/events", "/result", "/chunks/samples"] {
        assert_eq!(
            call(&lab, "alice", "GET", &format!("/{id}{suffix}"), "", "")
                .await
                .0,
            404
        );
    }
    let retry_key = key + "1";
    let (a, b) = tokio::join!(
        call(&lab, "alice", "POST", "", &retry_key, s),
        call(&lab, "alice", "POST", "", &retry_key, s),
    );
    assert_eq!(a, b);
    assert_eq!(a.0, 202);
    let next = serde_json::from_slice::<Value>(&a.1).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_ne!(next, id);
    assert_eq!(
        call(&lab, "alice", "GET", &format!("/{next}"), "", "")
            .await
            .0,
        200
    );
    sqlx::query("UPDATE jobs SET expires=now() WHERE id=$1")
        .bind(&next)
        .execute(&db)
        .await
        .unwrap();
    api::sweep(&db).await.unwrap();
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM events WHERE job=$1")
        .bind(&next)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(count, 0);
    assert_eq!(
        call(&lab, "alice", "GET", &format!("/{id}"), "", "")
            .await
            .0,
        404
    )
}

async fn check_replay(lab: &Lab, url: &str, id: &str) {
    let seq: Vec<i64> = sqlx::query_scalar("SELECT seq FROM events WHERE job=$1 ORDER BY seq")
        .bind(id)
        .fetch_all(&lab.db)
        .await
        .unwrap();
    let cursor = seq[seq.len() - 2].to_string();
    let last = seq.last().unwrap().to_string();
    let data = call(
        lab,
        "alice",
        "GET",
        &format!("{url}/events?after={cursor}"),
        "",
        "",
    )
    .await;
    assert_eq!(data.0, 200);
    let stream = String::from_utf8(data.1.clone()).unwrap();
    assert_eq!(stream.matches("data:").count(), 1);
    assert!(stream.contains("completed"));
    let endpoint = format!("{url}/events?after=0");
    assert_eq!(
        request(lab, "alice", "GET", &endpoint, "", "", Some(&cursor)).await,
        data
    );
    let closed = tokio::time::timeout(
        std::time::Duration::from_secs(2),
        request(lab, "alice", "GET", &endpoint, "", "", Some(&last)),
    )
    .await
    .unwrap();
    assert_eq!(closed, (200, vec![]));
    for malformed in ["-1", "bad"] {
        assert_eq!(
            request(lab, "alice", "GET", &endpoint, "", "", Some(malformed))
                .await
                .0,
            400
        );
    }
    let status: Value =
        serde_json::from_slice(&call(lab, "alice", "GET", url, "", "").await.1).unwrap();
    let bytes = call(
        lab,
        "alice",
        "GET",
        &format!("{url}/chunks/samples"),
        "",
        "",
    )
    .await
    .1;
    assert_eq!(status["sha256"], format!("{:x}", Sha256::digest(bytes)));
}

async fn check_storage_failure(lab: &Lab, key: &str, spec: &str) {
    // Fault injection is scoped to the disposable test job. The database
    // raises the disk_full SQLSTATE during atomic batch publication.
    let capped = std::env::var("LAB_CI_CAPPED_VOLUME").as_deref() == Ok("1");
    let payload = if capped {
        // Two 16-species outputs at 5001 times exceed the isolated 1 MiB
        // volume without filling any drive or the normal PostgreSQL volume.
        let mut recipe: Value = serde_json::from_str(spec).unwrap();
        let mut species = vec![recipe["model"]["species"][0].clone()];
        for i in 1..16 {
            let mut item = species[0].clone();
            item["id"] = json!(format!("S{i}"));
            species.push(item);
        }
        recipe["model"]["species"] = json!(species);
        recipe["duration"] = json!(5);
        recipe["every"] = json!(1);
        json!([recipe, recipe]).to_string()
    } else {
        format!("[{spec},{}]", spec.replace("42", "43"))
    };
    let (code, _) = call(lab, "alice", "POST", "", key, &payload).await;
    assert_eq!(code, 202);
    let db = &lab.db;
    let (id, attempt, data) = api::claim(db).await.unwrap().unwrap();
    let url = format!("/{id}");
    assert_eq!(
        call(lab, "bob", "POST", &format!("{url}/cancel"), "", "")
            .await
            .0,
        404
    );
    assert!(id.chars().all(|c| c.is_ascii_hexdigit() || c == '-'));
    let fault = if capped {
        sqlx::query("CREATE TABLESPACE test_output LOCATION '/test-output'")
            .execute(db)
            .await
            .unwrap();
        sqlx::raw_sql(
            "CREATE TABLE test_samples (artifact bytea) TABLESPACE test_output;
            ALTER TABLE test_samples ALTER COLUMN artifact SET STORAGE EXTERNAL;",
        )
        .execute(db)
        .await
        .unwrap();
        "INSERT INTO test_samples VALUES (NEW.artifact); RETURN NEW;"
    } else {
        "RAISE EXCEPTION 'injected storage failure' USING ERRCODE='53100';"
    };
    sqlx::raw_sql(&format!(
        "
        CREATE OR REPLACE FUNCTION test_storage_fault() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN {fault} END $$;
        CREATE OR REPLACE TRIGGER test_storage_fault BEFORE UPDATE OF artifact ON jobs
        FOR EACH ROW WHEN (NEW.id='{id}') EXECUTE FUNCTION test_storage_fault();"
    ))
    .execute(db)
    .await
    .unwrap();
    let result = api::perform(db, &id, attempt, data.clone()).await;
    sqlx::raw_sql("DROP TRIGGER test_storage_fault ON jobs; DROP FUNCTION test_storage_fault();")
        .execute(db)
        .await
        .unwrap();
    if capped {
        sqlx::query("DROP TABLE test_samples")
            .execute(db)
            .await
            .unwrap();
        sqlx::query("DROP TABLESPACE test_output")
            .execute(db)
            .await
            .unwrap();
    }
    let err = result.unwrap_err();
    assert_eq!(
        err.as_database_error().unwrap().code().as_deref(),
        Some("53100")
    );
    let consistent: bool = sqlx::query_scalar(
        "SELECT state='running' AND artifact IS NULL AND checksum IS NULL AND manifest IS NULL
         AND NOT EXISTS(SELECT 1 FROM events WHERE job=$1 AND state='completed') FROM jobs WHERE id=$1"
    ).bind(&id).fetch_one(db).await.unwrap();
    assert!(consistent);
    for suffix in ["/result", "/chunks/samples"] {
        assert_eq!(
            call(lab, "alice", "GET", &format!("{url}{suffix}"), "", "")
                .await
                .0,
            404
        );
    }
    sqlx::query("UPDATE jobs SET lease=now()-interval '1 second' WHERE id=$1")
        .bind(&id)
        .execute(db)
        .await
        .unwrap();
    let (retry, new, again) = api::claim(db).await.unwrap().unwrap();
    assert_eq!(retry, id);
    assert!(!api::perform(db, &id, attempt, data).await.unwrap());
    assert!(api::perform(db, &retry, new, again).await.unwrap());
    let n: i64 =
        sqlx::query_scalar("SELECT count(*) FROM events WHERE job=$1 AND state='completed'")
            .bind(&id)
            .fetch_one(db)
            .await
            .unwrap();
    assert_eq!(n, 1);
    let (_, bytes) = call(lab, "alice", "GET", &format!("{url}/result"), "", "").await;
    let result: Vec<model::Manifest> = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(result.len(), 2);
    let expected: Vec<u8> = result
        .iter()
        .flat_map(|m| m.t.iter().chain(m.values.iter().flatten()))
        .flat_map(|x| x.to_le_bytes())
        .collect();
    assert_eq!(
        call(
            lab,
            "alice",
            "GET",
            &format!("{url}/chunks/samples"),
            "",
            ""
        )
        .await
        .1,
        expected
    );
    assert_eq!(call(lab, "alice", "DELETE", &url, "", "").await.0, 204);
}
