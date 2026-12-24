use super::*;
use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use tower::ServiceExt;
async fn call(
    l: &Lab,
    user: &str,
    method: &str,
    url: &str,
    key: &str,
    spec: &str,
) -> (u16, Vec<u8>) {
    let req = Request::builder()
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
        to_bytes(res.into_body(), 1000000).await.unwrap().to_vec(),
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
    assert_eq!(call(&lab, "alice", "DELETE", &url, "", "").await.0, 204);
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
        .bind(key + "%")
        .execute(&db)
        .await
        .unwrap();
    api::sweep(&db).await.unwrap();
    assert_eq!(
        call(&lab, "alice", "GET", &format!("/{id}"), "", "")
            .await
            .0,
        404
    )
}
