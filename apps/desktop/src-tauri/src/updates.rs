use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{Path as RoutePath, Request, State},
    http::StatusCode,
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

pub const REPOSITORY: &str = "https://github.com/deniskup/EmergeNS2";
pub const RELEASES: &str = "https://github.com/deniskup/EmergeNS2/releases";
const LATEST: &str = "https://api.github.com/repos/deniskup/EmergeNS2/releases/latest";
const TOKEN_HEADER: &str = "x-emergens-update-token";

type Failure = Box<dyn std::error::Error + Send + Sync>;

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
struct Version(u64, u64, u64, u64);

impl Version {
    fn parse(tag: &str) -> Option<Self> {
        let version = tag.strip_prefix('v')?;
        let (base, revision) = match version.split_once('b') {
            Some((base, beta)) => {
                let revision = beta.parse::<u64>().ok()?;
                if revision == 0 || revision == u64::MAX || revision.to_string() != beta {
                    return None;
                }
                (base, revision)
            }
            None => (version, u64::MAX),
        };
        let mut parts = base.split('.');
        let major = parts.next()?.parse().ok()?;
        let minor = parts.next()?.parse().ok()?;
        let patch = parts.next()?.parse().ok()?;
        if base != format!("{major}.{minor}.{patch}") {
            return None;
        }
        Some(Self(major, minor, patch, revision))
    }
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    body: Option<String>,
    assets: Vec<Asset>,
}

#[derive(Clone, Deserialize)]
struct Asset {
    name: String,
    size: u64,
    digest: Option<String>,
    state: String,
}

#[derive(Clone, Serialize)]
struct Release {
    tag: String,
    notes: String,
    url: String,
    automatic: bool,
    #[serde(skip)]
    asset: Option<Asset>,
}

#[derive(Clone, Serialize, Default)]
#[serde(tag = "state", rename_all = "camelCase")]
enum Transfer {
    #[default]
    Idle,
    Downloading {
        received: u64,
        total: u64,
    },
    Finished,
    Failed {
        message: String,
    },
}

#[derive(Default)]
struct UpdateState {
    release: Option<Release>,
    transfer: Transfer,
}

pub struct Updates {
    token: String,
    installed: Option<Version>,
    cache: PathBuf,
    client: reqwest::Client,
    state: Mutex<UpdateState>,
}

impl Updates {
    pub fn new(tag: Option<&str>, cache: PathBuf) -> Result<Self, reqwest::Error> {
        Ok(Self {
            token: uuid::Uuid::new_v4().to_string(),
            installed: tag.and_then(Version::parse),
            cache,
            client: reqwest::Client::builder()
                .user_agent("EmergeNS2-desktop-updater")
                .https_only(true)
                .connect_timeout(Duration::from_secs(10))
                .read_timeout(Duration::from_secs(30))
                .build()?,
            state: Mutex::default(),
        })
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    pub fn router(self) -> Router {
        let state = Arc::new(self);
        Router::new()
            .route("/_desktop/update/check", get(check))
            .route("/_desktop/update/status", get(status))
            .route("/_desktop/update/install/{tag}", post(install))
            .route("/_desktop/update/release/{tag}", post(open_release))
            .with_state(state.clone())
            .layer(middleware::from_fn_with_state(state, authorize))
    }

    fn destination(&self, asset: &Asset) -> Result<PathBuf, Failure> {
        if cfg!(target_os = "linux") {
            let path =
                std::env::var_os("APPIMAGE").ok_or("Download the Linux package from GitHub.")?;
            Ok(PathBuf::from(path).canonicalize()?)
        } else {
            Ok(self.cache.join(&asset.name))
        }
    }

    async fn download(&self, release: Release, asset: Asset) -> Result<(), Failure> {
        let destination = self.destination(&asset)?;
        let parent = destination.parent().ok_or("No download directory.")?;
        tokio::fs::create_dir_all(parent).await?;
        let temporary = tempfile::NamedTempFile::new_in(parent)?;
        let mut file = tokio::fs::File::from_std(temporary.reopen()?);
        let mut response = self
            .client
            .get(format!(
                "{RELEASES}/download/{}/{}",
                release.tag, asset.name
            ))
            .timeout(Duration::from_secs(30 * 60))
            .send()
            .await?
            .error_for_status()?;
        let mut hash = Sha256::new();
        let mut received = 0;
        while let Some(chunk) = response.chunk().await? {
            received += chunk.len() as u64;
            if received > asset.size {
                return Err("The download exceeded the size listed on GitHub.".into());
            }
            hash.update(&chunk);
            file.write_all(&chunk).await?;
            self.state.lock().unwrap().transfer = Transfer::Downloading {
                received,
                total: asset.size,
            };
        }
        if received != asset.size
            || asset.digest.as_deref() != Some(format!("sha256:{:x}", hash.finalize()).as_str())
        {
            return Err("The download did not match the size or checksum listed on GitHub.".into());
        }
        if cfg!(target_os = "linux") {
            file.set_permissions(tokio::fs::metadata(&destination).await?.permissions())
                .await?;
        }
        file.sync_all().await?;
        drop(file);
        temporary.persist(&destination)?;
        if !cfg!(target_os = "linux") {
            launch(&destination)?;
        }
        Ok(())
    }
}

fn launch(path: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        std::process::Command::new(path).spawn().map(|_| ())
    }
    #[cfg(not(windows))]
    {
        open::that(path)
    }
}

fn asset_name() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Some("EmergeNS2-Windows-x64-Setup.exe"),
        ("macos", "x86_64" | "aarch64") => Some("EmergeNS2-macOS-Universal.dmg"),
        ("linux", "x86_64") if std::env::var_os("APPIMAGE").is_some() => {
            Some("EmergeNS2-Linux-x64.AppImage")
        }
        _ => None,
    }
}

async fn authorize(State(updates): State<Arc<Updates>>, request: Request, next: Next) -> Response {
    if request
        .headers()
        .get(TOKEN_HEADER)
        .and_then(|value| value.to_str().ok())
        != Some(updates.token())
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

async fn check(State(updates): State<Arc<Updates>>) -> Result<Json<Option<Release>>, StatusCode> {
    let Some(installed) = &updates.installed else {
        return Ok(Json(None));
    };
    let latest = updates
        .client
        .get(LATEST)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| {
            if error.status() == Some(reqwest::StatusCode::NOT_FOUND) {
                StatusCode::NOT_FOUND
            } else {
                StatusCode::BAD_GATEWAY
            }
        });
    let release = match latest {
        Ok(response) => response
            .json::<GitHubRelease>()
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?,
        Err(StatusCode::NOT_FOUND) => return Ok(Json(None)),
        Err(error) => return Err(error),
    };
    if !Version::parse(&release.tag_name).is_some_and(|version| version > *installed) {
        return Ok(Json(None));
    }
    let asset = release.assets.into_iter().find(|asset| {
        Some(asset.name.as_str()) == asset_name()
            && asset.state == "uploaded"
            && asset.size > 0
            && asset
                .digest
                .as_deref()
                .and_then(|digest| digest.strip_prefix("sha256:"))
                .is_some_and(|digest| {
                    digest.len() == 64 && digest.bytes().all(|byte| byte.is_ascii_hexdigit())
                })
    });
    let release = Release {
        url: format!("{RELEASES}/tag/{}", release.tag_name),
        tag: release.tag_name,
        notes: release.body.unwrap_or_default(),
        automatic: asset.is_some(),
        asset,
    };
    let mut state = updates.state.lock().unwrap();
    if matches!(state.transfer, Transfer::Downloading { .. }) {
        return Ok(Json(state.release.clone()));
    }
    if state.release.as_ref().map(|release| &release.tag) != Some(&release.tag) {
        state.transfer = Transfer::Idle;
    }
    state.release = Some(release.clone());
    Ok(Json(Some(release)))
}

async fn status(State(updates): State<Arc<Updates>>) -> Json<Transfer> {
    Json(updates.state.lock().unwrap().transfer.clone())
}

async fn install(
    State(updates): State<Arc<Updates>>,
    RoutePath(tag): RoutePath<String>,
) -> StatusCode {
    let (release, asset) = {
        let mut state = updates.state.lock().unwrap();
        if matches!(
            state.transfer,
            Transfer::Downloading { .. } | Transfer::Finished
        ) {
            return StatusCode::CONFLICT;
        }
        let Some(release) = state.release.clone().filter(|release| release.tag == tag) else {
            return StatusCode::NOT_FOUND;
        };
        let Some(asset) = release.asset.clone() else {
            return StatusCode::NOT_FOUND;
        };
        state.transfer = Transfer::Downloading {
            received: 0,
            total: asset.size,
        };
        (release, asset)
    };
    tokio::spawn(async move {
        let transfer = match updates.download(release, asset).await {
            Ok(()) => Transfer::Finished,
            Err(error) => Transfer::Failed {
                message: error.to_string(),
            },
        };
        updates.state.lock().unwrap().transfer = transfer;
    });
    StatusCode::ACCEPTED
}

async fn open_release(
    State(updates): State<Arc<Updates>>,
    RoutePath(tag): RoutePath<String>,
) -> StatusCode {
    let release = updates.state.lock().unwrap().release.clone();
    let Some(release) = release.filter(|release| release.tag == tag) else {
        return StatusCode::NOT_FOUND;
    };
    match open::that_detached(release.url) {
        Ok(()) => StatusCode::NO_CONTENT,
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

#[cfg(test)]
mod tests {
    use super::Version;

    #[test]
    fn release_tags_sort_in_update_order() {
        let tags = ["v1.2.9", "v1.2.10b2", "v1.2.10b10", "v1.2.10", "v1.3.0b1"];
        assert!(
            tags.windows(2).all(|pair| {
                Version::parse(pair[0]).unwrap() < Version::parse(pair[1]).unwrap()
            })
        );
        for invalid in ["dev-abcd", "v1.2.10-preview", "v1.2.10b0", "v1.2.10/"] {
            assert!(Version::parse(invalid).is_none());
        }
    }
}
