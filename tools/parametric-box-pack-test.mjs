// Node test for the parametric box + lid generator (pure geometry, no browser).
// Verifies: the box is a watertight open-top container (uniform walls + floor),
// the lid is a plate with a raised lip, dimensions are respected, and invalid
// inputs are rejected.
import * as THREE from 'three';
import { makeBoxGeometry, makeLidGeometry, makeCapGeometry } from '../src/lib/build/parametric-box.js';

let failures = 0;
const check = (name, cond, extra = '') => {
  if (!cond) { failures++; console.log(`  FAIL: ${name} ${extra}`); }
  else console.log(`  ok:   ${name}`);
};

function bounds(geo) {
  geo.computeBoundingBox();
  return geo.boundingBox;
}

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

console.log('makeBoxGeometry — dimensions and open-top container:');
{
  const W = 3, D = 2, H = 1.5, t = 0.2;
  const geo = makeBoxGeometry(W, D, H, t);
  const bb = bounds(geo);
  check('width = W', Math.abs((bb.max.x - bb.min.x) - W) < 1e-6, `got ${bb.max.x - bb.min.x}`);
  check('depth = D', Math.abs((bb.max.z - bb.min.z) - D) < 1e-6, `got ${bb.max.z - bb.min.z}`);
  check('height = H', Math.abs((bb.max.y - bb.min.y) - H) < 1e-6, `got ${bb.max.y - bb.min.y}`);
  check('base at y=0', Math.abs(bb.min.y) < 1e-6, `got ${bb.min.y}`);

  // Solid box volume would be W*D*H = 9. The hollow container should be less
  // (walls + floor only), and the cavity should be open at the top.
  const solidVol = W * D * H;
  const hollowVol = volume(geo);
  check('hollow volume < solid', hollowVol < solidVol, `hollow=${hollowVol.toFixed(3)} solid=${solidVol}`);
  // Wall+floor volume: outer minus inner cavity. Inner cavity is (W-2t)(D-2t)(H-t)
  // but open at top, so the container volume = solid - cavity.
  const cavityVol = (W - 2 * t) * (D - 2 * t) * (H - t);
  const expectedVol = solidVol - cavityVol;
  check('volume matches wall+floor model', Math.abs(hollowVol - expectedVol) < 1e-3,
    `hollow=${hollowVol.toFixed(4)} expected=${expectedVol.toFixed(4)}`);
  geo.dispose();
}

console.log('makeBoxGeometry — rejects invalid inputs:');
{
  let threw = 0;
  try { makeBoxGeometry(0, 2, 1, 0.1); } catch { threw++; }
  try { makeBoxGeometry(2, 2, 1, 0); } catch { threw++; }
  try { makeBoxGeometry(2, 2, 1, 1.1); } catch { threw++; } // t >= H
  try { makeBoxGeometry(0.2, 2, 1, 0.15); } catch { threw++; } // t >= min(W,D)/2
  check('rejects bad dims/thickness', threw === 4, `threw=${threw}`);
}

console.log('makeLidGeometry — plate with raised lip:');
{
  const W = 3, D = 2, t = 0.2, clearance = 0.06;
  const geo = makeLidGeometry(W, D, t, clearance);
  const bb = bounds(geo);
  check('plate width = W', Math.abs((bb.max.x - bb.min.x) - W) < 1e-6, `got ${bb.max.x - bb.min.x}`);
  check('plate depth = D', Math.abs((bb.max.z - bb.min.z) - D) < 1e-6, `got ${bb.max.z - bb.min.z}`);
  // Plate thickness t, plus a lip of height ~1.5t on top -> total height > t.
  check('total height > plate thickness', bb.max.y > t, `got ${bb.max.y}`);
  check('base at y=0', Math.abs(bb.min.y) < 1e-6, `got ${bb.min.y}`);
  check('non-empty', volume(geo) > 0, `vol=${volume(geo)}`);
  geo.dispose();
}

console.log('makeLidGeometry — rejects invalid inputs:');
{
  let threw = 0;
  try { makeLidGeometry(0.2, 2, 0.1, 0); } catch { threw++; } // too small for lip
  try { makeLidGeometry(2, 2, 0.2, -1); } catch { threw++; } // negative clearance
  check('rejects bad lid inputs', threw === 2, `threw=${threw}`);
}

console.log('makeCapGeometry — cylindrical cap (closed top, open bottom):');
{
  const dia = 1.2, H = 0.8, wall = 0.12, topT = 0.12;
  const R = dia / 2, Ri = R - wall, cavityTop = H - topT;
  const geo = makeCapGeometry(dia, H, wall, topT);
  const bb = bounds(geo);
  check('diameter respected', Math.abs((bb.max.x - bb.min.x) - dia) < 1e-4, `got ${bb.max.x - bb.min.x}`);
  check('height = H', Math.abs((bb.max.y - bb.min.y) - H) < 1e-4, `got ${bb.max.y - bb.min.y}`);
  check('base at y=0', Math.abs(bb.min.y) < 1e-6, `got ${bb.min.y}`);

  // Polygonal (48-gon) prism areas, since the CSG uses 48-segment cylinders.
  const seg = 48;
  const polyArea = (r) => 0.5 * seg * r * r * Math.sin((2 * Math.PI) / seg);
  const solidVol = polyArea(R) * H;
  const expectedVol = polyArea(R) * H - polyArea(Ri) * cavityTop;
  const capVol = volume(geo);
  check('hollow volume < solid', capVol < solidVol, `cap=${capVol.toFixed(4)} solid=${solidVol.toFixed(4)}`);
  check('volume matches wall+top model', Math.abs(capVol - expectedVol) < expectedVol * 0.01,
    `cap=${capVol.toFixed(4)} expected=${expectedVol.toFixed(4)}`);
  geo.dispose();
}

console.log('makeCapGeometry — rejects invalid inputs:');
{
  let threw = 0;
  try { makeCapGeometry(0, 1, 0.1, 0.1); } catch { threw++; }
  try { makeCapGeometry(1, 1, 0, 0.1); } catch { threw++; }
  try { makeCapGeometry(1, 1, 0.6, 0.1); } catch { threw++; } // wall >= dia/2
  try { makeCapGeometry(1, 1, 0.1, 1.1); } catch { threw++; } // topT >= H
  check('rejects bad cap inputs', threw === 4, `threw=${threw}`);
}

console.log(failures === 0 ? '\nALL PARAMETRIC BOX TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);