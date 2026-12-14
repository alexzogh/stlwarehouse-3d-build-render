mod batch;
mod catalog;
mod queue;
mod engine;
#[cfg(target_os = "macos")]
mod macos;
mod presets;
mod project;
mod slicer;
mod storage;
mod video;

#[tauri::command]
async fn run_engine(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected binary input".into());
    };
    let data = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || engine::process(&data))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_string())
}

use std::sync::Mutex;

/// CLI arguments captured at startup.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliArgs {
    /// Input path: a model file or a folder of models.
    pub input_path: Option<String>,
    /// Whether input_path points at a folder (batch mode).
    pub is_folder: bool,
    /// Optional preset name to apply.
    pub preset: Option<String>,
}

/// Managed application state.
#[derive(Debug, Default)]
pub struct AppState {
    pub cli: Mutex<CliArgs>,
    open_projects: Mutex<Vec<String>>,
}

/// Parse `std::env::args()` into a CliArgs structure.
///
/// Supported forms:
///   pretty-stl-viewer-rs [path] [--preset NAME]
/// where `path` is either a model file (.stl/.obj/.glb/.3mf) or a folder.
fn parse_cli_args() -> CliArgs {
    let mut args = CliArgs::default();
    let raw: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < raw.len() {
        let a = &raw[i];
        match a.as_str() {
            "--preset" | "-p" => {
                if i + 1 < raw.len() {
                    args.preset = Some(raw[i + 1].clone());
                    i += 1;
                }
            }
            "--batch" | "-b" => {
                if i + 1 < raw.len() {
                    args.input_path = Some(raw[i + 1].clone());
                    args.is_folder = true;
                    i += 1;
                }
            }
            other => {
                if !other.starts_with('-') && args.input_path.is_none() {
                    let path = std::path::PathBuf::from(other);
                    args.is_folder = path.is_dir();
                    args.input_path = Some(other.to_string());
                }
            }
        }
        i += 1;
    }
    args
}

/// Return the CLI arguments captured at startup.
#[tauri::command]
fn get_cli_args(state: tauri::State<AppState>) -> CliArgs {
    state.cli.lock().unwrap().clone()
}

#[tauri::command]
fn take_open_projects(state: tauri::State<AppState>) -> Vec<String> {
    std::mem::take(&mut *state.open_projects.lock().unwrap())
}

/// Log a message from the frontend to the Rust-side logger.
#[tauri::command]
fn log_from_frontend(message: String) {
    log::info!("[frontend] {}", message);
}

/// Append a diagnostic line to a file in the per-app local data dir.
///
/// Release builds have no console, so frontend diagnostics (e.g. the WebGL
/// renderer string that tells us whether WebView2 is on the GPU or a software
/// rasterizer) would otherwise be invisible. This writes them somewhere we can
/// read them back. Best-effort: never fails the caller.
#[tauri::command]
fn save_diag(line: String) {
    use std::io::Write;
    let dir = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("stlwarehouse-build-render");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("diag.txt"))
    {
        let _ = writeln!(f, "{}", line);
    }
}

/// Open a URL in the default browser (Windows: rundll32).
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    log::info!("[open_url] {}", url);
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();

    let cli = parse_cli_args();
    if let Some(ref p) = cli.input_path {
        log::info!("CLI input path detected: {} (folder={})", p, cli.is_folder);
    }

    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(macos::menu).on_menu_event(macos::menu_event);

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(AppState {
            cli: Mutex::new(cli),
            ..AppState::default()
        })
        .invoke_handler(tauri::generate_handler![
            run_engine,
            get_cli_args,
            take_open_projects,
            #[cfg(target_os = "macos")]
            macos::confirm_project_replace,
            video::video_begin,
            video::video_frame,
            video::video_end,
            log_from_frontend,
            save_diag,
            open_url,
            presets::list_presets,
            presets::load_preset,
            presets::save_preset,
            presets::delete_preset,
            presets::rename_preset,
            batch::list_models_in_folder,
            catalog::catalog_watch,
            catalog::catalog_preview,
            catalog::archive_models,
            catalog::archive_open,
            catalog::catalog_scan,
            catalog::catalog_page,
            catalog::catalog_forget,
            queue::queue_load,
            queue::queue_start,
            queue::queue_record,
            queue::memory_available,
            batch::read_model_file,
            batch::read_model_bytes,
            batch::file_digest,
            batch::index_model,
            batch::write_output,
            batch::pick_folder,
            batch::pick_model_file,
            batch::pick_image_file,
            project::pick_project_file,
            project::read_project_file,
            project::checkpoint_bytes,
            project::recovery_bytes,
            project::save_autosave,
            project::load_autosave,
            project::has_autosave,
            project::clear_autosave
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            match _event {
                tauri::RunEvent::Exit => video::cancel_active(),
                _ => macos::open_projects(_app, _event),
            }
        });
}
