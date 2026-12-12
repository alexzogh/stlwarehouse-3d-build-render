// Node test for the pure support-generation logic (no browser, no scene).
// Verifies: overhang face selection (downward + steep only), XZ grid
// de-duplication (one point per cell, largest area kept), pillar count with
// short-pillar filtering, and merged geometry sanity.
import { overhangPoints, supportGeometry } from '../src/lib/build/supports.js';

let failures = 0;
const check = (name, cond, extra = '') => {
  if (!cond) { failures++; console.log(`  FAIL: ${name} ${extra}`); }
  else console.log(`  ok:   ${name}`);
};

// Build a synthetic faceStats object.
function makeStats(faces) {
  const count = faces.length;
  const normals = new Float32Array(count * 3);
  const areas = new Float32Array(count);
  const centroids = new Float32Array(count * 3);
  faces.forEach((f, i) => {
    normals[i * 3] = f.nx; normals[i * 3 + 1] = f.ny; normals[i * 3 + 2] = f.nz;
    areas[i] = f.area;
    centroids[i * 3] = f.x; centroids[i * 3 + 1] = f.y; centroids[i * 3 + 2] = f.z;
  });
  return { count, normals, areas, centroids };
}

const SIN45 = Math.sin((45 * Math.PI) / 180); // 0.7071

console.log('overhangPoints — face selection:');
{
  // One steep down-face, one up-face, one shallow down-face, one steep down-face far away.
  const stats = makeStats([
    { nx: 0, ny: -1, nz: 0, x: 0, y: 2, z: 0, area: 1 },    // overhang
    { nx: 0, ny: 1, nz: 0, x: 5, y: 2, z: 5, area: 1 },     // faces up — skip
    { nx: 0, ny: -0.5, nz: 0, x: 6, y: 2, z: 6, area: 1 },  // too shallow — skip
    { nx: 0, ny: -0.9, nz: 0, x: 10, y: 3, z: 10, area: 2 },// overhang
  ]);
  const pts = overhangPoints(stats, SIN45, 1);
  check('selects only steep down-faces', pts.length === 2, `got ${pts.length}`);
  const ys = pts.map((p) => p.y).sort();
  check('picks the two overhang heights', ys[0] === 2 && ys[1] === 3, JSON.stringify(ys));
}

console.log('overhangPoints — grid de-duplication:');
{
  // Two steep down-faces in the SAME grid cell (cell=1): keep the larger area.
  const stats = makeStats([
    { nx: 0, ny: -1, nz: 0, x: 0.0, y: 2, z: 0.0, area: 1 },
    { nx: 0, ny: -1, nz: 0, x: 0.1, y: 2, z: 0.1, area: 0.5 }, // same cell, smaller
    { nx: 0, ny: -1, nz: 0, x: 0.9, y: 4, z: 0.2, area: 3 },   // same cell, largest
  ]);
  const pts = overhangPoints(stats, SIN45, 1);
  check('collapses same-cell faces to one', pts.length === 1, `got ${pts.length}`);
  check('keeps largest-area point', pts[0] && pts[0].area === 3 && pts[0].y === 4,
    JSON.stringify(pts[0]));
}
{
  // Faces in DIFFERENT cells are all kept.
  const stats = makeStats([
    { nx: 0, ny: -1, nz: 0, x: 0, y: 2, z: 0, area: 1 },
    { nx: 0, ny: -1, nz: 0, x: 5, y: 2, z: 0, area: 1 },
    { nx: 0, ny: -1, nz: 0, x: 0, y: 2, z: 5, area: 1 },
  ]);
  const pts = overhangPoints(stats, SIN45, 1);
  check('different cells all kept', pts.length === 3, `got ${pts.length}`);
}

console.log('supportGeometry — pillar count + short filtering:');
{
  const points = [
    { x: 0, y: 2, z: 0, area: 1 },   // h=2 >= minHeight -> cone
    { x: 5, y: 3, z: 5, area: 1 },   // h=3 -> cone
    { x: 9, y: 0.3, z: 9, area: 1 }, // h=0.3 < minHeight=0.5 -> skipped
  ];
  const { geometry, count } = supportGeometry(points, {
    minY: 0, baseRadius: 0.5, topRadiusRatio: 0.35, minHeight: 0.5,
  });
  check('counts only tall-enough pillars', count === 2, `got ${count}`);
  check('geometry is non-null', geometry !== null);
  if (geometry) {
    const pos = geometry.getAttribute('position');
    const idx = geometry.getIndex();
    const tris = (idx ? idx.count : pos.count) / 3;
    // 6-segment closed cylinder = 12 (side) + 6 (top) + 6 (bottom) = 24 tris each.
    check('triangle count matches 2 cones x 24', tris === 48, `got ${tris}`);
    geometry.dispose();
  }
}
{
  // All points too short -> null geometry, zero count.
  const { geometry, count } = supportGeometry(
    [{ x: 0, y: 0.1, z: 0, area: 1 }],
    { minY: 0, baseRadius: 0.5, minHeight: 0.5 },
  );
  check('all-short -> null geometry', geometry === null && count === 0, `count=${count}`);
}

console.log('supportGeometry — pillars seat on the bed (min y = minY):');
{
  const points = [{ x: 0, y: 3, z: 0, area: 1 }];
  const { geometry } = supportGeometry(points, {
    minY: 1, baseRadius: 0.5, topRadiusRatio: 0.35, minHeight: 0.5,
  });
  geometry.computeBoundingBox();
  // Base of the cone should sit at minY=1 (bed), top at y=3 (the overhang).
  check('base at bed (minY)', Math.abs(geometry.boundingBox.min.y - 1) < 1e-6,
    `min.y=${geometry.boundingBox.min.y}`);
  check('top at overhang height', Math.abs(geometry.boundingBox.max.y - 3) < 1e-6,
    `max.y=${geometry.boundingBox.max.y}`);
  geometry.dispose();
}

console.log(failures === 0 ? '\nALL SUPPORT PACKING TESTS PASSED' : `\n${failures} SUPPORT TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);