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
        CREATE INDEX IF NOT EXISTS by_path ON models(path);",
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
      CREATE TEMP TABLE stage(path TEXT PRIMARY KEY,search TEXT,size INTEGER) WITHOUT ROWID;",
    )?;
    let tx = db.transaction()?;
    let mut add = tx.prepare("INSERT INTO stage VALUES(?,?,?)")?;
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
            } else if meta.is_file() && super::batch::is_model_file(&path) {
                let Some(name) = path.to_str() else {
                    skipped += 1;
                    continue;
                };
                add.execute(params![name, name.to_lowercase(), meta.len()])?;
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
    tx.commit()?;
    Ok(())
}
#[derive(Default, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Filters {
    format: String,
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
        predicate.push_str(" AND instr(search,?)>0");
        values.push(query.to_lowercase().into());
    }
    if !filters.format.is_empty() {
        anyhow::ensure!(
            matches!(filters.format.as_str(), "stl" | "obj" | "glb" | "3mf"),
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
    let rows = tx
        .prepare(&sql)?
        .query_map(rusqlite::params_from_iter(&values), |r| {
            Ok(json!({"path":r.get::<_,String>(0)?,"size":r.get::<_,u64>(1)?}))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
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
        open()?.execute("DELETE FROM roots WHERE root=?", [folder])?;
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
