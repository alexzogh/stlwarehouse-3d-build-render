// WASM mesh kernel (feature: meshoptimizer integration): fast, high-quality
// mesh decimation, vertex compaction and vertex-cache reordering backed by
// the meshoptimizer WebAssembly module (MIT, Arseny Kapoulkine).
//
// Why: the pure-JS decimation in texture/decimation.js is fine for moderate
// meshes, but meshoptimizer's quadric-edge-collapse simplifier is an order of
// magnitude faster on multi-million-triangle scans and produces better
// quality at the same ratio. This module wraps it for THREE.BufferGeometry.
//
// All functions are synchronous once `meshKernelReady()` has resolved (the
// wasm is embedded in the package, so there is no network fetch).
import * as THREE from 'three';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
import { weldVertices } from './meshops.js';

let readyPromise = null;

// Resolve when the wasm modules are usable. Safe to call repeatedly.
export function meshKernelReady() {
  if (!readyPromise) {
    readyPromise = Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready]).then(() => true);
  }
  return readyPromise;
}

// Extract (positions, indices) from a geometry, welding duplicate vertices
// first when the geometry is a non-indexed triangle soup (STL output).
// Returns { positions: Float32Array (stride 3), indices: Uint32Array }.
function extractMesh(geometry) {
  let g = geometry;
  if (!g.getIndex()) {
    // Clone + weld so the caller's geometry is untouched.
    g = g.clone();
    weldVertices(g, 1e-5);
  }
  const pos = g.getAttribute('position');
  const idx = g.getIndex();
  const positions = new Float32Array(pos.array.length);
  positions.set(pos.array.subarray(0, positions.length));
  const indices = new Uint32Array(idx.count);
  indices.set(idx.array);
  if (g !== geometry) g.dispose();
  return { positions, indices };
}

// Build a THREE.BufferGeometry from flat positions + indices (normals
// recomputed).
function buildGeometry(positions, indices) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

// Decimate a geometry to `targetRatio` of its triangle count (0…1).
// options: { error (absolute collapse error), flags: string[] }.
// When `error` is omitted it defaults to 0.2% of the mesh's bounding scale —
// small enough to be visually lossless on most models, large enough that
// curved surfaces actually simplify (error=0 only collapses perfectly flat
// geometry). Returns a NEW geometry; the input is not modified.
export function simplifyGeometry(geometry, targetRatio = 0.5, options = {}) {
  if (!MeshoptSimplifier.supported) throw new Error('meshoptimizer wasm unavailable');
  const { positions, indices } = extractMesh(geometry);
  const srcTris = indices.length / 3;
  const targetTris = Math.max(1, Math.floor(srcTris * Math.min(Math.max(targetRatio, 0.001), 1)));
  const flags = options.flags ?? ['LockBorder'];
  const error = options.error ?? MeshoptSimplifier.getScale(positions, 3) * 0.002;
  const [newIndices] = MeshoptSimplifier.simplify(
    indices, positions, 3, targetTris * 3, error, flags
  );
  // compactMesh returns [remap, vertexCount]: remap maps each OLD vertex to
  // its new compacted index (unreferenced old vertices get -1 or are absent).
  const [remap, vertCount] = MeshoptSimplifier.compactMesh(newIndices);
  const newPos = new Float32Array(vertCount * 3);
  for (let i = 0; i < remap.length; i++) {
    const j = remap[i];
    if (j >= 0 && j < vertCount) {
      newPos[j * 3] = positions[i * 3];
      newPos[j * 3 + 1] = positions[i * 3 + 1];
      newPos[j * 3 + 2] = positions[i * 3 + 2];
    }
  }
  return buildGeometry(newPos, newIndices);
}

// Drop vertices no triangle references (cheap; no quality change).
export function compactGeometry(geometry) {
  if (!MeshoptSimplifier.supported) throw new Error('meshoptimizer wasm unavailable');
  const { positions, indices } = extractMesh(geometry);
  const [remap, vertCount] = MeshoptSimplifier.compactMesh(indices);
  const newPos = new Float32Array(vertCount * 3);
  for (let i = 0; i < remap.length; i++) {
    const j = remap[i];
    if (j >= 0 && j < vertCount) {
      newPos[j * 3] = positions[i * 3];
      newPos[j * 3 + 1] = positions[i * 3 + 1];
      newPos[j * 3 + 2] = positions[i * 3 + 2];
    }
  }
  return buildGeometry(newPos, indices);
}

// Reorder triangles + vertices for the GPU vertex cache (smaller/faster
// draws, especially after decimation). Returns a NEW geometry.
//
// meshoptimizer's reorder helper mutates the input `indices` in place into the
// reordered index buffer and returns [remap, unique], where remap[oldVertex] =
// newVertex and unique is the vertex count. The new position buffer is built
// by scattering: newPos[remap[old]] = pos[old].
export function reorderGeometry(geometry) {
  if (!MeshoptEncoder.supported) throw new Error('meshoptimizer encoder unavailable');
  const { positions, indices } = extractMesh(geometry);
  const [remap, unique] = MeshoptEncoder.reorderMesh(indices, true, false);
  // `indices` is now the reordered index buffer (mutated in place).
  const vertCount = unique;
  const newPos = new Float32Array(vertCount * 3);
  for (let i = 0; i < remap.length; i++) {
    const j = remap[i];
    if (j >= 0 && j < vertCount) {
      newPos[j * 3] = positions[i * 3];
      newPos[j * 3 + 1] = positions[i * 3 + 1];
      newPos[j * 3 + 2] = positions[i * 3 + 2];
    }
  }
  return buildGeometry(newPos, indices);
}

// Full export pipeline: simplify (if ratio < 1) → compact → reorder.
// options: { ratio, error, flags, skipReorder }.
export function optimizeGeometry(geometry, options = {}) {
  let g = geometry;
  const ratio = options.ratio ?? 1;
  if (ratio < 0.999) {
    const simplified = simplifyGeometry(g, ratio, options);
    g.dispose();
    g = simplified;
  }
  const compacted = compactGeometry(g);
  g.dispose();
  g = compacted;
  if (!options.skipReorder) {
    const reordered = reorderGeometry(g);
    g.dispose();
    g = reordered;
  }
  return g;
}