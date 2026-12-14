//! CPU preview independent of WebGL and the active editor.
use super::{cross, dot, read_point, sub, take, three_mf, Point, Result};
type Face = [Point; 3];
const N: usize = 128;
pub(crate) fn render(bytes: &[u8], stl: bool) -> Result<(String, Vec<u8>)> {
    let mut faces = Vec::new();
    if stl {
        let count = u32::from_le_bytes(bytes.get(80..84).ok_or("Short STL")?.try_into()?) as usize;
        if count > 2_000_000 || bytes.len() != 84 + 50 * count {
            return Err("Expected binary STL up to 2M faces".into());
        }
        faces.extend(
            bytes[84..]
                .chunks_exact(50)
                .map(|f| [12, 24, 36].map(|i| read_point(&f[i..]))),
        );
    } else {
        let packed = three_mf::read(bytes)?;
        let mut data = packed.as_slice();
        while !data.is_empty() {
            let size = u32::from_le_bytes(take(&mut data, 4)?.try_into()?) as usize;
            let (_, n, paint): (String, usize, bool) =
                serde_json::from_slice(&take(&mut data, size.next_multiple_of(4))?[..size])?;
            if n % 3 != 0 || faces.len() + n / 3 > 2_000_000 {
                return Err("Preview limit 2M triangles".into());
            }
            faces.extend(
                take(&mut data, n * 12)?
                    .chunks_exact(36)
                    .map(|f| [0, 12, 24].map(|i| read_point(&f[i..]))),
            );
            if paint {
                take(&mut data, n * 12)?;
            }
        }
    }
    raster(&faces)
}
fn area([a, b, c]: Face) -> f64 {
    let n = cross(sub(b, a), sub(c, a));
    dot(n, n).sqrt() / 2.
}
fn raster(faces: &[Face]) -> Result<(String, Vec<u8>)> {
    let mut center = [0.; 3];
    let mut total = 0.;
    for &face in faces {
        let w = area(face);
        total += w;
        for v in face {
            for k in 0..3 {
                center[k] += w * v[k] / 3.;
            }
        }
    }
    if !total.is_finite() || total <= 0. {
        return Err("Invalid area".into());
    }
    center = center.map(|x| x / total);
    // Exact integral of squared distance over the surface, invariant to subdivision.
    let (mut moment, mut volume, mut radius) = (0., 0., 0_f64);
    for &face in faces {
        let [a, b, c] = face.map(|p| sub(p, center));
        volume += dot(a, cross(b, c)) / 6.;
        moment += area(face)
            * (dot(a, a) + dot(b, b) + dot(c, c) + dot(a, b) + dot(a, c) + dot(b, c))
            / 6.;
        radius = radius.max(dot(a, a)).max(dot(b, b)).max(dot(c, c));
    }
    if !radius.is_finite() || radius <= 0. {
        return Err("Invalid radius".into());
    }
    let bucket = |x: f64| (x.max(1e-8).ln() * 40.).round() as i64;
    let key = format!(
        "{}-{}-{}",
        bucket(total),
        bucket(volume.abs()),
        bucket(moment / total)
    );
    let project = |p| {
        let [x, y, z] = sub(p, center).map(|v| v * 60. / radius.sqrt());
        [
            64. + (x - z) / 2_f64.sqrt(),
            64. + (x + z - 2. * y) / 6_f64.sqrt(),
            (x + y + z) / 3_f64.sqrt(),
        ]
    };
    let mut pixels = vec![0_u8; N * N * 4];
    let mut depth = vec![f64::NEG_INFINITY; N * N];
    let mut work = 0usize;
    for &face in faces {
        let [a, b, c] = face.map(project);
        let u = sub(b, a);
        let v = sub(c, a);
        let normal = cross(u, v);
        if normal[2].abs() < 1e-9 {
            continue;
        }
        let light =
            (80. + 160. * dot(normal, [-0.3, -0.6, 0.74]).abs() / dot(normal, normal).sqrt()) as u8;
        let range = |i: usize| {
            a[i].min(b[i]).min(c[i]).floor() as usize
                ..(a[i].max(b[i]).max(c[i]).ceil() as usize).min(N)
        };
        work += range(0).len() * range(1).len();
        if work > 100_000_000 {
            return Err("Excessive overdraw".into());
        }
        for y in range(1) {
            for x in range(0) {
                let dx = x as f64 + 0.5 - a[0];
                let dy = y as f64 + 0.5 - a[1];
                let s = (dx * v[1] - dy * v[0]) / normal[2];
                let t = (dy * u[0] - dx * u[1]) / normal[2];
                if s < 0. || t < 0. || s + t > 1. {
                    continue;
                }
                let z = a[2] + s * u[2] + t * v[2];
                let i = y * N + x;
                if z > depth[i] {
                    depth[i] = z;
                    pixels[4 * i..4 * i + 4].copy_from_slice(&[light / 2, light, light, 255]);
                }
            }
        }
    }
    let mut png = vec![];
    let mut enc = png::Encoder::new(&mut png, N as u32, N as u32);
    enc.set_color(png::ColorType::Rgba);
    enc.write_header()?.write_image_data(&pixels)?;
    Ok((key, png))
}
#[test]
fn subdivision_and_rotation() {
    let (a, b, c, d) = ([0., 0., 0.], [2., 0., 0.], [0., 2., 0.], [1., 1., 0.]);
    let (key, png) = raster(&[[a, b, c]]).unwrap();
    assert_eq!(&png[1..4], b"PNG");
    let transformed = [[a, b, d], [a, d, c]].map(|f| f.map(|[x, y, z]| [y + 3., z, x]));
    assert_eq!(key, raster(&transformed).unwrap().0);
}
