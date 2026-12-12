// Intelligent Paint: per-face colour segmentation and filling for triangle
// meshes. The goal is to fill the region a user *means* (a panel, an arm, a
// whole part) rather than just flood-filling until an edge stops it.
//
// Strategy (JS-native geometric segmentation — the same family of algorithms
// the pc2cad-segment crate uses, but mesh-native):
//   - Face adjacency is built by quantised vertex-position hashing, so it works
//     on indexed geometry and on non-indexed triangle soups (STL) alike.
//   - `smooth` is the baseline normal-similarity flood fill (crease-bounded).
//   - `smart`  grows a crease-bounded smooth patch, bridges coplanar faces
//     across thin gaps/seams, then snaps to the whole connected component when
//     the patch already covers most of it. This is the "autopaint" behaviour.
//   - `part`   fills the whole connected component (edge-adjacency shell).
//   - `brush` / `eraser` paint or reset every face whose centroid lies within a
//     radius of the hit point.
//
// Per-face colour requires unique vertices per triangle, so indexed geometry is
// de-indexed before colours are written (see ensurePaintableGeometry). Colours
// live in a standard `color` vertex attribute, which round-trips through the
// scene undo snapshots and is rendered by a vertexColors material branch.
import * as THREE from 'three';

export const PAINT_MODES = {
  PART: 'part',
  SMART: 'smart',
  SMOOTH: 'smooth',
  BRUSH: 'brush',
  ERASER: 'eraser',
};

// Per-geometry cache of the expensive analysis (face centroids/normals, edge
// adjacency, connected components). Keyed by the geometry object, so it is
// rebuilt automatically when geometry is swapped (e.g. de-indexing) and is
// garbage-collected when the geometry is disposed.
const analysisCache = new WeakMap();

// Quantisation step for vertex-position hashing: small enough to keep distinct
// vertices distinct, large enough to absorb floating-point noise so the same
// physical corner hashes identically across neighbouring triangles.
function computeEps(geometry) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const size = new THREE.Vector3();
  geometry.boundingBox.getSize(size);
  const diag = size.length() || 1;
  return Math.max(diag * 1e-5, 1e-9);
}

function vertexKey(x, y, z, eps) {
  return Math.round(x / eps) + ',' + Math.round(y / eps) + ',' + Math.round(z / eps);
}

// Per-triangle centroids, unit normals and (optionally) quantised vertex keys.
// Works for indexed and non-indexed geometry: `index` maps corner -> vertex.
function buildFaceGeometry(geometry, eps, wantKeys) {
  const pos = geometry.attributes.position;
  const index = geometry.index;
  const triCount = index ? index.count / 3 : pos.count / 3;
  const centroids = new Float32Array(triCount * 3);
  const normals = new Float32Array(triCount * 3);
  const keys = wantKeys ? new Array(triCount * 3) : null;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    centroids[t * 3] = (a.x + b.x + c.x) / 3;
    centroids[t * 3 + 1] = (a.y + b.y + c.y) / 3;
    centroids[t * 3 + 2] = (a.z + b.z + c.z) / 3;
    // Normal = (b-a) x (c-a), normalised.
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    normals[t * 3] = nx / len;
    normals[t * 3 + 1] = ny / len;
    normals[t * 3 + 2] = nz / len;
    if (keys) {
      keys[t * 3] = vertexKey(a.x, a.y, a.z, eps);
      keys[t * 3 + 1] = vertexKey(b.x, b.y, b.z, eps);
      keys[t * 3 + 2] = vertexKey(c.x, c.y, c.z, eps);
    }
  }
  return { triCount, centroids, normals, keys };
}
// Register triangle `t` on edge (ka,kb). The edge key is order-canonical so the
// same physical edge hashes identically from either side.
function addEdge(edgeMap, ka, kb, t) {
  const key = ka < kb ? ka + '|' + kb : kb + '|' + ka;
  let list = edgeMap.get(key);
  if (!list) {
    list = [];
    edgeMap.set(key, list);
  }
  list.push(t);
}

// Edge adjacency + connected components (union-find) from the vertex keys.
// Two triangles are adjacent when they share an edge (two quantised vertices).
function buildAdjacency(analysis) {
  const { triCount, keys } = analysis;
  const edgeMap = new Map();
  for (let t = 0; t < triCount; t++) {
    const k0 = keys[t * 3];
    const k1 = keys[t * 3 + 1];
    const k2 = keys[t * 3 + 2];
    addEdge(edgeMap, k0, k1, t);
    addEdge(edgeMap, k1, k2, t);
    addEdge(edgeMap, k2, k0, t);
  }
  const adjacency = new Array(triCount);
  for (let t = 0; t < triCount; t++) adjacency[t] = [];
  for (const list of edgeMap.values()) {
    if (list.length < 2) continue; // boundary edge: only one triangle
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        adjacency[list[i]].push(list[j]);
        adjacency[list[j]].push(list[i]);
      }
    }
  }
  // Deduplicate (degenerate meshes can share several edges between a pair).
  for (let t = 0; t < triCount; t++) adjacency[t] = [...new Set(adjacency[t])];

  // Union-find over the adjacency graph -> connected components.
  const parent = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]; // path halving
      x = parent[x];
    }
    return x;
  };
  for (let t = 0; t < triCount; t++) {
    for (const nb of adjacency[t]) {
      const ra = find(t);
      const rb = find(nb);
      if (ra !== rb) parent[ra] = rb;
    }
  }
  const componentOf = new Int32Array(triCount);
  const componentSizes = new Map();
  for (let i = 0; i < triCount; i++) {
    const r = find(i);
    componentOf[i] = r;
    componentSizes.set(r, (componentSizes.get(r) || 0) + 1);
  }
  return { adjacency, componentOf, componentSizes };
}

// Cached per-geometry analysis. `needAdjacency` skips the (expensive) edge map
// and components when only centroids are required (brush / eraser).
function getAnalysis(geometry, needAdjacency = true) {
  let a = analysisCache.get(geometry);
  if (!a) {
    a = {
      geometry,
      eps: computeEps(geometry),
      triCount: 0,
      centroids: null,
      normals: null,
      keys: null,
      adjacency: null,
      componentOf: null,
      componentSizes: null,
    };
    analysisCache.set(geometry, a);
  }
  const needKeys = needAdjacency || a.adjacency != null;
  if (!a.centroids || (needKeys && !a.keys)) {
    const fg = buildFaceGeometry(geometry, a.eps, needKeys);
    a.triCount = fg.triCount;
    a.centroids = fg.centroids;
    a.normals = fg.normals;
    a.keys = fg.keys;
  }
  if (needAdjacency && !a.adjacency) {
    const res = buildAdjacency(a);
    a.adjacency = res.adjacency;
    a.componentOf = res.componentOf;
    a.componentSizes = res.componentSizes;
  }
  return a;
}
// Make a mesh geometry paintable: de-index it (so each triangle owns unique
// vertices and per-face colours do not bleed) and add an all-white `color`
// attribute. Returns the geometry to paint into. Swapping the geometry
// invalidates any cached BVH, so the new geometry gets a fresh bounds tree
// immediately to keep picking fast.
function ensurePaintableGeometry(mesh) {
  let g = mesh.geometry;
  let swapped = false;
  if (g.index) {
    // toNonIndexed() de-indexes every attribute (position, normal, uv, ...).
    g = g.toNonIndexed();
    swapped = true;
  }
  if (!g.attributes.color) {
    const count = g.attributes.position.count;
    const colors = new Float32Array(count * 3);
    colors.fill(1); // white = "unpainted" (vertexColors material multiplies it)
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    swapped = true;
  }
  if (swapped) {
    mesh.geometry = g;
    // NOTE: the previous geometry is intentionally NOT disposed here — wireframe
    // overlay twins can share it, and undo snapshots hold clones. It is freed
    // when the scene drops its last reference.
    try {
      if (typeof g.computeBoundsTree === 'function') g.computeBoundsTree();
    } catch (e) {
      // A failed BVH build is non-fatal: standard (slower) raycast still works.
    }
    g.attributes.color.needsUpdate = true;
  }
  return g;
}

// Average world scale of a mesh (for converting world-space radii to local).
function getWorldScale(mesh) {
  const s = new THREE.Vector3();
  mesh.getWorldScale(s);
  return (Math.abs(s.x) + Math.abs(s.y) + Math.abs(s.z)) / 3 || 1;
}

// Baseline fill: crease-bounded region growing. A face joins the fill when its
// normal is within `angleThreshold` degrees of an already-filled neighbour's
// normal, so the patch follows curvature but stops at real creases.
function fillSmooth(analysis, seed, options = {}) {
  const { triCount, normals, adjacency } = analysis;
  const threshold = options.angleThreshold != null ? options.angleThreshold : 25;
  const cosT = Math.cos((threshold * Math.PI) / 180);
  const visited = new Uint8Array(triCount);
  const result = new Set();
  const stack = [seed];
  visited[seed] = 1;
  while (stack.length) {
    const t = stack.pop();
    result.add(t);
    const tx = normals[t * 3];
    const ty = normals[t * 3 + 1];
    const tz = normals[t * 3 + 2];
    for (const nb of adjacency[t]) {
      if (visited[nb]) continue;
      const dot = normals[nb * 3] * tx + normals[nb * 3 + 1] * ty + normals[nb * 3 + 2] * tz;
      if (dot >= cosT) {
        visited[nb] = 1;
        stack.push(nb);
      }
    }
  }
  return result;
}

// Fill the whole connected component (edge-adjacency shell) of the seed face.
function fillPart(analysis, seed) {
  const { triCount, componentOf } = analysis;
  const comp = componentOf[seed];
  const result = new Set();
  for (let i = 0; i < triCount; i++) {
    if (componentOf[i] === comp) result.add(i);
  }
  return result;
}
// Bridge coplanar faces across thin gaps/seams. A face joins the patch when its
// normal is within `bridgeAngle` of the seed normal AND its centroid sits within
// `bridgeDist` of a patch centroid (spatial-grid lookup). This closes the small
// triangulation seams and near-coplanar strips that a plain flood fill would
// leave unpainted on a flat panel. Mutates `patch` in place.
function bridgeCoplanar(analysis, patch, seed, bridgeAngle, bridgeDist) {
  const { triCount, normals, centroids } = analysis;
  const cosB = Math.cos((bridgeAngle * Math.PI) / 180);
  const rx = normals[seed * 3];
  const ry = normals[seed * 3 + 1];
  const rz = normals[seed * 3 + 2];
  const cell = bridgeDist;
  const d2 = bridgeDist * bridgeDist;
  const keyOf = (x, y, z) =>
    Math.floor(x / cell) + ',' + Math.floor(y / cell) + ',' + Math.floor(z / cell);

  // Grid of the current patch centroids.
  const grid = new Map();
  for (const t of patch) {
    const k = keyOf(centroids[t * 3], centroids[t * 3 + 1], centroids[t * 3 + 2]);
    let list = grid.get(k);
    if (!list) {
      list = [];
      grid.set(k, list);
    }
    list.push(t);
  }

  const toAdd = [];
  for (let t = 0; t < triCount; t++) {
    if (patch.has(t)) continue;
    const dot = normals[t * 3] * rx + normals[t * 3 + 1] * ry + normals[t * 3 + 2] * rz;
    if (dot < cosB) continue;
    const cx = centroids[t * 3];
    const cy = centroids[t * 3 + 1];
    const cz = centroids[t * 3 + 2];
    const gx = Math.floor(cx / cell);
    const gy = Math.floor(cy / cell);
    const gz = Math.floor(cz / cell);
    let found = false;
    for (let dx = -1; dx <= 1 && !found; dx++) {
      for (let dy = -1; dy <= 1 && !found; dy++) {
        for (let dz = -1; dz <= 1 && !found; dz++) {
          const list = grid.get((gx + dx) + ',' + (gy + dy) + ',' + (gz + dz));
          if (!list) continue;
          for (const p of list) {
            const ox = centroids[p * 3] - cx;
            const oy = centroids[p * 3 + 1] - cy;
            const oz = centroids[p * 3 + 2] - cz;
            if (ox * ox + oy * oy + oz * oz <= d2) {
              found = true;
              break;
            }
          }
        }
      }
    }
    if (found) toAdd.push(t);
  }
  for (const t of toAdd) patch.add(t);
}

// The "autopaint" fill: crease-bounded smooth patch, then coplanar bridging
// across thin seams, then an optional snap to the whole connected component
// when the patch already covers most of it (snapThreshold).
function fillSmart(analysis, seed, options = {}) {
  const { triCount, componentOf, componentSizes } = analysis;
  const patch = fillSmooth(analysis, seed, {
    angleThreshold: options.angleThreshold != null ? options.angleThreshold : 30,
  });

  if (options.bridge !== false) {
    const bridgeAngle = options.bridgeAngle != null ? options.bridgeAngle : 8;
    const bridgeDist = options.bridgeDist != null ? options.bridgeDist : 0.02;
    bridgeCoplanar(analysis, patch, seed, bridgeAngle, bridgeDist);
  }

  if (options.snap !== false) {
    const snapThreshold = options.snapThreshold != null ? options.snapThreshold : 0.6;
    const comp = componentOf[seed];
    const compSize = componentSizes.get(comp) || 0;
    if (compSize > 0 && patch.size / compSize >= snapThreshold) {
      for (let i = 0; i < triCount; i++) {
        if (componentOf[i] === comp) patch.add(i);
      }
    }
  }
  return patch;
}

// Radius fill: every face whose centroid lies within `radius` (local units) of
// the hit point. Used by the brush and eraser.
function fillBrush(analysis, hitLocal, radius) {
  const { triCount, centroids } = analysis;
  const result = new Set();
  const r2 = radius * radius;
  for (let t = 0; t < triCount; t++) {
    const dx = centroids[t * 3] - hitLocal.x;
    const dy = centroids[t * 3 + 1] - hitLocal.y;
    const dz = centroids[t * 3 + 2] - hitLocal.z;
    if (dx * dx + dy * dy + dz * dz <= r2) result.add(t);
  }
  return result;
}
// Write per-face colours into the geometry's `color` attribute. Each face in
// `faceSet` sets its three corner vertices; `erase` resets them to white.
function applyPaintColors(geometry, faceSet, colorHex, erase) {
  const colorAttr = geometry.attributes.color;
  const arr = colorAttr.array;
  const index = geometry.index;
  const c = new THREE.Color(colorHex);
  for (const t of faceSet) {
    for (let k = 0; k < 3; k++) {
      const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
      if (erase) {
        arr[vi * 3] = 1;
        arr[vi * 3 + 1] = 1;
        arr[vi * 3 + 2] = 1;
      } else {
        arr[vi * 3] = c.r;
        arr[vi * 3 + 1] = c.g;
        arr[vi * 3 + 2] = c.b;
      }
    }
  }
  colorAttr.needsUpdate = true;
}

// Paint one face's region on `mesh`.
//   mode      — one of PAINT_MODES (part | smart | smooth | brush | eraser)
//   colorHex  — CSS colour string (ignored for eraser)
//   options   — { angleThreshold, bridge, bridgeAngle, bridgeDist, snap,
//                 snapThreshold, radius, hitPoint }
//     hitPoint: THREE.Vector3 in WORLD space (required for brush/eraser).
// Returns the number of faces painted (0 for a no-op).
export function paintFace(mesh, faceIndex, mode, colorHex, options = {}) {
  if (!mesh || !mesh.geometry || !mesh.geometry.attributes.position) {
    throw new Error('paintFace needs a mesh with geometry');
  }
  const geometry = ensurePaintableGeometry(mesh);
  const isRadius = mode === PAINT_MODES.BRUSH || mode === PAINT_MODES.ERASER;
  const analysis = getAnalysis(geometry, !isRadius);
  if (faceIndex < 0 || faceIndex >= analysis.triCount) {
    throw new Error('faceIndex out of range');
  }

  // Scale reference for distance-based parameters (local units).
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const diag = new THREE.Vector3();
  geometry.boundingBox.getSize(diag);
  const diagLen = diag.length() || 1;

  let faceSet;
  if (isRadius) {
    if (!options.hitPoint) throw new Error('brush/eraser needs options.hitPoint (world space)');
    const local = mesh.worldToLocal(options.hitPoint.clone());
    // Radius is scale-independent: a percentage of the model diagonal (default
    // 5%), or an explicit local-space radius via options.radiusLocal.
    const radius = options.radiusLocal != null
      ? options.radiusLocal
      : ((options.radiusPct != null ? options.radiusPct : 5) / 100) * diagLen;
    faceSet = fillBrush(analysis, local, radius);
  } else if (mode === PAINT_MODES.PART) {
    faceSet = fillPart(analysis, faceIndex);
  } else if (mode === PAINT_MODES.SMART) {
    faceSet = fillSmart(analysis, faceIndex, {
      angleThreshold: options.angleThreshold,
      bridge: options.bridge,
      bridgeAngle: options.bridgeAngle,
      bridgeDist: options.bridgeDist != null ? options.bridgeDist : diagLen * 0.01,
      snap: options.snap,
      snapThreshold: options.snapThreshold,
    });
  } else {
    // SMOOTH (default baseline).
    faceSet = fillSmooth(analysis, faceIndex, { angleThreshold: options.angleThreshold });
  }

  applyPaintColors(geometry, faceSet, colorHex, mode === PAINT_MODES.ERASER);
  return faceSet.size;
}

// Remove the paint (color) attribute from a mesh so the material provider falls
// back to the object's normal material (matColor / PBR / global). Returns the
// mesh's TOTAL face count — i.e. how many faces the removed colour attribute
// covered — which is not necessarily the number that were actually coloured.
export function clearPaint(mesh) {
  if (!mesh || !mesh.geometry || !mesh.geometry.attributes.color) return 0;
  const g = mesh.geometry;
  // Face count: indexed geometry counts triangles via the index, de-indexed
  // (painted) geometry has exactly 3 vertices per face.
  const faceCount = g.index ? g.index.count / 3 : g.attributes.color.count / 3;
  g.deleteAttribute('color');
  return faceCount;
}

// True when a mesh carries a paint (color) attribute.
export function hasPaint(mesh) {
  return !!(mesh && mesh.geometry && mesh.geometry.attributes.color);
}
