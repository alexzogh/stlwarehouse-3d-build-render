// OBJ + PLY exporters (feature: multi-format export).
// World-space, single-mesh-per-object export matching the STL exporter's
// conventions (baked world geometry, Y-up). Pure logic — unit-testable.
import * as THREE from 'three';
import { bakeWorldGeometry } from './boolean-bake.js';
import { triangleCount } from './meshops.js';

// Extract world-space triangles from an object as flat arrays.
// Returns { positions: Float32Array (9 floats per tri), count }.
function worldTriangles(object) {
  const geo = bakeWorldGeometry(object);
  if (!geo) throw new Error('Object has no meshes to export');
  const pos = geo.getAttribute('position');
  const index = geo.getIndex();
  const triCount = index ? index.count / 3 : pos.count / 3;
  const positions = new Float32Array(triCount * 9);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const p = (vi, out) => out.fromBufferAttribute(pos, vi);
  for (let f = 0; f < triCount; f++) {
    p(index ? index.getX(f * 3) : f * 3, a);
    p(index ? index.getX(f * 3 + 1) : f * 3 + 1, b);
    p(index ? index.getX(f * 3 + 2) : f * 3 + 2, c);
    const o = f * 9;
    positions[o] = a.x; positions[o + 1] = a.y; positions[o + 2] = a.z;
    positions[o + 3] = b.x; positions[o + 4] = b.y; positions[o + 5] = b.z;
    positions[o + 6] = c.x; positions[o + 7] = c.y; positions[o + 8] = c.z;
  }
  const n = triCount;
  geo.dispose();
  return { positions, count: n };
}

// Wavefront OBJ (text). Vertices + faces only (no materials/UVs — the scene
// uses procedural materials). Returns a string.
export function objectToOBJ(object, { name = 'object' } = {}) {
  const { positions, count } = worldTriangles(object);
  const safe = String(name).replace(/[^\w.-]+/g, '_') || 'object';
  const lines = [`# STLWarehouse export`, `o ${safe}`, `g ${safe}`];
  const v = new THREE.Vector3();
  for (let f = 0; f < count; f++) {
    const o = f * 9;
    for (let k = 0; k < 3; k++) {
      v.fromArray(positions, o + k * 3);
      lines.push(`v ${v.x.toFixed(6)} ${v.y.toFixed(6)} ${v.z.toFixed(6)}`);
    }
  }
  for (let f = 0; f < count; f++) {
    const o = f * 9;
    const a = o / 3 + 1, b = a + 1, c = a + 2;
    lines.push(`f ${a} ${b} ${c}`);
  }
  lines.push('');
  return lines.join('\n');
}

// Stanford PLY. binary: true => binary_little_endian (compact, default);
// false => ascii. Vertices are welded per-triangle (non-indexed output) for
// maximum compatibility with mesh viewers. Returns Uint8Array.
export function objectToPLY(object, { binary = true } = {}) {
  const { positions, count } = worldTriangles(object);
  const vertexCount = count * 3;

  if (!binary) {
    const lines = [
      'ply',
      'format ascii 1.0',
      'comment STLWarehouse export',
      `element vertex ${vertexCount}`,
      'property float x',
      'property float y',
      'property float z',
      `element face ${count}`,
      'property list uchar int vertex_indices',
      'end_header',
    ];
    for (let i = 0; i < positions.length; i += 3) {
      lines.push(`${positions[i]} ${positions[i + 1]} ${positions[i + 2]}`);
    }
    for (let f = 0; f < count; f++) {
      const o = f * 9;
      lines.push(`3 ${o / 3} ${o / 3 + 1} ${o / 3 + 2}`);
    }
    return new TextEncoder().encode(lines.join('\n') + '\n');
  }

  // Binary little-endian.
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    'comment STLWarehouse export',
    `element vertex ${vertexCount}`,
    'property float x',
    'property float y',
    'property float z',
    `element face ${count}`,
    'property list uchar int vertex_indices',
    'end_header\n',
  ].join('\n');
  const headerBytes = new TextEncoder().encode(header);
  const bodyBytes = headerBytes.length + vertexCount * 12 + count * (1 + 12);
  const out = new Uint8Array(bodyBytes);
  out.set(headerBytes, 0);

  const view = new DataView(out.buffer);
  let off = headerBytes.length;
  for (let i = 0; i < positions.length; i++) {
    view.setFloat32(off, positions[i], true);
    off += 4;
  }
  for (let f = 0; f < count; f++) {
    view.setUint8(off, 3); off += 1;
    const base = f * 3; // each face owns 3 unique vertices, stored in order
    view.setInt32(off, base, true); off += 4;
    view.setInt32(off, base + 1, true); off += 4;
    view.setInt32(off, base + 2, true); off += 4;
  }
  return out;
}

// Triangle count helper for status lines.
export function exportedTriangleCount(object) {
  const geo = bakeWorldGeometry(object);
  if (!geo) return 0;
  const n = triangleCount(geo);
  geo.dispose();
  return n;
}