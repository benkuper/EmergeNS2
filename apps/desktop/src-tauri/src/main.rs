#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "local-lab")]
mod lab;
mod site;

use tauri::{
    Manager, WebviewUrl, WebviewWindowBuilder,
    menu::{Menu, MenuItem, Submenu},
    webview::NewWindowResponse,
};

const BROWSER_MENU: &str = "open-in-browser";

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            #[cfg(feature = "local-lab")]
            let routes = {
                let state = app.path().app_local_data_dir()?.join("lab");
                let (lab, routes) = tauri::async_runtime::block_on(lab::LocalLab::start(&state))?;
                app.manage(std::sync::Mutex::new(lab));
                Some(routes)
            };
            #[cfg(not(feature = "local-lab"))]
            let routes = None;
            #[cfg(all(unix, feature = "local-lab"))]
            {
                let app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    use tokio::signal::unix::{SignalKind, signal};
                    if let Ok(mut signal) = signal(SignalKind::terminate()) {
                        signal.recv().await;
                        app.exit(0);
                    }
                });
            }
            let url = site::start(app.asset_resolver(), &app.path().app_config_dir()?, routes)?;
            let open_browser =
                MenuItem::with_id(app, BROWSER_MENU, "Open in browser", true, None::<&str>)?;
            let menu = Menu::default(app.handle())?;
            // macOS reserves the first submenu for the application.
            menu.insert(
                &Submenu::with_items(app, "Workbench", true, &[&open_browser])?,
                usize::from(cfg!(target_os = "macos")),
            )?;
            app.set_menu(menu)?;

            let origin = url.origin();
            let browser_url = url.clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.clone()))
                .title("EmergeNS2")
                .inner_size(1400.0, 900.0)
                .min_inner_size(800.0, 560.0)
                .on_navigation(move |target| target.origin() == origin)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_menu_event(move |_, event| {
                    if event.id() == BROWSER_MENU {
                        let _ = open::that_detached(browser_url.as_str());
                    }
                })
                .build()?;
            println!("EmergeNS2 workbench: {url}");
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("EmergeNS2 could not start")
        .run(|app, event| {
            #[cfg(feature = "local-lab")]
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(lab) = app.try_state::<std::sync::Mutex<lab::LocalLab>>() {
                    if let Ok(mut lab) = lab.lock() {
                        lab.stop();
                    }
                }
            }
            #[cfg(not(feature = "local-lab"))]
            let _ = (app, event);
        });
}
