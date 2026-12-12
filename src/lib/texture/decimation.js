// Quadratic-error mesh decimation (Garland & Heckbert edge collapse),
// reimplemented for the Texture section's "reduce density" step.
// Collapses the cheapest edges first, preserving shape as well as a
// QEM decimator can. Returns a new geometry.
import * as THREE from 'three';

// Solve a 4x4 symmetric system M x = e4 (right side [0,0,0,1]) via Gaussian
// elimination with partial pivoting. Returns null when singular/unstable.
function solveOptimalPoint(q) {
  // q: 10 unique values of the symmetric 4x4 matrix (upper triangle):
  // [xx, xy, xz, xw, yy, yz, yw, zz, zw, ww]
  const m = [
    [q[0], q[1], q[2], q[3]],
    [q[1], q[4], q[5], q[6]],
    [q[2], q[5], q[7], q[8]],
    [q[3], q[6], q[8], q[9]],
  ];
  const rhs = [0, 0, 0, 1];
  // Forward elimination.
  for (let col = 0; col < 4; col++) {
    // Partial pivot.
    let piv = col;
    for (let r = col + 1; r < 4; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    }
    if (Math.abs(m[piv][col]) < 1e-12) return null;
    if (piv !== col) {
      [m[col], m[piv]] = [m[piv], m[col]];
      // rhs is constant [0,0,0,1]; row swaps don't change it.
    }
    for (let r = col + 1; r < 4; r++) {
      const f = m[r][col] / m[col][col];
      for (let c = col; c < 4; c++) m[r][c] -= f * m[col][c];
      rhs[r] -= f * rhs[col];
    }
  }
  // Back substitution.
  const x = new Array(4).fill(0);
  for (let r = 3; r >= 0; r--) {
    let sum = rhs[r];
    for (let c = r + 1; c < 4; c++) sum -= m[r][c] * x[c];
    x[r] = sum / m[r][r];
    if (!Number.isFinite(x[r])) return null;
  }
  return x;
}

// Quadric contribution of a plane (nx, ny, nz, d): K = p p^T.
// Accumulates into the 10-value upper-triangle storage.
function addPlaneQuadric(q, nx, ny, nz, d) {
  const p = [nx, ny, nz, d];
  for (let i = 0; i < 4; i++) {
    for (let j = i; j < 4; j++) {
      q[idx4(i, j)] += p[i] * p[j];
    }
  }
}

function idx4(i, j) {
  // Index into the upper-triangle layout [xx,xy,xz,xw,yy,yz,yw,zz,zw,ww].
  // Row starts: row0=0, row1=1, row2=2, row3=3.
  const lo = Math.min(i, j), hi = Math.max(i, j);
  const rowStart = [0, 1, 2, 3];
  return rowStart[lo] + (hi - lo);
}

// Decimate an indexed geometry down to targetTriangles.
// Returns a new geometry; the input is untouched.
export function decimateGeometry(geometry, targetTriangles) {
  const pos = geometry.getAttribute('position');
  let index = geometry.getIndex();
  if (!pos) throw new Error('decimateGeometry: geometry has no position attribute');

  // Build faces.
  let faces;
  if (index) {
    faces = [];
    for (let i = 0; i < index.count; i += 3) {
      faces.push([index.getX(i), index.getX(i + 1), index.getX(i + 2)]);
    }
  } else {
    faces = [];
    for (let i = 0; i < pos.count; i += 3) {
      faces.push([i, i + 1, i + 2]);
    }
  }
  if (faces.length <= targetTriangles) {
    return geometry.clone(); // already small enough
  }

  const n = pos.count;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const pz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = pos.getX(i); py[i] = pos.getY(i); pz[i] = pos.getZ(i);
  }

  // Vertex quadrics.
  const quadrics = new Array(n);
  for (let i = 0; i < n; i++) quadrics[i] = new Float64Array(10);

  // Vertex -> incident faces.
  const vfaces = Array.from({ length: n }, () => []);
  faces.forEach((f, fi) => {
    for (const v of f) vfaces[v].push(fi);
  });

  // Face planes -> quadrics.
  for (let fi = 0; fi < faces.length; fi++) {
    const [a, b, c] = faces[fi];
    const ax = px[a], ay = py[a], az = pz[a];
    const bx = px[b], by = py[b], bz = pz[b];
    const cx = px[c], cy = py[c], cz = pz[c];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-15) continue; // degenerate face
    nx /= len; ny /= len; nz /= len;
    const d = -(nx * ax + ny * ay + nz * az);
    for (const v of [a, b, c]) addPlaneQuadric(quadrics[v], nx, ny, nz, d);
  }

  // Edge management.
  const edgeKey = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  const edges = new Map(); // key -> { a, b, cost, gen, valid, entryGen }
  const collapsed = new Uint8Array(n);

  const getEdge = (a, b) => {
    const k = edgeKey(a, b);
    let e = edges.get(k);
    if (!e) {
      e = { a, b, cost: 0, gen: 0, valid: true };
      edges.set(k, e);
    }
    return e;
  };

  // Binary heap of { cost, gen, edge }.
  const heap = [];
  const heapPush = (item) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].cost <= heap[i].cost) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const heapPop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let s = i;
        if (l < heap.length && heap[l].cost < heap[s].cost) s = l;
        if (r < heap.length && heap[r].cost < heap[s].cost) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]];
        i = s;
      }
    }
    return top;
  };

  // Compute collapse cost for an edge and queue it.
  const queueEdge = (a, b) => {
    if (collapsed[a] || collapsed[b]) return;
    const e = getEdge(a, b);
    if (!e.valid) return;
    const qa = quadrics[a], qb = quadrics[b];
    const sum = new Float64Array(10);
    for (let i = 0; i < 10; i++) sum[i] = qa[i] + qb[i];
    const opt = solveOptimalPoint(sum);
    let vx, vy, vz, cost;
    if (opt) {
      vx = opt[0]; vy = opt[1]; vz = opt[2];
      // Clamp runaway solutions near the mesh.
      if (Math.abs(vx) > 1e6 || Math.abs(vy) > 1e6 || Math.abs(vz) > 1e6) {
        vx = (px[a] + px[b]) / 2; vy = (py[a] + py[b]) / 2; vz = (pz[a] + pz[b]) / 2;
      }
      cost = vx * (sum[0] * vx + sum[1] * vy + sum[2] * vz + sum[3])
        + vy * (sum[1] * vx + sum[4] * vy + sum[5] * vz + sum[6])
        + vz * (sum[2] * vx + sum[5] * vy + sum[7] * vz + sum[8])
        + (sum[3] * vx + sum[6] * vy + sum[8] * vz + sum[9]);
    } else {
      vx = (px[a] + px[b]) / 2; vy = (py[a] + py[b]) / 2; vz = (pz[a] + pz[b]) / 2;
      cost = 0;
    }
    e.cost = Math.max(0, cost);
    e.vx = vx; e.vy = vy; e.vz = vz;
    e.gen++;
    heapPush({ cost: e.cost, gen: e.gen, edge: e });
  };

  // Seed all edges.
  for (const f of faces) {
    queueEdge(f[0], f[1]);
    queueEdge(f[1], f[2]);
    queueEdge(f[2], f[0]);
  }

  // Collapse loop.
  let triCount = faces.length;
  const faceAlive = new Uint8Array(faces.length).fill(1);

  while (triCount > targetTriangles && heap.length) {
    const item = heapPop();
    const e = item.edge;
    if (!e.valid || item.gen !== e.gen) continue; // stale
    const { a, b } = e;
    if (collapsed[a] || collapsed[b]) continue;

    // Optimal position for the surviving vertex.
    const vx = e.vx ?? (px[a] + px[b]) / 2;
    const vy = e.vy ?? (py[a] + py[b]) / 2;
    const vz = e.vz ?? (pz[a] + pz[b]) / 2;

    // Merge quadrics into a.
    for (let i = 0; i < 10; i++) quadrics[a][i] += quadrics[b][i];
    px[a] = vx; py[a] = vy; pz[a] = vz;
    collapsed[b] = 1;
    e.valid = false;

    // Remap faces: b -> a, kill degenerates.
    for (const fi of vfaces[b]) {
      if (!faceAlive[fi]) continue;
      const f = faces[fi];
      let degenerate = false;
      for (let k = 0; k < 3; k++) if (f[k] === b) f[k] = a;
      if (f[0] === f[1] || f[1] === f[2] || f[0] === f[2]) {
        faceAlive[fi] = 0;
        triCount--;
        degenerate = true;
      }
      void degenerate;
    }
    // Move b's face list to a.
    for (const fi of vfaces[b]) vfaces[a].push(fi);
    vfaces[b] = [];

    // Re-queue edges around a.
    const seen = new Set();
    for (const fi of vfaces[a]) {
      const f = faces[fi];
      for (const v of f) {
        if (v === a || collapsed[v]) continue;
        const k = edgeKey(a, v);
        if (seen.has(k)) continue;
        seen.add(k);
        queueEdge(a, v);
      }
    }
  }

  // Rebuild geometry.
  const newFaces = faces.filter((_, fi) => faceAlive[fi]);
  const positions = [];
  const remap = new Map(); // old vertex -> new index
  const newIndex = [];
  for (const f of newFaces) {
    for (const v of f) {
      let nv = remap.get(v);
      if (nv === undefined) {
        nv = positions.length / 3;
        remap.set(v, nv);
        positions.push(px[v], py[v], pz[v]);
      }
      newIndex.push(nv);
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setIndex(newIndex);
  out.computeVertexNormals();
  return out;
}