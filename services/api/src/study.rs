//! Durable study requests use the same numerical implementation as CLI and Wasm.
use model::RunSpec;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::time::{Duration, Instant};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Study {
    pub spec: RunSpec,
    request: Request,
}
fn ten() -> u32 {
    10
}
fn intervals() -> u32 {
    32
}

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Request {
    Escape {
        level: f64,
        #[serde(default = "ten")]
        trials: u32,
        #[serde(default = "ten")]
        bins: u32,
        #[serde(default)]
        start_index: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        species_id: Option<String>,
        #[serde(default)]
        direction: Direction,
    },
    Path {
        endpoint: Endpoint,
        #[serde(default = "intervals")]
        intervals: u32,
        #[serde(default)]
        bend: f64,
    },
    Steady {},
    Cores {},
}
#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Direction {
    #[default]
    AtMost,
    AtLeast,
}

#[derive(Deserialize, Serialize)]
#[serde(untagged)]
enum Endpoint {
    Scalar(f64),
    Vector(Vec<f64>),
}

impl Endpoint {
    fn valid(&self, spec: &RunSpec) -> bool {
        let valid_concentration = |x: f64| x.is_finite() && x >= 0.;
        let species = &spec.model.species;
        match self {
            Self::Scalar(x) => species.len() == 1 && !species[0].fixed && valid_concentration(*x),
            Self::Vector(values) => {
                values.len() == species.len()
                    && species.iter().filter(|s| !s.fixed).count() <= 8
                    && values
                        .iter()
                        .zip(species)
                        .all(|(&x, s)| valid_concentration(x) && (!s.fixed || x == s.initial))
            }
        }
    }
}

impl Study {
    pub fn validate(&self) -> Result<(), String> {
        let s = &self.spec;
        s.compile()?;
        let m = &s.model;
        if !m.pulses.is_empty()
            || !m.exchanges.is_empty()
            || m.species.len() > 32
            || m.reactions.len() > 128
        {
            return Err(
                "Study requires an autonomous network of up to 32 species and 128 reactions".into(),
            );
        }
        let steps = (s.duration / s.step).ceil();
        match &self.request {
            Request::Escape {
                trials,
                bins,
                start_index,
                level,
                species_id,
                ..
            } => {
                if !(1..=2048).contains(trials)
                    || !(1..=128).contains(bins)
                    || *level < 0.
                    || !level.is_finite()
                    || s.equilibrium.is_some()
                    || species_id
                        .as_ref()
                        .is_some_and(|id| !m.species.iter().any(|a| &a.id == id))
                {
                    return Err("Invalid escape parameters".into());
                }
                let last = start_index
                    .checked_add(*trials - 1)
                    .ok_or("Trial index overflow")?;
                if (s.seed.parse::<u64>().map_err(|_| "Invalid seed")? + u64::from(last))
                    .to_string()
                    .len()
                    > 19
                {
                    return Err("Trial seed overflow".into());
                }
                let total = steps * f64::from(*trials);
                if steps > 2_000_000.
                    || total > 20_000_000.
                    || total * (m.species.len() + m.reactions.len()) as f64 > 200_000_000.
                {
                    return Err("Escape study exceeds work budget".into());
                }
            }
            Request::Path {
                endpoint,
                intervals,
                bend,
            } => {
                if s.method != "euler"
                    || !endpoint.valid(s)
                    || !matches!(intervals, 32 | 64 | 128)
                    || !bend.is_finite()
                    || bend.abs() > 0.3
                {
                    return Err("Invalid path parameters".into());
                }
            }
            Request::Cores {} if m.species.len() > 8 || m.reactions.len() > 8 => {
                return Err("Core search exceeds support budget".into());
            }
            _ => {}
        }
        Ok(())
    }
}

pub(crate) async fn perform(
    pool: &PgPool,
    id: &str,
    attempt: i32,
    value: Value,
) -> Result<bool, sqlx::Error> {
    if !super::renew(pool, id, attempt).await? {
        return Ok(false);
    }
    let study = serde_json::from_value::<Study>(value).map_err(|_| "Invalid study".to_string());
    let study = match study.and_then(|s| s.validate().map(|_| s)) {
        Ok(s) => s,
        Err(e) => return super::publish(pool, id, attempt, Err(e)).await,
    };
    let request = json!(study.request);
    let started = Instant::now();
    let (total, first, bins) = match &study.request {
        Request::Escape {
            trials,
            start_index,
            bins,
            ..
        } => (*trials, *start_index, *bins as usize),
        _ => (1, 0, 0),
    };
    let mut trials = Vec::new();
    let mut histogram = vec![0u64; bins];
    let mut censored = 0u64;
    let mut done = 0;
    let mut last = Instant::now();
    loop {
        // Each shard honors the local method's own trial and step limits.
        // Global trial indices give the same seeds regardless of partition.
        let s = &study.spec;
        let steps = ((s.duration / s.step).ceil() as u32).max(1);
        let count = (total - done)
            .min(total.div_ceil(64))
            .min((200_000 / steps).max(1));
        let mut part = request.clone();
        if bins > 0 {
            part["trials"] = json!(count);
            part["startIndex"] = json!(first + done);
        }
        let spec = s.clone();
        let mut task = tokio::task::spawn_blocking(move || analysis::analyze(&spec, &part));
        let outcome = loop {
            tokio::select! {
                answer=&mut task=>break answer.unwrap_or_else(|_|Err("Analysis worker failed".into())),
                _=tokio::time::sleep(Duration::from_secs(2))=>{
                    // Keep the lease during a costly solve. Discard its result on cancellation.
                    if !super::renew(pool,id,attempt).await? {
                        let _=task.await;
                        return Ok(false)
                    }
                }
            }
        };
        if started.elapsed() > Duration::from_secs(120) {
            return super::publish(pool, id, attempt, Err("Time limit".into())).await;
        }
        let mut result = match outcome {
            Ok(r) => r,
            Err(e) => return super::publish(pool, id, attempt, Err(e)).await,
        };
        done += count;
        if bins > 0 {
            let evidence = &mut result["evidence"];
            let Some(items) = evidence["trials"].as_array_mut() else {
                return super::publish(pool, id, attempt, Err("Missing trial evidence".into()))
                    .await;
            };
            trials.append(items);
            let Some(counts) = evidence["histogram"].as_array().filter(|v| v.len() == bins) else {
                return super::publish(pool, id, attempt, Err("Invalid histogram".into())).await;
            };
            for (bucket, n) in histogram.iter_mut().zip(counts) {
                *bucket += n.as_u64().unwrap_or_default();
            }
            censored += evidence["censored"].as_u64().unwrap_or_default();
            if histogram.iter().sum::<u64>() + censored != u64::from(done)
                || trials.len() != done as usize
            {
                return super::publish(pool, id, attempt, Err("Inconsistent trial counts".into()))
                    .await;
            }
            if done == total {
                evidence["trials"] = Value::Array(trials);
                evidence["histogram"] = json!(histogram);
                evidence["censored"] = json!(censored);
            } else {
                if done == count
                    || last.elapsed() >= Duration::from_millis(250)
                    || count == total.div_ceil(64)
                {
                    let summary = json!({"completed":done,"total":total,"censored":censored,"histogram":histogram});
                    let changed=sqlx::query("UPDATE jobs SET progress=$3,partial=$4,lease=now()+interval '30 seconds'
                        WHERE id=$1 AND attempt=$2 AND state='running' AND expires>now() AND lease>now()")
                        .bind(id).bind(attempt).bind(f64::from(done)/f64::from(total)).bind(summary)
                        .execute(pool).await?;
                    if changed.rows_affected() == 0 {
                        return Ok(false);
                    }
                    last = Instant::now();
                }
                continue;
            }
        }
        result["request"] = request;
        result["engine"] = json!(engine::VERSION);
        result["provider"] = json!("lab");
        result["digest"] = json!(engine::input_digest(s));
        let bytes = serde_json::to_vec(&result).expect("JSON value");
        return super::publish(pool, id, attempt, Ok((result, bytes))).await;
    }
}
