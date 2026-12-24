mod block;
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::args().nth(1).as_deref() == Some("block") {
        let bytes = std::fs::read("approved.wasm")?;
        let values: Vec<f64> = serde_json::from_reader(std::io::stdin())?;
        println!(
            "{}",
            block::run(&bytes, &std::env::var("APPROVED_SHA256")?, &values)?
        );
        return Ok(());
    }
    let db = api::database().await;
    loop {
        api::sweep(&db).await?;
        if let Some((id, n, s)) = api::claim(&db).await? {
            api::perform(&db, &id, n, s).await?;
        } else {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await
        }
    }
}
