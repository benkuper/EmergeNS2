use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{path::PathBuf, process::Stdio, time::Duration};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::process::Command;

const MAX_REQUEST: usize = 1024 * 1024;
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
        #[serde(skip_serializing_if = "Option::is_none")]
        bound: Option<u64>,
        #[serde(rename = "maxSize", skip_serializing_if = "Option::is_none")]
        max_size: Option<usize>,
        #[serde(skip_serializing_if = "Option::is_none")]
        limit: Option<usize>,
    },
    Pac {
        spec: Value,
        supports: Vec<Support>,
        #[serde(skip_serializing_if = "Option::is_none")]
        bound: Option<u64>,
    },
    MultiPac {
        spec: Value,
        supports: Vec<Support>,
        #[serde(skip_serializing_if = "Option::is_none")]
        bound: Option<u64>,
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
                if bound == &Some(0) || max_size.is_some_and(|size| size < 2) || limit == &Some(0) {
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
            } => {
                if bound == &Some(0) || supports.is_empty() {
                    return Err("Invalid support bounds");
                }
                if supports.iter().any(|s| {
                    s.species.len() > 1000
                        || s.reactions.len() > 10000
                        || s.species.iter().chain(&s.reactions).any(|id| id.len() > 64)
                }) {
                    return Err("Oversized supports");
                }
                spec
            }
            Request::Cac {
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
        let (species_max, reactions_max) = if matches!(
            self.solver,
            Request::Discover { .. } | Request::Pac { .. } | Request::MultiPac { .. }
        ) {
            (1000, 10000)
        } else {
            (64, 128)
        };
        if !(1..=species_max).contains(&species.len()) || reactions.len() > reactions_max {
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

pub struct SolverProcess {
    pub python: PathBuf,
    pub script: PathBuf,
    pub bin: PathBuf,
    pub libraries: Option<PathBuf>,
}

async fn send(data: &[u8], solver: Option<&SolverProcess>) -> Result<Value, &'static str> {
    tokio::time::timeout(Duration::from_secs(18), async {
        let output = if let Some(solver) = solver {
            let mut command = Command::new(&solver.python);
            command
                .args(["-I", "-B"])
                .arg(&solver.script)
                .env("LAB_SOLVER_BIN", &solver.bin);
            if let Some(libraries) = &solver.libraries {
                command.env("LAB_SOLVER_LIB", libraries);
            }
            send_to_process(command, data).await?
        } else if std::env::var("LAB_DEV_SOLVERS").as_deref() == Ok("1") {
            let python = std::env::var_os("LAB_DEV_PYTHON")
                .ok_or("Development solver Python is unavailable")?;
            let mut command = Command::new(python);
            command.args(["-I", "-B", "services/solvers/dev_provider.py"]);
            send_to_process(command, data).await?
        } else {
            send_to_solver_socket(data).await?
        };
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

async fn exchange(
    mut input: impl AsyncWrite + Unpin,
    output: impl AsyncRead + Unpin,
    data: &[u8],
) -> Result<Vec<u8>, &'static str> {
    input
        .write_all(data)
        .await
        .map_err(|_| "Could not send solver recipe")?;
    input
        .shutdown()
        .await
        .map_err(|_| "Could not finish solver recipe")?;
    drop(input);
    let mut bytes = Vec::new();
    output
        .take(MAX_RESPONSE + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| "Could not read solver evidence")?;
    if bytes.len() as u64 > MAX_RESPONSE {
        return Err("Solver response exceeds limit");
    }
    Ok(bytes)
}

async fn send_to_process(mut command: Command, data: &[u8]) -> Result<Vec<u8>, &'static str> {
    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let mut child = command
        .env_remove("DATABASE_URL")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| "Could not start the development solver")?;
    let input = child.stdin.take().ok_or("Solver input is unavailable")?;
    let output = child.stdout.take().ok_or("Solver output is unavailable")?;
    let bytes = exchange(input, output, data).await?;
    if !child.wait().await.is_ok_and(|status| status.success()) {
        return Err("Development solver failed to complete the recipe");
    }
    Ok(bytes)
}

#[cfg(unix)]
async fn send_to_solver_socket(data: &[u8]) -> Result<Vec<u8>, &'static str> {
    let path = std::env::var_os("LAB_SOLVER_SOCKET").ok_or("Native solver worker is disabled")?;
    let connection = tokio::net::UnixStream::connect(path)
        .await
        .map_err(|_| "Native solver socket is unavailable")?;
    let (output, input) = connection.into_split();
    exchange(input, output, data).await
}

#[cfg(not(unix))]
async fn send_to_solver_socket(_data: &[u8]) -> Result<Vec<u8>, &'static str> {
    Err("Native solver jobs require the Linux worker profile")
}

pub(crate) async fn perform(
    pool: &PgPool,
    id: &str,
    attempt: i32,
    value: Value,
    solver: Option<&SolverProcess>,
) -> Result<bool, sqlx::Error> {
    if !super::renew(pool, id, attempt).await? {
        return Ok(false);
    }
    let solved = async {
        let request: Native = serde_json::from_value(value).map_err(|_| "Invalid solver job")?;
        request.validate()?;
        let bytes = serde_json::to_vec(&request.solver).map_err(|_| "Invalid solver recipe")?;
        let result = send(&bytes, solver).await?;
        let evidence = json!({"provider":"lab","solverRequest":request.solver,"evidence":result});
        let bytes =
            serde_json::to_vec(&evidence).map_err(|_| "Could not serialize solver evidence")?;
        Ok((evidence, bytes))
    }
    .await;
    super::publish(pool, id, attempt, solved.map_err(str::to_owned)).await
}
