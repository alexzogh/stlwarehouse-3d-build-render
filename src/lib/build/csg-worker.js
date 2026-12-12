// CSG Web Worker (feature: run boolean/hollow off the main thread).
//
// three-bvh-csg evaluate() is CPU-bound and synchronous; on multi-hundred-thousand
// triangle meshes it freezes the UI for seconds. This worker moves that work to a
// background thread so the viewport stays responsive and the progress overlay's
// Cancel button can actually interrupt it (terminate + respawn).
//
// Protocol (see csg-client.js):
//   in : { id, op:'boolean', a:{positions,indices}, b:{positions,indices}, operation }
//   in : { id, op:'hollow',  a:{positions,indices}, thickness, drains, drainCount, drainRadius }
//   out: { id, ok:true, positions, indices }  |  { id, ok:false, error }
//
// Geometry crosses the boundary as plain typed arrays (transferred, not cloned,
// for speed). The single CSG implementations live in boolean.js / hollow.js so
// the worker and the main thread cannot drift.
import * as THREE from 'three';
import { booleanGeometry } from './boolean.js';
import { hollowGeometry } from './hollow.js';

// Rebuild a BufferGeometry from a transferred { positions, indices } payload.
function toGeometry(payload) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(payload.positions, 3));
  if (payload.indices && payload.indices.length) {
    g.setIndex(new THREE.BufferAttribute(payload.indices, 1));
  }
  g.computeVertexNormals();
  return g;
}

// Extract a transferable { positions, indices } from a geometry. The geometry's
// buffers are detached after postMessage (the caller is done with them).
function fromGeometry(geometry) {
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

self.onmessage = (event) => {
  const { id, op } = event.data || {};
  let outGeometry = null;
  try {
    if (op === 'boolean') {
      const { a, b, operation } = event.data;
      outGeometry = booleanGeometry(toGeometry(a), toGeometry(b), operation);
    } else if (op === 'hollow') {
      const { a, thickness, drains, drainCount, drainRadius } = event.data;
      outGeometry = hollowGeometry(toGeometry(a), {
        thickness,
        drains: !!drains,
        drainCount,
        drainRadius,
      });
    } else {
      throw new Error(`Unknown CSG worker op: ${op}`);
    }

    const { positions, indices } = fromGeometry(outGeometry);
    const transfer = [positions.buffer];
    if (indices) transfer.push(indices.buffer);
    self.postMessage({ id, ok: true, positions, indices }, transfer);
    outGeometry.dispose?.();
  } catch (err) {
    outGeometry?.dispose?.();
    self.postMessage({ id, ok: false, error: (err && err.message) || String(err) });
  }
};