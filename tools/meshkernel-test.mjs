// Test meshkernel.js: simplify / compact / reorder / optimize preserve
// geometry. Uses a displaced grid (enough vertices that vertex-cache
// reordering actually permutes) and verifies triangle-position preservation.
import * as THREE from 'three';
import {
  meshKernelReady, simplifyGeometry, compactGeometry, reorderGeometry, optimizeGeometry,
} from '../src/lib/build/meshkernel.js';

await meshKernelReady();

// Build a displaced grid: 48x48 quads on XZ, y = sin/cos displacement.
function buildGrid(N = 48) {
  const pos = [];
  const idx = [];
  for (let z = 0; z <= N; z++) {
    for (let x = 0; x <= N; x++) {
      const u = x / N, v = z / N;
      pos.push(u - 0.5, Math.sin(u * 6) * Math.cos(v * 6) * 0.1, v - 0.5);
    }
  }
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const a = z * (N + 1) + x, b = a + 1, c = a + N + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Canonical set of triangles as sorted position-triple keys.
function triangleKeys(geometry) {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const keys = new Set();
  for (let t = 0; t < count; t += 3) {
    const trip = [];
    for (let k = 0; k < 3; k++) {
      const v = index ? index.getX(t + k) : t + k;
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      if (x === undefined || y === undefined || z === undefined) {
        throw new Error(`triangleKeys: vertex ${v} out of range (pos.count=${pos.count}, index.count=${index ? index.count : 'n/a'}, t=${t})`);
      }
      trip.push(`${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`);
    }
    keys.add(trip.sort().join('|'));
  }
  return keys;
}

function assertFinite(name, g) {
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.array.length; i++) {
    if (!Number.isFinite(pos.array[i])) throw new Error(`${name}: NaN at ${i}`);
  }
}

const grid = buildGrid();
console.log('grid tris:', grid.getIndex().count / 3, 'verts:', grid.getAttribute('position').count);

// --- simplify ---
const simplified = simplifyGeometry(grid, 0.25);
assertFinite('simplify', simplified);
const sTris = simplified.getIndex().count / 3;
console.log('simplified tris:', sTris, `(target ~${Math.floor((grid.getIndex().count / 3) * 0.25)})`);
if (sTris > (grid.getIndex().count / 3) * 0.3) throw new Error('simplify did not reduce enough');
if (sTris < 100) throw new Error('simplify destroyed the mesh');
// Bounding box roughly preserved.
grid.computeBoundingBox(); simplified.computeBoundingBox();
const gb = grid.boundingBox, sb = simplified.boundingBox;
if (Math.abs((sb.max.x - sb.min.x) - (gb.max.x - gb.min.x)) > 0.1) throw new Error('simplify changed X extent');

// --- compact ---
const compacted = compactGeometry(simplified);
assertFinite('compact', compacted);
{
  const pos = compacted.getAttribute('position');
  const index = compacted.getIndex();
  let maxIdx = 0;
  for (let i = 0; i < index.count; i++) maxIdx = Math.max(maxIdx, index.getX(i));
  if (maxIdx >= pos.count) throw new Error('compact left out-of-range indices');
  console.log('compacted verts:', pos.count, 'max index:', maxIdx);
}

// --- reorder (must preserve the triangle set exactly) ---
const before = triangleKeys(compacted);
const reordered = reorderGeometry(compacted);
assertFinite('reorder', reordered);
const after = triangleKeys(reordered);
if (before.size !== after.size) throw new Error(`reorder changed triangle count ${before.size} -> ${after.size}`);
let mismatch = 0;
for (const k of before) if (!after.has(k)) mismatch++;
if (mismatch > 0) throw new Error(`reorder changed ${mismatch} triangles (wrong remap convention?)`);
console.log('reorder preserved all', before.size, 'triangles');

// Confirm reordering actually permuted (otherwise the test is vacuous).
{
  // Compare vertex order: same triangle set but different index buffer => permuted.
  const a = Array.from(compacted.getIndex().array);
  const b = Array.from(reordered.getIndex().array);
  const sameOrder = a.length === b.length && a.every((v, i) => v === b[i]);
  console.log('reorder permuted vertex order:', !sameOrder);
}

// --- optimize end-to-end ---
const optimized = optimizeGeometry(grid, { ratio: 0.3 });
assertFinite('optimize', optimized);
console.log('optimized tris:', optimized.getIndex().count / 3);
if (optimized.getIndex().count / 3 > (grid.getIndex().count / 3) * 0.4) throw new Error('optimize did not reduce');

// --- non-indexed input (STL soup) ---
{
  const soup = grid.toNonIndexed();
  const result = simplifyGeometry(soup, 0.5);
  assertFinite('soup-simplify', result);
  console.log('soup simplify ok, tris:', result.getIndex().count / 3);
}

console.log('MESHKERNEL OK');