//! Binary mesh operations. A little-endian header length and JSON descriptors
//! precede packed position, index and optional linear RGB buffers.
#[path = "archive.rs"]
mod archive;
#[path = "preview.rs"]
pub(crate) mod preview;
#[path = "solid.rs"]
mod solid;
#[path = "three_mf.rs"]
mod three_mf;
use serde::Deserialize;
use std::{
    collections::HashMap,
    io::{BufWriter, Cursor, Write},
};
use zip::{write::SimpleFileOptions, ZipWriter};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
type Point = [f64; 3];
type Archive = ZipWriter<Cursor<Vec<u8>>>;

#[derive(Deserialize)]
struct Part {
    vertices: usize,
    indices: usize,
    matrix: [f64; 16],
    painted: bool,
}
#[derive(Deserialize)]
struct Object {
    name: String,
    color: Option<u32>,
    parts: Vec<Part>,
}
#[derive(Deserialize)]
struct Request {
    operation: String,
    #[serde(default)]
    params: serde_json::Value,
    #[serde(default)]
    objects: Vec<Object>,
    #[serde(default)]
    files: Vec<(String, usize)>,
    scale: Option<f64>,
    angle: Option<f64>,
}
struct Mesh {
    points: Vec<Point>,
    indices: Vec<u32>,
    paint: Vec<Option<u32>>,
    name: String,
    color: Option<u32>,
}

fn take<'a>(input: &mut &'a [u8], size: usize) -> Result<&'a [u8]> {
    let (block, rest) = input
        .split_at_checked(size)
        .ok_or("Truncated binary data")?;
    *input = rest;
    Ok(block)
}

fn read_point(bytes: &[u8]) -> Point {
    std::array::from_fn(|i| f32::from_le_bytes(bytes[4 * i..4 * i + 4].try_into().unwrap()) as f64)
}
fn sub(a: Point, b: Point) -> Point {
    std::array::from_fn(|i| a[i] - b[i])
}
fn cross(a: Point, b: Point) -> Point {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn dot(a: Point, b: Point) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn face_color(rgb: &[u8], face: &[u32]) -> u32 {
    let mut sum = [0.0; 3];
    for &index in face {
        let p = read_point(&rgb[index as usize * 12..]);
        for i in 0..3 {
            sum[i] += p[i];
        }
    }
    sum.into_iter().fold(0, |color, value| {
        let n = (value / 3.).clamp(0., 1.);
        let srgb = if n < 0.0031308 {
            n * 12.92
        } else {
            1.055 * n.powf(0.41666) - 0.055
        };
        (color << 8) | (srgb * 255.).round() as u32
    })
}

fn decode(object: Object, input: &mut &[u8], scale: f64, weld: bool) -> Result<Mesh> {
    let mut mesh = Mesh {
        points: vec![],
        indices: vec![],
        paint: vec![],
        name: object.name,
        color: object.color,
    };
    for part in object.parts {
        // STL repeats vertices per face. 3MF needs shared indices along edges.
        // Weld within one part only, keeping independent shells and paint intact.
        let mut unique = HashMap::new();
        let mut mapped = Vec::new();
        let count = if part.indices == 0 {
            part.vertices
        } else {
            part.indices
        };
        if part.vertices == 0 || part.vertices > 50_000_000 || count > 150_000_000 || count % 3 != 0
        {
            return Err("Invalid mesh counts".into());
        }
        let xyz = take(input, part.vertices * 12)?;
        let indices = take(input, part.indices * 4)?;
        let rgb = if part.painted {
            take(input, part.vertices * 12)?
        } else {
            &[]
        };
        let m = part.matrix;
        mesh.points.reserve(part.vertices);
        for raw in xyz.chunks_exact(12) {
            let [x, y, z] = read_point(raw);
            let point: Point = std::array::from_fn(|i| {
                (m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]) * scale
            });
            if !point
                .iter()
                .all(|v| v.is_finite() && v.abs() <= f32::MAX as f64)
            {
                return Err("Invalid coordinate".into());
            }
            let mut insert = || {
                let index = mesh.points.len() as u32;
                mesh.points.push(point);
                index
            };
            mapped.push(if weld {
                let key = point.map(|n| if n == 0. { 0 } else { n.to_bits() });
                *unique.entry(key).or_insert_with(insert)
            } else {
                insert()
            });
        }
        mesh.indices.reserve(count);
        let mirrored = dot(
            [m[0], m[1], m[2]],
            cross([m[4], m[5], m[6]], [m[8], m[9], m[10]]),
        ) < 0.;
        for start in (0..count).step_by(3) {
            let mut face = [0; 3];
            for (k, id) in face.iter_mut().enumerate() {
                let i = start + k;
                *id = if indices.is_empty() {
                    i as u32
                } else {
                    u32::from_le_bytes(indices[4 * i..4 * i + 4].try_into()?)
                };
                if *id as usize >= part.vertices {
                    return Err("Missing triangle vertex".into());
                }
            }
            if mirrored {
                face.swap(1, 2);
            }
            mesh.paint
                .push(part.painted.then(|| face_color(rgb, &face)));
            mesh.indices.extend(face.map(|v| mapped[v as usize]));
        }
    }
    if mesh.indices.is_empty() {
        return Err("Empty mesh".into());
    }
    Ok(mesh)
}

fn entry(zip: &mut Archive, name: &str) -> Result<()> {
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(2));
    zip.start_file(name, options)?;
    Ok(())
}

fn three_mf(meshes: &[Mesh], zip: &mut Archive, metadata: &serde_json::Value) -> Result<()> {
    let mut palette = HashMap::new();
    let mut colors = Vec::new();
    for mesh in meshes {
        for &rgb in mesh.color.iter().chain(mesh.paint.iter().flatten()) {
            palette.entry(rgb).or_insert_with(|| {
                colors.push(rgb);
                colors.len() - 1
            });
        }
    }
    entry(zip, "3D/3dmodel.model")?;
    let mut out = BufWriter::with_capacity(256 * 1024, zip);
    write!(
        out,
        r#"<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">"#
    )?;
    for key in [
        "Title",
        "Designer",
        "Description",
        "Copyright",
        "LicenseTerms",
    ] {
        if let Some(text) = metadata[key].as_str() {
            if text.len() > 16384
                || text.chars().any(|c| {
                    matches!(c, '\u{fffe}' | '\u{ffff}')
                        || (c < ' ' && !matches!(c, '\t' | '\r' | '\n'))
                })
            {
                return Err("Invalid 3MF document field".into());
            }
            write!(
                out,
                r#"<metadata name="{key}">{}</metadata>"#,
                quick_xml::escape::escape(text)
            )?;
        }
    }
    write!(out, "<resources>")?;
    if !colors.is_empty() {
        write!(out, r#"<basematerials id="1">"#)?;
        for (index, color) in colors.iter().enumerate() {
            write!(
                out,
                r##"<base name="mat{index}" displaycolor="#{color:06X}"/>"##
            )?;
        }
        write!(out, "</basematerials>")?;
    }
    for (n, mesh) in meshes.iter().enumerate() {
        let name = mesh
            .name
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;");
        write!(out, r#"<object id="{}" type="model" name="{name}""#, n + 2)?;
        if let Some(rgb) = mesh.color {
            write!(out, r#" pid="1" pindex="{}""#, palette[&rgb])?;
        }
        write!(out, "><mesh><vertices>")?;
        for [x, y, z] in &mesh.points {
            write!(out, r#"<vertex x="{x}" y="{y}" z="{z}"/>"#)?;
        }
        write!(out, "</vertices><triangles>")?;
        for (face, color) in mesh.indices.chunks_exact(3).zip(&mesh.paint) {
            write!(
                out,
                r#"<triangle v1="{}" v2="{}" v3="{}""#,
                face[0], face[1], face[2]
            )?;
            if let Some(rgb) = color {
                write!(out, r#" pid="1" p1="{}""#, palette[rgb])?;
            }
            write!(out, "/>")?;
        }
        write!(out, "</triangles></mesh></object>")?;
    }
    write!(out, "</resources><build>")?;
    for n in 0..meshes.len() {
        write!(out, r#"<item objectid="{}"/>"#, n + 2)?;
    }
    write!(out, "</build></model>")?;
    out.flush()?;
    Ok(())
}

fn stl(mesh: &Mesh) -> Result<Vec<u8>> {
    let mut out = vec![0; 80];
    out.extend_from_slice(&u32::try_from(mesh.indices.len() / 3)?.to_le_bytes());
    out.reserve(mesh.indices.len() / 3 * 50);
    for face in mesh.indices.chunks_exact(3) {
        let [a, b, c] = [0, 1, 2].map(|i| mesh.points[face[i] as usize]);
        let n = cross(sub(b, a), sub(c, a));
        let length = dot(n, n).sqrt().max(f64::MIN_POSITIVE);
        for p in [n.map(|v| v / length), a, b, c] {
            for x in p {
                out.extend_from_slice(&(x as f32).to_le_bytes());
            }
        }
        out.extend_from_slice(&[0, 0]);
    }
    verify_stl(mesh, &out)?;
    Ok(out)
}

fn verify_stl(mesh: &Mesh, bytes: &[u8]) -> Result<()> {
    let count = mesh.indices.len() / 3;
    if bytes.len() != 84 + 50 * count || bytes[80..84] != (count as u32).to_le_bytes() {
        return Err("STL verification failed: triangle count changed".into());
    }
    for (id, raw) in mesh.indices.iter().zip(
        bytes[84..]
            .chunks_exact(50)
            .flat_map(|face| face[12..48].chunks_exact(12)),
    ) {
        if mesh.points[*id as usize].map(|n| n as f32 as f64) != read_point(raw) {
            return Err("STL verification failed: triangle coordinates changed".into());
        }
    }
    Ok(())
}

fn inspect(mesh: &Mesh, angle: f64) -> Result<Vec<u8>> {
    let mut ids = HashMap::with_capacity(mesh.points.len() / 2);
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut vertices = Vec::with_capacity(mesh.points.len());
    for &point in &mesh.points {
        for i in 0..3 {
            lo[i] = lo[i].min(point[i]);
            hi[i] = hi[i].max(point[i]);
        }
        let key = point.map(|v| (v * 1e6).round() as i64);
        let id = ids.len() as u32;
        vertices.push(*ids.entry(key).or_insert(id));
    }
    drop(ids);
    let mut edges = Vec::with_capacity(mesh.indices.len());
    let mut area = 0.;
    let mut volume = 0.;
    let mut weighted_y = 0.;
    let mut above = 0.;
    let mut below = 0.;
    let threshold = angle.to_radians().sin();
    for face in mesh.indices.chunks_exact(3) {
        let [a, b, c] = [0, 1, 2].map(|i| mesh.points[face[i] as usize]);
        let normal = cross(sub(b, a), sub(c, a));
        let length = dot(normal, normal).sqrt();
        area += length / 2.;
        let v = dot(a, normal) / 6.;
        volume += v;
        weighted_y += v * (a[1] + b[1] + c[1]) / 4.;
        if normal[1] > threshold * length {
            above += length / 2.;
        }
        if normal[1] < -threshold * length {
            below += length / 2.;
        }
        for i in 0..3 {
            let u = vertices[face[i] as usize];
            let v = vertices[face[(i + 1) % 3] as usize];
            if u != v {
                edges.push(((u.min(v) as u64) << 32) | u.max(v) as u64);
            }
        }
    }
    edges.sort_unstable();
    let (mut boundary, mut manifold, mut non_manifold) = (0, 0, 0);
    for group in edges.chunk_by(|a, b| a == b) {
        match group.len() {
            1 => boundary += 1,
            2 => manifold += 1,
            _ => non_manifold += 1,
        }
    }
    let support = f64::min(above, below);
    Ok(serde_json::to_vec(&serde_json::json!({
        "min":lo,"max":hi,"volume":volume,"area":area,
        "centerY":if volume==0. {None} else {Some(weighted_y/volume)},
        "support":support,"edges":{"edges":boundary+manifold+non_manifold,
        "boundary":boundary,"manifold":manifold,"nonManifold":non_manifold},
        "tris":mesh.indices.len()/3,"verts":mesh.points.len()
    }))?)
}

// Area-weighted candidate normals and overhang/contact estimates. A rotation
// taking d to -Y sends n to a face with y = -dot(n,d), so no per-face
// quaternion transforms or copies of rotated geometry are needed.
fn orientations(mesh: &Mesh, angle: f64) -> Result<Vec<u8>> {
    let mut ids = HashMap::new();
    let mut buckets: Vec<(Point, f64)> = Vec::new();
    let mut faces = Vec::with_capacity(mesh.indices.len() / 3);
    let mut total = 0.;
    for face in mesh.indices.chunks_exact(3) {
        let [a, b, c] = [0, 1, 2].map(|i| mesh.points[face[i] as usize]);
        let cross_product = cross(sub(b, a), sub(c, a));
        let length = dot(cross_product, cross_product).sqrt();
        if length == 0. {
            continue;
        }
        let normal = cross_product.map(|v| v / length);
        let area = length * 0.5;
        let key = normal.map(|v| (v * 8. + 0.5).floor() as i8);
        let id = *ids.entry(key).or_insert_with(|| {
            buckets.push(([0.; 3], 0.));
            buckets.len() - 1
        });
        let (vector, weight) = &mut buckets[id];
        for i in 0..3 {
            vector[i] += normal[i] * area;
        }
        *weight += area;
        total += area;
        faces.push((normal, area));
    }
    buckets.retain(|(v, _)| dot(*v, *v) > 1e-12);
    buckets.sort_by(|a, b| b.1.total_cmp(&a.1));
    let threshold = angle.to_radians().sin();
    let contact = 20_f64.to_radians().cos();
    let mut candidates = Vec::new();
    for (vector, area) in buckets.into_iter().take(12) {
        let length = dot(vector, vector).sqrt();
        let direction = vector.map(|v| v / length);
        let (mut overhang, mut base) = (0., 0.);
        for &(normal, weight) in &faces {
            let cosine = dot(normal, direction);
            if cosine > threshold {
                overhang += weight;
            }
            if cosine > contact {
                base += weight;
            }
        }
        candidates.push(serde_json::json!({"normal":direction,"area":area,"overhangArea":overhang,"contactArea":base}));
    }
    Ok(serde_json::to_vec(
        &serde_json::json!({"totalArea":total,"candidates":candidates}),
    )?)
}

// Only inflate entries used by the reader. No paths are written to disk.
// Each response record is name length, payload length, UTF-8 name, payload.
fn unpack(input: &[u8], project: bool) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut archive = zip::ZipArchive::new(Cursor::new(input))?;
    let mut out = Vec::new();
    for i in 0..archive.len() {
        let file = archive.by_index(i)?;
        let name = file.name();
        let selected = if project {
            name == "project.json" || name.starts_with("geo/")
        } else {
            name == "[Content_Types].xml"
                || name == "_rels/.rels"
                || name.to_ascii_lowercase().ends_with(".model")
        };
        if !selected || file.is_dir() {
            continue;
        }
        let size = file.size();
        if size > (1 << 31) || out.len() as u64 + size + name.len() as u64 + 8 > (1 << 31) {
            return Err("Expanded archive exceeds 2 GiB".into());
        }
        out.extend_from_slice(&(name.len() as u32).to_le_bytes());
        out.extend_from_slice(&(size as u32).to_le_bytes());
        out.extend_from_slice(name.as_bytes());
        let written = file.take(size + 1).read_to_end(&mut out)?;
        if written as u64 != size {
            return Err("Invalid archive entry size".into());
        }
    }
    Ok(out)
}

// Return separate contiguous position and normal attributes for Three.js.
fn read_stl(input: &[u8], scale: f64) -> Result<Vec<u8>> {
    let count =
        u32::from_le_bytes(input.get(80..84).ok_or("Missing STL header")?.try_into()?) as usize;
    if count == 0 || count > 25_000_000 || input.len() != 84 + count * 50 {
        return Err("Invalid binary STL length".into());
    }
    let mut attributes = vec![0; count * 72];
    let (positions, normals) = attributes.split_at_mut(count * 36);
    for (i, face) in input[84..].chunks_exact(50).enumerate() {
        let [a, b, c] = [12, 24, 36].map(|offset| read_point(&face[offset..]).map(|n| n * scale));
        let n = cross(sub(b, a), sub(c, a));
        let len = dot(n, n).sqrt();
        for (j, p) in [a, b, c].into_iter().enumerate() {
            for k in 0..3 {
                let val = p[k] as f32;
                if !val.is_finite() {
                    return Err("Invalid STL coordinate".into());
                }
                let normal = if len > 0. { (n[k] / len) as f32 } else { 0. };
                let at = 36 * i + 12 * j + 4 * k;
                positions[at..at + 4].copy_from_slice(&val.to_le_bytes());
                normals[at..at + 4].copy_from_slice(&normal.to_le_bytes());
            }
        }
    }
    Ok(attributes)
}

pub fn process(mut input: &[u8]) -> Result<Vec<u8>> {
    let length = u32::from_le_bytes(take(&mut input, 4)?.try_into()?) as usize;
    let request: Request = serde_json::from_slice(take(&mut input, length)?)?;
    let scale = request.scale.unwrap_or(1.);
    if !scale.is_finite() || scale <= 0. {
        return Err("Invalid unit scale".into());
    }
    match request.operation.as_str() {
        "save-project" => return archive::save(&request.files, input),
        "read-3mf" => return three_mf::read(input),
        "thumbnail-stl" => return Ok(preview::render(input, true)?.1),
        "thumbnail-3mf" => return Ok(preview::render(input, false)?.1),
        "scale-source-3mf" => return three_mf::scale_source(input, &request.params),
        "annotate-3mf" => return three_mf::annotate(input, &request.params),
        "unpack-project" => return unpack(input, true),
        "unpack-3mf" => return unpack(input, false),
        "read-stl" => return read_stl(input, scale),
        _ => {}
    }
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, size) in request.files {
        entry(&mut zip, &name)?;
        zip.write_all(take(&mut input, size)?)?;
    }
    let mut meshes = Vec::new();
    for object in request.objects {
        meshes.push(decode(
            object,
            &mut input,
            scale,
            request.operation == "3mf",
        )?);
    }
    if !input.is_empty() {
        return Err("Unexpected trailing bytes".into());
    }
    match request.operation.as_str() {
        "zip" if meshes.is_empty() => {}
        "3mf" if !meshes.is_empty() => three_mf(&meshes, &mut zip, &request.params["metadata"])?,
        "stl" if meshes.len() == 1 => return stl(&meshes[0]),
        "fingerprint" if meshes.len() == 1 => return archive::fingerprint(&meshes[0]),
        "orient" if meshes.len() == 1 => {
            return orientations(&meshes[0], request.angle.unwrap_or(45.))
        }
        "inspect" if meshes.len() == 1 => return inspect(&meshes[0], request.angle.unwrap_or(45.)),
        _ => return solid::run(&request.operation, &meshes, &request.params),
    }
    let bytes = zip.finish()?.into_inner();
    if request.operation == "3mf" {
        three_mf::verify(&bytes, &meshes)?;
    }
    Ok(bytes)
}
