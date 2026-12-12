// Voxel remesh (feature: remesh).
// Produces a watertight, manifold approximation of any input mesh:
//   1. Voxelize the interior with column ray-parity sampling (one BVH ray per
//      grid column — O(columns), not O(columns × rows)).
//   2. Emit the boundary surface: one quad per inside/outside voxel face.
//      The result is closed and manifold BY CONSTRUCTION (every surface edge
//      is shared by exactly two faces).
//   3. Weld + Laplacian-smooth to relax the staircase.
// This is the classic "voxel remesh" used to unify messy scans/CSG output.
// Quality trade-off: blocky at low resolutions; raise `resolution` for detail.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// Voxelization
// ---------------------------------------------------------------------------

// Classify voxels as inside/outside using column ray parity.
// geometry: indexed or non-indexed BufferGeometry with a position attribute
// (world or local space — consistent with the emitted surface).
// options: { resolution = 48 (voxels along the largest bbox dimension) }
// Returns { dims: [nx, ny, nz], voxel: size, origin: [x,y,z], inside: Uint8Array }.
export function voxelise(geometry, options = {}) {
  const resolution = Math.max(8, Math.min(160, Math.round(options.resolution || 48)));
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const voxel = maxDim / resolution;
  // 1-voxel pad on every side so the surface never touches the grid border.
  const nx = Math.ceil(size.x / voxel) + 2;
  const ny = Math.ceil(size.y / voxel) + 2;
  const nz = Math.ceil(size.z / voxel) + 2;
  const origin = [box.min.x - voxel / 2, box.min.y - voxel / 2, box.min.z - voxel / 2];

  const inside = new Uint8Array(nx * ny * nz);
  const idx = (x, y, z) => (z * ny + y) * nx + x;

  // Build a BVH for fast ray queries (falls back to brute force if it fails).
  let bvh = null;
  try {
    bvh = new MeshBVH(geometry, { verbose: false });
  } catch {
    bvh = null;
  }

  const ray = new THREE.Ray();
  const hits = [];
  const spanLo = new THREE.Vector3(), spanHi = new THREE.Vector3();

  // One ray per (x, z) column, travelling +Y through the whole grid.
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      const px = origin[0] + (ix + 0.5) * voxel;
      const pz = origin[2] + (iz + 0.5) * voxel;
      ray.origin.set(px, origin[1] - voxel, pz);
      ray.direction.set(0, 1, 0);

      hits.length = 0;
      if (bvh) {
        // three-mesh-bvh 0.10: raycast() returns an array of local-frame
        // intersections. DoubleSide so BOTH wall crossings count (parity needs
        // every surface hit, not just front faces).
        const arr = bvh.raycast(ray, THREE.DoubleSide);
        for (let h = 0; h < arr.length; h++) hits.push(arr[h].distance);
      } else {
        // Brute-force fallback: triangle-ray intersection over every triangle.
        bruteRayHits(geometry, ray, hits);
      }
      if (hits.length < 2) continue; // missed or grazed: leave column empty
      hits.sort((a, b) => a - b);

      // Fill spans between consecutive hit pairs (even-odd rule).
      for (let h = 0; h + 1 < hits.length; h += 2) {
        const y0 = ray.origin.y + hits[h];
        const y1 = ray.origin.y + hits[h + 1];
        const iy0 = Math.max(0, Math.floor((y0 - origin[1]) / voxel));
        const iy1 = Math.min(ny - 1, Math.ceil((y1 - origin[1]) / voxel) - 1);
        for (let iy = iy0; iy <= iy1; iy++) {
          inside[idx(ix, iy, iz)] = 1;
        }
      }
    }
  }

  return { dims: [nx, ny, nz], voxel, origin, inside, idx };
}

// Brute-force ray/triangle intersection collector (fallback path).
function bruteRayHits(geometry, ray, out) {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count / 3 : pos.count / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
  const e = 1e-9;
  for (let f = 0; f < count; f++) {
    const i0 = index ? index.getX(f * 3) : f * 3;
    const i1 = index ? index.getX(f * 3 + 1) : f * 3 + 1;
    const i2 = index ? index.getX(f * 3 + 2) : f * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    n.crossVectors(ab, ac);
    const denom = ray.direction.dot(n);
    if (Math.abs(denom) < e) continue; // parallel
    // Möller–Trumbore.
    const p = new THREE.Vector3().crossVectors(ray.direction, ac);
    const det = ab.dot(p);
    if (Math.abs(det) < e) continue;
    const invDet = 1 / det;
    const tVec = new THREE.Vector3().subVectors(ray.origin, a);
    const u = tVec.dot(p) * invDet;
    if (u < 0 || u > 1) continue;
    const q = new THREE.Vector3().crossVectors(tVec, ab);
    const v = ray.direction.dot(q) * invDet;
    if (v < 0 || u + v > 1) continue;
    const t = ac.dot(q) * invDet;
    if (t > e) out.push(t);
  }
}

// ---------------------------------------------------------------------------
// Surface emission
// ---------------------------------------------------------------------------

// Emit the boundary surface of the voxel grid as a triangle soup.
// Every inside voxel face bordering an outside (or border) voxel becomes a
// quad with an outward normal. Returns a non-indexed BufferGeometry.
export function emitVoxelSurface(grid) {
  const { dims, voxel, origin, inside, idx } = grid;
  const [nx, ny, nz] = dims;
  const positions = [];

  // Corner offsets of a voxel cell (unit cube at grid cell).
  const cx = (x) => origin[0] + x * voxel;
  const cy = (y) => origin[1] + y * voxel;
  const cz = (z) => origin[2] + z * voxel;

  const quad = (a, b, c, d) => {
    // a-b-c-d wound CCW seen from outside.
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    positions.push(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
  };

  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        if (!inside[idx(x, y, z)]) continue;
        const x0 = cx(x), x1 = cx(x + 1);
        const y0 = cy(y), y1 = cy(y + 1);
        const z0 = cz(z), z1 = cz(z + 1);

        // -X face (outward -X): CCW seen from -X.
        if (x === 0 || !inside[idx(x - 1, y, z)]) {
          quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
        }
        // +X face (outward +X).
        if (x === nx - 1 || !inside[idx(x + 1, y, z)]) {
          quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]);
        }
        // -Y face (outward -Y).
        if (y === 0 || !inside[idx(x, y - 1, z)]) {
          quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
        }
        // +Y face (outward +Y).
        if (y === ny - 1 || !inside[idx(x, y + 1, z)]) {
          quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]);
        }
        // -Z face (outward -Z).
        if (z === 0 || !inside[idx(x, y, z - 1)]) {
          quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]);
        }
        // +Z face (outward +Z).
        if (z === nz - 1 || !inside[idx(x, y, z + 1)]) {
          quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geo;
}

// ---------------------------------------------------------------------------
// Smoothing
// ---------------------------------------------------------------------------

// Laplacian smoothing over the welded (indexed) surface. factor 0..1.
export function laplacianSmooth(geometry, iterations = 2, factor = 0.5) {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  if (!index) return geometry;

  // Build adjacency from the index buffer.
  const neighbors = new Array(pos.count);
  for (let i = 0; i < pos.count; i++) neighbors[i] = new Set();
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
    neighbors[a].add(b).add(c);
    neighbors[b].add(a).add(c);
    neighbors[c].add(a).add(b);
  }

  const arr = pos.array;
  const next = new Float32Array(arr.length);
  for (let iter = 0; iter < iterations; iter++) {
    next.set(arr);
    for (let v = 0; v < pos.count; v++) {
      const ns = neighbors[v];
      if (!ns.size) continue;
      let sx = 0, sy = 0, sz = 0;
      for (const n of ns) {
        sx += arr[n * 3]; sy += arr[n * 3 + 1]; sz += arr[n * 3 + 2];
      }
      const inv = 1 / ns.size;
      next[v * 3] = arr[v * 3] + (sx * inv - arr[v * 3]) * factor;
      next[v * 3 + 1] = arr[v * 3 + 1] + (sy * inv - arr[v * 3 + 1]) * factor;
      next[v * 3 + 2] = arr[v * 3 + 2] + (sz * inv - arr[v * 3 + 2]) * factor;
    }
    arr.set(next);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

// ---------------------------------------------------------------------------
// Full pipeline
// ---------------------------------------------------------------------------

// Voxel-remesh a geometry. Returns a NEW welded, smoothed, watertight
// geometry. options: { resolution = 48, smoothIterations = 2, smoothFactor = 0.5 }
export function voxelRemesh(geometry, options = {}) {
  const grid = voxelise(geometry, options);
  let geo = emitVoxelSurface(grid);
  if (!geo.getAttribute('position').count) {
    geo.dispose();
    throw new Error('Voxel remesh produced an empty surface (nothing inside?)');
  }
  // Weld so smoothing can average shared corners.
  try {
    const welded = mergeVertices(geo, 1e-6);
    geo.dispose();
    geo = welded;
  } catch {
    // Welding is an optimisation, not a requirement.
  }
  const iters = Math.max(0, Math.round(options.smoothIterations ?? 2));
  if (iters > 0) {
    laplacianSmooth(geo, iters, options.smoothFactor ?? 0.5);
  }
  geo.computeVertexNormals();
  return geo;
}