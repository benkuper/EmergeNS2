#[tokio::main]
async fn main() {
    let db = api::database().await;
    let bind = std::env::var("LAB_BIND").unwrap_or("127.0.0.1:7300".into());
    axum::serve(
        tokio::net::TcpListener::bind(bind).await.unwrap(),
        api::http::router(
            db,
            std::env::var("LAB_NATIVE_SOLVERS").as_deref() == Ok("1"),
        ),
    )
    .await
    .unwrap()
}
