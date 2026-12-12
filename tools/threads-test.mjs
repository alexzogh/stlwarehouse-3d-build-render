// Sanity test for threads.js: builds bolt + nut geometry, checks for NaN,
// reasonable vertex counts and bounding boxes.
import { boltThreadGeometry, nutThreadGeometry, threadFitInfo, threadBasicDims, METRIC_COARSE } from '../src/lib/build/threads.js';

function check(name, geo, expect) {
  const pos = geo.getAttribute('position');
  if (!pos) throw new Error(`${name}: no position attribute`);
  let nan = 0;
  for (let i = 0; i < pos.array.length; i++) if (!Number.isFinite(pos.array[i])) nan++;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const size = [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z];
  console.log(
    `${name}: verts=${pos.count} tris=${(geo.getIndex()?.count ?? 0) / 3} nan=${nan} ` +
    `size=(${size.map((s) => s.toFixed(3)).join(', ')})`
  );
  if (nan > 0) throw new Error(`${name}: ${nan} NaN components`);
  if (pos.count < expect.minVerts) throw new Error(`${name}: too few verts`);
  return { size, bb };
}

// M8 bolt: 8mm dia, 1.25 pitch, 20mm long, scale 0.1 units/mm → 2 units long.
const bolt = boltThreadGeometry({ dMm: 8, pitchMm: 1.25, lengthMm: 20, scale: 0.1 });
const r1 = check('M8 bolt', bolt, { minVerts: 500 });
// Length along Y should be ~20mm*0.1 = 2 units (plus tooth height).
if (Math.abs(r1.size[1] - 2.0) > 0.3) throw new Error(`M8 bolt length off: ${r1.size[1]}`);
// Diameter ~8mm*0.1 = 0.8 units.
if (Math.abs(r1.size[0] - 0.8) > 0.15) throw new Error(`M8 bolt diameter off: ${r1.size[0]}`);

// M8 nut: 8mm, wall 3mm → outer ~14mm = 1.4 units.
const nut = nutThreadGeometry({ dMm: 8, pitchMm: 1.25, lengthMm: 10, wallMm: 3, scale: 0.1 });
const r2 = check('M8 nut', nut, { minVerts: 500 });
if (Math.abs(r2.size[0] - 1.4) > 0.2) throw new Error(`M8 nut outer dia off: ${r2.size[0]}`);

// Fit info sanity.
const info = threadFitInfo(8, 1.25, 'normal');
console.log('M8 fit (normal):', JSON.stringify({
  pitch: info.basic.pitch.toFixed(4),
  minorExt: info.basic.minorExt.toFixed(4),
  minorInt: info.internal.minor.toFixed(4),
  pitchClearance: info.pitchClearance.toFixed(4),
}));
if (Math.abs(info.basic.pitch - (8 - 0.6495 * 1.25)) > 1e-9) throw new Error('pitch dia wrong');
if (info.pitchClearance !== 0) throw new Error('normal fit should have zero pitch clearance');

const tight = threadFitInfo(8, 1.25, 'tight');
if (tight.pitchClearance >= 0) throw new Error('tight fit should be negative clearance');

// All coarse sizes build without throwing.
for (const { d, p } of METRIC_COARSE) {
  const g = boltThreadGeometry({ dMm: d, pitchMm: p, lengthMm: d * 2, scale: 0.1 });
  const pos = g.getAttribute('position');
  if (!pos || pos.count === 0) throw new Error(`M${d}x${p} produced no geometry`);
  g.dispose();
  console.log(`M${d}x${p}: ok (${pos.count} verts)`);
}

console.log('THREADS OK');