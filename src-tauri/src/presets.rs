use std::fs;
use std::path::PathBuf;

use serde_json::Value;

/// Directory where preset JSON files are stored.
/// Uses the platform config dir, e.g. %APPDATA%\stlwarehouse-viewer\presets on Windows.
fn presets_dir() -> PathBuf {
    let base = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("stlwarehouse-viewer")
        .join("presets");
    fs::create_dir_all(&base).ok();
    base
}

fn sanitize_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Preset name cannot be empty".into());
    }
    // Disallow path separators and reserved characters.
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains("..") {
        return Err("Invalid preset name".into());
    }
    Ok(trimmed.to_string())
}

fn preset_path(name: &str) -> PathBuf {
    presets_dir().join(format!("{}.json", name))
}

/// List all preset names (without extension), sorted.
#[tauri::command]
pub fn list_presets() -> Result<Vec<String>, String> {
    let dir = presets_dir();
    let mut names = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) == Some("json") {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                names.push(stem.to_string());
            }
        }
    }
    names.sort();
    Ok(names)
}

/// Load a preset by name, returning its full JSON.
#[tauri::command]
pub fn load_preset(name: String) -> Result<Value, String> {
    let name = sanitize_name(&name)?;
    let path = preset_path(&name);
    let text = fs::read_to_string(&path).map_err(|e| format!("Failed to read preset '{}': {}", name, e))?;
    let value: Value = serde_json::from_str(&text).map_err(|e| format!("Invalid preset JSON: {}", e))?;
    Ok(value)
}

/// Save a preset. `data` is the full preset JSON object.
#[tauri::command]
pub fn save_preset(name: String, data: Value) -> Result<(), String> {
    let name = sanitize_name(&name)?;
    let path = preset_path(&name);
    let text = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| format!("Failed to write preset: {}", e))?;
    Ok(())
}

/// Delete a preset by name.
#[tauri::command]
pub fn delete_preset(name: String) -> Result<(), String> {
    let name = sanitize_name(&name)?;
    let path = preset_path(&name);
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Rename a preset.
#[tauri::command]
pub fn rename_preset(old_name: String, new_name: String) -> Result<(), String> {
    let old = sanitize_name(&old_name)?;
    let new = sanitize_name(&new_name)?;
    let old_path = preset_path(&old);
    let new_path = preset_path(&new);
    if !old_path.exists() {
        return Err(format!("Preset '{}' does not exist", old));
    }
    if new_path.exists() {
        return Err(format!("Preset '{}' already exists", new));
    }
    fs::rename(&old_path, &new_path).map_err(|e| e.to_string())?;
    Ok(())
}