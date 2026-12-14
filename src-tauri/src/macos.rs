use crate::AppState;
use tauri::{
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem},
    AppHandle, Manager, WebviewWindow,
};

pub(crate) fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::default(app)?;
    for item in menu.items()? {
        let Some(file) = item.as_submenu() else {
            continue;
        };
        if file.text()? != "File" {
            continue;
        }
        let open = MenuItem::with_id(app, "open-project", "Open Project…", true, Some("Cmd+O"))?;
        let save = MenuItem::with_id(app, "save-project", "Save Project…", true, Some("Cmd+S"))?;
        file.insert_items(&[&open, &save, &PredefinedMenuItem::separator(app)?], 0)?;
        break;
    }
    Ok(menu)
}

pub(crate) fn menu_event(app: &AppHandle, event: MenuEvent) {
    let script = match event.id().as_ref() {
        "open-project" => "document.getElementById('btn-project-open')?.click()",
        "save-project" => "document.getElementById('btn-project-save')?.click()",
        _ => return,
    };
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(script);
    }
}

#[tauri::command]
pub(crate) async fn confirm_project_replace(window: WebviewWindow, name: String) -> bool {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .message(format!("Open {name} and replace the current scene?"))
            .title("Open project")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Open".into(),
                "Cancel".into(),
            ))
            .parent(&window)
            .blocking_show()
    })
    .await
    .unwrap_or(false)
}

pub(crate) fn open_projects(app: &tauri::AppHandle, event: tauri::RunEvent) {
    let tauri::RunEvent::Opened { urls } = event else {
        return;
    };
    let paths: Vec<_> = urls
        .iter()
        .filter_map(|url| url.to_file_path().ok())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("swh"))
        })
        .filter_map(|path| path.into_os_string().into_string().ok())
        .collect();
    if paths.is_empty() {
        return;
    }
    app.state::<AppState>()
        .open_projects
        .lock()
        .unwrap()
        .extend(paths);
    if let Some(window) = app.get_webview_window("main") {
        // The event wakes a ready frontend. Initial load drains queued paths
        // even when Finder supplied them before the page installed its listener.
        let _ = window.eval("window.dispatchEvent(new Event('studio-open-projects'))");
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
