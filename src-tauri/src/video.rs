//! Stream frames with backpressure to a locally installed FFmpeg executable.
//! No shell, user-supplied command line, or persistent video scratch directory.
use std::{
    io::Write,
    process::{Child, Command, Stdio},
    sync::Mutex,
};

#[cfg(any(windows, target_os = "macos"))]
use std::path::PathBuf;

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

#[cfg(target_os = "macos")]
pub(crate) fn cancel_active() {
    if let Ok(mut slot) = VIDEO.try_lock() {
        let _ = slot.take();
    }
}

#[cfg(windows)]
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

#[cfg(target_os = "macos")]
fn executable() -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;

    // Finder launches commonly inherit only system PATH entries.
    let adjacent = std::env::current_exe()
        .ok()
        .map(|exe| exe.with_file_name("ffmpeg"));
    let prefixes = ["/opt/homebrew/bin", "/opt/local/bin", "/usr/local/bin"];
    let path = std::env::var_os("PATH").unwrap_or_default();
    adjacent
        .into_iter()
        .chain(
            prefixes
                .into_iter()
                .map(PathBuf::from)
                .chain(std::env::split_paths(&path))
                .filter(|dir| dir.is_absolute())
                .map(|dir| dir.join("ffmpeg")),
        )
        .find(|candidate| {
            candidate.metadata().is_ok_and(|metadata| {
                metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
            }) && encoder_starts(candidate)
        })
}

#[cfg(target_os = "macos")]
fn encoder_starts(executable: &std::path::Path) -> bool {
    use std::time::{Duration, Instant};

    let Ok(mut child) = Command::new(executable)
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    // App launches can inherit a path to an encoder that macOS blocks at
    // startup. Probe before sending frames so the bundled encoder can take over.
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                return false;
            }
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
fn executable() -> Option<std::path::PathBuf> {
    None
}

#[tauri::command]
pub async fn video_begin(fps: u32) -> Result<bool, String> {
    if !(1..=120).contains(&fps) {
        return Err("Invalid frame rate".into());
    }
    #[cfg(target_os = "macos")]
    let candidate = tauri::async_runtime::spawn_blocking(executable)
        .await
        .map_err(|error| error.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let candidate = executable();
    let Some(exe) = candidate else {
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

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt};

    #[test]
    fn blocked_encoder_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let executable = dir.path().join("ffmpeg");
        fs::write(&executable, "#!/bin/sh\nexec /bin/sleep 30\n").unwrap();
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(!encoder_starts(&executable));
        assert!(encoder_starts(std::path::Path::new("/usr/bin/true")));
    }
}
