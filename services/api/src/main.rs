use std::collections::HashMap;

#[tokio::main]
async fn main() {
    let users: HashMap<String, String> =
        serde_json::from_str(&std::env::var("LAB_USERS").expect("Set LAB_USERS"))
            .expect("Invalid identities");
    assert!(!users.is_empty() && users.iter().all(|(k, v)| k.len() >= 24 && !v.is_empty()));
    let db = api::database().await;
    let bind = std::env::var("LAB_BIND").unwrap_or("127.0.0.1:7300".into());
    axum::serve(
        tokio::net::TcpListener::bind(bind).await.unwrap(),
        api::http::router(db, users, std::env::var("LAB_NATIVE_SOLVERS").as_deref() == Ok("1")),
    )
    .await
    .unwrap()
}
