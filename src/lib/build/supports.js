// Support generation: places tapered pillars under the overhanging faces of
// the selected
// solid so a slicer has material to print into beneath steep downward faces.
//
// Method:
//   1. Bake the object to world space (same as boolean/cut/hollow).
//   2. Find overhang faces — those whose normal points downward more steeply
//      than the support angle (slicer convention, matches overhang.js:
//      n·up < -sin(angle); 0° = vertical wall, 90° = horizontal ceiling).
//   3. De-duplicate their centroids on an XZ grid (cell = pillar spacing) so
//      pillars are evenly spread and the count stays bounded.
//   4. Drop a tapered cone (wide base on the bed, narrow tip at the overhang)
//      from the model's lowest point up to each overhang sample, merge them
//      into one mesh, and add it as a separate "Supports" object.
//
// Limitations: pillars are placed straight down from each overhang, so where
// model material sits directly beneath an overhang a pillar may intersect it
// (rare for genuine cantilevers, which have air below). Supports are a separate
// object — inspect, move, or delete them independently; the model is untouched.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { faceStats } from './overhang.js';
import { bakeWorldGeometry } from './boolean-bake.js';
import { triangleCount } from './meshops.js';

// faceStats is O(triangles); refuse to freeze the UI on gigantic meshes.
const MAX_SUPPORT_TRIS = 4_000_000;
// Hard ceiling on pillar count (safety net; the spacing grid is the real knob).
const MAX_PILLARS = 3000;
const RADIAL_SEGMENTS = 6;

// Sample points on overhang faces, de-duplicated on an XZ grid (cell = spacing).
// One point per cell — the one with the largest face area (most significant
// overhang). Returns [{ x, y, z, area }]. Pure: no scene access.
export function overhangPoints(stats, sinThreshold, spacing) {
  const cell = Math.max(spacing, 1e-6);
  const n = new THREE.Vector3();
  const cells = new Map();
  for (let f = 0; f < stats.count; f++) {
    n.set(stats.normals[f * 3], stats.normals[f * 3 + 1], stats.normals[f * 3 + 2]);
    if (n.y >= -sinThreshold) continue; // faces up or too shallow — no support
    const x = stats.centroids[f * 3];
    const y = stats.centroids[f * 3 + 1];
    const z = stats.centroids[f * 3 + 2];
    const area = stats.areas[f];
    const key = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    const cur = cells.get(key);
    if (!cur || area > cur.area) cells.set(key, { x, y, z, area });
  }
  let points = [...cells.values()];
  if (points.length > MAX_PILLARS) {
    // Keep the most significant overhangs if the grid is finer than the cap.
    points.sort((a, b) => b.area - a.area);
    points = points.slice(0, MAX_PILLARS);
  }
  return points;
}

// Build one merged geometry of tapered cones, one per point. Each cone runs
// from the bed (minY) up to the point's height. Returns null if nothing to build.
export function supportGeometry(points, { minY, baseRadius, topRadiusRatio = 0.35, minHeight }) {
  const cones = [];
  let count = 0;
  for (const p of points) {
    const h = p.y - minY;
    if (h < minHeight) continue; // too short to be worth printing
    const rTop = Math.max(baseRadius * topRadiusRatio, 1e-4);
    const g = new THREE.CylinderGeometry(rTop, baseRadius, h, RADIAL_SEGMENTS, 1, false);
    // CylinderGeometry is centred on the origin; seat its base on the bed.
    g.translate(p.x, minY + h / 2, p.z);
    cones.push(g);
    count++;
  }
  if (!cones.length) return { geometry: null, count: 0 };
  const geometry = mergeGeometries(cones, false);
  cones.forEach((g) => g.dispose());
  return { geometry, count };
}

// Generate supports under the selected object's overhangs as one undoable step.
// Adds a separate "Supports" object; the model itself is not modified. options:
// { angleDeg, spacingPct, radiusPct } — spacing/radius as % of bbox diagonal.
// Returns { pillars, triangles, overhangSamples }.
export function generateSupports(sceneManager, options = {}) {
  const viewer = sceneManager.viewer;
  const obj = viewer.selected;
  if (!obj) throw new Error('Select an object first');

  const worldGeo = bakeWorldGeometry(obj);
  if (!worldGeo) throw new Error('Selected object has no meshes');
  const trisIn = triangleCount(worldGeo);
  if (trisIn > MAX_SUPPORT_TRIS) {
    worldGeo.dispose?.();
    throw new Error(`Model too dense to support (${trisIn.toLocaleString()} triangles) — decimate it first`);
  }

  worldGeo.computeBoundingBox();
  const box = worldGeo.boundingBox;
  const diag = box.getSize(new THREE.Vector3()).length() || 1;
  const minY = box.min.y;

  const angleDeg = Math.min(89, Math.max(1, options.angleDeg ?? 45));
  const sinT = Math.sin((angleDeg * Math.PI) / 180);
  const stats = faceStats(worldGeo);

  const spacing = Math.max(((options.spacingPct ?? 6) / 100) * diag, diag * 0.005);
  const baseRadius = Math.max(((options.radiusPct ?? 2.5) / 100) * diag, diag * 0.002);
  const minHeight = spacing * 0.5;

  const points = overhangPoints(stats, sinT, spacing);
  const { geometry, count } = supportGeometry(points, { minY, baseRadius, minHeight });
  worldGeo.dispose?.();

  if (!geometry) {
    return { pillars: 0, triangles: 0, overhangSamples: points.length };
  }

  const mat = new THREE.MeshStandardMaterial({ color: 0x8b93a5, roughness: 0.85 });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const tris = triangleCount(geometry);

  sceneManager.mutate(() => {
    // World space -> root-local so the pillars land correctly under the root.
    const inv = new THREE.Matrix4().copy(viewer.model.matrixWorld).invert();
    mesh.geometry.applyMatrix4(inv);
    viewer.addObject(mesh, 'Supports', { normalize: false, select: false });
    // Distinct look so supports read against the model (addObject's material
    // pass runs first, so this wins until the next material-mode change).
    mesh.material = mat;
  });

  return { pillars: count, triangles: tris, overhangSamples: points.length };
}