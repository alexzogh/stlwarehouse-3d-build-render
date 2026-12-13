use std::fs;
use std::path::PathBuf;

use base64::Engine;
use serde::Serialize;
use tauri_plugin_dialog::DialogExt;

/// A model file discovered inside a folder.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelEntry {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub modified_ms: u64,
    pub ext: String,
}

const MODEL_EXTENSIONS: &[&str] = &["stl", "obj", "glb", "3mf"];

pub(crate) fn is_model_file(path: &std::path::Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| MODEL_EXTENSIONS.contains(&e.to_lowercase().as_str()))
        .unwrap_or(false)
}

/// List all model files (.stl/.obj/.glb/.3mf) directly inside `folder`.
#[tauri::command]
pub fn list_models_in_folder(folder: String) -> Result<Vec<ModelEntry>, String> {
    let dir = PathBuf::from(&folder);
    if !dir.is_dir() {
        return Err(format!("Not a directory: {}", folder));
    }
    let mut entries = Vec::new();
    let rd = fs::read_dir(&dir).map_err(|e| format!("Failed to read folder: {}", e))?;
    for entry in rd.flatten() {
        let path = entry.path();
        if path.is_file() && is_model_file(&path) {
            let name = path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            entries.push(ModelEntry {
                name,
                path: path.to_string_lossy().into_owned(),
                size,
                modified_ms: entry
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_millis() as u64),
                ext,
            });
        }
    }
    entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(entries)
}

/// Stream large renders without bringing them into the webview.
#[tauri::command]
pub async fn file_digest(path: String) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    tauri::async_runtime::spawn_blocking(move || {
        let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
        let mut hash = Sha256::new();
        std::io::copy(&mut file, &mut hash).map_err(|e| e.to_string())?;
        Ok(format!("{:x}", hash.finalize()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Return raw file bytes off the event loop.
#[tauri::command]
pub async fn read_model_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || fs::read(path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn read_model_file(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if !p.is_file() {
        return Err(format!("Not a file: {}", path));
    }
    let bytes = fs::read(&p).map_err(|e| format!("Failed to read file: {}", e))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

/// Show a native save dialog and write the decoded bytes.
/// Returns the chosen path, or None if the user cancelled.
#[derive(serde::Deserialize)]
#[serde(tag = "kind")]
enum Destination {
    Dialog { name: String },
    Batch { folder: String, name: String },
    Slicer { slicer: String },
}

#[tauri::command]
pub async fn write_output(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<String>, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected binary output".into());
    };
    let meta = request
        .headers()
        .get("x-studio-output")
        .ok_or("Missing destination")?;
    let json = base64::engine::general_purpose::STANDARD
        .decode(meta.as_bytes())
        .map_err(|e| e.to_string())?;
    let destination: Destination = serde_json::from_slice(&json).map_err(|e| e.to_string())?;
    let data = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || match destination {
        Destination::Dialog { name } => save_output_file(app, name, &data),
        Destination::Batch { folder, name } => save_batch_output(folder, name, &data).map(Some),
        Destination::Slicer { slicer } => open_in_slicer(slicer, &data).map(Some),
    })
    .await
    .map_err(|e| e.to_string())?
}

fn save_output_file(
    app: tauri::AppHandle,
    default_name: String,
    bytes: &[u8],
) -> Result<Option<String>, String> {
    // Determine extension from default_name for the dialog filter.
    let ext = PathBuf::from(&default_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("bin")
        .to_string();

    let path = app
        .dialog()
        .file()
        .set_file_name(&default_name)
        .add_filter(ext.to_uppercase(), &[ext.as_str()])
        .blocking_save_file();

    let file_path = match path {
        Some(tauri_plugin_dialog::FilePath::Path(p)) => p,
        Some(_) => return Ok(None),
        None => return Ok(None),
    };

    crate::storage::save(&file_path, bytes)?;
    Ok(Some(file_path.to_string_lossy().into_owned()))
}

/// Write bytes directly to `<folder>/<file_name>` without a dialog (batch mode).
/// Returns the written path.
fn save_batch_output(folder: String, file_name: String, bytes: &[u8]) -> Result<String, String> {
    // Sanitize: keep only the base file name, no path traversal.
    let binding = PathBuf::from(&file_name);
    let safe_name = binding
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| format!("Invalid file name: {}", file_name))?
        .to_string();

    let out_path = PathBuf::from(&folder).join(safe_name);
    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create dir: {}", e))?;
    }
    crate::storage::save(&out_path, bytes)?;
    Ok(out_path.to_string_lossy().into_owned())
}

/// Show a native folder picker. Returns the chosen path or None.
#[tauri::command]
pub async fn pick_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = app.dialog().file().blocking_pick_folder();
    Ok(match path {
        Some(tauri_plugin_dialog::FilePath::Path(p)) => Some(p.to_string_lossy().into_owned()),
        _ => None,
    })
}

/// Show a native file picker filtered to model files. Returns the chosen path or None.
#[tauri::command]
pub async fn pick_model_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = app
        .dialog()
        .file()
        .add_filter("3D Models", &["stl", "obj", "glb", "3mf"])
        .blocking_pick_file();
    Ok(match path {
        Some(tauri_plugin_dialog::FilePath::Path(p)) => Some(p.to_string_lossy().into_owned()),
        _ => None,
    })
}

/// Show a native file picker filtered to image files (backgrounds / custom
/// environments). Returns the chosen path or None.
#[tauri::command]
pub async fn pick_image_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = app
        .dialog()
        .file()
        .add_filter(
            "Images & HDR environments",
            &["jpg", "jpeg", "png", "webp", "hdr"],
        )
        .blocking_pick_file();
    Ok(match path {
        Some(tauri_plugin_dialog::FilePath::Path(p)) => Some(p.to_string_lossy().into_owned()),
        _ => None,
    })
}
/// Keep the executable and arguments under native control. Only send the
/// generated document to a supported local installation.
fn open_in_slicer(slicer: String, bytes: &[u8]) -> Result<String, String> {
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};

    let programs = std::env::var_os("ProgramFiles").ok_or("Windows Program Files unavailable")?;
    let exe = slicer_path(std::path::Path::new(&programs), &slicer)
        .ok_or_else(|| format!("{slicer} unavailable. Export a 3MF and open it manually."))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?;
    let path = std::env::temp_dir().join(format!("studio-{}.3mf", stamp.as_nanos()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    drop(file);
    std::process::Command::new(exe)
        .arg(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

fn slicer_path(programs: &std::path::Path, slicer: &str) -> Option<PathBuf> {
    let relative = match slicer {
        "OrcaSlicer" => "OrcaSlicer/orca-slicer.exe",
        "Bambu Studio" => "Bambu Studio/bambu-studio.exe",
        "PrusaSlicer" => "Prusa3D/PrusaSlicer/prusa-slicer.exe",
        "Cura" => "UltiMaker Cura/UltiMaker-Cura.exe",
        _ => return None,
    };
    let path = programs.join(relative);
    if path.is_file() {
        return Some(path);
    }
    if slicer != "Cura" {
        return None;
    }
    // Versioned installations coexist. Sort numerically so 5.10 wins over 5.9.
    std::fs::read_dir(programs)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_str()?.to_ascii_lowercase();
            let suffix = name.strip_prefix("ultimaker cura ")?;
            let parts = suffix
                .split('.')
                .map(str::parse::<u32>)
                .collect::<Result<Vec<_>, _>>()
                .ok()?;
            let exe = entry.path().join("Ultimaker-Cura.exe");
            exe.is_file().then_some((parts, exe))
        })
        .max_by_key(|(version, _)| version.clone())
        .map(|(_, exe)| exe)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cura_detects_latest_complete_version() {
        let dir = tempfile::tempdir().unwrap();
        for version in ["5.9", "5.10", "6.0", "testing"] {
            let folder = dir.path().join(format!("Ultimaker Cura {version}"));
            fs::create_dir(&folder).unwrap();
            if version != "6.0" {
                fs::write(folder.join("Ultimaker-Cura.exe"), []).unwrap();
            }
        }
        assert_eq!(
            slicer_path(dir.path(), "Cura"),
            Some(dir.path().join("Ultimaker Cura 5.10/Ultimaker-Cura.exe"))
        );
        assert_eq!(slicer_path(dir.path(), "unsupported"), None);
    }

    #[test]
    #[ignore = "Requires all four supported Windows desktop slicers"]
    fn installed_slicers() {
        let root = PathBuf::from(std::env::var_os("ProgramFiles").unwrap());
        for name in ["OrcaSlicer", "Bambu Studio", "PrusaSlicer", "Cura"] {
            assert!(slicer_path(&root, name).is_some(), "{name} missing");
        }
    }
}

/// Return the digest and model in one read so a concurrent edit cannot mismatch them.
#[tauri::command]
pub async fn index_model(path: String) -> Result<tauri::ipc::Response, String> {
    use sha2::{Digest, Sha256};
    tauri::async_runtime::spawn_blocking(move || {
        let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
        let mut bytes = vec![0; 32];
        std::io::Read::read_to_end(&mut file, &mut bytes).map_err(|e| e.to_string())?;
        let digest = Sha256::digest(&bytes[32..]);
        bytes[..32].copy_from_slice(&digest);
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}
