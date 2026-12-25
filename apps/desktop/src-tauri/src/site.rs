use std::{
    collections::HashSet,
    fs, io,
    net::{Ipv4Addr, TcpListener},
    path::Path,
    sync::Arc,
};

use axum::{
    Router,
    body::Body,
    extract::{Request, State},
    http::{Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
};
use tauri::{AssetResolver, Url, Wry};

const DEFAULT_PORT: u16 = 17839;

struct Site {
    assets: AssetResolver<Wry>,
    paths: HashSet<String>,
    authority: String,
    local_lab: bool,
}

fn bind(config: &Path) -> io::Result<TcpListener> {
    let port_file = config.join("workbench-port");
    let saved = fs::read_to_string(&port_file)
        .ok()
        .and_then(|value| value.trim().parse::<u16>().ok())
        .filter(|port| *port != 0);
    // Keep the origin stable for IndexedDB, even when the default port was unavailable.
    let listen = |port| TcpListener::bind((Ipv4Addr::LOCALHOST, port));
    let listener = listen(saved.unwrap_or(DEFAULT_PORT)).or_else(|_| listen(0))?;
    let port = listener.local_addr()?.port();
    if saved != Some(port) {
        fs::create_dir_all(config)?;
        let temporary = port_file.with_extension("tmp");
        fs::write(&temporary, port.to_string())?;
        fs::rename(temporary, port_file)?;
    }
    Ok(listener)
}

pub fn start(
    assets: AssetResolver<Wry>,
    config: &Path,
    lab: Option<Router>,
    updates: Router,
) -> io::Result<Url> {
    let paths = assets.iter().map(|(path, _)| path.into_owned()).collect();
    let listener = bind(config)?;
    let authority = listener.local_addr()?.to_string();
    listener.set_nonblocking(true)?;
    let url = format!("http://{authority}/workbench/")
        .parse()
        .expect("workbench URL");
    let state = Arc::new(Site {
        assets,
        paths,
        authority,
        local_lab: lab.is_some(),
    });
    let router = Router::new().fallback(serve).with_state(state.clone());
    let router = router
        .merge(lab.unwrap_or_default())
        .merge(updates)
        .layer(middleware::from_fn_with_state(state, valid_host));
    tauri::async_runtime::spawn(async move {
        let listener = tokio::net::TcpListener::from_std(listener).expect("loopback listener");
        axum::serve(listener, router)
            .await
            .expect("loopback server");
    });
    Ok(url)
}

async fn valid_host(State(site): State<Arc<Site>>, request: Request, next: Next) -> Response {
    if request
        .headers()
        .get(header::HOST)
        .and_then(|host| host.to_str().ok())
        != Some(site.authority.as_str())
    {
        return StatusCode::MISDIRECTED_REQUEST.into_response();
    }
    next.run(request).await
}

async fn serve(State(site): State<Arc<Site>>, request: Request) -> Response {
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return (
            StatusCode::METHOD_NOT_ALLOWED,
            [(header::ALLOW, "GET, HEAD")],
        )
            .into_response();
    }

    let path = request.uri().path();
    if site.local_lab && path == "/deployment.json" {
        return (
            [
                (header::CONTENT_TYPE, "application/json"),
                (header::CACHE_CONTROL, "no-store"),
            ],
            r#"{"apiBase":"/api/v1"}"#,
        )
            .into_response();
    }
    if path == "/workbench" {
        return (
            StatusCode::PERMANENT_REDIRECT,
            [(header::LOCATION, "/workbench/")],
        )
            .into_response();
    }
    let asset_path = if path.ends_with('/') {
        format!("{path}index.html")
    } else {
        path.to_owned()
    };
    // The resolver falls back to index.html for missing keys, so check the embedded paths first.
    if !site.paths.contains(&asset_path) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(asset) = site.assets.get(asset_path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let length = asset.bytes.len();
    let body = if request.method() == Method::HEAD {
        Body::empty()
    } else {
        Body::from(asset.bytes)
    };
    Response::builder()
        .header(header::CONTENT_TYPE, asset.mime_type)
        .header(header::CONTENT_LENGTH, length)
        .header(header::CACHE_CONTROL, "no-cache")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header("Cross-Origin-Resource-Policy", "same-origin")
        .body(body)
        .expect("static response")
}
