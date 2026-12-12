//! Stream frames with backpressure to a locally installed FFmpeg executable.
//! No shell, user-supplied command line, or persistent video scratch directory.
use std::{
    io::Write,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
};

struct Job {
    child: Child,
    folder: tempfile::TempDir,
}
impl Drop for Job {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
static VIDEO: Mutex<Option<Job>> = Mutex::new(None);

fn executable() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        candidates.push(exe.with_file_name("ffmpeg.exe"));
    }
    if let Some(root) = std::env::var_os("ProgramFiles") {
        candidates.push(PathBuf::from(root).join("ffmpeg/bin/ffmpeg.exe"));
    }
    if let Some(root) = dirs::data_local_dir() {
        candidates.push(root.join("Microsoft/WinGet/Links/ffmpeg.exe"));
    }
    candidates.into_iter().find(|p| p.is_file())
}

#[tauri::command]
pub async fn video_begin(fps: u32) -> Result<bool, String> {
    if !(1..=120).contains(&fps) {
        return Err("Invalid frame rate".into());
    }
    let Some(exe) = executable() else {
        return Ok(false);
    };
    let mut slot = VIDEO.lock().map_err(|_| "Encoder unavailable")?;
    if slot.is_some() {
        return Err("Encoder in use".into());
    }
    let folder = tempfile::tempdir().map_err(|e| e.to_string())?;
    let mut cmd = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let child = cmd
        .current_dir(folder.path())
        .args([
            "-nostdin",
            "-v",
            "error",
            "-f",
            "image2pipe",
            "-framerate",
            &fps.to_string(),
            "-c:v",
            "png",
            "-i",
            "pipe:0",
            "-vf",
            "pad=ceil(iw/2)*2:ceil(ih/2)*2",
            "-an",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "16",
            "-preset",
            "fast",
            "-movflags",
            "+faststart",
            "out.mp4",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    *slot = Some(Job { child, folder });
    Ok(true)
}
#[tauri::command]
pub async fn video_frame(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Missing frame".into());
    };
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("Expected PNG".into());
    }
    let frame = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut slot = VIDEO.lock().map_err(|_| "Encoder unavailable")?;
        let job = slot.as_mut().ok_or("No active video")?;
        job.child
            .stdin
            .as_mut()
            .ok_or("Encoder closed")?
            .write_all(&frame)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn video_end(cancel: bool) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut job = VIDEO
            .lock()
            .map_err(|_| "Encoder unavailable")?
            .take()
            .ok_or("No active video")?;
        if cancel {
            return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
        }
        drop(job.child.stdin.take());
        if !job.child.wait().map_err(|e| e.to_string())?.success() {
            return Err("FFmpeg failed to encode H.264".into());
        }
        let bytes = std::fs::read(job.folder.path().join("out.mp4")).map_err(|e| e.to_string())?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}
