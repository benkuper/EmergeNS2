use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use std::time::{Duration, Instant};
pub async fn init(pool: &PgPool) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(810502)")
        .execute(&mut *tx)
        .await?;
    sqlx::raw_sql(include_str!("../schema.sql"))
        .execute(&mut *tx)
        .await?;
    tx.commit().await
}
pub async fn database() -> PgPool {
    let db = PgPool::connect(&std::env::var("DATABASE_URL").expect("Set DATABASE_URL"))
        .await
        .expect("Database connection");
    init(&db).await.expect("Database schema");
    db
}
pub async fn claim(pool: &PgPool) -> Result<Option<(String, i32, Value)>, sqlx::Error> {
    let r=sqlx::query("UPDATE jobs SET state='running',attempt=attempt+1,progress=0,lease=now()+interval '30 seconds'
 WHERE id=(SELECT id FROM jobs WHERE (state='queued' OR (state='running' AND lease<now())) AND attempt<3 AND expires>now() ORDER BY created FOR UPDATE SKIP LOCKED LIMIT 1)
 RETURNING id,attempt,spec").fetch_optional(pool).await?;
    Ok(r.map(|r| (r.get("id"), r.get("attempt"), r.get("spec"))))
}
pub async fn sweep(pool: &PgPool) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM jobs WHERE expires<=now()")
        .execute(pool)
        .await?;
    sqlx::query("UPDATE jobs SET state='failed',reason='Worker retries exhausted' WHERE state='running' AND lease<now() AND attempt>=3").execute(pool).await?;
    Ok(())
}
pub async fn perform(
    pool: &PgPool,
    id: &str,
    attempt: i32,
    value: Value,
) -> Result<bool, sqlx::Error> {
    let start = Instant::now();
    let mut last = start;
    let batch = value.is_array();
    let specs = match value {
        Value::Array(items) => items,
        single => vec![single],
    };
    let total = specs.len() as f64;
    let mut manifest = Vec::new();
    let mut bytes = Vec::new();
    let mut failure = None;
    for (index, value) in specs.into_iter().enumerate() {
        let mut run = serde_json::from_value(value)
            .map_err(|e| e.to_string())
            .and_then(|s| engine::Run::new(s, "lab"));
        let outcome = loop {
            let r = match run.as_mut() {
                Ok(r) => r,
                Err(e) => break Err(e.clone()),
            };
            if start.elapsed() > Duration::from_secs(120) {
                break Err("Time limit".into());
            }
            match r.advance(64) {
                Err(e) => break Err(e),
                Ok(p) if p >= 1. => break Ok(&r.out),
                Ok(p) => {
                    if last.elapsed() > Duration::from_millis(250) {
                        let result=sqlx::query("UPDATE jobs SET progress=$3,lease=now()+interval '30 seconds' WHERE id=$1 AND attempt=$2 AND state='running' AND lease>now()")
 .bind(id).bind(attempt).bind((index as f64+p)/total).execute(pool).await?;
                        if result.rows_affected() == 0 {
                            return Ok(false);
                        }
                        last = Instant::now();
                    }
                }
            }
        };
        match outcome {
            Ok(r) => {
                bytes.extend(
                    r.t.iter()
                        .chain(r.values.iter().flatten())
                        .flat_map(|x| x.to_le_bytes()),
                );
                manifest.push(json!(r));
            }
            Err(e) => {
                failure = Some(e);
                break;
            }
        }
    }
    let (state, reason, manifest, bytes) = if let Some(e) = failure {
        ("failed", Some(e), None, None)
    } else {
        (
            "completed",
            None,
            if batch {
                Some(Value::Array(manifest))
            } else {
                manifest.pop()
            },
            Some(bytes),
        )
    };
    let sha = bytes.as_ref().map(|b| format!("{:x}", Sha256::digest(b)));
    let result=sqlx::query("UPDATE jobs SET state=$3,reason=$4,manifest=$5,artifact=$6,checksum=$7,progress=1,lease=NULL WHERE id=$1 AND attempt=$2 AND state='running' AND lease>now() AND expires>now()")
 .bind(id).bind(attempt).bind(state).bind(reason).bind(manifest).bind(bytes).bind(sha).execute(pool).await?;
    Ok(result.rows_affected() == 1)
}
