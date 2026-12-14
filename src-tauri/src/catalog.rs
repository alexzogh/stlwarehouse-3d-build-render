//! Local snapshots. Stage each walk separately so an interrupted or incomplete
//! scan can never delete records from the last complete snapshot.
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{fs, path::PathBuf};
type ResultDb<T> = anyhow::Result<T>;

pub(crate) fn database(name: &str) -> ResultDb<Connection> {
    let base = match std::env::var_os("STUDIO_TEST_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => dirs::data_local_dir()
            .ok_or_else(|| anyhow::anyhow!("Missing app data directory"))?
            .join("stlwarehouse-build-render"),
    };
    fs::create_dir_all(&base)?;
    let db = Connection::open(base.join(name))?;
    db.busy_timeout(std::time::Duration::from_secs(8))?;
    db.pragma_update(None, "foreign_keys", true)?;
    Ok(db)
}
fn open() -> ResultDb<Connection> {
    setup(database("library-v1.sqlite")?)
}
fn setup(db: Connection) -> ResultDb<Connection> {
    db.execute_batch(
        "PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS roots(root TEXT PRIMARY KEY, scanned INTEGER, skipped INTEGER);
        CREATE TABLE IF NOT EXISTS models(root TEXT REFERENCES roots ON DELETE CASCADE,
          path TEXT, search TEXT, size INTEGER, PRIMARY KEY(root,path)) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS by_path ON models(path);
        CREATE TABLE IF NOT EXISTS contents(path TEXT PRIMARY KEY,stamp INTEGER,size INTEGER,names TEXT);
        CREATE TABLE IF NOT EXISTS previews(path TEXT PRIMARY KEY,stamp INTEGER,size INTEGER,shape TEXT,image TEXT);
        CREATE INDEX IF NOT EXISTS by_shape ON previews(shape);",
    )?;
    Ok(db)
}
fn scan(db: &mut Connection, root: PathBuf) -> ResultDb<()> {
    anyhow::ensure!(
        root.is_absolute() && root.is_dir(),
        "Choose an accessible absolute folder"
    );
    let key = root
        .to_str()
        .ok_or_else(|| anyhow::anyhow!("Unsupported folder name"))?;
    let mut skipped = 0;
    db.execute_batch(
        "DROP TABLE IF EXISTS temp.stage;
      CREATE TEMP TABLE stage(path TEXT PRIMARY KEY,search TEXT,size INTEGER,stamp INTEGER) WITHOUT ROWID;",
    )?;
    let tx = db.transaction()?;
    let mut add = tx.prepare("INSERT INTO stage VALUES(?,?,?,?)")?;
    let mut dirs = vec![root.clone()];
    while let Some(dir) = dirs.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(v) => v,
            Err(e) if dir == root => return Err(e.into()),
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        for entry in entries {
            let Ok(entry) = entry else {
                skipped += 1;
                continue;
            };
            let Ok(meta) = entry.metadata() else {
                skipped += 1;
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
            } else if meta.is_file() && (super::batch::is_model_file(&path) || is_zip(&path)) {
                let Some(name) = path.to_str() else {
                    skipped += 1;
                    continue;
                };
                add.execute(params![name, name.to_lowercase(), meta.len(), stamp(&meta)])?;
            }
        }
    }

    drop(add);
    tx.execute(
        "INSERT INTO roots VALUES(?1,unixepoch(),?2)
        ON CONFLICT(root) DO UPDATE SET scanned=excluded.scanned,skipped=excluded.skipped",
        params![key, skipped],
    )?;
    if skipped == 0 {
        tx.execute(
            "DELETE FROM models WHERE root=? AND path NOT IN (SELECT path FROM stage)",
            [key],
        )?;
    }
    tx.execute(
        "INSERT INTO models SELECT ?1,path,search,size FROM stage WHERE true
        ON CONFLICT(root,path) DO UPDATE SET size=excluded.size WHERE models.size!=excluded.size",
        [key],
    )?;
    tx.execute_batch("DELETE FROM previews WHERE NOT EXISTS(SELECT 1 FROM models m WHERE m.path=previews.path)
       OR EXISTS(SELECT 1 FROM stage s WHERE s.path=previews.path AND (s.size!=previews.size OR s.stamp!=previews.stamp));")?;
    tx.execute_batch("DELETE FROM contents WHERE NOT EXISTS(SELECT 1 FROM models m WHERE m.path=contents.path)
       OR EXISTS(SELECT 1 FROM stage s WHERE s.path=contents.path AND (s.size!=contents.size OR s.stamp!=contents.stamp));")?;
    tx.commit()?;
    Ok(())
}
#[derive(Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Filters {
    format: String,
    similar_to: Option<String>,
    min_bytes: u64,
    max_bytes: Option<u64>,
}
fn page(
    db: &Connection,
    query: &str,
    offset: usize,
    root: Option<&str>,
    filters: Filters,
) -> ResultDb<Value> {
    let tx = db.unchecked_transaction()?;
    let roots = tx
        .prepare("SELECT root,scanned,skipped FROM roots ORDER BY root")?
        .query_map([], |row| {
            let path: String = row.get(0)?;
            let time: i64 = row.get(1)?;
            let errors: usize = row.get(2)?;
            Ok(json!({ "path":path, "time":time, "errors":errors }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let skipped: usize = tx.query_row(
        "SELECT coalesce(sum(skipped),0) FROM roots WHERE ?1 IS NULL OR root=?1",
        [root],
        |r| r.get(0),
    )?;
    // Single roots already have unique paths. Avoid a million-row temporary
    // distinct index and avoid grouping every page of a single snapshot.
    let combined = root.is_none() && roots.len() > 1;
    let scope = if root.is_some() {
        "root=?1"
    } else {
        "?1 IS NULL"
    };
    let count = if combined {
        "count(distinct path)"
    } else {
        "count(*)"
    };
    let indexed: usize = tx.query_row(
        &format!("SELECT {count} FROM models WHERE {scope}"),
        [root],
        |r| r.get(0),
    )?;
    let mut predicate = scope.to_owned();
    let mut values = vec![rusqlite::types::Value::from(root.map(str::to_owned))];
    if !query.is_empty() {
        predicate.push_str(" AND (instr(search,?)>0 OR path IN (SELECT path FROM contents WHERE instr(names,?)>0))");
        values.push(query.to_lowercase().into());
        values.push(query.to_lowercase().into());
    }
    if let Some(target) = filters.similar_to {
        predicate.push_str(" AND path IN (SELECT path FROM previews WHERE shape=(SELECT shape FROM previews WHERE path=?))");
        values.push(target.into());
    }
    if !filters.format.is_empty() {
        anyhow::ensure!(
            matches!(
                filters.format.as_str(),
                "stl" | "obj" | "glb" | "3mf" | "zip"
            ),
            "Unsupported model format"
        );
        predicate.push_str(" AND substr(search,-4)=?");
        values.push(format!(".{}", filters.format).into());
    }
    if filters.min_bytes > 0 {
        predicate.push_str(" AND size>=?");
        values.push(i64::try_from(filters.min_bytes)?.into());
    }
    if let Some(max) = filters.max_bytes {
        anyhow::ensure!(
            max >= filters.min_bytes,
            "Maximum must be at least the minimum size"
        );
        predicate.push_str(" AND size<=?");
        values.push(i64::try_from(max)?.into());
    }
    let total: usize = if values.len() == 1 {
        indexed
    } else {
        tx.query_row(
            &format!("SELECT {count} FROM models WHERE {predicate}"),
            rusqlite::params_from_iter(&values),
            |r| r.get(0),
        )?
    };
    let (size, group) = if combined {
        ("max(size)", "GROUP BY path")
    } else {
        ("size", "")
    };
    values.push(i64::try_from(offset)?.into());
    let sql = format!(
        "SELECT path,{size} FROM models WHERE {predicate} {group}
                       ORDER BY path LIMIT 60 OFFSET ?"
    );
    let mut rows = tx
        .prepare(&sql)?
        .query_map(rusqlite::params_from_iter(&values), |r| {
            Ok(json!({"path":r.get::<_,String>(0)?,"size":r.get::<_,u64>(1)?}))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut preview = tx.prepare("SELECT image,(SELECT count(*) FROM previews p WHERE p.shape=previews.shape) FROM previews WHERE path=?")?;
    for row in &mut rows {
        if let Some(record) = preview.query([row["path"].as_str().unwrap()])?.next()? {
            row["image"] = json!(record.get::<_, String>(0)?);
            row["similar"] = json!(record.get::<_, usize>(1)?);
        }
    }
    Ok(json!({"roots":roots,"rows":rows,"total":total,"indexed":indexed,"skipped":skipped}))
}
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> ResultDb<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn catalog_scan(folder: String) -> Result<(), String> {
    blocking(move || {
        static WALK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _lock = WALK
            .try_lock()
            .map_err(|_| anyhow::anyhow!("A library scan is already running"))?;
        scan(&mut open()?, folder.into())
    })
    .await
}
#[tauri::command]
pub async fn catalog_forget(folder: String) -> Result<(), String> {
    blocking(move || {
        let db=open()?;
        db.execute("DELETE FROM roots WHERE root=?", [&folder])?;
        db.execute("DELETE FROM previews WHERE NOT EXISTS(SELECT 1 FROM models m WHERE m.path=previews.path)",[])?;
        db.execute("DELETE FROM contents WHERE NOT EXISTS(SELECT 1 FROM models m WHERE m.path=contents.path)",[])?;
        stop_watch(&folder);
        Ok(())
    })
    .await
}
#[tauri::command]
pub async fn catalog_page(
    query: String,
    offset: usize,
    root: Option<String>,
    filters: Option<Filters>,
) -> Result<Value, String> {
    blocking(move || {
        page(
            &open()?,
            &query,
            offset,
            root.as_deref(),
            filters.unwrap_or_default(),
        )
    })
    .await
}

use notify::Watcher;
use std::{
    io::Read,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
fn stamp(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(-1, |t| t.as_nanos() as i64)
}
struct Active {
    root: String,
    _watch: notify::RecommendedWatcher,
    dirty: Arc<AtomicBool>,
}
static WATCH: Mutex<Option<Active>> = Mutex::new(None);
fn stop_watch(root: &str) {
    if let Ok(mut guard) = WATCH.lock() {
        if guard.as_ref().is_some_and(|w| w.root == root) {
            *guard = None;
        }
    }
}
fn watch(folder: String, action: &str) -> ResultDb<bool> {
    if action == "stop" {
        stop_watch(&folder);
        return Ok(false);
    }
    let mut guard = WATCH
        .lock()
        .map_err(|_| anyhow::anyhow!("Watch unavailable"))?;
    if action == "poll" {
        let active = guard
            .as_ref()
            .filter(|w| w.root == folder)
            .ok_or_else(|| anyhow::anyhow!("No active watch"))?;
        return Ok(active.dirty.swap(false, Ordering::Relaxed));
    }
    anyhow::ensure!(
        action == "start" && Path::new(&folder).is_absolute(),
        "Invalid watch"
    );
    let dirty = Arc::new(AtomicBool::new(true));
    let signal = dirty.clone();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if !matches!(event,Ok(e) if e.kind.is_access()) {
            signal.store(true, Ordering::Relaxed);
        }
    })?;
    watcher.watch(Path::new(&folder), notify::RecursiveMode::Recursive)?;
    *guard = Some(Active {
        root: folder,
        _watch: watcher,
        dirty,
    });
    Ok(true)
}
#[tauri::command]
pub async fn catalog_watch(folder: String, action: String) -> Result<bool, String> {
    blocking(move || watch(folder, &action)).await
}
fn preview_file(db: &Connection, path: String) -> ResultDb<()> {
    use base64::Engine;
    let file = Path::new(&path);
    let stl = path.to_lowercase().ends_with(".stl");
    anyhow::ensure!(
        stl || path.to_lowercase().ends_with(".3mf"),
        "Choose a binary STL or 3MF"
    );
    let meta = fs::metadata(file)?;
    anyhow::ensure!(meta.len() <= 100_000_000, "Preview file too large");
    let mut bytes = vec![];
    fs::File::open(file)?
        .take(100_000_001)
        .read_to_end(&mut bytes)?;
    anyhow::ensure!(bytes.len() as u64 == meta.len(), "File changed");
    let (shape, image) =
        super::engine::preview::render(&bytes, stl).map_err(|e| anyhow::anyhow!("{e}"))?;
    anyhow::ensure!(stamp(&meta) == stamp(&fs::metadata(file)?), "File changed");
    let encoded = base64::engine::general_purpose::STANDARD.encode(image);
    db.execute("INSERT OR REPLACE INTO previews SELECT ?1,?2,?3,?4,?5 WHERE EXISTS(SELECT 1 FROM models WHERE path=?1 AND size=?3)",params![path,stamp(&meta),meta.len(),shape,encoded])?;
    Ok(())
}
#[tauri::command]
pub async fn catalog_preview(path: String) -> Result<(), String> {
    blocking(move || preview_file(&open()?, path)).await
}
fn is_zip(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("zip"))
}
fn archive(path: &str) -> ResultDb<zip::ZipArchive<fs::File>> {
    anyhow::ensure!(is_zip(Path::new(path)), "Select ZIP");
    let file = fs::File::open(path)?;
    anyhow::ensure!(
        file.metadata()?.len() <= 512 * 1024 * 1024,
        "Archive exceeds 512 MiB"
    );
    let zip = zip::ZipArchive::new(file)?;
    anyhow::ensure!(zip.len() <= 10000, "Too many entries");
    Ok(zip)
}
fn member(entry: &zip::read::ZipFile<'_, fs::File>) -> bool {
    entry.is_file()
        && !entry.is_symlink()
        && entry.size() <= 100 * 1024 * 1024
        && entry.name().len() < 1024
        && entry
            .enclosed_name()
            .is_some_and(|p| super::batch::is_model_file(&p))
}
fn members(path: &str) -> ResultDb<Vec<Value>> {
    let mut zip = archive(path)?;
    let mut rows = vec![];
    for index in 0..zip.len() {
        let entry = zip.by_index_raw(index)?;
        if member(&entry) {
            rows.push(json!({"index":index,"name":entry.name(),"size":entry.size()}));
        }
    }
    Ok(rows)
}
#[tauri::command]
pub async fn archive_models(path: String) -> Result<Vec<Value>, String> {
    blocking(move || {
    let meta=fs::metadata(&path)?;
    let rows=members(&path)?;
    let names=rows.iter().filter_map(|r|r["name"].as_str()).collect::<Vec<_>>().join("\n").to_lowercase();
    open()?.execute("INSERT OR REPLACE INTO contents SELECT ?1,?2,?3,?4 WHERE EXISTS(SELECT 1 FROM models WHERE path=?1 AND size=?3)",params![path,stamp(&meta),meta.len(),names])?;
    Ok(rows)
 }).await
}
fn extract(path: &str, index: usize, name: &str) -> ResultDb<Vec<u8>> {
    let mut zip = archive(path)?;
    let entry = zip.by_index(index)?;
    anyhow::ensure!(
        member(&entry) && name == entry.name(),
        "Invalid archive selection"
    );
    let size = entry.size();
    let mut bytes = vec![];
    entry.take(size + 1).read_to_end(&mut bytes)?;
    anyhow::ensure!(bytes.len() as u64 == size, "Unexpected member length");
    Ok(bytes)
}
#[tauri::command]
pub async fn archive_open(
    path: String,
    index: usize,
    name: String,
) -> Result<tauri::ipc::Response, String> {
    blocking(move || extract(&path, index, &name))
        .await
        .map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshots_survive_restart_offline_and_overlapping_roots() -> ResultDb<()> {
        let d = tempfile::tempdir()?;
        let path = d.path().join("test.sqlite");
        let sub = d.path().join("Nested");
        fs::create_dir(&sub)?;
        for n in 0..125 {
            fs::write(sub.join(format!("{n}.STL")), [])?;
        }
        fs::write(sub.join("not.txt"), [])?;
        let mut db = setup(Connection::open(&path)?)?;
        scan(&mut db, d.path().to_owned())?;
        scan(&mut db, sub.clone())?;
        drop(db);
        let mut db = setup(Connection::open(path)?)?;
        assert_eq!(
            page(&db, "nested", 120, None, Filters::default())?["rows"]
                .as_array()
                .unwrap()
                .len(),
            5
        );
        assert_eq!(
            page(&db, ".stl", 0, None, Filters::default())?["total"],
            125
        );
        let filtered = page(
            &db,
            "",
            0,
            None,
            Filters {
                format: "stl".into(),
                max_bytes: Some(0),
                ..Default::default()
            },
        )?;
        assert_eq!(filtered["total"], 125);
        assert_eq!(
            page(
                &db,
                "",
                0,
                None,
                Filters {
                    min_bytes: 1,
                    ..Default::default()
                }
            )?["total"],
            0
        );
        fs::remove_file(sub.join("1.STL"))?;
        scan(&mut db, sub.clone())?;
        assert_eq!(
            page(&db, "", 0, sub.to_str(), Filters::default())?["total"],
            124
        );
        fs::rename(&sub, d.path().join("moved"))?;
        assert!(scan(&mut db, sub.clone()).is_err());
        assert_eq!(
            page(&db, "", 0, sub.to_str(), Filters::default())?["total"],
            124
        );
        Ok(())
    }

    #[test]
    fn local_inventory() -> ResultDb<()> {
        use std::io::BufRead;
        let Ok(file) = std::env::var("STUDIO_LIBRARY_FIXTURE") else {
            return Ok(());
        };
        let dir = tempfile::tempdir()?;
        let mut db = setup(Connection::open(dir.path().join("inventory.sqlite"))?)?;
        let start = std::time::Instant::now();
        let tx = db.transaction()?;
        tx.execute("INSERT INTO roots VALUES('test',unixepoch(),0)", [])?;
        let mut add = tx.prepare("INSERT INTO models VALUES('test',?,?,?)")?;
        for line in std::io::BufReader::new(fs::File::open(file)?).lines() {
            let (path, size, _): (String, u64, u64) = serde_json::from_str(&line?)?;
            add.execute(params![path, path.to_lowercase(), size])?;
        }
        drop(add);
        tx.commit()?;
        let build = start.elapsed();
        let now = std::time::Instant::now();
        let result = page(&db, ".STL", 200000, None, Filters::default())?;
        assert_eq!(result["rows"].as_array().unwrap().len(), 60);
        let elapsed = now.elapsed();
        let first = std::time::Instant::now();
        let _ = page(&db, "", 0, None, Filters::default())?;
        println!("First unfiltered page {:?}", first.elapsed());
        println!(
            "{} records, build {:?}, filtered page {:?}",
            result["indexed"], build, elapsed
        );
        Ok(())
    }
}

#[test]
fn archive_and_watch() -> ResultDb<()> {
    use std::io::Write;
    let tmp = tempfile::tempdir()?;
    let root = tmp.path().to_string_lossy().to_string();
    watch(root.clone(), "start")?;
    watch(root.clone(), "poll")?;
    let path = tmp.path().join("parts.zip");
    let mut zip = zip::ZipWriter::new(fs::File::create(&path)?);
    for name in ["folder/model.stl", "../bad.stl", "file.txt"] {
        zip.start_file(name, zip::write::SimpleFileOptions::default())?;
        zip.write_all(b"data")?;
    }
    drop(zip.finish()?);
    let path = path.to_str().unwrap();
    assert_eq!(members(path)?.len(), 1);
    assert_eq!(extract(path, 0, "folder/model.stl")?, b"data");
    assert!(extract(path, 1, "../bad.stl").is_err());
    for _ in 0..100 {
        std::thread::sleep(std::time::Duration::from_millis(50));
        if watch(root.clone(), "poll")? {
            stop_watch(&root);
            return Ok(());
        }
    }
    stop_watch(&root);
    anyhow::bail!("No filesystem notification")
}
#[test]
fn network_sample() -> ResultDb<()> {
    let Some(root) = std::env::var_os("STUDIO_NAS_FIXTURE") else {
        return Ok(());
    };
    let mut db = setup(Connection::open_in_memory()?)?;
    scan(&mut db, root.into())?;
    let count: i64 = db.query_row("SELECT count(*) FROM models", [], |r| r.get(0))?;
    assert!(count > 0);
    println!("Network snapshot {count} models");
    Ok(())
}
