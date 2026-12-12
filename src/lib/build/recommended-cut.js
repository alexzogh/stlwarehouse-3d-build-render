// Recommended cut: search cut planes that minimize the total support area of
// the two printed parts (each part may be flipped), compared to printing the
// model as one piece. Face-based scoring (no CSG) makes the sweep cheap.
import * as THREE from 'three';
import { bakeWorldGeometry } from './boolean-bake.js';
import { faceStats, supportArea, dominantOverhangNormals } from './overhang.js';

const AXES = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

export function analyzeRecommendedCut(object, options = {}) {
  const thresholdDeg = options.thresholdDeg ?? 45;
  const upAxis = options.upAxis ?? 'y';
  const samples = options.samples ?? 9;

  const baked = bakeWorldGeometry(object);
  if (!baked) throw new Error('Recommended cut needs an object with meshes');
  const stats = faceStats(baked);
  baked.dispose?.();
  if (!stats.count) throw new Error('Object has no faces');

  const sinT = Math.sin((thresholdDeg * Math.PI) / 180);
  const onePiece = supportArea(stats, upAxis, sinT, null);

  // Candidate plane normals: the three axes plus dominant overhang normals.
  const normals = [AXES.x.clone(), AXES.y.clone(), AXES.z.clone()];
  for (const n of dominantOverhangNormals(stats, upAxis, sinT, 2)) {
    if (!normals.some((m) => m.dot(n) > 0.999)) normals.push(n);
  }

  // Bounds along each normal from the centroids.
  const best = { score: Infinity };
  let evaluated = 0;
  for (const n of normals) {
    let lo = Infinity, hi = -Infinity;
    for (let f = 0; f < stats.count; f++) {
      const d = stats.centroids[f * 3] * n.x + stats.centroids[f * 3 + 1] * n.y + stats.centroids[f * 3 + 2] * n.z;
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    if (hi - lo < 1e-6) continue;
    for (let s = 1; s < samples; s++) {
      const t = lo + ((hi - lo) * s) / samples;
      // Split faces by side; require both parts to keep some geometry.
      const maskA = new Uint8Array(stats.count);
      let nA = 0;
      for (let f = 0; f < stats.count; f++) {
        const d = stats.centroids[f * 3] * n.x + stats.centroids[f * 3 + 1] * n.y + stats.centroids[f * 3 + 2] * n.z;
        if (d < t) { maskA[f] = 1; nA++; }
      }
      if (nA === 0 || nA === stats.count) continue;
      const maskB = new Uint8Array(stats.count);
      for (let f = 0; f < stats.count; f++) if (!maskA[f]) maskB[f] = 1;
      const score = supportArea(stats, upAxis, sinT, maskA) + supportArea(stats, upAxis, sinT, maskB);
      evaluated++;
      if (score < best.score) {
        // Plane point: centroid of the whole model projected on n, at t.
        best.score = score;
        best.normal = n.clone();
        best.point = n.clone().multiplyScalar(t);
        best.triSplit = nA / stats.count;
      }
    }
  }

  const reductionPct = onePiece > 1e-9 ? ((onePiece - best.score) / onePiece) * 100 : 0;
  return {
    onePieceArea: onePiece,
    bestArea: best.score,
    reductionPct,
    evaluated,
    normal: best.normal || null,
    point: best.point || null,
    thresholdDeg,
    upAxis,
  };
}