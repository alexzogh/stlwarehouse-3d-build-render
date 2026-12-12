// Hollow / shell: the selected solid is shelled to a uniform wall thickness
// and optionally pierced with drain/vent holes through the bottom wall, so
// resin can drain and suction traps are avoided.
//
// Method:
//   1. Bake the object to world space (same as boolean/cut).
//   2. Build an inner cavity solid by pushing every vertex inward along its
//      vertex normal by the wall thickness (same topology, so the cavity is
//      watertight whenever the input is).
//   3. CSG-subtract the cavity from the solid -> a shell of that thickness.
//   4. Drain holes: raycast a grid from below to find columns whose first hit
//      is the bottom wall, spread the picks apart, and subtract vertical
//      cylinders through the bottom wall.
//
// Limitations (inherent to normal-offset shelling): where the surface curves
// back on itself with a radius smaller than the wall thickness (tight inner
// corners, thin flanges), the offset surface self-intersects and the CSG
// result there is approximate. Very dense meshes are slow — decimate first.
import * as THREE from 'three';
import { Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bakeWorldGeometry } from './boolean-bake.js';
import { makeBrush } from './csg-brush.js';
import { triangleCount } from './meshops.js';

// Refuse to freeze the UI for minutes on gigantic meshes; the message points
// at the decimation path instead.
const MAX_HOLLOW_TRIS = 4_000_000;

function csgSubtract(geoA, geoB) {
  const evaluator = new Evaluator();
  evaluator.attributes = ['position', 'normal'];
  evaluator.useGroups = false;
  const brushA = makeBrush(geoA);
  const brushB = makeBrush(geoB);
  let out;
  try {
    out = evaluator.evaluate(brushA, brushB, SUBTRACTION);
  } finally {
    brushA.geometry.dispose?.();
    brushB.geometry.dispose?.();
  }
  const pos = out.geometry.getAttribute('position');
  if (!pos || pos.count === 0) {
    out.geometry.dispose();
    return null;
  }
  return out.geometry;
}

// Columns (x, z) under the model whose first upward ray hit is the bottom
// wall — i.e. places where a drain hole would actually pierce material.
function findDrainSpots(geo, { drainCount, drainRadius, thickness }) {
  // MeshBVH raycasts need an index; CSG output sometimes is not indexed.
  let g = geo;
  if (!g.index) {
    try { g = mergeVertices(g, 1e-6); } catch { /* keep unindexed */ }
  }
  if (!g.boundsTree && typeof g.computeBoundsTree === 'function') {
    try { g.computeBoundsTree(); } catch { /* slow raycast fallback */ }
  }
  g.computeBoundingBox();
  const box = g.boundingBox;
  const size = box.getSize(new THREE.Vector3());
  const mesh = new THREE.Mesh(g);
  mesh.updateMatrixWorld();

  const ray = new THREE.Raycaster();
  ray.far = size.y + thickness * 8;
  const inset = 0.18; // stay away from the silhouette edge
  const N = 5;        // 5x5 candidate grid
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  const candidates = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const x = box.min.x + size.x * (inset + (1 - 2 * inset) * ((i + 0.5) / N));
      const z = box.min.z + size.z * (inset + (1 - 2 * inset) * ((j + 0.5) / N));
      ray.set(new THREE.Vector3(x, box.min.y - thickness * 4, z), new THREE.Vector3(0, 1, 0));
      const hits = ray.intersectObject(mesh, false);
      // First hit must be the bottom wall: near the bbox floor.
      if (hits.length && hits[0].point.y - box.min.y < thickness * 3) {
        candidates.push({ x, z, d2: (x - cx) ** 2 + (z - cz) ** 2 });
      }
    }
  }
  // Greedy spread: nearest-to-center first, minimum separation.
  candidates.sort((a, b) => a.d2 - b.d2);
  const minDist = Math.max(drainRadius * 4, Math.max(size.x, size.z) * 0.12);
  const picked = [];
  for (const c of candidates) {
    if (picked.length >= drainCount) break;
    if (picked.every((p) => (p.x - c.x) ** 2 + (p.z - c.z) ** 2 >= minDist * minDist)) {
      picked.push(c);
    }
  }
  return picked;
}

// Weld coincident vertices into a single manifold before offsetting. Only the
// position attribute is kept: mergeVertices hashes every attribute, so a
// leftover UV (a cube corner carries a different UV per face) would stop
// coincident corners from welding and the inward offset would tear at the
// seams. STL/OBJ loading hands us a triangle soup (every triangle its own
// vertices), which offsets into a shredded surface without this.
export function weldForOffset(geo) {
  const posAttr = geo.getAttribute('position');
  if (!posAttr || posAttr.count === 0) throw new Error('Offset needs a geometry with positions');
  const posOnly = new THREE.BufferGeometry();
  posOnly.setAttribute('position', posAttr.clone());
  // Carry the index over. mergeVertices reads a NON-indexed geometry as a
  // triangle soup (consecutive vertex triples), but an indexed geometry stores
  // positions per unique vertex in attribute order, NOT triangle order — so
  // dropping the index scrambles triangles across faces (a cube welded to 8
  // garbage tris, vol 0.67 instead of 12 tris, vol 8). Keeping position + index
  // (and still stripping uv/normal so coincident corners weld) preserves the
  // connectivity for indexed primitives AND soup inputs alike.
  const idx = geo.getIndex();
  if (idx) posOnly.setIndex(idx.clone());
  geo.computeBoundingBox();
  const diag = geo.boundingBox.getSize(new THREE.Vector3()).length() || 1;
  const welded = mergeVertices(posOnly, diag * 1e-6);
  faceAveragedNormals(welded);
  return welded;
}

// Vertex normals as the average of the DISTINCT adjacent face normals (each
// planar face counted once). The built-in computeVertexNormals area-weights
// every triangle, so a corner touched by more triangles of one face than of
// another gets a normal skewed toward that face; on hard-surface meshes the
// inward offset then folds into a self-intersecting mess and the CSG shell
// comes out wrong. Counting each face once gives the symmetric miter
// direction, so the offset surface stays clean on boxes and organic alike.
export function faceAveragedNormals(geometry) {
  const pos = geometry.getAttribute('position');
  const idx = geometry.getIndex();
  const triCount = (idx ? idx.count : pos.count) / 3;
  const Q = 1000; // quantize face normals to group coplanar triangles
  // vertex index -> Map of quantized-normal key -> representative unit normal
  const perVertex = new Map();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), fn = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    const ia = idx ? idx.getX(t * 3) : t * 3;
    const ib = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const ic = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, ia);
    b.fromBufferAttribute(pos, ib);
    c.fromBufferAttribute(pos, ic);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    fn.crossVectors(ab, ac);
    const len = fn.length();
    if (len < 1e-12) continue; // degenerate triangle
    fn.multiplyScalar(1 / len);
    const key = `${Math.round(fn.x * Q)},${Math.round(fn.y * Q)},${Math.round(fn.z * Q)}`;
    for (const v of [ia, ib, ic]) {
      let set = perVertex.get(v);
      if (!set) { set = new Map(); perVertex.set(v, set); }
      if (!set.has(key)) set.set(key, fn.clone());
    }
  }
  const normals = new Float32Array(pos.count * 3);
  const sum = new THREE.Vector3();
  for (let v = 0; v < pos.count; v++) {
    sum.set(0, 0, 0);
    const set = perVertex.get(v);
    if (set) for (const n of set.values()) sum.add(n);
    if (sum.lengthSq() < 1e-24) {
      normals[v * 3 + 2] = 1; // isolated vertex: arbitrary but valid normal
    } else {
      sum.normalize();
      normals[v * 3] = sum.x;
      normals[v * 3 + 1] = sum.y;
      normals[v * 3 + 2] = sum.z;
    }
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return geometry;
}

// Shell `geo` (world space) to `thickness` and pierce drain holes.
// options: { thickness, drains, drainCount, drainRadius }
// Returns a new world-space geometry.
export function hollowGeometry(geo, options = {}) {
  const thickness = options.thickness;
  if (!(thickness > 0)) throw new Error('Hollow needs a positive wall thickness');

  // Build the cavity from a welded, face-averaged-normal mesh (weldForOffset):
  // offsetting a raw triangle soup tears the surface apart at the seams.
  const solid = weldForOffset(geo);

  // Inner cavity: same topology, every vertex pushed inward along its normal.
  // Winding is unchanged: the cavity surface normals still point away from the
  // cavity volume, so it is a valid solid to subtract.
  const inner = solid.clone();
  const pos = inner.getAttribute('position');
  const nrm = inner.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i,
      pos.getX(i) - nrm.getX(i) * thickness,
      pos.getY(i) - nrm.getY(i) * thickness,
      pos.getZ(i) - nrm.getZ(i) * thickness);
  }
  pos.needsUpdate = true;

  const shell = csgSubtract(solid, inner);
  if (!shell) {
    throw new Error('Hollow produced an empty result (is the wall thickness too large?)');
  }

  // Drain / vent holes through the bottom wall.
  if (options.drains) {
    geo.computeBoundingBox();
    const box = geo.boundingBox;
    const spots = findDrainSpots(shell, {
      drainCount: options.drainCount ?? 4,
      drainRadius: options.drainRadius ?? 1,
      thickness,
    });
    if (spots.length) {
      const cyls = spots.map(({ x, z }) => {
        // Tall enough to pierce any bottom wall up to 3x thickness.
        const g = new THREE.CylinderGeometry(options.drainRadius, options.drainRadius, thickness * 4, 20);
        g.translate(x, box.min.y + thickness, z);
        return g;
      });
      const merged = mergeGeometries(cyls, false);
      cyls.forEach((g) => g.dispose());
      // csgSubtract disposes both input geometries.
      const drilled = csgSubtract(shell, merged);
      if (drilled) {
        return drilled;
      }
      // Draining failed (e.g. degenerate cylinders): keep the plain shell.
    }
  }
  return shell;
}

// Hollow the selected object as one undoable step. Replaces it with the
// shelled mesh (same name, selected). options:
// { thicknessPct, drains, drainCount, drainRadiusPct } — pct of bbox diagonal.
// Returns { triangles }.
export function hollowSelected(sceneManager, options = {}) {
  const viewer = sceneManager.viewer;
  const obj = viewer.selected;
  if (!obj) throw new Error('Select an object first');

  const worldGeo = bakeWorldGeometry(obj);
  if (!worldGeo) throw new Error('Selected object has no meshes');
  const trisIn = triangleCount(worldGeo);
  if (trisIn > MAX_HOLLOW_TRIS) {
    worldGeo.dispose?.();
    throw new Error(`Model too dense to hollow (${trisIn.toLocaleString()} triangles) — decimate it first`);
  }

  worldGeo.computeBoundingBox();
  const box = worldGeo.boundingBox;
  const diag = box.getSize(new THREE.Vector3()).length() || 1;
  const thickness = Math.max(((options.thicknessPct ?? 2) / 100) * diag, diag * 0.0005);
  const drainRadius = Math.max(((options.drainRadiusPct ?? 1) / 100) * diag, diag * 0.0005);

  const resultGeo = hollowGeometry(worldGeo, {
    thickness,
    drains: options.drains !== false,
    drainCount: options.drainCount ?? 4,
    drainRadius,
  });
  worldGeo.dispose?.();

  const mat = (obj.material && !Array.isArray(obj.material)) ? obj.material.clone() : null;
  const mesh = new THREE.Mesh(resultGeo, mat ?? new THREE.MeshStandardMaterial({ color: 0xb8c4d8 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const name = obj.userData.sceneName || obj.name || 'Hollowed';
  const tris = triangleCount(resultGeo);

  sceneManager.mutate(() => {
    viewer.removeObject(obj);
    // World space -> root-local so the result lands correctly under the root.
    const inv = new THREE.Matrix4().copy(viewer.model.matrixWorld).invert();
    mesh.geometry.applyMatrix4(inv);
    viewer.addObject(mesh, name, { normalize: false, select: true });
  });
  return { triangles: tris, trianglesBefore: trisIn };
}