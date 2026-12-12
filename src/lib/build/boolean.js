// Boolean operations (Join / Subtract / Intersect) using three-bvh-csg.
// Objects are baked into world space first so groups and multi-mesh objects
// work uniformly; results come back as a single world-space mesh.
import * as THREE from 'three';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import { bakeWorldGeometry } from './boolean-bake.js';
import { makeBrush } from './csg-brush.js';

export const BooleanOperations = {
  union: { label: 'Join (union)', op: ADDITION },
  subtract: { label: 'Subtract', op: SUBTRACTION },
  intersect: { label: 'Intersect', op: INTERSECTION },
};

// CSG primitives re-exported for the __psv debug hook (automated tests).
export const CSG = { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION };

// Geometry-level boolean (no baking, no material). Both inputs are consumed:
// their geometries are disposed. Returns a NEW world-space geometry, or throws
// if the operation is unknown or the result is empty. Shared by the main-thread
// booleanObjects and the CSG worker so there is one implementation.
export function booleanGeometry(geoA, geoB, operation = 'subtract') {
  const spec = BooleanOperations[operation];
  if (!spec) throw new Error(`Unknown boolean operation: ${operation}`);

  const evaluator = new Evaluator();
  evaluator.attributes = ['position', 'normal'];
  evaluator.useGroups = false;

  const brushA = makeBrush(geoA);
  const brushB = makeBrush(geoB);
  let result;
  try {
    result = evaluator.evaluate(brushA, brushB, spec.op);
  } finally {
    brushA.geometry.dispose?.();
    brushB.geometry.dispose?.();
  }

  const pos = result.geometry.getAttribute('position');
  if (!pos || pos.count === 0) {
    result.geometry.dispose();
    throw new Error('Boolean produced an empty result (no overlap?)');
  }
  return result.geometry;
}

// Boolean between two scene objects. Returns a new world-space Mesh.
// operation: 'union' | 'subtract' | 'intersect'
export function booleanObjects(objA, objB, operation = 'subtract') {
  const gA = bakeWorldGeometry(objA);
  const gB = bakeWorldGeometry(objB);
  if (!gA || !gB) throw new Error('Boolean needs two objects with meshes');

  const geometry = booleanGeometry(gA, gB, operation);

  const mat = (objA.material && !Array.isArray(objA.material))
    ? objA.material
    : new THREE.MeshStandardMaterial({ color: 0xb8c4d8 });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}