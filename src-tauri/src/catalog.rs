//! Read-only discovery for large model trees. Keep paths in Rust and page
//! search results without loading meshes, thumbnails or project contents.
use serde::Serialize;
use std::{fs, path::PathBuf, sync::RwLock};

#[derive(Serialize)]
struct Entry {
    path: String,
    size: u64,
    #[serde(skip)]
    key: String,
}
#[derive(Default)]
struct Index {
    entries: Vec<Entry>,
    skipped: usize,
}
static INDEX: RwLock<Option<Index>> = RwLock::new(None);
impl Index {
    fn add(&mut self, path: String, size: u64) {
        let key = path.to_lowercase();
        self.entries.push(Entry { path, size, key });
    }
    fn page(&self, query: &str, offset: usize) -> serde_json::Value {
        let query = query.to_lowercase();
        let mut count = 0;
        let mut rows = vec![];
        for entry in &self.entries {
            if entry.key.contains(&query) {
                if count >= offset && rows.len() < 60 {
                    rows.push(entry);
                }
                count += 1;
            }
        }
        serde_json::json!({"rows":rows,"total":count,"indexed":self.entries.len(),"skipped":self.skipped})
    }
}
fn scan(root: PathBuf) -> Result<Index, String> {
    let mut index = Index::default();
    let mut dirs = vec![root.clone()];
    while let Some(dir) = dirs.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(v) => v,
            Err(e) if dir == root => return Err(e.to_string()),
            Err(_) => {
                index.skipped += 1;
                continue;
            }
        };
        for entry in entries {
            let Ok(entry) = entry else {
                index.skipped += 1;
                continue;
            };
            let Ok(meta) = entry.metadata() else {
                index.skipped += 1;
                continue;
            };
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    continue;
                }
            }
            if meta.is_symlink()
                || entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with(['.', '#', '$', '@'])
            {
                continue;
            }
            let path = entry.path();
            if meta.is_dir() {
                dirs.push(path);
            } else if meta.is_file() && super::batch::is_model_file(&path) {
                index.add(path.to_string_lossy().into_owned(), meta.len());
            }
        }
    }
    Ok(index)
}
#[tauri::command]
pub async fn catalog_scan(folder: String) -> Result<(), String> {
    let index = tauri::async_runtime::spawn_blocking(move || scan(PathBuf::from(folder)))
        .await
        .map_err(|e| e.to_string())??;
    *INDEX.write().map_err(|_| "Library unavailable")? = Some(index);
    Ok(())
}
#[tauri::command]
pub async fn catalog_page(query: String, offset: usize) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let guard = INDEX.read().map_err(|_| "Library unavailable")?;
        Ok(guard
            .as_ref()
            .ok_or("Scan a folder first")?
            .page(&query, offset))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paging() {
        let root = tempfile::tempdir().unwrap();
        let sub = root.path().join("Nested");
        fs::create_dir(&sub).unwrap();
        for n in 0..125 {
            fs::write(sub.join(format!("{n}.STL")), []).unwrap();
        }
        fs::write(sub.join("other.txt"), []).unwrap();
        let i = scan(root.path().to_owned()).unwrap();
        assert_eq!(i.page("nested", 120)["rows"].as_array().unwrap().len(), 5);
        assert_eq!(i.page(".stl", 0)["total"], 125);
    }
    #[test]
    fn local_inventory() {
        use std::io::BufRead;
        let Ok(file) = std::env::var("STUDIO_LIBRARY_FIXTURE") else {
            return;
        };
        let now = std::time::Instant::now();
        let mut index = Index::default();
        for line in std::io::BufReader::new(fs::File::open(file).unwrap()).lines() {
            let (path, size, _): (String, u64, u64) = serde_json::from_str(&line.unwrap()).unwrap();
            index.add(path, size);
        }
        let elapsed = now.elapsed();
        let query = std::time::Instant::now();
        let page = index.page(".STL", 200000);
        assert_eq!(page["rows"].as_array().unwrap().len(), 60);
        assert_eq!(index.page("", 0)["total"], index.entries.len());
        assert_eq!(index.page("!nonexistent-fixture!", 0)["total"], 0);
        println!(
            "{} real entries loaded {:?}, 3 searches {:?}, STL count {}",
            index.entries.len(),
            elapsed,
            query.elapsed(),
            page["total"]
        );
    }
}
