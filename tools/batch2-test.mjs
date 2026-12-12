// Unit tests for the feature-batch-2 pure-logic modules (the "next 20 features").
// Runs headless in Node (three.js math/geometry needs no WebGL). Each module is
// exercised for correctness: NaN-freedom, expected geometry/transform results,
// and watertightness where the feature promises it.
import * as THREE from 'three';

import { alignObjects, distributeObjects, centerObjects } from '../src/lib/build/align.js';
import { mirrorObject, makeMirroredCopy } from '../src/lib/build/mirror.js';
import { linearArray, radialArray, stackArray } from '../src/lib/build/array.js';
import { computeExplodeOffsets, applyExplode, restoreExplode } from '../src/lib/build/explode.js';
import { generateHeightmap, heightmapToSolid, HEIGHTMAP_TYPES } from '../src/lib/build/heightmap.js';
import { FIT_CLASSES, computeFit, fitStack } from '../src/lib/build/fits.js';
import { objectToOBJ, objectToPLY, exportedTriangleCount } from '../src/lib/build/exporters.js';
import { buildRaft, buildBrim, disposeRaftOrBrim } from '../src/lib/build/raft.js';
import { voxelRemesh } from '../src/lib/build/voxel-remesh.js';
import { autoRepairGeometry } from '../src/lib/build/repair-pipeline.js';
import { suggestOrientation } from '../src/lib/build/auto-orient.js';
import { buildOverhangColoredGeometry, makeOverhangMaterial } from '../src/lib/build/overhang-overlay.js';
import { cappedSectionGeometry, cappedSectionMesh } from '../src/lib/build/section-cap.js';

let passed = 0;
let failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error(`  [FAIL] ${msg}`); }
}
function section(name) { console.log(`\n== ${name} ==`); }

// Count NaN components in a position attribute.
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

// Edge analysis of a triangle soup (indexed or non-indexed). Quantizes vertex
// positions so shared corners collapse to one key regardless of duplication.
// Returns { tris, boundary, manifold, nonManifold }:
//   boundary   = edges used by exactly 1 triangle  -> holes (NOT watertight)
//   manifold   = edges used by exactly 2 triangles -> healthy
//   nonManifold= edges used by 3+ triangles        -> pinch points (voxel surfaces
//              can have these at diagonal contacts; still watertight = no holes)
function closedness(geo) {
  const pos = geo.getAttribute('position');
  if (!pos) return { tris: 0, boundary: -1, manifold: -1, nonManifold: -1 };
  const index = geo.getIndex();
  const q = (v) => Math.round(v * 1e4);
  const vkey = (i) => `${q(pos.getX(i))},${q(pos.getY(i))},${q(pos.getZ(i))}`;
  const ekey = (a, b) => {
    const ka = vkey(a), kb = vkey(b);
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  };
  const counts = new Map();
  let tris = 0;
  if (index) {
    const arr = index.array;
    for (let t = 0; t < arr.length; t += 3) {
      tris++;
      const a = arr[t], b = arr[t + 1], c = arr[t + 2];
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const k = ekey(u, v);
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    }
  } else {
    // Non-indexed: consecutive vertex triples are triangles; keys are positions.
    for (let t = 0; t + 2 < pos.count; t += 3) {
      tris++;
      const a = t, b = t + 1, c = t + 2;
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const k = ekey(u, v);
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    }
  }
  let boundary = 0, manifold = 0, nonManifold = 0;
  for (const n of counts.values()) {
    if (n === 1) boundary++;
    else if (n === 2) manifold++;
    else nonManifold++;
  }
  return { tris, boundary, manifold, nonManifold };
}

// ---------------------------------------------------------------------------
section('fits (pure math)');
{
  ok(Array.isArray(FIT_CLASSES) && FIT_CLASSES.length === 4, 'FIT_CLASSES has 4 classes');
  ok(FIT_CLASSES.every((c) => c.id && c.label), 'every fit class has id+label');

  const sliding = computeFit({ nominalMm: 10, fitClass: 'sliding' });
  ok(sliding.holeMm > sliding.pinMm, 'sliding fit: hole > pin (clearance)');
  ok(sliding.clearanceMm > 0, 'sliding fit: positive clearance');

  const press = computeFit({ nominalMm: 10, fitClass: 'press' });
  ok(press.clearanceMm <= 0, 'press fit: non-positive clearance (interference)');

  const snapped = computeFit({ nominalMm: 20, fitClass: 'snap', holeAdjustMm: 0.1 });
  ok(Math.abs(snapped.holeMm - (computeFit({ nominalMm: 20, fitClass: 'snap' }).holeMm + 0.1)) < 1e-6,
    'holeAdjust shifts the hole diameter');

  let threw = false;
  try { computeFit({ nominalMm: 0, fitClass: 'sliding' }); } catch { threw = true; }
  ok(threw, 'computeFit rejects non-positive nominal');

  const stack = fitStack([
    { nominalMm: 10, fitClass: 'sliding' },
    { nominalMm: 10, fitClass: 'press' },
  ]);
  ok(stack.count === 2, 'fitStack counts parts');
  ok(stack.worstClearance <= stack.bestClearance, 'fitStack worst <= best');
}

// ---------------------------------------------------------------------------
section('heightmap');
{
  ok(HEIGHTMAP_TYPES.length === 6, 'HEIGHTMAP_TYPES has 6 types');
  ok(HEIGHTMAP_TYPES.every((t) => t.id && t.label), 'every heightmap type has id+label');

  const hm = generateHeightmap({ type: 'fbm', res: 32, seed: 7, octaves: 4 });
  ok(hm.res === 32, 'heightmap res honored');
  ok(hm.data.length === 32 * 32, 'heightmap data length = res^2');
  ok(countNaN({ getAttribute: () => ({ array: hm.data, count: hm.data.length }) }) === 0,
    'heightmap data has no NaN');
  let inRange = true;
  for (const v of hm.data) if (v < hm.min - 1e-9 || v > hm.max + 1e-9) inRange = false;
  ok(inRange, 'heightmap values within [min,max]');

  // Determinism: same seed => identical data.
  const hm2 = generateHeightmap({ type: 'fbm', res: 32, seed: 7, octaves: 4 });
  let same = true;
  for (let i = 0; i < hm.data.length; i++) if (hm.data[i] !== hm2.data[i]) { same = false; break; }
  ok(same, 'heightmap is deterministic for a fixed seed');

  // Different seed => different data (probabilistically certain at this size).
  const hm3 = generateHeightmap({ type: 'fbm', res: 32, seed: 8, octaves: 4 });
  let diff = false;
  for (let i = 0; i < hm.data.length; i++) if (hm.data[i] !== hm3.data[i]) { diff = true; break; }
  ok(diff, 'heightmap changes with the seed');

  const solid = heightmapToSolid(hm, { size: 2, height: 0.5, baseThickness: 0.1 });
  ok(countNaN(solid) === 0, 'heightmap solid has no NaN');
  const pos = solid.getAttribute('position');
  ok(pos.count > 100, 'heightmap solid has geometry');
  solid.computeBoundingBox();
  const bb = solid.boundingBox;
  ok(Math.abs((bb.max.x - bb.min.x) - 2) < 0.2, 'solid width ~ size');
  // Top peaks at baseThickness + height (data is normalized 0..1).
  ok(bb.max.y <= 0.1 + 0.5 + 1e-6, `solid height <= base+height (max.y=${bb.max.y.toFixed(3)})`);
  ok(Math.abs(bb.min.y - 0) < 1e-6, 'solid base at y=0');
  const cl = closedness(solid);
  ok(cl.boundary === 0, `heightmap solid is watertight (boundary edges=${cl.boundary})`);
}

// ---------------------------------------------------------------------------
section('align & distribute');
{
  const a = boxMesh(1, 1, 1, 3, 0, 0);
  const b = boxMesh(1, 1, 1, 0, 2, 0);
  const c = boxMesh(1, 1, 1, 6, 4, 0);
  const objs = [a, b, c];

  // Align min X to the selection: all min.x should match the union's min X.
  const unionMinXBefore = Math.min(...objs.map((o) => new THREE.Box3().setFromObject(o).min.x));
  alignObjects(objs, 'x', 'min', 'selection');
  let minXs = objs.map((o) => new THREE.Box3().setFromObject(o).min.x);
  ok(Math.max(...minXs) - Math.min(...minXs) < 1e-6, 'align min X: all min.x equal');
  ok(Math.abs(minXs[0] - unionMinXBefore) < 1e-6, 'align min X: matches the union min');

  // Align center Y to the selection.
  alignObjects(objs, 'y', 'center', 'selection');
  let cy = objs.map((o) => { const bb = new THREE.Box3().setFromObject(o); return (bb.min.y + bb.max.y) / 2; });
  ok(Math.max(...cy) - Math.min(...cy) < 1e-6, 'align center Y: all centers equal');

  // Distribute X: equal gaps between consecutive boxes.
  const d1 = boxMesh(1, 1, 1, 0, 0, 0);
  const d2 = boxMesh(1, 1, 1, 5, 0, 0);
  const d3 = boxMesh(1, 1, 1, 2, 0, 0);
  distributeObjects([d1, d2, d3], 'x');
  const sorted = [d1, d2, d3].map((o) => new THREE.Box3().setFromObject(o)).sort((p, q) => p.min.x - q.min.x);
  const gap1 = sorted[1].min.x - sorted[0].max.x;
  const gap2 = sorted[2].min.x - sorted[1].max.x;
  ok(Math.abs(gap1 - gap2) < 1e-6, 'distribute X: equal gaps');

  // Center on origin.
  const e1 = boxMesh(1, 1, 1, 4, 0, 4);
  const e2 = boxMesh(1, 1, 1, 6, 0, 6);
  centerObjects([e1, e2], ['x', 'z']);
  const union = new THREE.Box3().setFromObject(e1).union(new THREE.Box3().setFromObject(e2));
  const ctr = union.getCenter(new THREE.Vector3());
  ok(Math.abs(ctr.x) < 1e-6 && Math.abs(ctr.z) < 1e-6, 'centerObjects: combined center at origin');
}

// ---------------------------------------------------------------------------
section('mirror');
{
  // An off-center box: mirroring across its own center should flip its offset.
  const obj = boxMesh(1, 1, 1, 2, 0, 0);
  const beforeTris = obj.geometry.getIndex().count / 3;
  mirrorObject(obj, 'x', { through: 'object' });
  ok(countNaN(obj.geometry) === 0, 'mirror: no NaN');
  ok(obj.geometry.getIndex().count / 3 === beforeTris, 'mirror: triangle count preserved');
  const bb = new THREE.Box3().setFromObject(obj);
  // The object was at x=2 with half-width 0.5; mirroring through its own center
  // keeps the bbox in place (center symmetric), so just confirm it still exists.
  ok(Number.isFinite(bb.min.x) && bb.max.x > bb.min.x, 'mirror: bbox finite');

  // makeMirroredCopy leaves the original untouched and returns a new object.
  const orig = boxMesh(1, 1, 1, 1, 0, 0);
  const origPosBefore = orig.position.x;
  const copy = makeMirroredCopy(orig, 'x', { through: 'world' });
  ok(copy !== orig, 'mirror copy: distinct object');
  ok(orig.position.x === origPosBefore, 'mirror copy: original position unchanged');
  ok(countNaN(copy.geometry) === 0, 'mirror copy: no NaN');
}

// ---------------------------------------------------------------------------
section('array');
{
  const obj = boxMesh(1, 1, 1, 0, 0, 0);

  const lin = linearArray(obj, { count: 4, step: { x: 1, y: 0, z: 0 } });
  ok(lin.length === 3, 'linearArray: count-1 copies');
  ok(lin.every((c) => c.name), 'linearArray: copies are named');
  const xs = lin.map((c) => c.position.x).sort((p, q) => p - q);
  ok(Math.abs(xs[1] - xs[0] - 1) < 1e-6 && Math.abs(xs[2] - xs[1] - 1) < 1e-6,
    'linearArray: even 1-unit spacing');

  const rad = radialArray(obj, { count: 6, angleDeg: 360, axis: 'y' });
  ok(rad.length === 5, 'radialArray: count-1 copies');
  // All copies should sit at the same distance from the Y axis.
  const radii = rad.map((c) => Math.hypot(c.position.x, c.position.z));
  const r0 = radii[0];
  ok(radii.every((r) => Math.abs(r - r0) < 1e-6), 'radialArray: constant ring radius');

  const st = stackArray(obj, { count: 3, gap: 0.5 });
  ok(st.length === 2, 'stackArray: count-1 copies');
  const ys = st.map((c) => c.position.y).sort((p, q) => p - q);
  ok(ys[1] > ys[0], 'stackArray: copies stacked upward');
}

// ---------------------------------------------------------------------------
section('explode');
{
  const objs = [
    boxMesh(1, 1, 1, -1, 0, 0),
    boxMesh(1, 1, 1, 1, 0, 0),
    boxMesh(1, 1, 1, 0, 0, 1),
  ];
  const originals = new Map(objs.map((o) => [o, o.position.clone()]));
  const offsets = computeExplodeOffsets(objs, 1);
  ok(offsets.size === 3, 'explode: an offset per object');
  applyExplode(objs, offsets);
  // After exploding, objects should be farther from the centroid than before.
  const centroidBefore = new THREE.Vector3();
  for (const [, p] of originals) centroidBefore.add(p);
  centroidBefore.divideScalar(3);
  let spread = true;
  for (const o of objs) {
    const dBefore = originals.get(o).distanceTo(centroidBefore);
    const dAfter = o.position.distanceTo(centroidBefore);
    if (dAfter < dBefore - 1e-6) spread = false;
  }
  ok(spread, 'explode: objects move outward from the centroid');
  restoreExplode(objs, originals);
  let restored = true;
  for (const o of objs) if (!o.position.equals(originals.get(o))) restored = false;
  ok(restored, 'explode: restoreExplode returns original positions');
}

// ---------------------------------------------------------------------------
section('exporters');
{
  const obj = boxMesh(1, 1, 1, 0, 0, 0);
  const tris = exportedTriangleCount(obj);
  ok(tris === 12, `exportedTriangleCount: box has 12 tris (got ${tris})`);

  const objText = objectToOBJ(obj, { name: 'box' });
  ok(typeof objText === 'string' && objText.includes('v '), 'OBJ: has vertex lines');
  ok(objText.includes('f '), 'OBJ: has face lines');
  ok(objText.includes('box'), 'OBJ: uses the object name');

  const ply = objectToPLY(obj, { binary: true });
  ok(ply instanceof Uint8Array, 'PLY: returns Uint8Array');
  const magic = String.fromCharCode(ply[0], ply[1], ply[2]);
  ok(magic === 'ply', 'PLY: starts with the ply magic');

  const plyAscii = objectToPLY(obj, { binary: false });
  ok(String.fromCharCode(plyAscii[0], plyAscii[1], plyAscii[2]) === 'ply', 'PLY ascii: ply magic');
}

// ---------------------------------------------------------------------------
section('raft & brim');
{
  const obj = boxMesh(2, 1, 2, 0, 0.5, 0); // sits on y=0
  const raft = buildRaft(obj, { mmPerUnit: 10, thicknessMm: 0.3, marginMm: 4 });
  ok(raft && raft.geometry, 'raft: built a mesh');
  ok(countNaN(raft.geometry) === 0, 'raft: no NaN');
  raft.geometry.computeBoundingBox();
  ok(raft.geometry.boundingBox.min.y < 0.5, 'raft: sits at/below the object base');
  // Margin 4mm at 10mm/unit = 0.4 units past the 2-unit footprint => ~2.8 wide.
  const rw = raft.geometry.boundingBox.max.x - raft.geometry.boundingBox.min.x;
  ok(rw > 2 && rw < 4, `raft: wider than the footprint (w=${rw.toFixed(2)})`);

  const brim = buildBrim(obj, { mmPerUnit: 10, widthMm: 8 });
  ok(brim, 'brim: built');
  let threwDispose = false;
  try { disposeRaftOrBrim(raft); } catch { threwDispose = true; }
  ok(!threwDispose, 'disposeRaftOrBrim: disposes without throwing');
}

// ---------------------------------------------------------------------------
section('repair-pipeline');
{
  // Build a geometry with duplicate vertices and a couple of degenerate tris.
  const src = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const pos = src.getAttribute('position');
  // Duplicate the first vertex into a new slot used by a degenerate triangle.
  const arr = Array.from(pos.array);
  arr.push(arr[0], arr[1], arr[2], arr[0], arr[1], arr[2]); // degenerate (zero area)
  const broken = new THREE.BufferGeometry();
  broken.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));

  const report = autoRepairGeometry(broken);
  ok(report.welded > 0, `auto-repair welded duplicates (welded=${report.welded})`);
  ok(countNaN(broken) === 0, 'auto-repair: no NaN after repair');
  ok(broken.getAttribute('position').count > 0, 'auto-repair: geometry survives');
}

// ---------------------------------------------------------------------------
section('voxel-remesh');
{
  const box = new THREE.BoxGeometry(1, 1, 1);
  const remeshed = voxelRemesh(box, { resolution: 16, smoothIterations: 0 });
  ok(countNaN(remeshed) === 0, 'voxel-remesh: no NaN');
  const pos = remeshed.getAttribute('position');
  ok(pos.count > 0, 'voxel-remesh: produced geometry');
  const cl = closedness(remeshed);
  // Watertight = no boundary (1-face) edges. Voxel surfaces can carry a few
  // non-manifold pinch edges at diagonal contacts; those are not holes.
  ok(cl.tris > 0 && cl.boundary === 0,
    `voxel-remesh: watertight (tris=${cl.tris}, boundary=${cl.boundary}, nonManifold=${cl.nonManifold})`);
  remeshed.computeBoundingBox();
  const size = remeshed.boundingBox.getSize(new THREE.Vector3());
  ok(Math.abs(size.x - 1) < 0.25 && Math.abs(size.y - 1) < 0.25,
    'voxel-remesh: approximates the input size');
}

// ---------------------------------------------------------------------------
section('auto-orient');
{
  // A box resting on the bed: the best orientation should keep it stable.
  const obj = boxMesh(1, 2, 1, 0, 1, 0);
  const result = suggestOrientation(obj, { overhangDeg: 45 });
  ok(result.quaternion instanceof THREE.Quaternion, 'auto-orient: returns a quaternion');
  ok(result.report && Array.isArray(result.report.candidates), 'auto-orient: report has candidates');
  ok(result.report.candidates.length > 0, 'auto-orient: at least one candidate');
  ok(result.report.best && Number.isFinite(result.report.best.score), 'auto-orient: best has a score');
  // Every candidate score should be finite.
  ok(result.report.candidates.every((c) => Number.isFinite(c.score)), 'auto-orient: finite scores');
}

// ---------------------------------------------------------------------------
section('overhang-overlay');
{
  const box = new THREE.BoxGeometry(1, 1, 1);
  const colored = buildOverhangColoredGeometry(box, { overhangDeg: 45 });
  ok(colored.getAttribute('color') !== undefined, 'heatmap: geometry has a color attribute');
  ok(countNaN(colored) === 0, 'heatmap: no NaN in positions');
  const col = colored.getAttribute('color');
  let validColors = true;
  for (let i = 0; i < col.array.length; i++) if (!Number.isFinite(col.array[i])) validColors = false;
  ok(validColors, 'heatmap: color values finite');
  const mat = makeOverhangMaterial();
  ok(mat.vertexColors === true, 'heatmap: material uses vertex colors');
}

// ---------------------------------------------------------------------------
section('capped section');
{
  const obj = boxMesh(2, 2, 2, 0, 0, 0); // spans y in [-1, 1]
  // Cut at fraction 0.75 along Y => plane at y = -1 + 0.75*2 = 0.5, keep below.
  const geo = cappedSectionGeometry(obj, { axis: 'y', fraction: 0.75, keep: 'below' });
  ok(countNaN(geo) === 0, 'section-cap: no NaN');
  geo.computeBoundingBox();
  ok(geo.boundingBox.max.y <= 0.5 + 1e-3, `section-cap: cut caps the top (max.y=${geo.boundingBox.max.y.toFixed(3)})`);
  ok(geo.boundingBox.min.y >= -1 - 1e-3, 'section-cap: bottom preserved');

  const mesh = cappedSectionMesh(obj, { axis: 'x', fraction: 0.5, keep: 'below' });
  ok(mesh && mesh.geometry, 'section-cap: cappedSectionMesh returns a mesh');
  ok(countNaN(mesh.geometry) === 0, 'section-cap: mesh geometry has no NaN');
}

// ---------------------------------------------------------------------------
console.log(`\n${'='.repeat(50)}`);
console.log(`batch2-test: ${passed} passed, ${failed} failed`);
if (failed > 0) { console.error('BATCH2 TESTS FAILED'); process.exit(1); }
console.log('BATCH2 OK');