use std::{collections::HashSet, io, net::TcpListener};

use axum::{
    Router,
    body::Body,
    extract::{Request, State},
    http::{Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use tauri::{AssetResolver, Url, Wry};

// Keep the origin stable so IndexedDB can reopen the same workspace after a restart.
const ADDRESS: &str = "127.0.0.1:49327";

#[derive(Clone)]
struct Site {
    assets: AssetResolver<Wry>,
    paths: std::sync::Arc<HashSet<String>>,
}

pub fn start(assets: AssetResolver<Wry>) -> io::Result<Url> {
    let paths = assets.iter().map(|(path, _)| path.into_owned()).collect();
    let listener = TcpListener::bind(ADDRESS).map_err(|error| {
        io::Error::new(
            error.kind(),
            format!("Could not open EmergeNS2 on {ADDRESS}: {error}"),
        )
    })?;
    listener.set_nonblocking(true)?;
    let state = Site {
        assets,
        paths: std::sync::Arc::new(paths),
    };
    let router = Router::new().fallback(serve).with_state(state);
    tauri::async_runtime::spawn(async move {
        let listener = tokio::net::TcpListener::from_std(listener).expect("loopback listener");
        axum::serve(listener, router)
            .await
            .expect("loopback server");
    });
    Ok(format!("http://{ADDRESS}/workbench/")
        .parse()
        .expect("workbench URL"))
}

async fn serve(State(site): State<Site>, request: Request) -> Response {
    if request
        .headers()
        .get(header::HOST)
        .and_then(|host| host.to_str().ok())
        != Some(ADDRESS)
    {
        return StatusCode::MISDIRECTED_REQUEST.into_response();
    }
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return (
            StatusCode::METHOD_NOT_ALLOWED,
            [(header::ALLOW, "GET, HEAD")],
        )
            .into_response();
    }

    let path = request.uri().path();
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
