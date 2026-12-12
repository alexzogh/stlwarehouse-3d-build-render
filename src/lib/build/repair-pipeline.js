// Auto-repair pipeline (feature: auto-repair).
// One-click mesh doctor: weld -> degenerate removal -> hole filling ->
// unused-vertex cleanup -> normal recomputation. Builds on meshops.js and
// adds BOUNDARY LOOP FILLING (fan triangulation of open edges), which the
// basic repair pass does not do. Mutates the geometry in place and returns a
// report, matching repairMesh()'s contract.
import * as THREE from 'three';
import {
  weldVertices, removeDegenerateTris, removeUnusedVertices, edgeStats,
} from './meshops.js';

// Find boundary loops (edges used by exactly one triangle) and fan-fill each
// one with a centroid vertex. Loops whose vertices do not all have boundary
// degree 2 are skipped (non-manifold boundaries cannot be filled safely).
// options: { maxLoopEdges = 8192 }
// Returns { loopsFilled, loopsSkipped, trianglesAdded }.
export function fillHoles(geometry, { maxLoopEdges = 8192 } = {}) {
  const index = geometry.getIndex();
  const pos = geometry.getAttribute('position');
  if (!index || !pos) return { loopsFilled: 0, loopsSkipped: 0, trianglesAdded: 0 };

  // --- Collect undirected edges -> (count, firstFace) -----------------------
  const edgeMap = new Map();
  const key = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const k = key(u, v);
      const e = edgeMap.get(k);
      if (e) e.count++;
      else edgeMap.set(k, { count: 1, face: t / 3, u, v });
    }
  }

  // --- Boundary edges + vertex adjacency ------------------------------------
  const boundary = [];
  const vertexEdges = new Map(); // vertex -> [edge entries]
  for (const e of edgeMap.values()) {
    if (e.count !== 1) continue;
    boundary.push(e);
    for (const v of [e.u, e.v]) {
      if (!vertexEdges.has(v)) vertexEdges.set(v, []);
      vertexEdges.get(v).push(e);
    }
  }
  if (!boundary.length) return { loopsFilled: 0, loopsSkipped: 0, trianglesAdded: 0 };

  // --- Walk loops ------------------------------------------------------------
  // Each loop is a sequence of vertices v0..vn-1 where consecutive vertices are
  // joined by boundary edges and vn-1 joins back to v0. At a clean (manifold)
  // boundary every vertex has exactly two boundary edges; non-manifold vertices
  // make the walk fail to close, and those loops are skipped.
  const visited = new Set();
  const loops = [];
  let skipped = 0;
  for (const start of boundary) {
    if (visited.has(start)) continue;
    const loop = [];
    let edge = start;
    let current = null; // vertex to continue the walk from
    let guard = 0;
    while (edge && guard++ <= maxLoopEdges) {
      visited.add(edge);
      // Entry/exit: first edge enters at u; later edges enter at `current`.
      let entry, exit;
      if (current === null || edge.u === current) {
        entry = edge.u; exit = edge.v;
      } else {
        entry = edge.v; exit = edge.u;
      }
      loop.push(entry);
      current = exit;
      // Next unvisited boundary edge at `current`.
      let next = null;
      for (const cand of vertexEdges.get(current) || []) {
        if (!visited.has(cand)) { next = cand; break; }
      }
      edge = next;
    }
    // Closed only when the walk ran out of edges exactly back at the start.
    if (!edge && loop.length >= 3 && loop.length <= maxLoopEdges && current === loop[0]) {
      loops.push(loop);
    } else {
      skipped++;
    }
  }

  if (!loops.length) return { loopsFilled: 0, loopsSkipped: skipped, trianglesAdded: 0 };

  // --- Fill each loop --------------------------------------------------------
  const newPos = Array.from(pos.array);
  const newIdx = Array.from(index.array);
  let trianglesAdded = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), nrm = new THREE.Vector3();

  for (const loop of loops) {
    // Centroid of the loop.
    const centroid = new THREE.Vector3();
    for (const v of loop) {
      a.fromBufferAttribute(pos, v);
      centroid.add(a);
    }
    centroid.divideScalar(loop.length);
    const centroidIdx = newPos.length / 3;
    newPos.push(centroid.x, centroid.y, centroid.z);

    // Newell normal of the loop (defines its plane orientation).
    const loopN = new THREE.Vector3();
    for (let i = 0; i < loop.length; i++) {
      a.fromBufferAttribute(pos, loop[i]);
      b.fromBufferAttribute(pos, loop[(i + 1) % loop.length]);
      loopN.x += (a.y - b.y) * (a.z + b.z);
      loopN.y += (a.z - b.z) * (a.x + b.x);
      loopN.z += (a.x - b.x) * (a.y + b.y);
    }
    if (loopN.lengthSq() < 1e-18) { skipped++; continue; } // degenerate loop
    loopN.normalize();

    // Reference normal from the first adjacent face; flip the loop if needed
    // so the fill matches the surrounding surface orientation.
    const refFace = edgeMap.get(
      loop[0] < loop[1] ? `${loop[0]}_${loop[1]}` : `${loop[1]}_${loop[0]}`
    );
    if (refFace) {
      a.fromBufferAttribute(pos, refFace.u);
      b.fromBufferAttribute(pos, refFace.v);
      // Find the third vertex of that face to compute its normal.
      let third = -1;
      for (let t = refFace.face * 3; t < refFace.face * 3 + 3; t++) {
        const vv = index.getX(t);
        if (vv !== refFace.u && vv !== refFace.v) { third = vv; break; }
      }
      if (third >= 0) {
        c.fromBufferAttribute(pos, third);
        ab.subVectors(b, a); ac.subVectors(c, a);
        nrm.crossVectors(ab, ac);
        if (nrm.dot(loopN) < 0) loop.reverse();
      }
    }

    // Fan triangulation: (centroid, v[i], v[i+1]).
    for (let i = 0; i < loop.length; i++) {
      newIdx.push(centroidIdx, loop[i], loop[(i + 1) % loop.length]);
      trianglesAdded++;
    }
  }

  geometry.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
  geometry.setIndex(newIdx);
  geometry.computeVertexNormals();
  return { loopsFilled: loops.length, loopsSkipped: skipped, trianglesAdded };
}

// Full auto-repair pass on a geometry (in place).
// Returns { welded, degenerate, holes, unused, statsBefore, statsAfter }.
export function autoRepairGeometry(geometry, { tolerance = 1e-4, fill = true } = {}) {
  const statsBefore = edgeStats(geometry);
  const welded = weldVertices(geometry, tolerance);
  const degenerate = removeDegenerateTris(geometry);
  let holes = { loopsFilled: 0, loopsSkipped: 0, trianglesAdded: 0 };
  if (fill) holes = fillHoles(geometry);
  const unused = removeUnusedVertices(geometry);
  const statsAfter = edgeStats(geometry);
  return { welded, degenerate, holes, unused, statsBefore, statsAfter };
}