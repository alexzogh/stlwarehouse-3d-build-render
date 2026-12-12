// Node test for the pure nesting/packing logic (no browser, no scene).
// Verifies: no overlaps, parts fit, orientation choice, auto-fit, overflow,
// and that sort variants produce valid (non-overlapping) layouts.
import { packShelves, chooseOrientation, autoFitPlate, SORT_VARIANTS } from '../src/lib/build/nesting.js';

let failures = 0;
const check = (name, cond, extra = '') => {
  if (!cond) { failures++; console.log(`  FAIL: ${name} ${extra}`); }
  else console.log(`  ok:   ${name}`);
};

// Overlap test: two axis-aligned rects [x, x+w] × [z, z+d] have a positive-area
// intersection iff they overlap on BOTH axes. The tolerance lets parts that
// merely share an edge (touching, not overlapping) pass.
function overlaps(a, b, tol = 1e-6) {
  const ax1 = a.x, ax2 = a.x + a.w, az1 = a.z, az2 = a.z + a.d;
  const bx1 = b.x, bx2 = b.x + b.w, bz1 = b.z, bz2 = b.z + b.d;
  return ax1 < bx2 - tol && bx1 < ax2 - tol && az1 < bz2 - tol && bz1 < az2 - tol;
}
function anyOverlap(placements) {
  for (let i = 0; i < placements.length; i++)
    for (let j = i + 1; j < placements.length; j++)
      if (overlaps(placements[i], placements[j])) return [i, j];
  return null;
}

console.log('chooseOrientation:');
check('no-rotate keeps w/d', JSON.stringify(chooseOrientation(3, 1, false)) === '{"w":3,"d":1,"rotated":false}');
check('rotate when d>w swaps', JSON.stringify(chooseOrientation(1, 3, true)) === '{"w":3,"d":1,"rotated":true}');
check('keep when w>=d', JSON.stringify(chooseOrientation(3, 1, true)) === '{"w":3,"d":1,"rotated":false}');

console.log('packShelves — 4 equal parts on a 6x6 plate:');
{
  const fps = [{ w: 2, d: 2 }, { w: 2, d: 2 }, { w: 2, d: 2 }, { w: 2, d: 2 }];
  const { placements, overflow } = packShelves(fps, { width: 6, depth: 6, border: 0.5 }, 0.5, 'area-desc');
  check('no overflow', overflow === 0, `overflow=${overflow}`);
  check('no overlap', !anyOverlap(placements), JSON.stringify(anyOverlap(placements)));
  check('all inside plate', placements.every((p) => p.x >= -3 - 1e-6 && p.x + p.w <= 3 + 1e-6 && p.z >= -3 - 1e-6 && p.z + p.d <= 3 + 1e-6));
  console.log('   placements:', JSON.stringify(placements.map((p) => ({ x: +p.x.toFixed(2), z: +p.z.toFixed(2) }))));
}

console.log('packShelves — mixed sizes, clearance respected:');
{
  const fps = [{ w: 3, d: 1 }, { w: 1, d: 3 }, { w: 2, d: 2 }, { w: 0.5, d: 0.5 }, { w: 1.5, d: 1.5 }];
  const { placements, overflow } = packShelves(fps, { width: 8, depth: 8, border: 0.5 }, 0.4, 'area-desc');
  check('no overflow', overflow === 0, `overflow=${overflow}`);
  check('no overlap', !anyOverlap(placements), JSON.stringify(anyOverlap(placements)));
  // Clearance: shelf packing guarantees every pair of parts is at least
  // `clearance` apart. Distance between two AABBs = sqrt(gapX^2 + gapZ^2)
  // where each gap is 0 when they overlap on that axis.
  const CLEAR = 0.4, TOL = 1e-6;
  let minDist = Infinity;
  for (let i = 0; i < placements.length; i++)
    for (let j = i + 1; j < placements.length; j++) {
      const a = placements[i], b = placements[j];
      const gapX = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
      const gapZ = Math.max(0, Math.max(a.z, b.z) - Math.min(a.z + a.d, b.z + b.d));
      minDist = Math.min(minDist, Math.hypot(gapX, gapZ));
    }
  check('clearance respected (min pair distance >= clearance)', minDist >= CLEAR - TOL, `minDist=${minDist.toFixed(4)} < ${CLEAR}`);
}

console.log('packShelves — overflow detection (part bigger than plate):');
{
  const fps = [{ w: 10, d: 10 }, { w: 1, d: 1 }];
  const { overflow } = packShelves(fps, { width: 4, depth: 4, border: 0 }, 0, 'area-desc');
  check('overflow >= 1', overflow >= 1, `overflow=${overflow}`);
}

console.log('autoFitPlate — sizes a plate that fits everything:');
{
  const fps = [{ w: 2, d: 2 }, { w: 1.5, d: 1.5 }, { w: 1, d: 3 }, { w: 2.5, d: 1 }];
  const plate = autoFitPlate(fps, 0.3, 0.5);
  const { overflow } = packShelves(fps, plate, 0.3, 'area-desc');
  check('auto-fit plate has no overflow', overflow === 0, `overflow=${overflow} plate=${JSON.stringify(plate)}`);
  check('plate is positive', plate.width > 0 && plate.depth > 0);
  console.log('   plate:', JSON.stringify({ w: +plate.width.toFixed(2), d: +plate.depth.toFixed(2) }));
}

console.log('sort variants — all produce valid non-overlapping layouts:');
{
  const fps = [{ w: 3, d: 2 }, { w: 1, d: 4 }, { w: 2.5, d: 2.5 }, { w: 1.2, d: 1.2 }, { w: 2, d: 1 }];
  for (const v of SORT_VARIANTS) {
    const { placements, overflow } = packShelves(fps, { width: 7, depth: 7, border: 0.4 }, 0.3, v);
    const ov = anyOverlap(placements);
    check(`variant "${v}" no overlap`, !ov, ov ? JSON.stringify(ov) : '');
  }
}

console.log('degenerate — single part, zero clearance, zero border:');
{
  const { placements, overflow } = packShelves([{ w: 1, d: 1 }], { width: 2, depth: 2, border: 0 }, 0, 'area-desc');
  check('single part fits', overflow === 0 && placements.length === 1);
  check('centred-ish', Math.abs((placements[0].x + 0.5)) < 1.01 && Math.abs((placements[0].z + 0.5)) < 1.01);
}

console.log(failures === 0 ? '\nALL PACKING TESTS PASSED' : `\n${failures} PACKING TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);