use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::sse::{Event, Sse},
    routing::{get, post},
};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use std::collections::HashMap;
use std::convert::Infallible;
#[derive(Clone)]
struct Lab {
    db: PgPool,
    users: HashMap<String, String>,
    native_solvers: bool,
}
type Response<T> = Result<T, StatusCode>;
fn auth<'a>(lab: &'a Lab, h: &HeaderMap) -> Response<&'a str> {
    h.get("Authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .and_then(|k| lab.users.get(k))
        .map(String::as_str)
        .ok_or(StatusCode::UNAUTHORIZED)
}
fn unavailable(_: sqlx::Error) -> StatusCode {
    StatusCode::SERVICE_UNAVAILABLE
}
async fn capabilities(State(lab): State<Lab>) -> Json<Value> {
    let mut capabilities = json!({"protocolMajor":1,"methods":["euler","noise","ssa"],"providerId":"lab","retentionHours":24,"maxActive":2,"maxWallSeconds":120,"durable":true,"maxBatch":4,"studies":["escape","path","steady","cores"],"maxEscapeTrials":2048});
    if lab.native_solvers {
        capabilities["nativeSolvers"] =
            json!(["discover", "pac", "multi-pac", "cac", "polynomial"]);
    }
    Json(capabilities)
}
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(untagged)]
enum Submission {
    One(model::RunSpec),
    Batch(Vec<model::RunSpec>),
    Study(api::study::Study),
    Native(api::native::Native),
}
async fn submit(
    State(lab): State<Lab>,
    h: HeaderMap,
    Json(input): Json<Submission>,
) -> Response<(StatusCode, Json<Value>)> {
    let owner = auth(&lab, &h)?;
    let key = h
        .get("Idempotency-Key")
        .and_then(|v| v.to_str().ok())
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .ok_or(StatusCode::BAD_REQUEST)?;
    let specs: &[model::RunSpec] = match &input {
        Submission::One(s) => std::slice::from_ref(s),
        Submission::Batch(v) if (1..=4).contains(&v.len()) => v.as_slice(),
        Submission::Batch(_) => return Err(StatusCode::UNPROCESSABLE_ENTITY),
        Submission::Study(study) => {
            study
                .validate()
                .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?;
            std::slice::from_ref(&study.spec)
        }
        Submission::Native(native) => {
            if !lab.native_solvers {
                return Err(StatusCode::SERVICE_UNAVAILABLE);
            }
            native
                .validate()
                .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?;
            &[]
        }
    };
    let mut work = 0.;
    let mut cells = 0.;
    for spec in specs {
        spec.compile()
            .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?;
        let m = &spec.model;
        let count = (spec.duration / spec.step).ceil();
        work += count * (m.reactions.len() + m.exchanges.len() + m.species.len()) as f64;
        cells += (count / spec.every as f64 + 2.) * (m.species.len() + 1) as f64;
    }
    if work > 2e8 || cells > 1e6 {
        return Err(StatusCode::PAYLOAD_TOO_LARGE);
    }
    let mut tx = lab.db.begin().await.map_err(unavailable)?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(owner)
        .execute(&mut *tx)
        .await
        .map_err(unavailable)?;
    // The sweeper can be offline. Never hand a retry an unreadable expired
    // job, or charge expired jobs against the owner's quota.
    sqlx::query("DELETE FROM jobs WHERE owner=$1 AND expires<=now()")
        .bind(owner)
        .execute(&mut *tx)
        .await
        .map_err(unavailable)?;
    let value = json!(input);
    let id: String = if let Some(row) =
        sqlx::query("SELECT id,spec=$3 AS same FROM jobs WHERE owner=$1 AND request_key=$2")
            .bind(owner)
            .bind(key)
            .bind(&value)
            .fetch_optional(&mut *tx)
            .await
            .map_err(unavailable)?
    {
        if !row.get::<bool, _>("same") {
            return Err(StatusCode::CONFLICT);
        }
        row.get("id")
    } else {
        let full:bool=sqlx::query_scalar("SELECT count(*)>=32 OR count(*) FILTER(WHERE state IN('queued','running'))>=2 FROM jobs WHERE owner=$1").bind(owner).fetch_one(&mut *tx).await.map_err(unavailable)?;
        if full {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        sqlx::query_scalar("INSERT INTO jobs(owner,request_key,spec) VALUES($1,$2,$3) RETURNING id")
            .bind(owner)
            .bind(key)
            .bind(value)
            .fetch_one(&mut *tx)
            .await
            .map_err(unavailable)?
    };
    tx.commit().await.map_err(unavailable)?;
    Ok((StatusCode::ACCEPTED, Json(json!({"id":id}))))
}
async fn status(
    State(lab): State<Lab>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Response<Json<Value>> {
    sqlx::query_scalar("SELECT jsonb_build_object('id',id,'state',state,'attempt',attempt,'progress',progress,'partial',CASE WHEN state='running' THEN partial END,'reason',reason,'created',created,'expires',expires,'method',coalesce(spec->>'method',spec#>>'{request,kind}',spec#>>'{solver,kind}','batch'),'chunk',CASE WHEN spec ? 'request' OR spec ? 'solver' THEN 'evidence' ELSE 'samples' END,'sha256',checksum,'lastEvent',(SELECT max(seq) FROM events WHERE job=id)) FROM jobs WHERE owner=$1 AND id=$2 AND expires>now()")
 .bind(auth(&lab,&h)?).bind(id).fetch_optional(&lab.db).await.map_err(unavailable)?.map(Json).ok_or(StatusCode::NOT_FOUND)
}
async fn result(
    State(lab): State<Lab>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Response<Json<Value>> {
    sqlx::query_scalar("SELECT manifest FROM jobs WHERE owner=$1 AND id=$2 AND expires>now() AND state='completed'").bind(auth(&lab,&h)?).bind(id).fetch_optional(&lab.db).await.map_err(unavailable)?.map(Json).ok_or(StatusCode::NOT_FOUND)
}
async fn chunk(
    State(lab): State<Lab>,
    h: HeaderMap,
    Path((id, part)): Path<(String, String)>,
) -> Response<([(&'static str, &'static str); 1], Vec<u8>)> {
    if part != "samples" && part != "evidence" {
        return Err(StatusCode::NOT_FOUND);
    }
    let bytes: Vec<u8> = sqlx::query_scalar("SELECT artifact FROM jobs WHERE owner=$1 AND id=$2 AND expires>now() AND state='completed' AND (spec ? 'request' OR spec ? 'solver')=$3").bind(auth(&lab,&h)?).bind(id).bind(part=="evidence").fetch_optional(&lab.db).await.map_err(unavailable)?.ok_or(StatusCode::NOT_FOUND)?;
    Ok((
        [(
            "Content-Type",
            if part == "evidence" {
                "application/json"
            } else {
                "application/octet-stream"
            },
        )],
        bytes,
    ))
}
async fn cancel(
    State(lab): State<Lab>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Response<StatusCode> {
    let owner = auth(&lab, &h)?;
    let n=sqlx::query("UPDATE jobs SET state='cancelled',lease=NULL WHERE owner=$1 AND id=$2 AND expires>now() AND state IN('queued','running','cancelled')").bind(owner).bind(id).execute(&lab.db).await.map_err(unavailable)?;
    if n.rows_affected() == 0 {
        return Err(StatusCode::NOT_FOUND);
    }
    Ok(StatusCode::NO_CONTENT)
}
async fn delete(
    State(lab): State<Lab>,
    h: HeaderMap,
    Path(id): Path<String>,
) -> Response<StatusCode> {
    let n = sqlx::query(
        "DELETE FROM jobs WHERE owner=$1 AND id=$2 AND expires>now() AND state NOT IN('queued','running')",
    )
    .bind(auth(&lab, &h)?)
    .bind(id)
    .execute(&lab.db)
    .await
    .map_err(unavailable)?;
    if n.rows_affected() == 0 {
        return Err(StatusCode::NOT_FOUND);
    }
    Ok(StatusCode::NO_CONTENT)
}
async fn events(
    State(lab): State<Lab>,
    h: HeaderMap,
    Path(id): Path<String>,
    Query(q): Query<HashMap<String, i64>>,
) -> Response<Sse<impl futures_core::Stream<Item = Result<Event, Infallible>>>> {
    let owner = auth(&lab, &h)?.to_owned();
    let _ = status(State(lab.clone()), h.clone(), Path(id.clone())).await?;
    let mut after = match h.get("Last-Event-ID") {
        Some(value) => value
            .to_str()
            .ok()
            .and_then(|s| s.parse().ok())
            .ok_or(StatusCode::BAD_REQUEST)?,
        None => q.get("after").copied().unwrap_or(0),
    };
    if after < 0 {
        return Err(StatusCode::BAD_REQUEST);
    }
    let stream = async_stream::stream! {
        for _ in 0..240 {
            // Read the current state and event window in a single snapshot.
            // A second query could race a commit and skip its final event.
            let Ok(rows) = sqlx::query(
                "SELECT j.state AS current_state, e.seq, e.state, e.progress, e.attempt, e.partial
                 FROM jobs j LEFT JOIN events e ON e.job=j.id AND e.seq>$3
                 WHERE j.id=$1 AND j.owner=$2 AND j.expires>now()
                 ORDER BY e.seq LIMIT 100"
            ).bind(&id).bind(&owner).bind(after).fetch_all(&lab.db).await else { break };
            if rows.is_empty() {
                return;
            }
            let full = rows.len() == 100;
            for r in rows {
                let Some(seq) = r.get::<Option<i64>, _>("seq") else {
                    if !matches!(r.get::<&str,_>("current_state"), "queued" | "running") {
                        return;
                    }
                    break;
                };
                after = seq;
                let state: String = r.get("state");
                let mut data = json!({"state": state, "progress": r.get::<f64,_>("progress"),"attempt":r.get::<i32,_>("attempt")});
                if let Some(summary)=r.get::<Option<Value>,_>("partial"){data["partial"]=summary;}
                yield Ok(Event::default().id(after.to_string()).data(data.to_string()));
                if !matches!(state.as_str(), "queued" | "running") {
                    return;
                }
            }
            if !full {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            }
        }
    };
    Ok(Sse::new(stream))
}
fn app(lab: Lab) -> Router {
    Router::new()
        .route("/api/v1/capabilities", get(capabilities))
        .route("/api/v1/jobs", post(submit))
        .route("/api/v1/jobs/{id}", get(status).delete(delete))
        .route("/api/v1/jobs/{id}/cancel", post(cancel))
        .route("/api/v1/jobs/{id}/result", get(result))
        .route("/api/v1/jobs/{id}/chunks/{part}", get(chunk))
        .route("/api/v1/jobs/{id}/events", get(events))
        .with_state(lab)
}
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
        app(Lab {
            db,
            users,
            native_solvers: std::env::var("LAB_NATIVE_SOLVERS").as_deref() == Ok("1"),
        }),
    )
    .await
    .unwrap()
}
#[cfg(test)]
mod tests;
