// Midpoint subdivision with edge welding — raises mesh density so fine
// displacement detail has vertices to land on (iterative midpoint
// refinement).
import * as THREE from 'three';
import { averageEdgeLength } from '../build/meshops.js';

// Subdivide an indexed geometry `iterations` times.
// Returns a new geometry (the input is not modified).
// maxVertices guards against runaway memory use.
export function subdivideGeometry(geometry, iterations = 1, maxVertices = 2_000_000) {
  const pos = geometry.getAttribute('position');
  let index = geometry.getIndex();

  // Ensure indexed.
  let indices;
  if (index) {
    indices = Array.from(index.array);
  } else {
    indices = new Array(pos.count);
    for (let i = 0; i < pos.count; i++) indices[i] = i;
  }

  let positions = Array.from(pos.array);

  for (let iter = 0; iter < iterations; iter++) {
    const vertCount = positions.length / 3;
    if (vertCount * 4 > maxVertices) break; // safety cap

    const midCache = new Map(); // "min_max" -> new vertex index
    const newPositions = positions.slice();
    const newIndices = [];

    const addMidpoint = (a, b) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      let m = midCache.get(key);
      if (m !== undefined) return m;
      m = newPositions.length / 3;
      midCache.set(key, m);
      newPositions.push(
        (positions[a * 3] + positions[b * 3]) / 2,
        (positions[a * 3 + 1] + positions[b * 3 + 1]) / 2,
        (positions[a * 3 + 2] + positions[b * 3 + 2]) / 2
      );
      return m;
    };

    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      const ab = addMidpoint(a, b);
      const bc = addMidpoint(b, c);
      const ca = addMidpoint(c, a);
      // Four sub-triangles.
      newIndices.push(a, ab, ca);
      newIndices.push(b, bc, ab);
      newIndices.push(c, ca, bc);
      newIndices.push(ab, bc, ca);
    }

    positions = newPositions;
    indices = newIndices;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setIndex(indices);
  out.computeVertexNormals();
  return out;
}

// Pick the subdivision iteration count that brings the average edge length
// under `targetEdgeLength` (capped at maxIterations).
export function chooseSubdivisions(geometry, targetEdgeLength, maxIterations = 4) {
  let edge = averageEdgeLength(geometry);
  let iters = 0;
  while (edge > targetEdgeLength && iters < maxIterations) {
    edge /= 2;
    iters++;
  }
  return iters;
}