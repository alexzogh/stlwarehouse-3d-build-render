use std::fs;
use std::path::PathBuf;

use base64::Engine;
use tauri_plugin_dialog::DialogExt;

/// Per-app local data directory (same location save_diag uses).
fn app_data_dir() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("stlwarehouse-build-render")
}

/// Autosave file path inside the app data dir.
fn autosave_path() -> PathBuf {
    app_data_dir().join("autosave.swh")
}

/// Show a native file picker filtered to .swh project files. Returns the
/// chosen path or None if the user cancelled.
#[tauri::command]
pub async fn pick_project_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = app
        .dialog()
        .file()
        .add_filter("STLWarehouse Project", &["swh"])
        .blocking_pick_file();
    Ok(match path {
        Some(tauri_plugin_dialog::FilePath::Path(p)) => Some(p.to_string_lossy().into_owned()),
        _ => None,
    })
}

/// Read a .swh project file and return its contents as a base64 string.
#[tauri::command]
pub fn read_project_file(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if !p.is_file() {
        return Err(format!("Not a file: {}", path));
    }
    let bytes = fs::read(&p).map_err(|e| format!("Failed to read file: {}", e))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

/// Write the autosave snapshot to the fixed app-data location (no dialog).
/// Best-effort: creates the directory if needed.
#[tauri::command]
pub fn save_autosave(data_base64: String) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&data_base64)
        .map_err(|e| format!("Invalid base64: {}", e))?;
    crate::storage::checkpoint(&app_data_dir(), &bytes)
}

/// Load the autosave snapshot. Returns base64 contents, or None if no autosave
/// exists yet.
#[tauri::command]
pub fn load_autosave() -> Result<Option<String>, String> {
    let p = autosave_path();
    if !p.is_file() {
        return Ok(None);
    }
    let bytes = fs::read(&p).map_err(|e| format!("Failed to read autosave: {}", e))?;
    Ok(Some(
        base64::engine::general_purpose::STANDARD.encode(&bytes),
    ))
}

/// Whether an autosave snapshot exists.
#[tauri::command]
pub fn has_autosave() -> bool {
    autosave_path().is_file() || app_data_dir().join("previous.swh").is_file()
}

/// Delete the autosave snapshot (e.g. after a clean project load or new file).
#[tauri::command]
pub fn clear_autosave() -> Result<(), String> {
    for p in [autosave_path(), app_data_dir().join("previous.swh")] {
        if !p.is_file() {
            continue;
        }
        fs::remove_file(&p).map_err(|e| format!("Failed to clear autosave: {}", e))?;
    }
    Ok(())
}
#[tauri::command]
pub async fn checkpoint_bytes(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected a binary project".into());
    };
    let data = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || crate::storage::checkpoint(&app_data_dir(), &data))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn recovery_bytes(previous: bool) -> Result<tauri::ipc::Response, String> {
    let path = if previous {
        app_data_dir().join("previous.swh")
    } else {
        autosave_path()
    };
    let bytes = tauri::async_runtime::spawn_blocking(move || fs::read(path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}
