// Densify: raises a mesh's triangle density by midpoint subdivision — the
// complement of
// Simplify/decimate. Useful for adding resolution before export, or for giving
// displacement/emboss/lithophane features more vertices to land on.
//
// Method: iterative midpoint subdivision (subdivideGeometry). Each triangle is
// split into four by inserting welded edge midpoints, so `levels` subdivisions
// raise the triangle count by 4^levels (1 -> 4 -> 16 -> 64x). A vertex cap
// stops the subdivision early rather than exhausting memory; the actual result
// is reported so the UI never over-promises.
//
// Limitations: midpoint subdivision smooths sharp features slightly (it does not
// preserve creases), UVs are not preserved (baking already strips them), and
// meshes already near the vertex cap cannot be densified further (reported as an
// error pointing at the cap).
import * as THREE from 'three';
import { bakeWorldGeometry } from './boolean-bake.js';
import { triangleCount } from './meshops.js';
import { subdivideGeometry } from '../texture/subdivision.js';

// Vertex ceiling for the subdivision result (positions + index stay in budget).
const MAX_DENSIFY_VERTS = 4_000_000;

// Densify the selected object as one undoable step. Replaces it with the
// subdivided mesh (same name, selected). options: { levels } — 1..3, each level
// quadruples the triangles. Returns { triangles, trianglesBefore }.
export function densifySelected(sceneManager, options = {}) {
  const viewer = sceneManager.viewer;
  const obj = viewer.selected;
  if (!obj) throw new Error('Select an object first');

  const worldGeo = bakeWorldGeometry(obj);
  if (!worldGeo) throw new Error('Selected object has no meshes');
  const trisIn = triangleCount(worldGeo);

  const levels = Math.min(3, Math.max(1, Math.round(options.levels ?? 1)));
  const resultGeo = subdivideGeometry(worldGeo, levels, MAX_DENSIFY_VERTS);
  worldGeo.dispose?.();

  const tris = triangleCount(resultGeo);
  if (tris <= trisIn) {
    // The vertex cap stopped the very first iteration — nothing was added.
    resultGeo.dispose?.();
    throw new Error(
      `Model too dense to densify (${trisIn.toLocaleString()} triangles) — it is already at the density cap`,
    );
  }

  const mat = (obj.material && !Array.isArray(obj.material)) ? obj.material.clone() : null;
  const mesh = new THREE.Mesh(resultGeo, mat ?? new THREE.MeshStandardMaterial({ color: 0xb8c4d8 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const name = obj.userData.sceneName || obj.name || 'Densified';

  sceneManager.mutate(() => {
    viewer.removeObject(obj);
    // World space -> root-local so the result lands correctly under the root.
    const inv = new THREE.Matrix4().copy(viewer.model.matrixWorld).invert();
    mesh.geometry.applyMatrix4(inv);
    viewer.addObject(mesh, name, { normalize: false, select: true });
  });
  return { triangles: tris, trianglesBefore: trisIn };
}