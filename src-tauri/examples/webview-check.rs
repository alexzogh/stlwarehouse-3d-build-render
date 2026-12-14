//! Exercise the same IPC handlers and bundled assets without a debugging port.
include!("../src/lib.rs");

#[tauri::command]
fn finish_test(app: tauri::AppHandle, message: String, passed: bool) {
    println!("{message}");
    use tauri::Manager;
    if !passed {
        app.exit(1);
        return;
    }
    // Destroy the webview on the event loop before the last window exits.
    let window = app.get_webview_window("main").unwrap();
    window.close().unwrap();
}

// Replace only the interactive Save As dialog with a temporary output path.
#[tauri::command(rename = "write_output")]
async fn test_output(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<String>, String> {
    use base64::Engine;
    let header = request.headers().get("x-studio-output").unwrap();
    let raw = base64::engine::general_purpose::STANDARD
        .decode(header.as_bytes())
        .unwrap();
    let meta: serde_json::Value = serde_json::from_slice(&raw).unwrap();
    if meta["kind"] != "Dialog" {
        let result = batch::write_output(app, request).await;
        if result.is_ok()
            && std::env::var("STUDIO_RESTART").as_deref() == Ok("interrupt")
            && meta["name"].as_str().unwrap_or_default().ends_with(".png")
        {
            static IMAGES: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
            if IMAGES.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 2 {
                std::process::exit(77);
            }
        }
        return result;
    }
    let name = meta["name"].as_str().unwrap();
    assert!(matches!(
        name,
        "scene.3mf" | "project.swh" | "studio.png" | "turntable.mp4"
    ));
    let path = std::path::PathBuf::from(std::env::var("STUDIO_TEST_DIR").unwrap()).join(name);
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("No bytes".into());
    };
    storage::save(&path, bytes)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

mod timed {
    #[tauri::command(rename = "run_engine")]
    pub async fn measure(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
        let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
            return Err("No packet".into());
        };
        let len = u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
        let meta: serde_json::Value = serde_json::from_slice(&bytes[4..4 + len]).unwrap();
        let now = std::time::Instant::now();
        let size = bytes.len();
        let result = super::run_engine(request).await;
        println!(
            "{} {} bytes {} ms",
            meta["operation"],
            size,
            now.elapsed().as_millis()
        );
        result
    }
}

#[tauri::command(rename = "pick_project_file")]
fn test_pick() -> String {
    format!("{}/project.swh", std::env::var("STUDIO_TEST_DIR").unwrap())
}
#[tauri::command(rename = "pick_folder")]
fn test_pick_folder() -> String {
    format!(
        "{}/Bâtch fixtures #1",
        std::env::var("STUDIO_TEST_DIR").unwrap()
    )
}

fn main() {
    let directory = std::env::var("STUDIO_TEST_DIR").expect("Use tools/desktop-test.mjs");
    let script = include_str!("../../tools/desktop-fixture.js")
        .replace(
            "__RESTART__",
            &serde_json::to_string(&std::env::var("STUDIO_RESTART").unwrap_or_default()).unwrap(),
        )
        .replace(
            "__OUTPUT_DIRECTORY__",
            &serde_json::to_string(&directory).unwrap(),
        )
        .replace(
            "__EXPECT_NATIVE_FFMPEG__",
            if std::env::var_os("STUDIO_TEST_VIDEO_FALLBACK").is_some() {
                "false"
            } else {
                "true"
            },
        );
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows[0].visible = cfg!(target_os = "macos");
    #[cfg(target_os = "macos")]
    {
        context.config_mut().app.windows[0].incognito = true;
    }
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            get_cli_args,
            take_open_projects,
            video::video_begin,
            video::video_frame,
            video::video_end,
            timed::measure,
            test_output,
            test_pick,
            test_pick_folder,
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
            batch::read_model_bytes,
            batch::file_digest,
            presets::list_presets,
            finish_test
        ])
        .on_page_load(move |window, event| {
            if matches!(event.event(), tauri::webview::PageLoadEvent::Finished) {
                window.eval(&script).unwrap();
            }
        })
        .run(context)
        .expect("Desktop webview failed");
}
