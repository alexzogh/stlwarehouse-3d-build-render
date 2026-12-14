//! Streaming XML reader. Component references are scoped to the ZIP package.
use super::*;
use quick_xml::{
    events::{BytesStart, Event},
    Reader,
};
use std::collections::HashSet;
type Matrix = [f64; 12];
const ID: Matrix = [1., 0., 0., 0., 1., 0., 0., 0., 1., 0., 0., 0.];
struct Reference {
    path: String,
    id: u32,
    matrix: Matrix,
}
struct Tri {
    ids: [u32; 3],
    palette: u32,
    colors: [u32; 3],
}
#[derive(Default)]
struct ObjectData {
    name: String,
    points: Vec<Point>,
    faces: Vec<Tri>,
    refs: Vec<Reference>,
    palette: u32,
    index: u32,
}
#[derive(Default)]
struct Document {
    unit: f64,
    objects: HashMap<u32, ObjectData>,
    build: Vec<Reference>,
    colors: HashMap<u32, Vec<[f32; 3]>>,
}

fn attribute(e: &BytesStart, key: &[u8]) -> Result<Option<String>> {
    for a in e.attributes() {
        let a = a?;
        if a.key.local_name().as_ref() == key {
            return Ok(Some(a.unescape_value()?.into_owned()));
        }
    }
    Ok(None)
}
fn resolve(base: &str, path: &str) -> Result<String> {
    if path.contains([':', 92 as char]) || path.starts_with("//") {
        return Err("Only internal 3MF parts are supported".into());
    }
    let mut parts: Vec<_> = if path.starts_with('/') {
        vec![]
    } else {
        base.split('/')
            .rev()
            .skip(1)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect()
    };
    for component in path.split('/') {
        match component {
            "" | "." => {}
            ".." => {
                parts.pop().ok_or("Invalid package path")?;
            }
            _ => parts.push(component),
        }
    }
    Ok(parts.join("/"))
}
fn transform(m: Matrix, p: Point) -> Point {
    std::array::from_fn(|i| m[i] * p[0] + m[i + 3] * p[1] + m[i + 6] * p[2] + m[i + 9])
}
fn compose(parent: Matrix, child: Matrix) -> Matrix {
    let mut m = ID;
    for r in 0..4 {
        for c in 0..3 {
            m[3 * r + c] = (0..3)
                .map(|k| child[3 * r + k] * parent[3 * k + c])
                .sum::<f64>()
                + if r == 3 { parent[9 + c] } else { 0. };
        }
    }
    m
}
fn read_doc(bytes: &[u8], path: &str) -> Result<Document> {
    let mut reader = Reader::from_reader(bytes);
    let mut doc = Document::default();
    let mut obj = None;
    let mut palette = 0;
    let mut depth = 0;
    loop {
        let ev = reader.read_event()?;
        if matches!(ev, Event::Start(_)) {
            depth += 1;
        }
        match ev {
            Event::Start(e) | Event::Empty(e) => {
                let attr = |k: &[u8]| attribute(&e, k);
                let num = |k: &[u8]| -> Result<u32> {
                    Ok(attr(k)?.ok_or("Missing 3MF identifier")?.parse()?)
                };
                let optional = |k: &[u8], default: u32| -> Result<u32> {
                    Ok(attr(k)?.map(|s| s.parse()).transpose()?.unwrap_or(default))
                };
                match e.local_name().as_ref() {
                    b"model" => {
                        doc.unit = match attr(b"unit")?.as_deref().unwrap_or("millimeter") {
                            "millimeter" => 1.,
                            "micron" => 0.001,
                            "centimeter" => 10.,
                            "inch" => 25.4,
                            "foot" => 304.8,
                            "meter" => 1000.,
                            _ => return Err("Unknown 3MF unit".into()),
                        };
                    }
                    b"object" => {
                        let id = num(b"id")?;
                        obj = Some(id);
                        if doc
                            .objects
                            .insert(
                                id,
                                ObjectData {
                                    name: attr(b"name")?.unwrap_or_else(|| format!("object_{id}")),
                                    palette: optional(b"pid", 0)?,
                                    index: optional(b"pindex", 0)?,
                                    ..Default::default()
                                },
                            )
                            .is_some()
                        {
                            return Err("Duplicate object id".into());
                        }
                    }
                    b"vertex" => {
                        let mut point = [f64::NAN; 3];
                        for a in e.attributes() {
                            let a = a?;
                            let i = match a.key.as_ref() {
                                b"x" => 0,
                                b"y" => 1,
                                b"z" => 2,
                                _ => continue,
                            };
                            point[i] = std::str::from_utf8(&a.value)?.parse()?;
                        }
                        if !point.iter().all(|v| v.is_finite()) {
                            return Err("Invalid 3MF vertex".into());
                        }
                        doc.objects
                            .get_mut(&obj.ok_or("Unexpected vertex")?)
                            .ok_or("Missing object")?
                            .points
                            .push(point);
                    }
                    b"triangle" => {
                        let o = doc
                            .objects
                            .get_mut(&obj.ok_or("Unexpected triangle")?)
                            .ok_or("Missing object")?;
                        let mut ids = [u32::MAX; 3];
                        let mut colors = [u32::MAX; 3];
                        let mut pid = o.palette;
                        for a in e.attributes() {
                            let a = a?;
                            let n = || {
                                std::str::from_utf8(&a.value)?
                                    .parse::<u32>()
                                    .map_err(Into::into)
                            };
                            let n: Result<u32> = match a.key.as_ref() {
                                b"v1" | b"v2" | b"v3" | b"p1" | b"p2" | b"p3" | b"pid" => n(),
                                _ => continue,
                            };
                            match a.key.as_ref() {
                                b"pid" => pid = n?,
                                k => {
                                    let i = (k[1] - b'1') as usize;
                                    if k[0] == b'v' {
                                        ids[i] = n?
                                    } else {
                                        colors[i] = n?
                                    }
                                }
                            }
                        }
                        if ids.iter().any(|i| *i as usize >= o.points.len()) {
                            return Err("Invalid 3MF triangle index".into());
                        }
                        if colors[0] == u32::MAX {
                            colors[0] = o.index;
                        }
                        for i in 1..3 {
                            if colors[i] == u32::MAX {
                                colors[i] = colors[0];
                            }
                        }
                        o.faces.push(Tri {
                            ids,
                            palette: pid,
                            colors,
                        });
                    }
                    b"component" | b"item" => {
                        let mut matrix = ID;
                        if let Some(t) = attr(b"transform")? {
                            let values = t
                                .split_whitespace()
                                .map(str::parse::<f64>)
                                .collect::<std::result::Result<Vec<_>, _>>()?;
                            if values.len() != 12 || !values.iter().all(|v| v.is_finite()) {
                                return Err("Invalid 3MF transform".into());
                            }
                            matrix.copy_from_slice(&values);
                        }
                        let reference = Reference {
                            path: match attr(b"path")? {
                                Some(other) => resolve(path, &other)?,
                                None => path.to_string(),
                            },
                            id: num(b"objectid")?,
                            matrix,
                        };
                        if e.local_name().as_ref() == b"item" {
                            doc.build.push(reference);
                        } else {
                            doc.objects
                                .get_mut(&obj.ok_or("Unexpected component")?)
                                .ok_or("Missing assembly")?
                                .refs
                                .push(reference);
                        }
                    }
                    b"basematerials" | b"colorgroup" => palette = num(b"id")?,
                    b"base" | b"color" => {
                        let raw = attr(b"displaycolor")?
                            .or(attr(b"color")?)
                            .unwrap_or_default();
                        let s = raw.trim_start_matches('#');
                        let mut rgb = [1.; 3];
                        if s.is_ascii() && s.len() >= 6 {
                            for i in 0..3 {
                                let v = u8::from_str_radix(&s[2 * i..2 * i + 2], 16)? as f32 / 255.;
                                rgb[i] = if v <= 0.04045 {
                                    v / 12.92
                                } else {
                                    ((v + 0.055) / 1.055).powf(2.4)
                                };
                            }
                        }
                        doc.colors.entry(palette).or_default().push(rgb);
                    }
                    _ => {}
                }
            }
            Event::End(e) => {
                depth -= 1;
                if e.local_name().as_ref() == b"object" {
                    obj = None;
                }
            }
            Event::DocType(_) => return Err("Unsupported document type".into()),
            Event::Eof => break,
            _ => {}
        }
    }
    if depth != 0 || doc.unit == 0. {
        return Err("Incomplete model XML".into());
    }
    Ok(doc)
}
struct Scene<'a> {
    docs: &'a HashMap<String, Document>,
    active: HashSet<(String, u32)>,
    out: Vec<u8>,
    visits: usize,
}
impl Scene<'_> {
    fn append(&mut self, r: &Reference, parent: Matrix, unit: f64) -> Result<()> {
        self.visits += 1;
        let key = (r.path.clone(), r.id);
        if self.visits > 100_000 || self.active.len() > 128 || !self.active.insert(key.clone()) {
            return Err("Cyclic or excessive 3MF assembly".into());
        }
        let doc = self
            .docs
            .get(&r.path)
            .ok_or_else(|| format!("Missing component file {}", r.path))?;
        let o = doc.objects.get(&r.id).ok_or("Missing component object")?;
        let mut local = r.matrix;
        for x in &mut local[9..] {
            *x *= unit;
        }
        let matrix = compose(parent, local);
        for child in &o.refs {
            self.append(child, matrix, doc.unit)?;
        }
        if !o.faces.is_empty() {
            let paint = o.faces.iter().any(|f| doc.colors.contains_key(&f.palette));
            let info = serde_json::to_vec(&(o.name.as_str(), o.faces.len() * 3, paint))?;
            if self.out.len() + info.len() + o.faces.len() * if paint { 72 } else { 36 }
                > 1_500_000_000
            {
                return Err("Expanded 3MF mesh too large".into());
            }
            self.out.extend((info.len() as u32).to_le_bytes());
            self.out.extend(info);
            while !self.out.len().is_multiple_of(4) {
                self.out.push(0);
            }
            let row = |i: usize| [matrix[i], matrix[i + 1], matrix[i + 2]];
            let order = if dot(row(0), cross(row(3), row(6))) < 0. {
                [0, 2, 1]
            } else {
                [0, 1, 2]
            };
            for face in &o.faces {
                for k in order {
                    let p = transform(matrix, o.points[face.ids[k] as usize].map(|v| v * doc.unit));
                    for v in p {
                        let value = v as f32;
                        if !value.is_finite() {
                            return Err("Invalid transformed vertex".into());
                        }
                        self.out.extend(value.to_le_bytes());
                    }
                }
            }
            if paint {
                for f in &o.faces {
                    for k in order {
                        let rgb = doc
                            .colors
                            .get(&f.palette)
                            .and_then(|pal| pal.get(f.colors[k] as usize))
                            .copied()
                            .unwrap_or([1.; 3]);
                        for v in rgb {
                            self.out.extend(v.to_le_bytes());
                        }
                    }
                }
            }
        }
        self.active.remove(&key);
        Ok(())
    }
}
// Our writer emits one flat item per part. Exact indexed equality also
// checks connectivity, winding, dimensions and signed volume.
pub(super) fn verify(bytes: &[u8], meshes: &[Mesh]) -> Result<()> {
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes))?;
    let path = "3D/3dmodel.model";
    let mut xml = Vec::new();
    std::io::Read::read_to_end(&mut archive.by_name(path)?, &mut xml)?;
    verify_doc(read_doc(&xml, path)?, meshes)
}

fn verify_doc(doc: Document, meshes: &[Mesh]) -> Result<()> {
    if doc.unit != 1. || doc.build.len() != meshes.len() || doc.objects.len() != meshes.len() {
        return Err("3MF verification failed: units or part count changed".into());
    }
    for (i, (item, source)) in doc.build.iter().zip(meshes).enumerate() {
        let obj = doc.objects.get(&item.id).ok_or("Missing exported part")?;
        if item.matrix != ID
            || item.id as usize != i + 2
            || !obj.refs.is_empty()
            || obj.points != source.points
            || obj
                .faces
                .iter()
                .flat_map(|f| f.ids)
                .ne(source.indices.iter().copied())
        {
            return Err(format!(
                "3MF verification failed for part {}: geometry or connectivity changed",
                i + 1
            )
            .into());
        }
    }
    Ok(())
}

// Only change one top-level document field. Do not serialize the vendor's XML
// tree or rebuild meshes: extension namespaces and triangle order matter.
fn annotate_xml(xml: &[u8], key: &str, value: &str) -> Result<Vec<u8>> {
    // quick-xml reports positions relative to the document after the BOM.
    // Use an explicit slice so all splice offsets are in original-file bytes.
    let body = xml.strip_prefix(b"\xef\xbb\xbf").unwrap_or(xml);
    let offset = xml.len() - body.len();
    let mut reader = Reader::from_reader(body);
    let mut opening = None;
    let mut range = None;
    let mut depth = 0usize;
    let insertion = loop {
        let before = offset + reader.buffer_position() as usize;
        if before > 1024 * 1024 {
            return Err("3MF header exceeds 1 MiB".into());
        }
        let event = reader.read_event()?;
        match &event {
            Event::DocType(_) | Event::Eof => return Err("Unsupported 3MF document header".into()),
            Event::Start(tag) | Event::Empty(tag) => {
                if depth == 0 {
                    if tag.name().as_ref() != b"model" {
                        return Err("Expected a default-namespace model".into());
                    }
                } else if depth == 1 && tag.name().as_ref() == b"resources" {
                    break before;
                } else if depth == 1
                    && tag.name().as_ref() == b"metadata"
                    && attribute(tag, b"name")?.as_deref() == Some(key)
                {
                    if range.is_some() {
                        return Err("Multiple values exist for this document field".into());
                    }
                    if matches!(event, Event::Empty(_)) {
                        let end = offset + reader.buffer_position() as usize;
                        if !xml[before..end].ends_with(b"/>") {
                            return Err("Invalid empty metadata".into());
                        }
                        let escaped = quick_xml::escape::escape(value);
                        let replacement = format!(">{escaped}</metadata>");
                        range = Some((end - 2, end, replacement));
                    } else {
                        opening = Some(offset + reader.buffer_position() as usize);
                    }
                } else if opening.is_some() {
                    return Err("Structured metadata cannot be replaced".into());
                }
                if matches!(event, Event::Start(_)) {
                    depth += 1;
                }
            }
            Event::End(_) => {
                depth = depth.checked_sub(1).ok_or("Unbalanced model header")?;
                if depth == 1 {
                    if let Some(start) = opening.take() {
                        range =
                            Some((start, before, quick_xml::escape::escape(value).into_owned()));
                    }
                }
            }
            _ => {}
        }
    };
    let (start, end, text) = range.unwrap_or_else(|| {
        let value = quick_xml::escape::escape(value);
        (
            insertion,
            insertion,
            format!(r#"<metadata name="{key}">{value}</metadata>"#),
        )
    });
    Ok([&xml[..start], text.as_bytes(), &xml[end..]].concat())
}

// Keep triangle order, paint, object IDs and component references intact.
// Only the top-level build matrices change. Scale about the package origin.
fn scale_build(xml: &[u8], factor: f64, bake: bool) -> Result<Vec<u8>> {
    let body = xml.strip_prefix(b"\xef\xbb\xbf").unwrap_or(xml);
    let offset = xml.len() - body.len();
    let mut reader = Reader::from_reader(body);
    let mut out = Vec::with_capacity(xml.len());
    let mut cursor = 0;
    let mut depth = 0usize;
    let mut build = false;
    loop {
        let before = offset + reader.buffer_position() as usize;
        let event = reader.read_event()?;
        match &event {
            Event::Start(tag) | Event::Empty(tag) => {
                if depth == 1 && tag.name().as_ref() == b"build" {
                    build = matches!(event, Event::Start(_));
                }
                // Slicer readers may ignore build scale on single instances. Baking
                // changes coordinates and every local translation once, leaving
                // the basis, connectivity, paint and resource IDs intact.
                let item = depth == 2 && build && tag.name().as_ref() == b"item";
                let vertex = bake && tag.name().as_ref() == b"vertex";
                let component = bake && tag.name().as_ref() == b"component";
                if item || vertex || component {
                    let mut edited = tag.to_owned();
                    edited.clear_attributes();
                    let mut transform = false;
                    for attr in tag.attributes() {
                        let attr = attr?;
                        let key = attr.key.as_ref();
                        if vertex && matches!(key, b"x" | b"y" | b"z") {
                            let value = attr.unescape_value()?.parse::<f64>()? * factor;
                            if !value.is_finite() {
                                return Err("Invalid vertex".into());
                            }
                            edited.push_attribute((
                                std::str::from_utf8(key)?,
                                value.to_string().as_str(),
                            ));
                        } else if !vertex && key == b"transform" {
                            transform = true;
                            let mut values = attr
                                .unescape_value()?
                                .split_whitespace()
                                .map(str::parse::<f64>)
                                .collect::<std::result::Result<Vec<_>, _>>()?;
                            if values.len() != 12 {
                                return Err("Invalid transform".into());
                            }
                            for value in &mut values[if bake { 9 } else { 0 }..] {
                                *value *= factor;
                            }
                            if !values.iter().all(|x| x.is_finite()) {
                                return Err("Invalid scale".into());
                            }
                            let text = values
                                .iter()
                                .map(f64::to_string)
                                .collect::<Vec<_>>()
                                .join(" ");
                            edited.push_attribute(("transform", text.as_str()));
                        } else {
                            edited.push_attribute(attr);
                        }
                    }
                    if !bake && !transform {
                        let text = ID.map(|x| (x * factor).to_string()).join(" ");
                        edited.push_attribute(("transform", text.as_str()));
                    }
                    out.extend_from_slice(&xml[cursor..before]);
                    let mut writer = quick_xml::Writer::new(&mut out);
                    writer.write_event(if matches!(event, Event::Empty(_)) {
                        Event::Empty(edited)
                    } else {
                        Event::Start(edited)
                    })?;
                    cursor = offset + reader.buffer_position() as usize;
                }
                if matches!(event, Event::Start(_)) {
                    depth += 1;
                }
            }
            Event::End(_) => {
                depth = depth.checked_sub(1).ok_or("Unexpected XML closing tag")?;
                if depth == 1 {
                    build = false;
                }
            }
            Event::DocType(_) => return Err("Unsupported XML document type".into()),
            Event::Eof => break,
            _ => {}
        }
    }
    if cursor == 0 && !bake {
        return Err("No supported 3MF build items".into());
    }
    out.extend_from_slice(&xml[cursor..]);
    Ok(out)
}

fn verify_scaled(before: &[u8], after: &[u8], factor: f64) -> Result<()> {
    let (mut a, mut b) = (before, after);
    while !a.is_empty() {
        let size = u32::from_le_bytes(take(&mut a, 4)?.try_into()?) as usize;
        if take(&mut b, 4)? != (size as u32).to_le_bytes() {
            return Err("Part changed".into());
        }
        let header = take(&mut a, size.next_multiple_of(4))?;
        if take(&mut b, header.len())? != header {
            return Err("Part identity changed".into());
        }
        let (_, n, paint): (String, usize, bool) = serde_json::from_slice(&header[..size])?;
        for _ in 0..3 * n {
            let expected = f32::from_le_bytes(take(&mut a, 4)?.try_into()?) as f64 * factor;
            let actual = f32::from_le_bytes(take(&mut b, 4)?.try_into()?) as f64;
            if !actual.is_finite()
                || !expected.is_finite()
                || (actual - expected).abs() > 1e-5_f64.max(expected.abs() * 3e-7)
            {
                return Err("Position changed outside requested scale".into());
            }
        }
        if paint && take(&mut a, n * 12)? != take(&mut b, n * 12)? {
            return Err("Paint changed".into());
        }
    }
    if !b.is_empty() {
        return Err("Unexpected additional parts".into());
    }
    Ok(())
}

pub(super) fn scale_source(input: &[u8], params: &serde_json::Value) -> Result<Vec<u8>> {
    let factor = params["factor"]
        .as_f64()
        .filter(|x| (0.001..=1000.).contains(x) && *x != 1.)
        .ok_or("Choose a scale from 0.1 to 100000 percent other than 100")?;
    let original = read(input)?;
    let bake = params["bake"].as_bool().unwrap_or(false);
    let bytes = rewrite_models(input, bake, |xml| scale_build(xml, factor, bake))?;
    verify_scaled(&original, &read(&bytes)?, factor)?;
    Ok(bytes)
}

pub(super) fn annotate(input: &[u8], params: &serde_json::Value) -> Result<Vec<u8>> {
    let key = params["field"].as_str().ok_or("Choose a document field")?;
    let value = params["value"].as_str().ok_or("Enter text")?;
    if !matches!(key, "Title" | "Description" | "Designer")
        || value.trim().is_empty()
        || value.len() > 16384
        || value
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}'))
    {
        return Err("Unsupported document field or value".into());
    }
    rewrite_models(input, false, |xml| annotate_xml(xml, key, value))
}

fn rewrite_models(
    input: &[u8],
    all: bool,
    edit: impl Fn(&[u8]) -> Result<Vec<u8>>,
) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut archive = zip::ZipArchive::new(Cursor::new(input))?;
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let mut seen = HashSet::new();
    let mut edited = None;
    for i in 0..archive.len() {
        let file = archive.by_index(i)?;
        let name = file.name().to_owned();
        let normalized = name.to_ascii_lowercase();
        if file.enclosed_name().is_none()
            || !seen.insert(normalized.clone())
            || normalized.contains("_xmlsignatures/")
            || normalized.ends_with(".psdsxs")
        {
            return Err("Cannot edit signed or ambiguous packages".into());
        }
        let main = normalized == "3d/3dmodel.model";
        if main || (all && normalized.ends_with(".model")) {
            if file.size() > 256 * 1024 * 1024 {
                return Err("Source model exceeds 256 MiB".into());
            }
            let mut xml = Vec::new();
            let size = file.size();
            file.take(size + 1).read_to_end(&mut xml)?;
            if xml.len() as u64 != size {
                return Err("Source length mismatch".into());
            }
            std::str::from_utf8(&xml)?;
            let output = edit(&xml)?;
            entry(&mut writer, &name)?;
            writer.write_all(&output)?;
            if main {
                edited = Some((name, output));
            }
        } else {
            writer.raw_copy_file(file)?;
        }
    }
    let (name, xml) = edited.ok_or("Expected 3D/3dmodel.model")?;
    let result = writer.finish()?.into_inner();
    let mut check = zip::ZipArchive::new(Cursor::new(&result))?;
    let mut verified = Vec::new();
    check.by_name(&name)?.read_to_end(&mut verified)?;
    if check.len() != archive.len() || verified != xml {
        return Err("Package verification failed".into());
    }
    Ok(result)
}

pub(super) fn read(bytes: &[u8]) -> Result<Vec<u8>> {
    let data = unpack(bytes, false)?;
    let mut input = data.as_slice();
    let mut docs = HashMap::new();
    let mut root = None;
    while !input.is_empty() {
        let n = u32::from_le_bytes(take(&mut input, 4)?.try_into()?) as usize;
        let size = u32::from_le_bytes(take(&mut input, 4)?.try_into()?) as usize;
        let name = std::str::from_utf8(take(&mut input, n)?)?.trim_start_matches('/');
        let xml = take(&mut input, size)?;
        if name == "_rels/.rels" {
            let mut reader = Reader::from_reader(xml);
            loop {
                match reader.read_event()? {
                    Event::Start(e) | Event::Empty(e)
                        if e.local_name().as_ref() == b"Relationship" =>
                    {
                        if attribute(&e, b"Type")?.is_some_and(|s| s.ends_with("/3dmodel")) {
                            root = Some(resolve(
                                "",
                                &attribute(&e, b"Target")?.ok_or("Missing model target")?,
                            )?);
                            break;
                        }
                    }
                    Event::Eof => break,
                    _ => {}
                }
            }
        } else if name.to_ascii_lowercase().ends_with(".model")
            && docs.insert(name.to_owned(), read_doc(xml, name)?).is_some()
        {
            return Err("Duplicate model".into());
        }
    }
    let path = root
        .or_else(|| {
            docs.keys()
                .find(|n| n.eq_ignore_ascii_case("3D/3dmodel.model"))
                .cloned()
        })
        .or_else(|| docs.keys().min().cloned())
        .ok_or("Missing 3MF model")?;
    let main = docs.get(&path).ok_or("Missing root model")?;
    let mut scene = Scene {
        docs: &docs,
        active: HashSet::new(),
        out: Vec::new(),
        visits: 0,
    };
    for item in &main.build {
        scene.append(item, ID, main.unit)?;
    }
    if main.build.is_empty() {
        let mut ids: Vec<_> = main.objects.keys().copied().collect();
        ids.sort_unstable();
        for id in ids {
            scene.append(
                &Reference {
                    path: path.clone(),
                    id,
                    matrix: ID,
                },
                ID,
                main.unit,
            )?;
        }
    }
    if scene.out.is_empty() {
        return Err("No printable 3MF objects".into());
    }
    Ok(scene.out)
}

#[cfg(test)]
mod verification {
    use super::*;

    #[test]
    fn document_field_offsets() -> Result<()> {
        for prefix in ["", "\u{feff}"] {
            for (old, attrs) in [
                ("", ""),
                (r#"<metadata name="Title"/>"#, ""),
                (
                    r#"<metadata name="Title" preserve="1"/>"#,
                    r#" preserve="1""#,
                ),
                (r#"<metadata name="Title">old &amp; new</metadata>"#, ""),
            ] {
                let header = format!(
                    r#"{prefix}<?xml version="1.0"?><model><metadata name="Designer">Zoë</metadata>"#
                );
                let tail = "<resources></resources><build/></model>";
                let input = format!("{header}{old}{tail}");
                let expected =
                    format!(r#"{header}<metadata name="Title"{attrs}>A &amp; B</metadata>{tail}"#);
                assert_eq!(
                    annotate_xml(input.as_bytes(), "Title", "A & B")?,
                    expected.as_bytes()
                );
            }
        }
        Ok(())
    }

    #[test]
    fn reject_rescale_and_split_edge() -> Result<()> {
        let points = vec![[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]];
        let meshes = [Mesh {
            points,
            indices: vec![0, 1, 2, 0, 2, 3],
            paint: vec![None; 2],
            name: String::new(),
            color: None,
        }];
        let mut archive = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        three_mf(&meshes, &mut archive, &serde_json::Value::Null)?;
        let bytes = archive.finish()?.into_inner();
        verify(&bytes, &meshes)?;
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes))?;
        let mut xml = Vec::new();
        std::io::Read::read_to_end(&mut zip.by_name("3D/3dmodel.model")?, &mut xml)?;
        let mut doc = read_doc(&xml, "3D/3dmodel.model")?;
        doc.unit = 10.;
        assert!(verify_doc(doc, &meshes).is_err());
        let mut doc = read_doc(&xml, "3D/3dmodel.model")?;
        let part = doc.objects.get_mut(&2).unwrap();
        part.points.push(part.points[0]);
        part.faces[1].ids[0] = 4;
        assert!(verify_doc(doc, &meshes).is_err());
        Ok(())
    }
}
