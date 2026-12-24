use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use serde_json::{Value, json};
type Failure = (StatusCode, String);
async fn run(
    State(token): State<String>,
    headers: HeaderMap,
    Json(spec): Json<model::RunSpec>,
) -> Result<Json<model::Manifest>, Failure> {
    if headers.get("Authorization").and_then(|v| v.to_str().ok())
        != Some(&format!("Bearer {token}"))
    {
        return Err((StatusCode::UNAUTHORIZED, "Lab token required".into()));
    }
    spec.compile().map_err(|e| (StatusCode::BAD_REQUEST, e))?;
    if (spec.duration / spec.step) * (spec.model.reactions.len() + spec.model.species.len()) as f64
        > 1e7
    {
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            "Trial budget exceeded".into(),
        ));
    }
    tokio::task::spawn_blocking(move || engine::simulate(spec, "lab"))
        .await
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Worker failed".into()))?
        .map(Json)
        .map_err(|e| (StatusCode::BAD_REQUEST, e))
}
async fn capabilities() -> Json<Value> {
    Json(json!({"protocolMajor":1,"methods":["euler"],"providerId":"lab","retentionHours":0}))
}
fn app(token: String) -> Router {
    Router::new()
        .route("/api/v1/capabilities", get(capabilities))
        .route("/api/v1/trial", post(run))
        .with_state(token)
}
#[tokio::main]
async fn main() {
    let token = std::env::var("LAB_TOKEN").expect("Set LAB_TOKEN");
    assert!(token.len() >= 16);
    axum::serve(
        tokio::net::TcpListener::bind("127.0.0.1:7300")
            .await
            .unwrap(),
        app(token),
    )
    .await
    .unwrap()
}
#[tokio::test]
async fn private_trial() {
    use axum::{
        body::{Body, to_bytes},
        http::Request,
    };
    use tower::ServiceExt;
    for auth in ["denied", "authorized"] {
        let req = Request::post("/api/v1/trial")
            .header("Content-Type", "application/json")
            .header("Authorization", format!("Bearer {auth}"))
            .body(Body::from(include_str!("../../../fixtures/decay.json")))
            .unwrap();
        let res = app("authorized".into()).oneshot(req).await.unwrap();
        if auth == "denied" {
            assert_eq!(res.status(), 401);
            continue;
        }
        let out: model::Manifest =
            serde_json::from_slice(&to_bytes(res.into_body(), 1000000).await.unwrap()).unwrap();
        assert_eq!(out.provider, "lab");
        assert_eq!(
            out.values,
            engine::simulate(out.spec, "native").unwrap().values
        )
    }
}
