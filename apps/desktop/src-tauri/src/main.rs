#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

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
            let url = site::start(app.asset_resolver())?;
            let open_browser =
                MenuItem::with_id(app, BROWSER_MENU, "Open in browser", true, None::<&str>)?;
            let menu = Menu::default(app)?;
            // macOS reserves the first submenu for the application.
            menu.insert(
                &Submenu::with_items(app, "Workbench", true, &[&open_browser])?,
                usize::from(cfg!(target_os = "macos")),
            )?;
            app.set_menu(menu)?;

            let origin = url.origin();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.clone()))
                .title("EmergeNS2")
                .inner_size(1400.0, 900.0)
                .min_inner_size(800.0, 560.0)
                .on_navigation(move |target| target.origin() == origin)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_menu_event(move |_, event| {
                    if event.id() == BROWSER_MENU {
                        let _ = open::that_detached(url.as_str());
                    }
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("EmergeNS2 could not start");
}
