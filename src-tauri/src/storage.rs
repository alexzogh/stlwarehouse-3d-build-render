use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;

/// Stage on the destination volume so that replacing the directory entry is atomic.
fn replace_with(path: &Path, write: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut stage = tempfile::NamedTempFile::new_in(parent)?;
    write(stage.as_file_mut())?;
    stage.as_file().sync_all()?;
    // Windows can reject the next replacement while a previous file handle is open.
    let closed = stage.into_temp_path();
    static COMMIT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = COMMIT
        .lock()
        .map_err(|_| io::Error::other("File commit lock failed"))?;
    closed.persist(path).map_err(|error| error.error)?;
    Ok(())
}

pub fn save(path: &Path, bytes: &[u8]) -> Result<(), String> {
    replace_with(path, |file| file.write_all(bytes))
        .map_err(|e| format!("Could not save {}: {e}", path.display()))
}

pub fn checkpoint(folder: &Path, bytes: &[u8]) -> Result<(), String> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| "Recovery file lock failed")?;
    fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let current = folder.join("autosave.swh");
    if current.is_file() {
        replace_with(&folder.join("previous.swh"), |file| {
            io::copy(&mut File::open(&current)?, file)?;
            Ok(())
        })
        .map_err(|e| format!("Could not back up autosave: {e}"))?;
    }
    save(&current, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_write_preserves_original_and_cleans_staging_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("assembly.swh");
        save(&path, b"original").unwrap();
        let result = replace_with(&path, |file| {
            file.write_all(b"incomplete")?;
            Err(io::Error::other("simulated full disk"))
        });
        assert!(result.is_err());
        assert_eq!(fs::read(&path).unwrap(), b"original");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn concurrent_writes_leave_one_complete_document() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("scene.swh");
        std::thread::scope(|scope| {
            for id in 0..4 {
                let output = path.clone();
                scope.spawn(move || {
                    for _ in 0..25 {
                        save(&output, &vec![id; 65536]).unwrap();
                    }
                });
            }
        });
        let bytes = fs::read(path).unwrap();
        assert_eq!(bytes.len(), 65536);
        assert!(bytes.iter().all(|b| *b == bytes[0]));
    }

    #[test]
    fn recovery_retains_the_last_two_completed_snapshots() {
        let dir = tempfile::tempdir().unwrap();
        for n in 1..=3 {
            checkpoint(dir.path(), &[n]).unwrap();
        }
        assert_eq!(fs::read(dir.path().join("previous.swh")).unwrap(), [2]);
        assert_eq!(fs::read(dir.path().join("autosave.swh")).unwrap(), [3]);
    }
}
