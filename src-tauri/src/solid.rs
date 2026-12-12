//! Desktop topology and print preparation kernels. Return compact LE buffers.
use super::*;
use manifold3d::Manifold;
use serde_json::{json, Value};

fn number(p: &Value, key: &str, default: f64) -> f64 {
    p[key].as_f64().unwrap_or(default)
}
fn bounds(m: &Mesh) -> (Point, Point, f64) {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for p in &m.points {
        for i in 0..3 {
            lo[i] = lo[i].min(p[i]);
            hi[i] = hi[i].max(p[i]);
        }
    }
    let d = sub(hi, lo);
    (lo, hi, dot(d, d).sqrt())
}

fn header(meta: Value) -> Result<Vec<u8>> {
    let mut json = serde_json::to_vec(&meta)?;
    while json.len() % 4 != 0 {
        json.push(b' ');
    }
    let mut out = (json.len() as u32).to_le_bytes().to_vec();
    out.extend(json);
    Ok(out)
}
fn append(out: &mut Vec<u8>, vertices: &[f32], indices: &[u32]) -> Result<()> {
    if vertices.len() > 75_000_000
        || indices.len() > 150_000_000
        || !vertices.iter().all(|v| v.is_finite())
    {
        return Err("Invalid or oversized mesh".into());
    }
    out.extend((vertices.len() as u32).to_le_bytes());
    out.extend((indices.len() as u32).to_le_bytes());
    for v in vertices {
        out.extend(v.to_le_bytes());
    }
    for v in indices {
        out.extend(v.to_le_bytes());
    }
    Ok(())
}
fn pack(solids: Vec<Manifold>) -> Result<Vec<u8>> {
    let mut out = header(json!({}))?;
    for solid in solids {
        if solid.is_empty() {
            continue;
        }
        let (v, stride, ids) = solid.to_mesh_f32();
        if stride != 3 {
            return Err("Unexpected solid attributes".into());
        }
        append(&mut out, &v, &ids)?;
    }
    if out.len() <= 8 {
        return Err("No solid remains after operation".into());
    }
    Ok(out)
}

// Keep source indices for vertex attributes in the editor.
fn clean(m: &Mesh, tol: f64) -> (Vec<u32>, usize, usize) {
    let mut map = HashMap::new();
    let lookup: Vec<_> = m
        .points
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let key = p.map(|x| (x / tol).round() as i64);
            *map.entry(key).or_insert(i as u32)
        })
        .collect();
    let mut ids = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for face in m.indices.chunks_exact(3) {
        let tri = [0, 1, 2].map(|i| lookup[face[i] as usize]);
        let [a, b, c] = tri.map(|i| m.points[i as usize]);
        let n = cross(sub(b, a), sub(c, a));
        let mut key = tri;
        key.sort_unstable();
        if dot(n, n) > 1e-30 && seen.insert(key) {
            ids.extend(tri);
        }
    }
    let removed = (m.indices.len() - ids.len()) / 3;
    (ids, m.points.len() - map.len(), removed)
}
fn solid(m: &Mesh) -> Result<Manifold> {
    let (ids, _, _) = clean(m, 1e-7);
    if ids.is_empty() {
        return Err("Empty or degenerate geometry".into());
    }
    let mut remap = HashMap::new();
    let mut points = Vec::new();
    let triangles: Vec<u64> = ids
        .into_iter()
        .map(|i| {
            *remap.entry(i).or_insert_with(|| {
                let at = points.len() / 3;
                points.extend(m.points[i as usize]);
                at as u64
            })
        })
        .collect();
    let s = Manifold::from_mesh_f64(&points, 3, &triangles)
        .map_err(|e| format!("Repair the mesh before solid operations: {e}"))?;
    if s.volume() <= 0. {
        return Err("Solid must be closed with outward normals".into());
    }
    Ok(s)
}

fn index_edit(m: &Mesh, op: &str, p: &Value) -> Result<Vec<u8>> {
    let (mut ids, welded, degenerate) = clean(m, number(p, "tolerance", 1e-6).clamp(1e-9, 1.));
    if op == "simplify" {
        let positions: Vec<_> = m.points.iter().map(|v| v.map(|x| x as f32)).collect();
        let target =
            ((ids.len() / 3) as f64 * number(p, "ratio", 0.5).clamp(0.01, 1.)).round() as usize;
        if !ids.is_empty() {
            ids = meshopt::simplify_decoder(
                &ids,
                &positions,
                target.max(4) * 3,
                1.,
                meshopt::SimplifyOptions::empty(),
                None,
            );
        }
    }
    if ids.is_empty() {
        return Err("No triangles would remain".into());
    }
    if p["optimize"].as_bool() == Some(true) {
        meshopt::optimize_vertex_cache_in_place(&mut ids, m.points.len());
    }
    let mut out = header(json!({"welded":welded,"degenerate":degenerate}))?;
    append(&mut out, &[], &ids)?;
    Ok(out)
}

fn subdivide(m: &Mesh, p: &Value) -> Result<Vec<u8>> {
    let mut pts = m.points.clone();
    let mut ids = m.indices.clone();
    for _ in 0..(number(p, "levels", 1.) as usize).clamp(1, 3) {
        if ids.len() > 1_000_000 {
            if ids.len() == m.indices.len() {
                return Err("Subdivision exceeds four million vertex limit".into());
            }
            break;
        }
        let mut edges = HashMap::new();
        let mut next = Vec::with_capacity(ids.len() * 4);
        let mut mid = |a: u32, b: u32| {
            *edges.entry((a.min(b), a.max(b))).or_insert_with(|| {
                let at = pts.len() as u32;
                let x = pts[a as usize];
                let y = pts[b as usize];
                pts.push(std::array::from_fn(|i| (x[i] + y[i]) / 2.));
                at
            })
        };
        for t in ids.chunks_exact(3) {
            let (a, b, c) = (t[0], t[1], t[2]);
            let (d, e, f) = (mid(a, b), mid(b, c), mid(c, a));
            next.extend([a, d, f, d, b, e, f, e, c, d, e, f]);
        }
        ids = next;
    }
    let mut out = header(json!({}))?;
    append(
        &mut out,
        &pts.into_iter()
            .flatten()
            .map(|x| x as f32)
            .collect::<Vec<_>>(),
        &ids,
    )?;
    Ok(out)
}

fn supports(m: &Mesh, p: &Value) -> Result<Vec<u8>> {
    let (lo, _, d) = bounds(m);
    let spacing = (number(p, "spacingPct", 6.) / 100.).clamp(0.005, 1.) * d;
    let radius = (number(p, "radiusPct", 2.5) / 100.).clamp(0.002, 1.) * d;
    let threshold = number(p, "angleDeg", 45.).clamp(1., 89.).to_radians().sin();
    let mut grid = std::collections::BTreeMap::new();
    for face in m.indices.chunks_exact(3) {
        let [a, b, c] = [0, 1, 2].map(|i| m.points[face[i] as usize]);
        let n = cross(sub(b, a), sub(c, a));
        let area = dot(n, n).sqrt();
        if n[1] >= -area * threshold {
            continue;
        }
        let pos: Point = std::array::from_fn(|i| (a[i] + b[i] + c[i]) / 3.);
        let cell = grid
            .entry([
                (pos[0] / spacing).floor() as i64,
                (pos[2] / spacing).floor() as i64,
            ])
            .or_insert((0., pos));
        if area > cell.0 {
            *cell = (area, pos);
        }
    }
    let samples = grid.len();
    let mut points: Vec<_> = grid.into_values().collect();
    points.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut v = Vec::new();
    let mut ids = Vec::new();
    let mut count = 0;
    for (_, [x, y, z]) in points
        .into_iter()
        .filter(|(_, q)| q[1] - lo[1] >= spacing / 2.)
        .take(3000)
    {
        let pillar = Manifold::cylinder(y - lo[1], radius, radius * 0.35, 6, false)
            .rotate(-90., 0., 0.)
            .translate(x, lo[1], z);
        let (vertices, _, tri) = pillar.to_mesh_f32();
        let base = (v.len() / 3) as u32;
        v.extend(vertices);
        ids.extend(tri.into_iter().map(|id| id + base));
        count += 1;
    }
    let mut out = header(json!({"pillars":count,"overhangSamples":samples}))?;
    if count > 0 {
        append(&mut out, &v, &ids)?;
    }
    Ok(out)
}

fn thickness(m: &Mesh, p: &Value) -> Result<Vec<u8>> {
    use parry3d::{
        na::{Point3, Vector3},
        query::{Ray, RayCast},
        shape::TriMesh,
    };
    let points = m
        .points
        .iter()
        .map(|p| Point3::from(p.map(|x| x as f32)))
        .collect();
    let faces = m
        .indices
        .chunks_exact(3)
        .map(|t| [t[0], t[1], t[2]])
        .collect();
    let tree = TriMesh::new(points, faces).map_err(|e| e.to_string())?;
    let mm = number(p, "mm", 1.).max(1e-6) as f32;
    let eps = (1e-5 / mm).max(bounds(m).2 as f32 * 1e-7);
    let mut out = Vec::with_capacity(m.indices.len() / 3 * 4);
    for t in m.indices.chunks_exact(3) {
        let [a, b, c] = [0, 1, 2].map(|i| Vector3::from(m.points[t[i] as usize].map(|v| v as f32)));
        let n = (c - a).cross(&(b - a));
        let distance = n
            .try_normalize(0.)
            .and_then(|dir| {
                let center = (a + b + c) / 3. + dir * eps;
                let ray = Ray::new(Point3::from(center), dir);
                tree.cast_local_ray(&ray, f32::MAX, false)
            })
            .map_or(-1., |v| (v + eps) * mm);
        out.extend(distance.to_le_bytes());
    }
    Ok(out)
}

pub(super) fn run(op: &str, meshes: &[Mesh], p: &Value) -> Result<Vec<u8>> {
    let m = meshes.first().ok_or("Select a mesh")?;
    match op {
        "repair" | "simplify" => return index_edit(m, op, p),
        "subdivide" => return subdivide(m, p),
        "walls" => return thickness(m, p),
        "supports" => return supports(m, p),
        "union" | "subtract" | "intersect" | "segment" | "hollow" => {}
        _ => return Err("Invalid geometry operation".into()),
    }
    let a = solid(m)?;
    let (lo, hi, diag) = bounds(m);
    if op == "segment" {
        let mut pieces = vec![a];
        for axis in p["order"].as_str().unwrap_or("xyz").chars() {
            let i = "xyz".find(axis).ok_or("Unknown split axis")?;
            let limit = p["limits"][i]
                .as_f64()
                .filter(|v| *v > 0.)
                .ok_or("Invalid bed")?;
            let n = (((hi[i] - lo[i]) / limit - 1e-9).ceil() as usize).max(1);
            if n > 64 || pieces.len() * n > 64 {
                return Err("More than 64 pieces required".into());
            }
            let mut normal = [0.; 3];
            normal[i] = 1.;
            let mut next = Vec::new();
            for mut piece in pieces {
                for k in 1..n {
                    let (far, near) =
                        piece.split_by_plane(normal, lo[i] + (hi[i] - lo[i]) * k as f64 / n as f64);
                    if !near.is_empty() {
                        next.push(near);
                    }
                    piece = far;
                }
                if !piece.is_empty() {
                    next.push(piece);
                }
            }
            pieces = next;
        }
        return pack(pieces);
    }
    if op == "hollow" {
        let t = number(p, "thickness", diag * 0.02).max(diag * 0.0005);
        let span: Point = sub(hi, lo);
        if span.iter().any(|v| *v <= 2. * t) {
            return Err("Shell too thick for this model".into());
        }
        // Use an erosion kernel for small solids. Larger jobs use a bounded scaled cavity.
        let cavity = if m.indices.len() <= 3000 {
            a.minkowski_difference(&Manifold::sphere(t, 8))
        } else {
            let [x, y, z] = std::array::from_fn(|i| (hi[i] + lo[i]) / 2.);
            a.translate(-x, -y, -z)
                .scale(
                    1. - 2. * t / span[0],
                    1. - 2. * t / span[1],
                    1. - 2. * t / span[2],
                )
                .translate(x, y, z)
        };
        if cavity.is_empty() {
            return Err("No interior remains".into());
        }
        let mut shell = a.difference(&cavity);
        if p["drains"].as_bool().unwrap_or(false) {
            let r = number(p, "drainRadius", diag * 0.01).max(1e-6);
            let count = (number(p, "drainCount", 2.) as usize).clamp(1, 32);
            for i in 0..count {
                let angle = std::f64::consts::TAU * i as f64 / count as f64;
                let x = (lo[0] + hi[0]) / 2. + span[0] * 0.2 * angle.cos();
                let z = (lo[2] + hi[2]) / 2. + span[2] * 0.2 * angle.sin();
                shell = shell.difference(
                    &Manifold::cylinder(3. * t, r, r, 24, false)
                        .rotate(-90., 0., 0.)
                        .translate(x, lo[1] - t, z),
                );
            }
        }
        return pack(vec![shell]);
    }
    let b = solid(meshes.get(1).ok_or("Select two solids")?)?;
    pack(vec![match op {
        "union" => a.union(&b),
        "subtract" => a.difference(&b),
        _ => a.intersection(&b),
    }])
}
