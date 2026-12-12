// Unit tests for the two new features: Intelligent Cut (Print Prep) and
// Intelligent Paint. Runs headless in Node — three.js math/geometry and the
// three-bvh-csg kernel need no WebGL/DOM.
import * as THREE from 'three';

import { planBedFitCuts, performPlanarCut, performSequentialCut } from '../src/lib/build/intelligent-cut.js';
import { PAINT_MODES, paintFace, clearPaint, hasPaint } from '../src/lib/build/paint.js';

let passed = 0;
let failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error(`  [FAIL] ${msg}`); }
}
function section(name) { console.log(`\n== ${name} ==`); }

// Count NaN components across a geometry's position attribute.
function countNaN(geo) {
  const pos = geo.getAttribute('position');
  if (!pos) return -1;
  let nan = 0;
  for (let i = 0; i < pos.array.length; i++) if (!Number.isFinite(pos.array[i])) nan++;
  return nan;
}

// Build a box mesh of the given size, centered at the given position.
function boxMesh(w = 1, h = 1, d = 1, x = 0, y = 0, z = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  mesh.position.set(x, y, z);
  mesh.updateMatrixWorld(true);
  return mesh;
}

// Count vertices whose color attribute is NOT pure white (i.e. painted).
function countPainted(geo) {
  const col = geo.getAttribute('color');
  if (!col) return -1;
  let n = 0;
  for (let i = 0; i < col.count; i++) {
    if (!(col.getX(i) === 1 && col.getY(i) === 1 && col.getZ(i) === 1)) n++;
  }
  return n;
}

// ---------------------------------------------------------------------------
section('Intelligent Cut — planBedFitCuts');
// ---------------------------------------------------------------------------
{
  // Unit box (10mm cube at mmPerUnit=10) on a 220x220x250 bed: fits easily.
  const box = boxMesh(1, 1, 1);
  const plan = planBedFitCuts(box, { bedW: 220, bedD: 220, bedH: 250, mmPerUnit: 10, axis: 'auto' });
  ok(plan.fits === true, 'small box fits the bed');
  ok(plan.planes.length === 0, 'no cut planes when it fits');
  ok(plan.slices === 0, 'zero slices when it fits');
}
{
  // Tall box (1 x 3 x 1 = 10 x 30 x 10 mm) on a bed 220 x 220 x 20 mm:
  // only Y overflows (extent 3 units vs limit 20/10 = 2 units). ratio 1.5 -> 2 slabs.
  const box = boxMesh(1, 3, 1);
  const plan = planBedFitCuts(box, { bedW: 220, bedD: 220, bedH: 20, mmPerUnit: 10, axis: 'auto' });
  ok(plan.fits === false, 'tall box does not fit');
  ok(plan.axis === 'y', 'worst overflow axis is Y');
  ok(plan.slices === 2, 'Y sliced into 2 slabs');
  ok(plan.planes.length === 1, 'one cut plane for 2 slabs');
  ok(plan.remainingOverflow.length === 0, 'no remaining overflow');
  // The single plane should sit at the box's mid-height (y=0) with +Y normal.
  const p = plan.planes[0];
  ok(Math.abs(p.point.y) < 1e-6, 'cut plane at mid-height');
  ok(Math.abs(p.normal.y - 1) < 1e-6 && Math.abs(p.normal.x) < 1e-6 && Math.abs(p.normal.z) < 1e-6, 'plane normal is +Y');
}
{
  // Unit box on a tiny 5x5x5 mm bed: every axis overflows (limit 0.5, extent 1,
  // ratio 2). Worst axis picks X (first of the ties); Y and Z still overflow.
  const box = boxMesh(1, 1, 1);
  const plan = planBedFitCuts(box, { bedW: 5, bedD: 5, bedH: 5, mmPerUnit: 10, axis: 'auto' });
  ok(plan.fits === false, 'box does not fit a 5mm bed');
  ok(plan.axis === 'x', 'worst axis is X (first tie)');
  ok(plan.slices === 2, 'X sliced into 2 slabs');
  ok(plan.remainingOverflow.length === 2 && plan.remainingOverflow.includes('y') && plan.remainingOverflow.includes('z'),
    'Y and Z reported as remaining overflow');
}
{
  // Explicit axis that already fits: reports fits with a note.
  const box = boxMesh(1, 3, 1);
  const plan = planBedFitCuts(box, { bedW: 220, bedD: 220, bedH: 200, mmPerUnit: 10, axis: 'x' });
  ok(plan.fits === true, 'explicit X axis already fits');
  ok(plan.axis === 'x', 'chosen axis reported');
  ok(typeof plan.note === 'string', 'a note explains the chosen axis fits');
}

// ---------------------------------------------------------------------------
section('Intelligent Cut — performPlanarCut / performSequentialCut');
// ---------------------------------------------------------------------------
{
  // Planar cut of a unit box at y=0 -> two halves, each watertight-ish (no NaN).
  const box = boxMesh(1, 1, 1);
  const { parts } = performPlanarCut(box, { point: new THREE.Vector3(0, 0, 0), normal: new THREE.Vector3(0, 1, 0) }, { type: 'none' });
  ok(parts.length === 2, 'planar cut yields 2 parts');
  ok(parts.every((p) => countNaN(p.geometry) === 0), 'planar cut parts are NaN-free');
  // Each half should span ~0.5 in Y.
  const ys = parts.map((p) => { p.geometry.computeBoundingBox(); return p.geometry.boundingBox.max.y - p.geometry.boundingBox.min.y; });
  ok(ys.every((h) => Math.abs(h - 0.5) < 0.05), `each half is ~0.5 tall (got ${ys.map((v) => v.toFixed(3)).join(', ')})`);
}
{
  // Sequential cut with one plane -> 2 slabs.
  const box = boxMesh(1, 1, 1);
  const planes = [{ point: new THREE.Vector3(0, 0, 0), normal: new THREE.Vector3(0, 1, 0) }];
  const { parts, interfaces } = performSequentialCut(box, planes, { connector: { type: 'none' } });
  ok(parts.length === 2, 'sequential cut with 1 plane yields 2 slabs');
  ok(interfaces === 0, 'no connector interfaces when connector is none');
  ok(parts.every((p) => countNaN(p.geometry) === 0), 'sequential cut slabs are NaN-free');
}
{
  // Sequential cut with two planes (thirds) -> 3 slabs.
  const box = boxMesh(1, 3, 1);
  const planes = [
    { point: new THREE.Vector3(0, -0.5, 0), normal: new THREE.Vector3(0, 1, 0) },
    { point: new THREE.Vector3(0, 0.5, 0), normal: new THREE.Vector3(0, 1, 0) },
  ];
  const { parts } = performSequentialCut(box, planes, { connector: { type: 'none' } });
  ok(parts.length === 3, 'sequential cut with 2 planes yields 3 slabs');
  ok(parts.every((p) => countNaN(p.geometry) === 0), '3-slab cut is NaN-free');
  // Slabs ordered -normal -> +normal: bottom slab lowest, top slab highest.
  const mins = parts.map((p) => { p.geometry.computeBoundingBox(); return p.geometry.boundingBox.min.y; });
  ok(mins[0] < mins[1] && mins[1] < mins[2], `slabs ordered bottom-to-top (mins ${mins.map((v) => v.toFixed(2)).join(', ')})`);
}

// ---------------------------------------------------------------------------
section('Intelligent Paint — modes on a unit box');
// ---------------------------------------------------------------------------
{
  // A box is a single connected component of 12 triangles (2 per face).
  // 'part' fills the whole component.
  const mesh = boxMesh(1, 1, 1);
  ok(hasPaint(mesh) === false, 'fresh mesh has no paint');
  const n = paintFace(mesh, 0, PAINT_MODES.PART, '#4f8dff', {});
  ok(n === 12, `part mode fills all 12 triangles (got ${n})`);
  ok(hasPaint(mesh) === true, 'mesh has paint after part fill');
  ok(countPainted(mesh.geometry) === 36, 'all 36 vertices painted (de-indexed box)');
}
{
  // 'smooth' is crease-bounded: on a box it fills only the clicked face (2 tris),
  // because neighbouring faces differ by 90deg > the 30deg threshold.
  const mesh = boxMesh(1, 1, 1);
  const n = paintFace(mesh, 0, PAINT_MODES.SMOOTH, '#ff0000', { angleThreshold: 30 });
  ok(n === 2, `smooth mode fills one face (2 tris) (got ${n})`);
  ok(countPainted(mesh.geometry) === 6, 'only the clicked face (6 vertices) painted');
}
{
  // 'smart' = smooth patch + bridging + part snap. On a box the patch is 2/12 =
  // 16.7% of the component (< 60% snap threshold), so no snap: still 2 tris.
  const mesh = boxMesh(1, 1, 1);
  const n = paintFace(mesh, 0, PAINT_MODES.SMART, '#00ff00', { angleThreshold: 30, snap: true, snapThreshold: 0.6 });
  ok(n === 2, `smart mode fills one face without snapping (got ${n})`);
}
{
  // 'smart' with a low snap threshold snaps to the whole component.
  const mesh = boxMesh(1, 1, 1);
  const n = paintFace(mesh, 0, PAINT_MODES.SMART, '#00ff00', { angleThreshold: 30, snap: true, snapThreshold: 0.1 });
  ok(n === 12, `smart mode snaps to whole part at low threshold (got ${n})`);
}
{
  // 'brush' with a huge radius paints every face.
  const mesh = boxMesh(1, 1, 1);
  const hitPoint = new THREE.Vector3(0, 0, 0.5); // on the +Z face (world = local here)
  const n = paintFace(mesh, 0, PAINT_MODES.BRUSH, '#ffaa00', { radiusPct: 200, hitPoint });
  ok(n === 12, `brush (huge radius) paints all 12 tris (got ${n})`);
}
{
  // 'eraser' resets painted faces back to white.
  const mesh = boxMesh(1, 1, 1);
  paintFace(mesh, 0, PAINT_MODES.PART, '#4f8dff', {});
  ok(countPainted(mesh.geometry) === 36, 'all painted before erase');
  paintFace(mesh, 0, PAINT_MODES.ERASER, '#000000', { radiusPct: 200, hitPoint: new THREE.Vector3(0, 0, 0.5) });
  ok(countPainted(mesh.geometry) === 0, 'eraser resets all faces to white');
}
{
  // clearPaint removes the color attribute entirely (material falls back).
  const mesh = boxMesh(1, 1, 1);
  paintFace(mesh, 0, PAINT_MODES.PART, '#4f8dff', {});
  ok(hasPaint(mesh) === true, 'has paint before clear');
  const cleared = clearPaint(mesh);
  ok(cleared === 12, `clearPaint reports 12 faces (got ${cleared})`);
  ok(hasPaint(mesh) === false, 'no paint attribute after clear');
  ok(mesh.geometry.getAttribute('color') === undefined, 'color attribute removed');
}
{
  // Painted geometry must remain NaN-free and keep its triangle count.
  const mesh = boxMesh(1, 1, 1);
  paintFace(mesh, 0, PAINT_MODES.SMART, '#123456', { angleThreshold: 30 });
  ok(countNaN(mesh.geometry) === 0, 'painted geometry is NaN-free');
  const pos = mesh.geometry.getAttribute('position');
  ok(pos.count === 36, `de-indexed box has 36 vertices (got ${pos.count})`);
}

// ---------------------------------------------------------------------------
console.log(`\n${'='.repeat(50)}`);
console.log(`intelligent tests: ${passed}/${passed + failed} passed`);
if (failed > 0) { console.error('INTELLIGENT TESTS FAILED'); process.exit(1); }
console.log('INTELLIGENT TESTS OK');