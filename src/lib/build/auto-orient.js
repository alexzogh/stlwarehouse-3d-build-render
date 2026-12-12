import { desktopEngine, runEngine } from '../engine.js';
// Auto print orientation (feature: auto-orient).
// Picks the best printing orientation for an object by scoring candidate
// "face down" directions taken from the mesh's own (area-weighted, clustered)
// face normals. Score combines overhang area, bed contact ratio and height —
// the same quantities the printability report uses, so the suggestion matches
// the report's verdict. Pure logic: returns a quaternion + report; the caller
// applies the rotation and drops the object to the bed.
import * as THREE from 'three';
import { faceStats } from './overhang.js';
import { eachMesh } from './meshops.js';

const DOWN = new THREE.Vector3(0, -1, 0);

// Gather world-space face normals + areas across all meshes of an object.
// Returns { normals: Float32Array(n*3), areas: Float32Array(n) }.
function worldFaceStats(object) {
  object.updateMatrixWorld(true);
  const chunks = [];
  const nrm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  eachMesh(object, (mesh) => {
    const g = mesh.geometry;
    if (!g || !g.getAttribute('position')) return;
    const stats = faceStats(g);
    // World-space normals: normal matrix of the mesh's world matrix.
    nrm.getNormalMatrix(mesh.matrixWorld);
    // Area scales with the square of the (uniform) world scale.
    const s = mesh.matrixWorld.getMaxScaleOnAxis();
    const areaScale = s * s;
    const normals = new Float32Array(stats.count * 3);
    for (let f = 0; f < stats.count; f++) {
      v.set(stats.normals[f * 3], stats.normals[f * 3 + 1], stats.normals[f * 3 + 2]);
      v.applyMatrix3(nrm);
      if (v.lengthSq() > 1e-18) v.normalize();
      normals[f * 3] = v.x; normals[f * 3 + 1] = v.y; normals[f * 3 + 2] = v.z;
    }
    const areas = new Float32Array(stats.count);
    for (let f = 0; f < stats.count; f++) areas[f] = stats.areas[f] * areaScale;
    chunks.push({ normals, areas, count: stats.count });
  });
  if (!chunks.length) return { normals: new Float32Array(0), areas: new Float32Array(0), count: 0 };
  let total = 0;
  for (const c of chunks) total += c.count;
  const normals = new Float32Array(total * 3);
  const areas = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    normals.set(c.normals, off * 3);
    areas.set(c.areas, off);
    off += c.count;
  }
  return { normals, areas, count: total };
}

// Cluster face normals (coarse, area-weighted) and return the dominant ones.
// Returns [{ normal: Vector3, area }].
function clusterNormals(stats, max = 16) {
  const buckets = new Map();
  const n = new THREE.Vector3();
  for (let f = 0; f < stats.count; f++) {
    n.set(stats.normals[f * 3], stats.normals[f * 3 + 1], stats.normals[f * 3 + 2]);
    const k = `${Math.round(n.x * 8)},${Math.round(n.y * 8)},${Math.round(n.z * 8)}`;
    const b = buckets.get(k) || { v: new THREE.Vector3(), area: 0 };
    b.v.addScaledVector(n, stats.areas[f]);
    b.area += stats.areas[f];
    buckets.set(k, b);
  }
  return [...buckets.values()]
    .filter((b) => b.v.lengthSq() > 1e-12)
    .sort((p, q) => q.area - p.area)
    .slice(0, max)
    .map((b) => ({ normal: b.v.clone().normalize(), area: b.area }));
}

// Score one candidate orientation.
// q: rotation that maps the candidate normal to DOWN.
// options: { overhangDeg = 45, stats, maxDim }
function scoreOrientation(q, stats, options) {
  const sinT = Math.sin(THREE.MathUtils.degToRad(options.overhangDeg ?? 45));
  const contactDot = Math.cos(THREE.MathUtils.degToRad(20)); // within 20° of straight down
  const n = new THREE.Vector3();
  let overhangArea = 0;
  let contactArea = 0;
  let totalArea = 0;
  for (let f = 0; f < stats.count; f++) {
    n.set(stats.normals[f * 3], stats.normals[f * 3 + 1], stats.normals[f * 3 + 2]);
    n.applyQuaternion(q);
    const area = stats.areas[f];
    totalArea += area;
    if (n.y < -sinT) overhangArea += area;
    if (n.y < -contactDot) contactArea += area;
  }
  return scoreBounds(q,options,totalArea,overhangArea,contactArea);
}

function scoreBounds(q,options,totalArea,overhangArea,contactArea) {
  // Bounding box after rotation (8 corners of the world bbox).
  const box = options.box;
  const corners = [
    [box.min.x, box.min.y, box.min.z], [box.max.x, box.min.y, box.min.z],
    [box.min.x, box.max.y, box.min.z], [box.max.x, box.max.y, box.min.z],
    [box.min.x, box.min.y, box.max.z], [box.max.x, box.min.y, box.max.z],
    [box.min.x, box.max.y, box.max.z], [box.max.x, box.max.y, box.max.z],
  ];
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const v = new THREE.Vector3();
  for (const c of corners) {
    v.set(c[0], c[1], c[2]).applyQuaternion(q);
    if (v.y < minY) minY = v.y; if (v.y > maxY) maxY = v.y;
    if (v.x < minX) minX = v.x; if (v.x > maxX) maxX = v.x;
    if (v.z < minZ) minZ = v.z; if (v.z > maxZ) maxZ = v.z;
  }
  const height = maxY - minY;
  const footprint = Math.max(1e-9, (maxX - minX) * (maxZ - minZ));
  const contactRatio = Math.min(1, contactArea / footprint);
  const overhangFrac = totalArea > 0 ? overhangArea / totalArea : 0;
  const heightFrac = options.maxDim > 0 ? height / options.maxDim : 0;

  // Lower is better. Weights: overhangs dominate, contact stability second,
  // height last (tall parts are riskier but not disqualifying).
  const score = overhangFrac * 1.0 + (1 - contactRatio) * 0.6 + heightFrac * 0.3;
  return {
    score,
    overhangFrac,
    contactRatio,
    heightFrac,
    overhangArea,
    contactArea,
    height,
  };
}

// Suggest the best orientation for an object.
// options: { overhangDeg = 45, maxCandidates = 12 }
// Returns { quaternion, report: { candidates: [...], best, totalArea } }.
// `quaternion` maps the object's world space so the best candidate face points
// straight down (-Y). Apply it by premultiplying the object's rotation:
//   object.quaternion.premultiply(result.quaternion)
export function suggestOrientation(object, options = {}) {
  const stats = worldFaceStats(object);
  if (!stats.count) throw new Error('Object has no meshes to orient');

  const clusters = clusterNormals(stats, options.maxCandidates ?? 12);
  const totalArea = stats.areas.reduce((s,a)=>s+a,0);
  return rank(object,options,clusters,totalArea,stats);
}

export async function planOrientation(object,options={}) {
  if (!desktopEngine()) return suggestOrientation(object,options);
  const {bytes} = await runEngine('orient',{objects:[object],angle:options.overhangDeg ?? 45});
  const {candidates,totalArea} = JSON.parse(new TextDecoder().decode(bytes));
  for (const c of candidates) c.normal = new THREE.Vector3(...c.normal);
  return rank(object,options,candidates,totalArea);
}

function rank(object,options,clusters,totalArea,stats) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;

  const candidates = [];
  let bestQ = null;
  let bestScore = Infinity;
  const q = new THREE.Quaternion();
  for (const c of clusters) {
    // Rotation mapping this face normal to straight down.
    q.setFromUnitVectors(c.normal, DOWN);
    const s = stats ? scoreOrientation(q, stats, { ...options, box, maxDim })
      : scoreBounds(q,{box,maxDim},totalArea,c.overhangArea,c.contactArea);
    candidates.push({
      downNormal: c.normal.clone(),
      faceArea: c.area,
      ...s,
    });
    if (s.score < bestScore) { bestScore = s.score; bestQ = q.clone(); }
  }
  candidates.sort((a, b) => a.score - b.score);
  if (!bestQ) throw new Error('No orientation candidates');
  return {
    quaternion: bestQ,
    report: {
      candidates,
      best: candidates[0] || null,
      totalArea,
    },
  };
}