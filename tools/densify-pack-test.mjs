// Node test for the subdivision engine behind Densify (no browser, no scene).
// Verifies: triangle count grows 4^levels, the result stays indexed with
// normals, a box's volume is preserved exactly (midpoints land on the surface),
// a sphere's volume shrinks slightly (chord vs arc), and the vertex cap stops
// runaway growth.
import * as THREE from 'three';
import { subdivideGeometry } from '../src/lib/texture/subdivision.js';

let failures = 0;
const check = (name, cond, extra = '') => {
  if (!cond) { failures++; console.log(`  FAIL: ${name} ${extra}`); }
  else console.log(`  ok:   ${name}`);
};

function volume(geo) {
  const pos = geo.getAttribute('position');
  const idx = geo.getIndex();
  const triCount = (idx ? idx.count : pos.count) / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), cross = new THREE.Vector3();
  let vol = 0;
  for (let t = 0; t < triCount; t++) {
    const ia = idx ? idx.getX(t * 3) : t * 3;
    const ib = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const ic = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, ia);
    b.fromBufferAttribute(pos, ib);
    c.fromBufferAttribute(pos, ic);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    vol += a.dot(cross) / 6;
  }
  return vol;
}

const tris = (geo) => {
  const idx = geo.getIndex();
  const pos = geo.getAttribute('position');
  return (idx ? idx.count : pos.count) / 3;
};

console.log('subdivideGeometry — triangle count grows 4^levels:');
{
  const box = new THREE.BoxGeometry(2, 2, 2, 1, 1, 1); // 12 tris
  const t0 = tris(box);
  const l1 = subdivideGeometry(box, 1);
  const l2 = subdivideGeometry(box, 2);
  check('base = 12 tris', t0 === 12, `t0=${t0}`);
  check('level 1 = 48 tris (4x)', tris(l1) === 48, `got ${tris(l1)}`);
  check('level 2 = 192 tris (16x)', tris(l2) === 192, `got ${tris(l2)}`);
  l1.dispose(); l2.dispose();
}

console.log('subdivideGeometry — result is indexed with normals:');
{
  const box = new THREE.BoxGeometry(2, 2, 2);
  const out = subdivideGeometry(box, 1);
  check('indexed', out.getIndex() !== null);
  check('has normals', out.getAttribute('normal') !== null);
  out.dispose();
}

console.log('subdivideGeometry — box volume preserved exactly:');
{
  // Midpoints of a box's triangle edges all lie ON the box surface, and the
  // sub-triangles stay in the original face planes, so the subdivided mesh
  // covers the same surface exactly -> volume unchanged.
  const box = new THREE.BoxGeometry(2, 2, 2); // vol 8
  const v0 = volume(box);
  const out = subdivideGeometry(box, 2);
  const v1 = volume(out);
  check('volume preserved', Math.abs(v1 - v0) < 1e-6, `v0=${v0} v1=${v1}`);
  out.dispose();
}

console.log('subdivideGeometry — sphere volume shrinks slightly (chord vs arc):');
{
  const sphere = new THREE.SphereGeometry(1, 24, 16);
  const v0 = volume(sphere);
  const out = subdivideGeometry(sphere, 1);
  const v1 = volume(out);
  check('volume decreased', v1 < v0, `v0=${v0.toFixed(4)} v1=${v1.toFixed(4)}`);
  check('decrease is small (<5%)', (v0 - v1) / v0 < 0.05, `drop=${((v0 - v1) / v0 * 100).toFixed(2)}%`);
  out.dispose();
}

console.log('subdivideGeometry — vertex cap stops runaway growth:');
{
  // A mesh already above the cap/4 must NOT grow (the loop breaks immediately).
  const box = new THREE.BoxGeometry(2, 2, 2, 40, 40, 40); // ~9600 tris, ~4800+ verts
  const t0 = tris(box);
  // Cap set so vertCount*4 > cap on the first iteration -> no subdivision.
  const out = subdivideGeometry(box, 3, t0 * 2); // cap below what 1 level needs
  check('capped mesh does not grow', tris(out) === t0, `t0=${t0} got=${tris(out)}`);
  out.dispose();
}

console.log(failures === 0 ? '\nALL DENSIFY PACKING TESTS PASSED' : `\n${failures} DENSIFY TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);