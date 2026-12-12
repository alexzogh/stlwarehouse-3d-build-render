// Split an object with a plane. Implemented with a large box brush:
//   top    = object ∩ box(above plane)
//   bottom = object − box(above plane)
// Returns { top, bottom } world-space meshes (either may be null when empty).
import * as THREE from 'three';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import { bakeWorldGeometry } from './boolean-bake.js';
import { makeBrush } from './csg-brush.js';

export const SplitSides = {
  BOTH: 'both',
  TOP: 'top',
  BOTTOM: 'bottom',
};

// Build a huge box whose bottom face lies on the plane (point + normal),
// extending along +normal. The box is axis-aligned in a frame where the
// plane normal is +Y, then rotated into place.
function makeHalfSpaceBrush(point, normal, size) {
  const box = new THREE.BoxGeometry(size, size, size);
  box.translate(0, size / 2, 0); // bottom face at y=0
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    normal.clone().normalize()
  );
  const m = new THREE.Matrix4().compose(point, q, new THREE.Vector3(1, 1, 1));
  box.applyMatrix4(m);
  if (box.getAttribute('uv')) box.deleteAttribute('uv');
  box.computeVertexNormals();
  return box;
}

export function splitObject(object, planePoint, planeNormal, side = SplitSides.BOTH) {
  const baked = bakeWorldGeometry(object);
  if (!baked) throw new Error('Split needs an object with meshes');

  baked.computeBoundingBox();
  const diag = baked.boundingBox.getSize(new THREE.Vector3()).length();
  const size = Math.max(diag * 4, 10);

  const evaluator = new Evaluator();
  evaluator.attributes = ['position', 'normal'];
  evaluator.useGroups = false;

  const halfBox = makeHalfSpaceBrush(planePoint, planeNormal, size);
  const brushBox = makeBrush(halfBox);

  const results = { top: null, bottom: null };
  try {
    if (side === SplitSides.BOTH || side === SplitSides.TOP) {
      const brushObj = makeBrush(baked.clone());
      const r = evaluator.evaluate(brushObj, brushBox, INTERSECTION);
      const pos = r.geometry.getAttribute('position');
      if (pos && pos.count > 0) {
        results.top = new THREE.Mesh(r.geometry, object.material);
        results.top.castShadow = true;
        results.top.receiveShadow = true;
      } else {
        r.geometry.dispose();
      }
      brushObj.geometry.dispose?.();
    }
    if (side === SplitSides.BOTH || side === SplitSides.BOTTOM) {
      const brushObj = makeBrush(baked.clone());
      const r = evaluator.evaluate(brushObj, brushBox, SUBTRACTION);
      const pos = r.geometry.getAttribute('position');
      if (pos && pos.count > 0) {
        results.bottom = new THREE.Mesh(r.geometry, object.material);
        results.bottom.castShadow = true;
        results.bottom.receiveShadow = true;
      } else {
        r.geometry.dispose();
      }
      brushObj.geometry.dispose?.();
    }
  } finally {
    brushBox.geometry.dispose?.();
    baked.dispose();
  }

  if (!results.top && !results.bottom) {
    throw new Error('Split produced no geometry (plane misses the object?)');
  }
  return results;
}