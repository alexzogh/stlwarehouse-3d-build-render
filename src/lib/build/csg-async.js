import {desktopEngine} from '../engine.js';
// Async CSG wrappers (feature: boolean + hollow on the worker thread).
//
// These mirror the synchronous booleanObjects / hollowSelected flows but move
// the CPU-bound CSG evaluate into csg-worker.js, keeping the viewport
// responsive and cancellable. The bake (main thread) and the result apply
// (inside sceneManager.mutate) stay synchronous; only the evaluate is remote.
//
// The progress overlay is modal over the viewport during the operation, so the
// scene cannot change while we wait — the object references captured here are
// still valid when the result is applied.
import * as THREE from 'three';
import { bakeWorldGeometry } from './boolean-bake.js';
import { runCsg } from './csg-client.js';
import { triangleCount } from './meshops.js';

// Copy a geometry into a transferable { positions, indices } payload. The copy
// is a plain Float32/Uint32 pair whose buffers are handed to the worker.
function toPayload(geometry) {
  const pos = geometry.getAttribute('position');
  const idx = geometry.getIndex();
  const positions = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.array.length && i < positions.length; i++) {
    positions[i] = pos.array[i];
  }
  let indices = null;
  if (idx) {
    indices = new Uint32Array(idx.count);
    for (let i = 0; i < idx.count; i++) indices[i] = idx.getX(i);
  }
  return { positions, indices };
}

// Rebuild a geometry from the worker's { positions, indices } result.
function fromPayload({ positions, indices }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (indices && indices.length) g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// Convert a world-space mesh to root-local coordinates (the result of a CSG op
// is baked in world space; the root may itself be transformed).
function toRootLocal(viewer, mesh) {
  const inv = new THREE.Matrix4().copy(viewer.model.matrixWorld).invert();
  mesh.geometry.applyMatrix4(inv);
  mesh.position.set(0, 0, 0);
  mesh.quaternion.identity();
  mesh.scale.set(1, 1, 1);
  return mesh;
}

// Async boolean between two scene objects. Replaces both with the result
// (same naming convention as the synchronous version). Returns
// { triangles, trianglesBefore }.
export async function booleanObjectsAsync(viewer, sceneManager, objA, objB, operation) {
  let result, trisBefore;
  if (desktopEngine()) {
    result=await runCsg('boolean',{operation,objects:[objA,objB]});
    trisBefore=result.trianglesBefore;
  } else {
    const gA = bakeWorldGeometry(objA);
    const gB = bakeWorldGeometry(objB);
    if (!gA || !gB) throw new Error('Boolean needs two objects with meshes');
    trisBefore = triangleCount(gA) + triangleCount(gB);
    const payload = { a: toPayload(gA), b: toPayload(gB), operation };
    gA.dispose();
    gB.dispose();
    result=await runCsg('boolean',payload);
  }
  if (![objA,objB].every(obj=>viewer.getObjects().includes(obj))) throw Error('Operands changed');
  const geometry = fromPayload(result);

  // Clone the material before the originals are disposed inside mutate().
  const mat = (objA.material && !Array.isArray(objA.material)) ? objA.material.clone() : null;
  const name = `${objA.userData.sceneName || objA.name} ${operation}`;

  sceneManager.mutate(() => {
    const mesh = new THREE.Mesh(geometry, mat ?? new THREE.MeshStandardMaterial({ color: 0xb8c4d8 }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    toRootLocal(viewer, mesh);
    viewer.removeObject(objA);
    viewer.removeObject(objB);
    viewer.addObject(mesh, name, { normalize: false });
  });
  return { triangles: triangleCount(geometry), trianglesBefore: trisBefore };
}

// Async hollow of the selected object. options: { thicknessPct, drains,
// drainCount, drainRadiusPct } (percent of bbox diagonal, as the sync version).
// Replaces the selection with the shelled mesh. Returns { triangles,
// trianglesBefore }.
export async function hollowSelectedAsync(viewer, sceneManager, options = {}) {
  const obj = viewer.selected;
  if (!obj) throw new Error('Select an object first');

  let result, trisBefore;
  if (desktopEngine()) {
    result=await runCsg('hollow',{objects:[obj],...options,drains:options.drains!==false});
    trisBefore=result.trianglesBefore;
  } else {
    const worldGeo = bakeWorldGeometry(obj);
    if (!worldGeo) throw new Error('Selected object has no meshes');
    trisBefore = triangleCount(worldGeo);

    worldGeo.computeBoundingBox();
    const box = worldGeo.boundingBox;
    const diag = box.getSize(new THREE.Vector3()).length() || 1;
    const thickness = Math.max(((options.thicknessPct ?? 2) / 100) * diag, diag * 0.0005);
    const drainRadius = Math.max(((options.drainRadiusPct ?? 1) / 100) * diag, diag * 0.0005);

    const payload = {
      a: toPayload(worldGeo),
      thickness,
      drains: options.drains !== false,
      drainCount: options.drainCount ?? 4,
      drainRadius,
    };
    worldGeo.dispose?.();

    result = await runCsg('hollow', payload);
  }
  if (viewer.selected!==obj) throw Error('Selection changed');
  const geometry = fromPayload(result);

  const mat = (obj.material && !Array.isArray(obj.material)) ? obj.material.clone() : null;
  const name = obj.userData.sceneName || obj.name || 'Hollowed';

  sceneManager.mutate(() => {
    const mesh = new THREE.Mesh(geometry, mat ?? new THREE.MeshStandardMaterial({ color: 0xb8c4d8 }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    toRootLocal(viewer, mesh);
    viewer.removeObject(obj);
    viewer.addObject(mesh, name, { normalize: false, select: true });
  });
  return { triangles: triangleCount(geometry), trianglesBefore: trisBefore };
}