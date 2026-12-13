import { Vector3 } from 'three';
import { eachMesh } from './build/meshops.js';

// Clip each projected triangle to horizontal strips. Each occupied strip
// conservatively spans all triangle intersections, including narrow features.
export function footprint(object, box, mm, rows = 24) {
  const height = ((box.max.z - box.min.z) * mm) / rows;
  if (!(height > 0)) throw Error('Part has no depth');
  const strips = Array.from({ length: rows }, (_, i) => ({
    z: i * height,
    d: height,
    x: Infinity,
    end: -Infinity,
  }));
  const points = [new Vector3(), new Vector3(), new Vector3()];
  eachMesh(object, (mesh) => {
    const {
      index,
      attributes: { position: p },
    } = mesh.geometry;
    for (let i = 0; i < (index || p).count; i += 3) {
      let low = Infinity,
        high = -Infinity;
      for (let k = 0; k < 3; k++) {
        const v = points[k]
          .fromBufferAttribute(p, index ? index.getX(i + k) : i + k)
          .applyMatrix4(mesh.matrixWorld)
          .sub(box.min)
          .multiplyScalar(mm);
        low = Math.min(low, v.z);
        high = Math.max(high, v.z);
      }
      for (
        let j = Math.max(0, Math.min(rows - 1, Math.floor(low / height)));
        j <= Math.min(rows - 1, Math.floor(high / height));
        j++
      ) {
        const s = strips[j];
        for (let k = 0; k < 3; k++) {
          const a = points[k],
            b = points[(k + 1) % 3];
          if (a.z >= s.z - 1e-8 && a.z <= s.z + height + 1e-8) {
            s.x = Math.min(s.x, a.x);
            s.end = Math.max(s.end, a.x);
          }
          if (a.z === b.z) continue;
          for (let n = 0; n <= 1; n++) {
            const f = (s.z + n * height - a.z) / (b.z - a.z);
            if (f < 0 || f > 1) continue;
            const x = a.x + f * (b.x - a.x);
            s.x = Math.min(s.x, x);
            s.end = Math.max(s.end, x);
          }
        }
      }
    }
  });
  const out = [];
  for (const { x, z, end, d } of strips) {
    if (!Number.isFinite(x)) continue;
    const last = out.at(-1);
    if (last && Math.abs(last.z + last.d - z) < 1e-7 && last.x === x && last.w === end - x) last.d += d;
    else out.push({ x, z, w: end - x, d });
  }
  if (!out.length) throw Error('Empty footprint');
  return out;
}
export function orient(item, turns) {
  let { w, d, shape } = item;
  for (let i = 0; i < turns; i++) {
    shape = shape?.map((r) => ({ x: r.z, z: w - r.x - r.w, w: r.d, d: r.w }));
    [w, d] = [d, w];
  }
  return { ...item, w, d, shape, turns };
}
export function rectangles(item) {
  return item.shape?.map((r) => ({ ...r, x: item.x + r.x, z: item.z + r.z })) || [item];
}
export function separated(a, b, gap) {
  const apart = (p, q) =>
    p.x >= q.x + q.w + gap - 1e-7 ||
    q.x >= p.x + p.w + gap - 1e-7 ||
    p.z >= q.z + q.d + gap - 1e-7 ||
    q.z >= p.z + p.d + gap - 1e-7;
  if (apart(a, b)) return true;
  const others = rectangles(b);
  return rectangles(a).every((p) => others.every((q) => apart(p, q)));
}
