// Overhang analysis for support-minimizing cuts.
//
// A face is an *overhang* when it points downward more steeply than the
// support angle threshold (slicer convention: 0° = vertical wall, 90° =
// horizontal ceiling). The support area of a part is the total area of its
// overhang faces in its best print orientation (as-is or flipped 180°).
import * as THREE from 'three';

const UP = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

// Per-triangle facts used by every scorer: normal, area, centroid.
export function faceStats(geometry) {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count / 3 : pos.count / 3;
  const normals = new Float32Array(count * 3);
  const areas = new Float32Array(count);
  const centroids = new Float32Array(count * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
  const p = (i, out) => {
    const vi = index ? index.getX(i) : i;
    return out.fromBufferAttribute(pos, vi);
  };
  for (let f = 0; f < count; f++) {
    p(f * 3, a); p(f * 3 + 1, b); p(f * 3 + 2, c);
    ab.subVectors(b, a); ac.subVectors(c, a);
    n.crossVectors(ab, ac);
    const area = n.length() * 0.5;
    if (n.lengthSq() > 1e-16) n.normalize();
    centroids[f * 3] = (a.x + b.x + c.x) / 3;
    centroids[f * 3 + 1] = (a.y + b.y + c.y) / 3;
    centroids[f * 3 + 2] = (a.z + b.z + c.z) / 3;
    normals[f * 3] = n.x; normals[f * 3 + 1] = n.y; normals[f * 3 + 2] = n.z;
    areas[f] = area;
  }
  return { count, normals, areas, centroids };
}

// 180° rotations around X and Y (the two useful "flip the part" orientations).
const FLIPS = [
  new THREE.Matrix4().makeRotationX(Math.PI),
  new THREE.Matrix4().makeRotationY(Math.PI),
];

// Support area of a face subset (mask over faces) in its best orientation.
// mask: Uint8Array(count) or null for all faces.
export function supportArea(stats, upAxis, sinThreshold, mask) {
  const up = UP[upAxis] || UP.y;
  const n = new THREE.Vector3();
  let best = Infinity;
  for (let o = 0; o < 3; o++) {
    let sum = 0;
    for (let f = 0; f < stats.count; f++) {
      if (mask && !mask[f]) continue;
      n.set(stats.normals[f * 3], stats.normals[f * 3 + 1], stats.normals[f * 3 + 2]);
      if (o > 0) n.applyMatrix4(FLIPS[o - 1]);
      if (n.dot(up) < -sinThreshold) sum += stats.areas[f];
    }
    if (sum < best) best = sum;
  }
  return best;
}

// Dominant overhang face normals (area-weighted, coarse clustering) — used to
// propose cut planes parallel to the worst faces ("roof-like" cuts).
export function dominantOverhangNormals(stats, upAxis, sinThreshold, max = 2) {
  const up = UP[upAxis] || UP.y;
  const buckets = new Map();
  const n = new THREE.Vector3();
  for (let f = 0; f < stats.count; f++) {
    n.set(stats.normals[f * 3], stats.normals[f * 3 + 1], stats.normals[f * 3 + 2]);
    if (n.dot(up) >= -sinThreshold) continue;
    const key = `${Math.round(n.x * 4)},${Math.round(n.y * 4)},${Math.round(n.z * 4)}`;
    const cur = buckets.get(key) || { v: new THREE.Vector3(), area: 0 };
    cur.v.addScaledVector(n, stats.areas[f]);
    cur.area += stats.areas[f];
    buckets.set(key, cur);
  }
  return [...buckets.values()]
    .sort((p, q) => q.area - p.area)
    .slice(0, max)
    .map((b) => b.v.normalize());
}