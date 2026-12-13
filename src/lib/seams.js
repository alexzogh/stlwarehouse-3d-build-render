import * as T from 'three';

// Estimate joint area by integrating oriented triangle-plane intersection
// segments. The number of triangles crossed is a proxy for local detail.
export function seamReport(geometry, rotation, profile) {
  const mm = profile.mmPerUnit || 1;
  const { position: p, keepOut } = geometry.attributes,
    index = geometry.index;
  const v = new T.Vector3(),
    box = new T.Box3();
  const coords = new Float64Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyQuaternion(rotation).multiplyScalar(mm);
    box.expandByPoint(v);
    v.toArray(coords, i * 3);
  }
  const lo = box.min.toArray(),
    size = box.getSize(v).toArray();
  const limits = [profile.bedW || 220, profile.bedH || 250, profile.bedD || 220];
  let parts = 1,
    seams = 0,
    detail = 0,
    area = 0,
    blocked = false;
  for (let axis = 0; axis < 3; axis++) {
    if (size[axis] <= limits[axis] + 1e-7) continue;
    const n = Math.ceil(size[axis] / (limits[axis] - (profile.pegAllowance || 0)) - 1e-9);
    if (n < 1 || n > 64) throw Error('Check hardware and bed dimensions');
    parts *= n;
    seams += n - 1;
    const u = (axis + 1) % 3,
      w = (axis + 2) % 3;
    const areas = new Float64Array(n);
    const ids = [0, 0, 0];
    for (let i = 0; i < (index || p).count; i += 3) {
      for (let j = 0; j < 3; j++) ids[j] = index ? index.getX(i + j) : i + j;
      const a = coords[3 * ids[0] + axis],
        b = coords[3 * ids[1] + axis],
        c = coords[3 * ids[2] + axis];
      const low = Math.min(a, b, c),
        high = Math.max(a, b, c);
      const protectedFace = keepOut && ids.some((id) => keepOut.getX(id) > 0);
      for (let k = 1; k < n; k++) {
        const t = lo[axis] + (size[axis] * k) / n;
        if (protectedFace && low <= t + 0.001 && high >= t - 0.001) blocked = true;
        if (low > t || high <= t) continue;
        detail++;
        let x = 0,
          y = 0,
          r = 0,
          s = 0;
        for (let j = 0; j < 3; j++) {
          const m = 3 * ids[j],
            q = 3 * ids[(j + 1) % 3],
            from = coords[m + axis],
            to = coords[q + axis];
          if (from > t === to > t) continue;
          const f = (t - from) / (to - from);
          const h = coords[m + u] + f * (coords[q + u] - coords[m + u]);
          const z = coords[m + w] + f * (coords[q + w] - coords[m + w]);
          if (from > t) {
            x = h;
            y = z;
          } else {
            r = h;
            s = z;
          }
        }
        areas[k] += (x * s - y * r) / 2;
      }
    }
    for (const a of areas) area += Math.abs(a);
  }
  return { parts, seams, area, detail, blocked };
}
