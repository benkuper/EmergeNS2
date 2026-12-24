use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;

const MAX_REQUEST: usize = 1024 * 1024;
#[cfg(unix)]
const MAX_RESPONSE: u64 = 4 * 1024 * 1024;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Native {
    solver: Request,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
enum Request {
    Polynomial {
        spec: Value,
    },
    Discover {
        spec: Value,
        #[serde(default = "default_bound")]
        bound: u32,
        #[serde(default = "default_size", rename = "maxSize")]
        max_size: u32,
        #[serde(default = "default_limit")]
        limit: u32,
    },
    Pac {
        spec: Value,
        supports: Vec<Support>,
        #[serde(default = "default_bound")]
        bound: u32,
    },
    MultiPac {
        spec: Value,
        supports: Vec<Support>,
        #[serde(default = "default_bound")]
        bound: u32,
    },
    Cac {
        spec: Value,
        supports: Vec<Support>,
        #[serde(default = "default_bound")]
        bound: u32,
        #[serde(default = "one", rename = "gridDenominator")]
        grid_denominator: u32,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Support {
    species: Vec<String>,
    reactions: Vec<String>,
}

fn default_bound() -> u32 {
    10
}
fn one() -> u32 {
    1
}
fn default_size() -> u32 {
    8
}
fn default_limit() -> u32 {
    16
}

impl Native {
    pub fn validate(&self) -> Result<(), &'static str> {
        if let Request::Cac {
            grid_denominator, ..
        } = &self.solver
        {
            if !(1..=100).contains(grid_denominator) {
                return Err("Invalid concentration grid");
            }
        }
        let spec = match &self.solver {
            Request::Polynomial { spec } => spec,
            Request::Discover {
                spec,
                bound,
                max_size,
                limit,
            } => {
                if !(1..=100).contains(bound)
                    || !(2..=16).contains(max_size)
                    || !(1..=32).contains(limit)
                {
                    return Err("Invalid discovery bounds");
                }
                spec
            }
            Request::Pac {
                spec,
                supports,
                bound,
            }
            | Request::MultiPac {
                spec,
                supports,
                bound,
            }
            | Request::Cac {
                spec,
                supports,
                bound,
                ..
            } => {
                if !(1..=100).contains(bound) || !(1..=16).contains(&supports.len()) {
                    return Err("Invalid support bounds");
                }
                if supports.iter().any(|s| {
                    s.species.len() > 64
                        || s.reactions.len() > 128
                        || s.species.iter().chain(&s.reactions).any(|id| id.len() > 64)
                }) {
                    return Err("Oversized supports");
                }
                spec
            }
        };
        let model = spec.get("model").ok_or("Missing solver model")?;
        if spec["version"] != 1 || model["unit"] != "µM" {
            return Err("Invalid solver model version or unit");
        }
        let species = model["species"].as_array().ok_or("Missing species")?;
        let reactions = model["reactions"].as_array().ok_or("Missing reactions")?;
        if !(1..=64).contains(&species.len()) || reactions.len() > 128 {
            return Err("Oversized solver model");
        }
        if serde_json::to_vec(&self.solver)
            .map_err(|_| "Invalid solver recipe")?
            .len()
            > MAX_REQUEST
        {
            return Err("Oversized solver recipe");
        }
        // The isolated provider checks every species ID, reaction, rate,
        // support and exact decimal before constructing solver input.
        Ok(())
    }
}

#[cfg(unix)]
async fn send(data: &[u8]) -> Result<Value, &'static str> {
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::UnixStream;
    let path = std::env::var_os("LAB_SOLVER_SOCKET").ok_or("Native solver worker is disabled")?;
    tokio::time::timeout(Duration::from_secs(18), async {
        let mut connection = UnixStream::connect(path)
            .await
            .map_err(|_| "Native solver socket is unavailable")?;
        connection
            .write_all(data)
            .await
            .map_err(|_| "Could not send solver recipe")?;
        connection
            .shutdown()
            .await
            .map_err(|_| "Could not finish solver recipe")?;
        let mut output = Vec::new();
        connection
            .take(MAX_RESPONSE + 1)
            .read_to_end(&mut output)
            .await
            .map_err(|_| "Could not read solver evidence")?;
        if output.len() as u64 > MAX_RESPONSE {
            return Err("Solver response exceeds limit");
        }
        let value: Value =
            serde_json::from_slice(&output).map_err(|_| "Invalid solver response")?;
        match value["status"].as_str() {
            Some(
                "witnessFound"
                | "noWitnessWithinBudget"
                | "provenUnsatUnderBounds"
                | "unknown"
                | "unsupported",
            ) => Ok(value),
            _ => Err("Unrecognized solver response"),
        }
    })
    .await
    .map_err(|_| "Native solver did not respond before the deadline")?
}

#[cfg(not(unix))]
async fn send(_data: &[u8]) -> Result<Value, &'static str> {
    Err("Native solver jobs require the Linux worker profile")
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
    let solved = async {
        let request: Native = serde_json::from_value(value).map_err(|_| "Invalid solver job")?;
        request.validate()?;
        let bytes = serde_json::to_vec(&request.solver).map_err(|_| "Invalid solver recipe")?;
        let result = send(&bytes).await?;
        let evidence = json!({"provider":"lab","solverRequest":request.solver,"evidence":result});
        let bytes =
            serde_json::to_vec(&evidence).map_err(|_| "Could not serialize solver evidence")?;
        Ok((evidence, bytes))
    }
    .await;
    super::publish(pool, id, attempt, solved.map_err(str::to_owned)).await
}
