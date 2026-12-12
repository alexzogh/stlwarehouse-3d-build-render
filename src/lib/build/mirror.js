// Mirror / symmetry (feature: mirror).
// Mirrors an object's geometry across an axis-aligned plane. Two modes:
//  - 'object': plane through the object's own bbox center (symmetry in place)
//  - 'world':  plane through the world origin (reflect the part across x=0 etc.)
// The mesh hierarchy and transforms are preserved: each mesh's geometry is
// baked to world space, mirrored, winding flipped, then baked back to local
// space. Returns a report { triangles, meshes }.
import * as THREE from 'three';
import { eachMesh, triangleCount } from './meshops.js';
import { objectWorldBox } from './align.js';

const AXIS_INDEX = { x: 0, y: 1, z: 2 };

// Flip triangle winding so mirrored faces keep their outward orientation.
function flipWinding(geometry) {
  const index = geometry.getIndex();
  if (index) {
    const arr = index.array;
    const view = arr instanceof Uint32Array ? arr : (arr.BYTES_PER_ELEMENT === 4 ? new Uint32Array(arr) : null);
    if (view) {
      for (let t = 0; t < view.length; t += 3) {
        const tmp = view[t + 1];
        view[t + 1] = view[t + 2];
        view[t + 2] = tmp;
      }
      index.needsUpdate = true;
      return;
    }
    // Uint16 fallback: rebuild as Uint32 to be safe with the swap.
    const u16 = new Uint16Array(arr);
    for (let t = 0; t < u16.length; t += 3) {
      const tmp = u16[t + 1];
      u16[t + 1] = u16[t + 2];
      u16[t + 2] = tmp;
    }
    geometry.setIndex(new THREE.BufferAttribute(u16, 1));
    return;
  }
  // Non-indexed: swap vertices 1 and 2 of every triangle in place.
  const pos = geometry.getAttribute('position');
  const arr = pos.array;
  const item = pos.itemSize;
  for (let t = 0; t < pos.count; t += 3) {
    const a = t * item, b = (t + 1) * item, c = (t + 2) * item;
    for (let k = 0; k < item; k++) {
      const tmp = arr[b + k];
      arr[b + k] = arr[c + k];
      arr[c + k] = tmp;
    }
  }
  pos.needsUpdate = true;
}

// Mirror an object across `axis` ('x' | 'y' | 'z').
// options: { through: 'object' | 'world' }
export function mirrorObject(obj, axis, { through = 'object' } = {}) {
  const i = AXIS_INDEX[axis];
  if (i === undefined) throw new Error(`Unknown axis: ${axis}`);

  obj.updateMatrixWorld(true);
  const planePos = through === 'world' ? 0 : objectWorldBox(obj).getCenter(new THREE.Vector3()).getComponent(i);

  let triangles = 0;
  let meshes = 0;
  const inv = new THREE.Matrix4();

  eachMesh(obj, (mesh) => {
    const g = mesh.geometry;
    if (!g || !g.getAttribute('position')) return;
    meshes++;
    triangles += triangleCount(g);

    // Bake to world space, mirror, flip winding, bake back to local space.
    mesh.updateWorldMatrix(true, false);
    g.applyMatrix4(mesh.matrixWorld);
    const pos = g.getAttribute('position');
    const arr = pos.array;
    const item = pos.itemSize;
    for (let v = 0; v < pos.count; v++) {
      arr[v * item + i] = 2 * planePos - arr[v * item + i];
    }
    pos.needsUpdate = true;
    flipWinding(g);
    g.computeVertexNormals();
    g.computeBoundingBox();
    g.computeBoundingSphere();

    inv.copy(mesh.matrixWorld).invert();
    g.applyMatrix4(inv);
  });

  return { triangles, meshes };
}

// Duplicate an object as a mirrored copy (original untouched). The clone keeps
// its transform so world-space mirroring lands correctly (through='world'
// produces a proper reflected pair across x/y/z = 0).
// options: { through: 'object' | 'world' }
export function makeMirroredCopy(obj, axis, { through = 'object' } = {}) {
  const clone = obj.clone(true);
  clone.traverse((child) => {
    if (child.isMesh && child.geometry) child.geometry = child.geometry.clone();
  });
  clone.name = `${obj.name || 'Object'} mirror`;
  clone.userData.sceneName = clone.name;
  clone.updateMatrixWorld(true);
  mirrorObject(clone, axis, { through });
  return clone;
}