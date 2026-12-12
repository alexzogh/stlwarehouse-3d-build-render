// Inflate / Deflate: offsets the selected solid's surface outward (inflate)
// or inward (deflate) by a uniform signed distance (positive = inflate,
// negative = deflate), so a part can be grown for a clearance fit, shrunk
// for a press fit, or padded into a shroud/grip. The distance is a % of the
// model's bounding-box diagonal so it scales with the part.
//
// Method:
//   1. Bake the object to world space (same as boolean/cut/hollow).
//   2. Weld coincident vertices (same weldForOffset as hollow) so the offset
//      moves each shared vertex once — offsetting a raw triangle soup would tear
//      the surface apart at the seams.
//   3. Offset every vertex along its face-averaged normal by the distance. The
//      face-averaged (per-planar-face, counted once) normal gives the symmetric
//      miter direction, so the offset stays clean on hard-surface meshes instead
//      of folding into a self-intersecting mess.
//   4. Recompute smooth normals for correct shading and replace the object.
//
// Limitations (inherent to vertex-normal offset, same family as hollow):
//   - Sharp corners under-inflate: a cube's vertices are all corners, where the
//     face-averaged normal is the diagonal, so each face ends up only |d|/√3 from
//     its original position (a true Minkowski offset would need extra geometry at
//     the corners). Smooth regions (spheres, organic shapes) are exact. Keep the
//     distance small relative to the part's feature sizes; concave regions with a
//     radius smaller than |distance| self-intersect.
//   - The mesh must be correctly wound (outward normals); an inverted mesh would
//     inflate inward. UVs are not preserved (welding requires stripping them).
import * as THREE from 'three';
import { bakeWorldGeometry } from './boolean-bake.js';
import { triangleCount } from './meshops.js';
import { weldForOffset } from './hollow.js';

// Refuse to freeze the UI on gigantic meshes; the message points at decimation.
const MAX_INFLATE_TRIS = 4_000_000;

// Offset `geo` (world space) outward by `distance` (negative = inward).
// Returns a new world-space geometry (welded, indexed, smooth-shaded).
export function inflateGeometry(geo, distance) {
  if (!Number.isFinite(distance) || distance === 0) {
    throw new Error('Inflate needs a non-zero distance');
  }
  const solid = weldForOffset(geo);
  const pos = solid.getAttribute('position');
  const nrm = solid.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i,
      pos.getX(i) + nrm.getX(i) * distance,
      pos.getY(i) + nrm.getY(i) * distance,
      pos.getZ(i) + nrm.getZ(i) * distance);
  }
  pos.needsUpdate = true;
  // Recompute smooth normals for shading (the offset direction normals above are
  // for the ORIGINAL surface; the new surface shades from these).
  solid.computeVertexNormals();
  return solid;
}

// Inflate/deflate the selected object as one undoable step. Replaces it with the
// offset mesh (same name, selected). options: { amountPct } — % of bbox diagonal,
// positive = inflate, negative = deflate. Returns { triangles, trianglesBefore }.
export function inflateSelected(sceneManager, options = {}) {
  const viewer = sceneManager.viewer;
  const obj = viewer.selected;
  if (!obj) throw new Error('Select an object first');

  const worldGeo = bakeWorldGeometry(obj);
  if (!worldGeo) throw new Error('Selected object has no meshes');
  const trisIn = triangleCount(worldGeo);
  if (trisIn > MAX_INFLATE_TRIS) {
    worldGeo.dispose?.();
    throw new Error(`Model too dense to inflate (${trisIn.toLocaleString()} triangles) — decimate it first`);
  }

  worldGeo.computeBoundingBox();
  const box = worldGeo.boundingBox;
  const diag = box.getSize(new THREE.Vector3()).length() || 1;
  const amountPct = options.amountPct ?? 2;
  const distance = (amountPct / 100) * diag;
  if (distance === 0) {
    worldGeo.dispose?.();
    throw new Error('Inflate/deflate amount is zero — move the slider');
  }

  const resultGeo = inflateGeometry(worldGeo, distance);
  worldGeo.dispose?.();

  const mat = (obj.material && !Array.isArray(obj.material)) ? obj.material.clone() : null;
  const mesh = new THREE.Mesh(resultGeo, mat ?? new THREE.MeshStandardMaterial({ color: 0xb8c4d8 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const name = obj.userData.sceneName || obj.name || 'Inflated';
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