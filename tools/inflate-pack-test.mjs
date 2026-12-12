// Node test for the pure inflate/deflate logic (no browser, no scene).
// Verifies: a box inflates to a larger box (volume grows by the expected
// miter amount), deflates to a smaller box, the mesh stays connected (welded,
// indexed), and zero/non-finite distance is rejected.
import * as THREE from 'three';
import { inflateGeometry } from '../src/lib/build/inflate.js';

let failures = 0;
const check = (name, cond, extra = '') => {
  if (!cond) { failures++; console.log(`  FAIL: ${name} ${extra}`); }
  else console.log(`  ok:   ${name}`);
};

// Signed volume of a closed triangle mesh (divergence theorem).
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

function bboxSize(geo) {
  geo.computeBoundingBox();
  return geo.boundingBox.getSize(new THREE.Vector3());
}

console.log('inflateGeometry — box inflate grows the box (sharp-corner miter):');
{
  // 2x2x2 box (vol 8). Inflate by d=0.2.
  //
  // KNOWN SHARP-CORNER LIMITATION (same as hollow): a cube's vertices are all
  // corners, where the face-averaged normal is the diagonal (1,1,1)/√3. Each
  // corner moves d along that diagonal, so each AXIS grows by d/√3 — the faces
  // end up at ±(1 + d/√3), not ±(1 + d). This is inherent to vertex-normal
  // offset on sharp corners (a true Minkowski offset would need extra geometry
  // at the corners). Smooth shapes (spheres below) are exact. We assert the
  // precise √3 miter behavior so the test documents it.
  const d = 0.2;
  const expectedSide = 2 + 2 * d / Math.sqrt(3); // 2.2309
  const box = new THREE.BoxGeometry(2, 2, 2);
  const out = inflateGeometry(box, d);
  const vol = volume(out);
  const size = bboxSize(out);
  check('volume grew', vol > 8, `vol=${vol.toFixed(3)}`);
  check(`side ~ 2 + 2d/√3 = ${expectedSide.toFixed(4)}`,
    Math.abs(size.x - expectedSide) < 0.02 && Math.abs(size.y - expectedSide) < 0.02
    && Math.abs(size.z - expectedSide) < 0.02,
    `size=(${size.x.toFixed(3)},${size.y.toFixed(3)},${size.z.toFixed(3)})`);
  check('volume ~ side^3', Math.abs(vol - Math.pow(expectedSide, 3)) < 0.5,
    `vol=${vol.toFixed(3)} ideal=${Math.pow(expectedSide, 3).toFixed(3)}`);
  out.dispose();
}

console.log('inflateGeometry — box deflate shrinks the box (sharp-corner miter):');
{
  const d = -0.2;
  const expectedSide = 2 + 2 * d / Math.sqrt(3); // 1.7691
  const box = new THREE.BoxGeometry(2, 2, 2);
  const out = inflateGeometry(box, d);
  const vol = volume(out);
  const size = bboxSize(out);
  check('volume shrank', vol < 8, `vol=${vol.toFixed(3)}`);
  check(`side ~ 2 + 2d/√3 = ${expectedSide.toFixed(4)}`,
    Math.abs(size.x - expectedSide) < 0.02, `size.x=${size.x.toFixed(3)}`);
  check('volume ~ side^3', Math.abs(vol - Math.pow(expectedSide, 3)) < 0.5,
    `vol=${vol.toFixed(3)} ideal=${Math.pow(expectedSide, 3).toFixed(3)}`);
  out.dispose();
}

console.log('inflateGeometry — mesh stays connected (welded + indexed):');
{
  const box = new THREE.BoxGeometry(2, 2, 2);
  const out = inflateGeometry(box, 0.1);
  check('result is indexed', out.getIndex() !== null);
  // A welded cube has 8 unique vertices (not 24). Offset preserves topology.
  const pos = out.getAttribute('position');
  check('vertex count = 8 (welded cube)', pos.count === 8, `count=${pos.count}`);
  check('triangle count = 12', (out.getIndex() ? out.getIndex().count : pos.count) / 3 === 12);
  out.dispose();
}

console.log('inflateGeometry — sphere inflates to a larger sphere:');
{
  // SphereGeometry(1) has vol ~4.189. Inflate by 0.1 -> radius ~1.1, vol ~5.575.
  const sphere = new THREE.SphereGeometry(1, 32, 24);
  const out = inflateGeometry(sphere, 0.1);
  const vol = volume(out);
  const ideal = (4 / 3) * Math.PI * Math.pow(1.1, 3); // 5.575
  check('sphere volume grew toward ideal', vol > 4.189 && Math.abs(vol - ideal) / ideal < 0.05,
    `vol=${vol.toFixed(3)} ideal=${ideal.toFixed(3)}`);
  out.dispose();
}

console.log('inflateGeometry — rejects zero / non-finite distance:');
{
  const box = new THREE.BoxGeometry(2, 2, 2);
  let threwZero = false, threwNaN = false;
  try { inflateGeometry(box, 0); } catch { threwZero = true; }
  try { inflateGeometry(box, NaN); } catch { threwNaN = true; }
  check('zero distance throws', threwZero);
  check('NaN distance throws', threwNaN);
  box.dispose();
}

console.log(failures === 0 ? '\nALL INFLATE PACKING TESTS PASSED' : `\n${failures} INFLATE TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);