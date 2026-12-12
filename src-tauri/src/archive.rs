//! Project graph validation, content-addressed compression and library fingerprints.
use super::*;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::sync::Mutex;
type Cache = HashMap<[u8; 32], Vec<u8>>;
static PREVIOUS: Mutex<Option<Cache>> = Mutex::new(None);
const LIMIT: usize = 128 * 1024 * 1024;

fn verify(
    node: &Value,
    meshes: &[Value],
    files: &HashMap<&str, &[u8]>,
    seen: &mut Vec<bool>,
) -> Result<()> {
    if node["type"] == "Mesh" {
        let i = node["userData"]["geometryRecord"]
            .as_u64()
            .ok_or("Missing mesh reference")? as usize;
        let mesh = meshes.get(i).ok_or("Unknown mesh reference")?;
        if seen[i] {
            return Err("Repeated mesh reference".into());
        }
        seen[i] = true;
        let path = mesh["bin"].as_str().ok_or("Missing mesh path")?;
        let data = files.get(path).ok_or("Missing geometry")?;
        if data.len() < 8 {
            return Err("Truncated geometry".into());
        }
        let n = u32::from_le_bytes(data[..4].try_into()?) as usize;
        let k = u32::from_le_bytes(data[4..8].try_into()?) as usize;
        if n == 0 || !k.is_multiple_of(3) || 8 + 12 * n + 4 * k != data.len() {
            return Err("Invalid geometry record".into());
        }
        for v in data[8..8 + 12 * n].chunks_exact(4) {
            if !f32::from_le_bytes(v.try_into()?).is_finite() {
                return Err("Non-finite vertex".into());
            }
        }
        for id in data[8 + 12 * n..].chunks_exact(4) {
            if u32::from_le_bytes(id.try_into()?) as usize >= n {
                return Err("Missing vertex".into());
            }
        }
        if let Some(attrs) = mesh["attributes"].as_object() {
            for attr in attrs.values() {
                let size = attr["size"].as_u64().ok_or("Missing attribute size")?;
                let width = match attr["type"].as_str().unwrap_or("") {
                    "Float32Array" | "Uint32Array" | "Int32Array" => 4,
                    "Int16Array" | "Uint16Array" => 2,
                    "Float64Array" => 8,
                    "Int8Array" | "Uint8Array" | "Uint8ClampedArray" => 1,
                    _ => return Err("Unknown attribute type".into()),
                };
                if !(1..=16).contains(&size)
                    || files
                        .get(attr["path"].as_str().ok_or("Missing attribute path")?)
                        .is_none_or(|v| v.len() != n * size as usize * width)
                {
                    return Err("Invalid attribute buffer".into());
                }
            }
        }
    }
    if let Some(children) = node["children"].as_array() {
        for child in children {
            verify(child, meshes, files, seen)?;
        }
    }
    Ok(())
}

pub(super) fn save(descriptors: &[(String, usize)], mut input: &[u8]) -> Result<Vec<u8>> {
    let mut files = HashMap::new();
    for (name, len) in descriptors {
        if files
            .insert(name.as_str(), take(&mut input, *len)?)
            .is_some()
        {
            return Err("Duplicate file".into());
        }
    }
    if !input.is_empty() {
        return Err("Unexpected project bytes".into());
    }
    let graph: Value = serde_json::from_slice(
        files
            .get("project.json")
            .ok_or("Missing project manifest")?,
    )?;
    let objects = graph["objects"]
        .as_array()
        .ok_or("Missing project objects")?;
    if graph["version"] != 2
        || graph["format"] != "swh-project"
        || objects.is_empty()
        || graph["mmPerUnit"].as_f64().unwrap_or(0.) <= 0.
    {
        return Err("Invalid project".into());
    }
    for object in objects {
        let meshes = object["meshes"]
            .as_array()
            .ok_or("Missing project geometry")?;
        let mut seen = vec![false; meshes.len()];
        verify(&object["tree"]["object"], meshes, &files, &mut seen)?;
        if seen.contains(&false) {
            return Err("Unreferenced geometry".into());
        }
    }
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    entry(&mut zip, "project.json")?;
    serde_json::to_writer(&mut zip, &graph)?;
    // Cache only compressed geometry from the previous save. Each snapshot remains standalone.
    let mut lock = PREVIOUS.lock().map_err(|_| "Project cache unavailable")?;
    let mut previous = lock.take().unwrap_or_default();
    let mut next = Cache::new();
    let mut retained = 0;
    for (name, _) in descriptors {
        if name == "project.json" {
            continue;
        }
        let bytes = files[name.as_str()];
        if bytes.len() < 4096 || bytes.len() > LIMIT {
            entry(&mut zip, name)?;
            zip.write_all(bytes)?;
            continue;
        }
        let key: [u8; 32] = Sha256::digest(bytes).into();
        if let std::collections::hash_map::Entry::Vacant(slot) = next.entry(key) {
            let packed = if let Some(last) = previous.remove(&key) {
                last
            } else {
                let mut part = ZipWriter::new(Cursor::new(Vec::new()));
                entry(&mut part, "mesh")?;
                part.write_all(bytes)?;
                part.finish()?.into_inner()
            };
            retained += packed.len();
            slot.insert(packed);
        }
        let mut cached = zip::ZipArchive::new(Cursor::new(&next[&key]))?;
        zip.raw_copy_file_rename(cached.by_index(0)?, name)?;
        if retained > LIMIT {
            retained -= next.remove(&key).unwrap().len();
        }
    }
    *lock = Some(next);
    Ok(zip.finish()?.into_inner())
}

pub(super) fn fingerprint(mesh: &Mesh) -> Result<Vec<u8>> {
    // Ignore translation, vertex indexing, winding and triangle storage order.
    let mut origin = [f64::INFINITY; 3];
    for point in &mesh.points {
        for i in 0..3 {
            origin[i] = origin[i].min(point[i]);
        }
    }
    let quantized: Vec<_> = mesh
        .points
        .iter()
        .map(|p| sub(*p, origin).map(|v| (v * 1e5).round() as i64))
        .collect();
    let mut faces = Vec::with_capacity(mesh.indices.len() / 3);
    for tri in mesh.indices.chunks_exact(3) {
        let mut points = [0, 1, 2].map(|i| quantized[tri[i] as usize]);
        points.sort_unstable();
        let mut hash = Sha256::new();
        for v in points.into_iter().flatten() {
            hash.update(v.to_le_bytes());
        }
        let digest: [u8; 32] = hash.finalize().into();
        faces.push(digest);
    }
    faces.sort_unstable();
    let mut hash = Sha256::new();
    for face in faces {
        hash.update(face);
    }
    Ok(format!("{:x}", hash.finalize()).into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changed_buffer_invalidates_cached_project_entry() {
        let meta=br#"{"version":2,"format":"swh-project","mmPerUnit":1,"objects":[{"tree":{"object":{"type":"Mesh","userData":{"geometryRecord":0}}},"meshes":[{"bin":"geo/0.bin"}]}]}"#;
        let mut bin = Vec::from(400u32.to_le_bytes());
        bin.extend(3u32.to_le_bytes());
        bin.resize(8 + 400 * 12 + 12, 0);
        let files = vec![
            ("project.json".to_string(), meta.len()),
            ("geo/0.bin".to_string(), bin.len()),
        ];
        for v in [1., 1., 2.] {
            bin[8..12].copy_from_slice(&f32::to_le_bytes(v));
            let package = save(&files, &[meta.as_slice(), bin.as_slice()].concat()).unwrap();
            let mut zip = zip::ZipArchive::new(Cursor::new(package)).unwrap();
            let mut readback = vec![];
            std::io::Read::read_to_end(&mut zip.by_name("geo/0.bin").unwrap(), &mut readback)
                .unwrap();
            assert_eq!(readback, bin);
        }
        bin[8..12].copy_from_slice(&f32::NAN.to_le_bytes());
        assert!(save(&files, &[meta.as_slice(), bin.as_slice()].concat()).is_err());
    }
}
