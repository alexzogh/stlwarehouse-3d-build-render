// Shared mesh geometry operations used by the Build and Texture tools.
// All functions operate on THREE.BufferGeometry in place unless stated.
import * as THREE from 'three';

// Call fn(mesh) for every mesh under object.
export function eachMesh(object, fn) {
  object.traverse((o) => {
    if (o.isMesh && !o.userData.isEdgeOverlay && o.geometry && o.geometry.isBufferGeometry) fn(o);
  });
}

// Count triangles in a geometry (indexed or not).
export function triangleCount(geometry) {
  const index = geometry.getIndex();
  const pos = geometry.getAttribute('position');
  return index ? index.count / 3 : pos.count / 3;
}

// Vertex count of a geometry.
export function vertexCount(geometry) {
  const pos = geometry.getAttribute('position');
  return pos ? pos.count : 0;
}

// Analyse edges: returns { edges, manifold, boundary, nonManifold }.
// An edge is (minVert, maxVert); manifold edges are shared by exactly
// 2 triangles, boundary by 1, non-manifold by >2.
export function edgeStats(geometry) {
  const index = geometry.getIndex();
  const pos = geometry.getAttribute('position');
  const count = index ? index.count : pos.count;
  const map = new Map();
  const key = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  for (let i = 0; i < count; i += 3) {
    const a = index ? index.getX(i) : i;
    const b = index ? index.getX(i + 1) : i + 1;
    const c = index ? index.getX(i + 2) : i + 2;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      if (u === v) continue;
      const k = key(u, v);
      map.set(k, (map.get(k) || 0) + 1);
    }
  }
  let boundary = 0;
  let nonManifold = 0;
  for (const n of map.values()) {
    if (n === 1) boundary++;
    else if (n > 2) nonManifold++;
  }
  return { edges: map.size, boundary, nonManifold, manifold: map.size - boundary - nonManifold };
}

// Merge vertices that share (nearly) the same position. Rebuilds the index
// buffer; non-indexed geometries are indexed first. Returns number welded.
export function weldVertices(geometry, tolerance = 1e-4) {
  const pos = geometry.getAttribute('position');
  if (!pos) return 0;
  const inv = 1 / Math.max(tolerance, 1e-9);
  const seen = new Map(); // quantized key -> new vertex index
  const remap = new Int32Array(pos.count);
  const newPositions = [];
  let welded = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = Math.round(pos.getX(i) * inv);
    const y = Math.round(pos.getY(i) * inv);
    const z = Math.round(pos.getZ(i) * inv);
    const k = `${x}_${y}_${z}`;
    let j = seen.get(k);
    if (j === undefined) {
      j = newPositions.length / 3;
      seen.set(k, j);
      newPositions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    } else if (j !== i) {
      welded++;
    }
    remap[i] = j;
  }
  // Rebuild index (or synthesize one for non-indexed geometry).
  const index = geometry.getIndex();
  const srcCount = index ? index.count : pos.count;
  const oldIdx = new Uint32Array(srcCount);
  for (let i = 0; i < srcCount; i++) oldIdx[i] = index ? index.getX(i) : i;
  const newIdx = new Uint32Array(srcCount);
  for (let i = 0; i < srcCount; i++) newIdx[i] = remap[oldIdx[i]];
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(newPositions, 3));
  geometry.setIndex(new THREE.BufferAttribute(newIdx, 1));
  // Drop attributes that no longer align (uv/normal) — caller recomputes.
  if (geometry.getAttribute('normal')) geometry.deleteAttribute('normal');
  if (geometry.getAttribute('uv')) geometry.deleteAttribute('uv');
  geometry.computeVertexNormals();
  return welded;
}

// Remove triangles with two or more coincident vertices. Returns count removed.
export function removeDegenerateTris(geometry, epsilon = 1e-8) {
  const index = geometry.getIndex();
  const pos = geometry.getAttribute('position');
  if (!index || !pos) return 0;
  const src = index.array;
  const out = [];
  const dist2 = (a, b) => {
    const dx = pos.getX(a) - pos.getX(b);
    const dy = pos.getY(a) - pos.getY(b);
    const dz = pos.getZ(a) - pos.getZ(b);
    return dx * dx + dy * dy + dz * dz;
  };
  let removed = 0;
  for (let i = 0; i < src.length; i += 3) {
    const a = src[i], b = src[i + 1], c = src[i + 2];
    if (dist2(a, b) < epsilon || dist2(b, c) < epsilon || dist2(a, c) < epsilon) {
      removed++;
      continue;
    }
    out.push(a, b, c);
  }
  if (removed > 0) {
    geometry.setIndex(out.length ? out : []);
  }
  return removed;
}

// Drop vertices not referenced by any triangle. Returns count removed.
export function removeUnusedVertices(geometry) {
  const index = geometry.getIndex();
  const pos = geometry.getAttribute('position');
  if (!index || !pos) return 0;
  const used = new Uint8Array(pos.count);
  for (let i = 0; i < index.count; i++) used[index.getX(i)] = 1;
  let removed = 0;
  const newPos = [];
  const remap = new Int32Array(pos.count).fill(-1);
  for (let i = 0; i < pos.count; i++) {
    if (!used[i]) { removed++; continue; }
    remap[i] = newPos.length / 3;
    newPos.push(pos.getX(i), pos.getY(i), pos.getZ(i));
  }
  const oldIdx = index.array;
  const newIdx = new Uint32Array(oldIdx.length);
  for (let i = 0; i < oldIdx.length; i++) newIdx[i] = remap[oldIdx[i]];
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
  geometry.setIndex(new THREE.BufferAttribute(newIdx, 1));
  if (geometry.getAttribute('normal')) geometry.deleteAttribute('normal');
  if (geometry.getAttribute('uv')) geometry.deleteAttribute('uv');
  geometry.computeVertexNormals();
  return removed;
}

// Full repair pass: weld → degenerate → unused → normals.
// Returns { welded, degenerate, unused, statsBefore, statsAfter }.
export function repairMesh(geometry, tolerance = 1e-4) {
  const statsBefore = edgeStats(geometry);
  const welded = weldVertices(geometry, tolerance);
  const degenerate = removeDegenerateTris(geometry);
  const unused = removeUnusedVertices(geometry);
  const statsAfter = edgeStats(geometry);
  return { welded, degenerate, unused, statsBefore, statsAfter };
}

// Taubin λ|μ smoothing — smooths without the shrinkage of plain Laplacian.
// Boundary vertices (edges with a single face) are left untouched.
export function smoothMesh(geometry, { iterations = 8, lambda = 0.5, mu = -0.53 } = {}) {
  const index = geometry.getIndex();
  const pos = geometry.getAttribute('position');
  if (!index || !pos) return 0;

  // Build adjacency + boundary detection.
  const n = pos.count;
  const neighbors = Array.from({ length: n }, () => new Set());
  const edgeFaces = new Map();
  const key = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  const triCount = index.count;
  for (let i = 0; i < triCount; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    neighbors[a].add(b); neighbors[a].add(c);
    neighbors[b].add(a); neighbors[b].add(c);
    neighbors[c].add(a); neighbors[c].add(b);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const k = key(u, v);
      edgeFaces.set(k, (edgeFaces.get(k) || 0) + 1);
    }
  }
  const isBoundary = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    for (const w of neighbors[v]) {
      if ((edgeFaces.get(key(v, w)) || 0) === 1) { isBoundary[v] = 1; break; }
    }
  }

  const px = pos.array; // Float32Array, xyz interleaved
  const free = [];
  for (let v = 0; v < n; v++) if (!isBoundary[v]) free.push(v);
  if (free.length === 0) return 0;

  for (let it = 0; it < iterations; it++) {
    for (const pass of [lambda, mu]) {
      const delta = new Float32Array(px.length);
      for (const v of free) {
        const nb = neighbors[v];
        if (nb.size === 0) continue;
        let ax = 0, ay = 0, az = 0;
        for (const w of nb) {
          ax += px[w * 3]; ay += px[w * 3 + 1]; az += px[w * 3 + 2];
        }
        ax /= nb.size; ay /= nb.size; az /= nb.size;
        delta[v * 3] = (ax - px[v * 3]) * pass;
        delta[v * 3 + 1] = (ay - px[v * 3 + 1]) * pass;
        delta[v * 3 + 2] = (az - px[v * 3 + 2]) * pass;
      }
      for (let i = 0; i < px.length; i++) px[i] += delta[i];
    }
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  return free.length;
}

// Apply fn(x, y, z, nx, ny, nz) -> [dx, dy, dz] displacement to every vertex.
// Displacement is added to the position; normals are recomputed afterwards.
export function displaceVertices(geometry, fn) {
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  if (!pos) return 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = nor ? nor.getX(i) : 0;
    const ny = nor ? nor.getY(i) : 1;
    const nz = nor ? nor.getZ(i) : 0;
    const d = fn(x, y, z, nx, ny, nz);
    if (d) pos.setXYZ(i, x + d[0], y + d[1], z + d[2]);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  return pos.count;
}

// Bounding box of a geometry in local space.
export function geometryBounds(geometry) {
  geometry.computeBoundingBox();
  return geometry.boundingBox.clone();
}

// Average edge length — used to size subdivision/decimation targets.
// Handles both indexed and non-indexed geometry (returning 0 for non-indexed
// silently disabled adaptive subdivision on STL meshes, which are non-indexed).
export function averageEdgeLength(geometry, sampleLimit = 4096) {
  const pos = geometry.getAttribute('position');
  if (!pos) return 0;
  const index = geometry.getIndex();
  const dist = (a, b) => {
    const dx = pos.getX(a) - pos.getX(b);
    const dy = pos.getY(a) - pos.getY(b);
    const dz = pos.getZ(a) - pos.getZ(b);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  };
  let sum = 0;
  let count = 0;
  if (index) {
    const step = Math.max(1, Math.floor(index.count / 3 / sampleLimit));
    for (let i = 0; i < index.count; i += 3 * step) {
      sum += dist(index.getX(i), index.getX(i + 1));
      count++;
    }
  } else {
    // Non-indexed: each triangle is three consecutive vertices; sample one
    // edge per triangle to match the indexed estimate.
    const step = Math.max(1, Math.floor(pos.count / 3 / sampleLimit));
    for (let t = 0; t + 1 < pos.count; t += 3 * step) {
      sum += dist(t, t + 1);
      count++;
    }
  }
  return count ? sum / count : 0;
}