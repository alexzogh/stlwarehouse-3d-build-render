// CSG brush factory.
//
// three-bvh-csg 0.0.17 builds each brush's BVH with `{ indirect: true }`
// (see Brush.prepareGeometry). That indirect-BVH path corrupts the
// bvhcast triangle-intersection traversal for non-axis-aligned meshes: the
// sphere/Suzanne-vs-box crossings are missed, the crossing triangles are never
// split, and the whole-triangle flood-fill then keeps or culls an entire
// connected component from a single sample — producing garbage CSG (e.g. an
// unclipped sphere, or box fragments leaking into the result). Axis-aligned
// cubes happen to survive, which is why the bug looked mesh-specific.
//
// Brush.prepareGeometry only builds a BVH when `geometry.boundsTree` is absent,
// so we pre-build it here with `indirect: false` (the correct, non-corrupt
// traversal). prepareGeometry still performs its SharedArrayBuffer conversion,
// half-edge map and group indices afterwards, unchanged.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { Brush } from 'three-bvh-csg';

// Ensure the geometry has an index and a non-indirect BVH, then wrap in a Brush.
export function makeBrush(geometry) {
  const pos = geometry.getAttribute('position');
  if (pos && pos.count > 0) {
    if (!geometry.getIndex()) {
      const n = pos.count;
      const index = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
      for (let i = 0; i < n; i++) index[i] = i;
      geometry.setIndex(new THREE.BufferAttribute(index, 1));
    }
    if (!geometry.boundsTree) {
      geometry.boundsTree = new MeshBVH(geometry, { maxLeafTris: 3, indirect: false });
    }
  }
  return new Brush(geometry);
}