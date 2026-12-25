#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "local-lab")]
mod lab;
mod site;
mod updates;

use tauri::{
    Manager, WebviewUrl, WebviewWindowBuilder,
    menu::{Menu, MenuItem, Submenu},
    webview::NewWindowResponse,
};

const BROWSER_MENU: &str = "open-in-browser";

#[cfg(windows)]
fn reserve_save_shortcut(webview: tauri::webview::PlatformWebview) {
    use webview2_com::{
        AcceleratorKeyPressedEventHandler,
        Microsoft::Web::WebView2::Win32::ICoreWebView2AcceleratorKeyPressedEventArgs2,
    };
    use windows_core::Interface;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetKeyState, VK_CONTROL, VK_MENU, VK_S, VK_SHIFT,
    };

    let handler = AcceleratorKeyPressedEventHandler::create(Box::new(|_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut key = 0;
        // Disable Web Capture for this chord so the Workbench receives the keydown.
        unsafe {
            args.VirtualKey(&mut key)?;
            if key == u32::from(VK_S)
                && GetKeyState(i32::from(VK_CONTROL)) < 0
                && GetKeyState(i32::from(VK_SHIFT)) < 0
                && GetKeyState(i32::from(VK_MENU)) >= 0
                && let Ok(args) = args.cast::<ICoreWebView2AcceleratorKeyPressedEventArgs2>()
            {
                args.SetIsBrowserAcceleratorKeyEnabled(false)?;
            }
        }
        Ok(())
    }));
    let mut token = 0;
    if let Err(error) = unsafe {
        webview
            .controller()
            .add_AcceleratorKeyPressed(&handler, &mut token)
    } {
        eprintln!("Could not register the Save JSON shortcut: {error}");
    }
}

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
            let updates = updates::Updates::new(
                option_env!("EMERGENS_RELEASE_TAG"),
                app.path().app_cache_dir()?.join("updates"),
            )?;
            let token = updates.token().to_owned();
            let url = site::start(
                app.asset_resolver(),
                &app.path().app_config_dir()?,
                routes,
                updates.router(),
            )?;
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
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.clone()))
                .initialization_script(format!(
                    "if (location.origin === '{}') window.__EMERGENS_UPDATE_TOKEN__ = '{token}';",
                    url.origin().ascii_serialization(),
                ))
                .title("EmergeNS2")
                .inner_size(1400.0, 900.0)
                .min_inner_size(800.0, 560.0)
                .on_navigation(move |target| target.origin() == origin)
                .on_new_window(|target, _| {
                    if matches!(target.as_str(), updates::REPOSITORY | updates::RELEASES) {
                        let _ = open::that_detached(target.as_str());
                    }
                    NewWindowResponse::Deny
                })
                .on_menu_event(move |_, event| {
                    if event.id() == BROWSER_MENU {
                        let _ = open::that_detached(browser_url.as_str());
                    }
                })
                .build()?;
            #[cfg(windows)]
            window.with_webview(reserve_save_shortcut)?;
            #[cfg(not(windows))]
            let _ = window;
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
