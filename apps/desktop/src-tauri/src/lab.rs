use std::{
    collections::HashMap,
    fs::{self, File},
    io,
    net::{Ipv4Addr, TcpListener},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::Duration,
};

use api::native::SolverProcess;
use axum::{
    Router,
    extract::Request,
    http::{HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
};
use sqlx::{
    PgPool,
    postgres::{PgConnectOptions, PgPoolOptions, PgSslMode},
};
use uuid::Uuid;

#[cfg(target_arch = "aarch64")]
const ARCHIVE: &str = env!("EMERGENS_LAB_ARCHIVE_ARM64");
#[cfg(target_arch = "x86_64")]
const ARCHIVE: &str = env!("EMERGENS_LAB_ARCHIVE_X64");
#[cfg(target_arch = "aarch64")]
const PAYLOAD: &[u8] = include_bytes!(env!("EMERGENS_LAB_ARCHIVE_ARM64"));
#[cfg(target_arch = "x86_64")]
const PAYLOAD: &[u8] = include_bytes!(env!("EMERGENS_LAB_ARCHIVE_X64"));

pub struct LocalLab {
    database: Postgres,
    pool: PgPool,
    worker: tauri::async_runtime::JoinHandle<()>,
}

impl LocalLab {
    pub async fn start(state: &Path) -> Result<(Self, Router), Box<dyn std::error::Error>> {
        let runtime = unpack(state)?;
        let (database, port, password) = Postgres::start(state, &runtime)?;
        let options = PgConnectOptions::new()
            .host("127.0.0.1")
            .port(port)
            .username("emergens")
            .password(&password)
            .database("postgres")
            .ssl_mode(PgSslMode::Disable);
        let pool = PgPoolOptions::new()
            .max_connections(8)
            .acquire_timeout(Duration::from_secs(12))
            .connect_with(options)
            .await
            .map_err(|error| {
                io::Error::other(format!(
                    "Local Lab database did not start. See {}: {error}",
                    state.join("postgres.log").display()
                ))
            })?;
        api::init(&pool).await?;

        let solver = SolverProcess {
            python: if cfg!(windows) {
                runtime.join("python/python.exe")
            } else {
                runtime.join("python/bin/python3")
            },
            script: runtime.join("solver/dev_provider.py"),
            bin: runtime.join("solver/bin"),
            libraries: cfg!(target_os = "linux").then(|| runtime.join("solver/lib")),
        };
        let worker_pool = pool.clone();
        let worker = tauri::async_runtime::spawn(async move {
            loop {
                if let Err(error) = process_job(&worker_pool, &solver).await {
                    eprintln!("Local Lab worker: {error}");
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            }
        });

        let token = Uuid::new_v4().simple().to_string();
        let auth = HeaderValue::from_str(&format!("Bearer {token}"))?;
        let routes = api::http::router(
            pool.clone(),
            HashMap::from([(token, "local-dev".into())]),
            true,
        )
        .layer(middleware::from_fn(move |request, next| {
            authorize(request, next, auth.clone())
        }));
        Ok((
            Self {
                database,
                pool,
                worker,
            },
            routes,
        ))
    }

    pub fn stop(&mut self) {
        self.worker.abort();
        tauri::async_runtime::block_on(self.pool.close());
        self.database.stop();
    }
}

async fn process_job(pool: &PgPool, solver: &SolverProcess) -> Result<(), sqlx::Error> {
    api::sweep(pool).await?;
    if let Some((id, attempt, request)) = api::claim(pool).await? {
        api::perform_with_solver(pool, &id, attempt, request, Some(solver)).await?;
    } else {
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    Ok(())
}

async fn authorize(mut request: Request, next: Next, auth: HeaderValue) -> Response {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|host| host.to_str().ok())
        .unwrap_or_default();
    let origin = format!("http://{host}");
    if request
        .headers()
        .get(header::ORIGIN)
        .is_some_and(|value| value != origin.as_str())
        || request
            .headers()
            .get("sec-fetch-site")
            .is_some_and(|site| site != "same-origin" && site != "none")
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    request.headers_mut().insert(header::AUTHORIZATION, auth);
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn unpack(state: &Path) -> io::Result<PathBuf> {
    fs::create_dir_all(state)?;
    let name = Path::new(ARCHIVE)
        .file_stem()
        .expect("compiled Lab archive name");
    let install = state.join(name);
    if !install.is_dir() {
        let stage = tempfile::tempdir_in(state)?;
        tar::Archive::new(lzma_rust2::XzReader::new(PAYLOAD, false)).unpack(stage.path())?;
        fs::rename(stage.path(), &install)?;
    }
    Ok(install)
}

fn database_command(runtime: &Path, binary: &str) -> Command {
    #[cfg(windows)]
    use std::os::windows::process::CommandExt;
    let executable = runtime
        .join("postgres/bin")
        .join(format!("{binary}{}", std::env::consts::EXE_SUFFIX));
    let mut command = Command::new(executable);
    command.env_remove("PGDATA").env_remove("PGOPTIONS");
    #[cfg(target_os = "linux")]
    command.env("LD_LIBRARY_PATH", runtime.join("postgres/lib"));
    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    command
}

struct Postgres {
    child: Child,
    data: PathBuf,
    runtime: PathBuf,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}

impl Postgres {
    fn start(state: &Path, runtime: &Path) -> io::Result<(Self, u16, String)> {
        let cluster = state.join("postgres-17");
        let data = cluster.join("data");
        if !cluster.is_dir() {
            let stage = tempfile::tempdir_in(state)?;
            let password = Uuid::new_v4().simple().to_string();
            let password_file = stage.path().join("password");
            fs::write(&password_file, &password)?;
            let result = database_command(runtime, "initdb")
                .arg("-D")
                .arg(stage.path().join("data"))
                .args([
                    "-U",
                    "emergens",
                    "-A",
                    "scram-sha-256",
                    "--no-locale",
                    "-E",
                    "UTF8",
                ])
                .arg("--pwfile")
                .arg(&password_file)
                .output()?;
            if !result.status.success() {
                return Err(io::Error::other(format!(
                    "Local Lab initialization: {}",
                    String::from_utf8_lossy(&result.stderr)
                )));
            }
            fs::rename(stage.path(), &cluster)?;
        }
        let password = fs::read_to_string(cluster.join("password"))?;
        let port = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?
            .local_addr()?
            .port();
        let log = File::create(state.join("postgres.log"))?;
        let mut command = database_command(runtime, "postgres");
        command
            .arg("-D")
            .arg(&data)
            .args(["-h", "127.0.0.1", "-p", &port.to_string()])
            .stdin(Stdio::null())
            .stdout(log.try_clone()?)
            .stderr(log);
        #[cfg(windows)]
        let (child, job) = windows_child(command)?;
        #[cfg(not(windows))]
        let child = command.spawn()?;
        Ok((
            Self {
                child,
                data,
                runtime: runtime.to_owned(),
                #[cfg(windows)]
                _job: job,
            },
            port,
            password,
        ))
    }

    fn stop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            let _ = database_command(&self.runtime, "pg_ctl")
                .arg("-D")
                .arg(&self.data)
                .args(["stop", "-m", "fast", "-w", "-t", "8"])
                .output();
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

impl Drop for Postgres {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(windows)]
fn windows_child(mut command: Command) -> io::Result<(Child, std::os::windows::io::OwnedHandle)> {
    use std::{
        mem::{size_of, zeroed},
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
        ptr,
    };
    use windows_sys::Win32::System::JobObjects::*;
    // Keep database children tied to the launcher even if Windows terminates it without an exit event.
    unsafe {
        let handle = CreateJobObjectW(ptr::null(), ptr::null());
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(handle);
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            handle,
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        let mut child = command.spawn()?;
        if AssignProcessToJobObject(handle, child.as_raw_handle()) == 0 {
            let error = io::Error::last_os_error();
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
        Ok((child, job))
    }
}
