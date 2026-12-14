//! Commit one model at a time. SQLite rolls incomplete transactions back on restart.
use anyhow::{ensure, Result};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

fn setup(db: Connection) -> Result<Connection> {
    db.execute_batch(
        "PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,header TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS items(job TEXT REFERENCES jobs ON DELETE CASCADE,
 model TEXT,status TEXT,proof TEXT, PRIMARY KEY(job,model)) WITHOUT ROWID;",
    )?;
    Ok(db)
}
async fn run<T: Send + 'static>(
    work: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        work(&mut setup(super::catalog::database("queue-v1.sqlite")?)?)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}
fn record(db: &Connection, id: &str, model: &str, status: &str, proof: &Value) -> Result<()> {
    ensure!(matches!(status, "done" | "failed"), "Unknown model state");
    db.execute(
        "INSERT OR REPLACE INTO items VALUES(?,?,?,?)",
        params![id, model, status, proof.to_string()],
    )?;
    Ok(())
}
fn start(db: &mut Connection, mut job: Value) -> Result<()> {
    let tx = db.transaction()?;
    let items = job["items"].take();
    let proofs = job["proofs"].take();
    let id = job["output"]
        .as_str()
        .ok_or_else(|| anyhow::anyhow!("Missing output folder"))?;
    tx.execute(
        "INSERT INTO jobs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET header=excluded.header",
        params![id, job.to_string()],
    )?;
    tx.execute("DELETE FROM items WHERE job=?", [id])?;
    for (model, status) in items
        .as_object()
        .ok_or_else(|| anyhow::anyhow!("Invalid batch history"))?
    {
        record(
            &tx,
            id,
            model,
            status.as_str().unwrap_or_default(),
            &proofs[model],
        )?;
    }
    tx.execute(
        "DELETE FROM jobs WHERE rowid NOT IN (SELECT rowid FROM jobs ORDER BY rowid DESC LIMIT 8)",
        [],
    )?;
    tx.commit()?;
    Ok(())
}
fn load(db: &mut Connection) -> Result<Vec<Value>> {
    let tx = db.transaction()?;
    let mut jobs = Vec::new();
    let mut headers = tx.prepare("SELECT header FROM jobs ORDER BY rowid DESC")?;
    let mut items = tx.prepare("SELECT model,status,proof FROM items WHERE job=?")?;
    for row in headers.query_map([], |r| r.get::<_, String>(0))? {
        let mut job: Value = serde_json::from_str(&row?)?;
        job["items"] = json!({});
        job["proofs"] = json!({});
        let mut rows = items.query([job["output"].as_str()])?;
        while let Some(row) = rows.next()? {
            let key: String = row.get(0)?;
            job["items"][&key] = Value::String(row.get(1)?);
            let proof: Value = serde_json::from_str(&row.get::<_, String>(2)?)?;
            if !proof.is_null() {
                job["proofs"][key] = proof;
            }
        }
        jobs.push(job);
    }
    Ok(jobs)
}
#[tauri::command]
pub async fn queue_load() -> Result<Vec<Value>, String> {
    run(load).await
}
#[tauri::command]
pub async fn queue_start(job: Value) -> Result<(), String> {
    run(move |db| start(db, job)).await
}
#[tauri::command]
pub async fn queue_record(
    id: String,
    model: String,
    status: String,
    proof: Value,
) -> Result<(), String> {
    run(move |db| record(db, &id, &model, &status, &proof)).await
}
#[tauri::command]
pub fn memory_available() -> u64 {
    let mut system = sysinfo::System::new();
    system.refresh_memory_specifics(sysinfo::MemoryRefreshKind::nothing().with_ram());
    system.available_memory()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn process_interruption() -> Result<()> {
        const CHILD: &str = "STUDIO_QUEUE_CRASH_FIXTURE";
        if let Some(path) = std::env::var_os(CHILD) {
            let mut db = setup(Connection::open(path)?)?;
            start(&mut db, json!({"output":"test","items":{},"proofs":{}}))?;
            record(&db, "test", "first", "done", &json!({"input":"first"}))?;
            let tx = db.transaction()?;
            record(&tx, "test", "second", "done", &json!({"input":"second"}))?;
            // Simulate process loss before SQLite commits the second result.
            std::process::exit(77);
        }
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("queue.db");
        let exit = std::process::Command::new(std::env::current_exe()?)
            .args(["--exact", "queue::tests::process_interruption"])
            .env(CHILD, &path)
            .status()?;
        assert_eq!(exit.code(), Some(77));
        let jobs = load(&mut setup(Connection::open(path)?)?)?;
        assert_eq!(jobs[0]["items"], json!({"first":"done"}));
        Ok(())
    }
    #[test]
    fn recovery_and_retention() -> Result<()> {
        let folder = tempfile::tempdir()?;
        let path = folder.path().join("queue");
        let mut db = setup(Connection::open(&path)?)?;
        for i in 0..10 {
            start(
                &mut db,
                json!({"output":i.to_string(),"items":{},"proofs":{}}),
            )?;
        }
        let proof = json!({"input":"a","outputs":[{"path":"b","hash":"c"}]});
        record(&db, "9", "model", "done", &proof)?;
        assert!(start(
            &mut db,
            json!({"output":"9","items":{"model":"bad"},"proofs":{}})
        )
        .is_err());
        drop(db);
        let history = load(&mut setup(Connection::open(&path)?)?)?;
        assert_eq!(history.len(), 8);
        assert_eq!(history[0]["proofs"]["model"], proof);
        assert_eq!(history[0]["items"]["model"], "done");
        Ok(())
    }
}
