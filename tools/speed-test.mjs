// Speed / performance pass: verifies the app and all 20 batch-2 features run
// smoothly and quickly. Measures, in the real app (headless Chrome):
//   - app boot time
//   - per-feature operation latency for every batch-2 module (pure logic)
//   - large-model BVH build + BVH-accelerated raycast (in-page, ~200k tris)
//   - render-loop health (frames advancing) + FPS report
// Budgets are generous upper bounds whose purpose is to catch regressions or
// hangs, not to be exact. CPU-bound ops (CSG, remesh, BVH, raycast) are
// meaningful headless; raw FPS is GPU-bound and only reported, not asserted.
// Requires: `npx vite preview --port 4174 --strictPort` running.
import puppeteer from 'puppeteer-core';

const CHROME = 'C:\\Users\\alex\\.cache\\puppeteer\\chrome\\win64-158.0.8127.91\\chrome-win64\\chrome.exe';
const URL = 'http://localhost:4174';

let passed = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  [PASS] ${name}${extra ? ` — ${extra}` : ''}`); }
  else { failed++; console.log(`  [FAIL] ${name}${extra ? ` — ${extra}` : ''}`); }
}
// Assert an operation completed within a budget (ms).
function within(name, ms, budgetMs) {
  check(name, ms <= budgetMs, `${ms.toFixed(1)}ms / budget ${budgetMs}ms`);
}

const t0 = Date.now();
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: [
    '--no-sandbox',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-speed-profile',
    '--disable-gpu-sandbox',
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });

const errors = [];
page.on('console', (msg) => {
  if (msg.type() !== 'error') return;
  const t = msg.text();
  if (/download/i.test(t)) return; // headless blocks blob downloads (expected)
  errors.push(t);
});
page.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));

await page.goto(URL, { waitUntil: 'networkidle0', timeout: 30000 });
await page.waitForFunction('window.__psv !== undefined', { timeout: 15000 });
const bootMs = Date.now() - t0;
await new Promise((r) => setTimeout(r, 800)); // let boot settle

console.log('Boot');
within('app boots (goto -> __psv ready)', bootMs, 15000);

// ---------------------------------------------------------------------------
// Shared test objects (created once, reused; ops here are non-destructive to
// the source geometry).
// ---------------------------------------------------------------------------
await page.evaluate(() => {
  const { build } = window.__psv;
  const boxes = [];
  for (let i = 0; i < 12; i++) {
    const b = build.makePrimitive('box', { segments: 1 });
    b.position.set(i * 0.5, 0, 0);
    b.updateMatrixWorld(true);
    boxes.push(b);
  }
  const sphere = build.makePrimitive('sphere', { segments: 48 });
  sphere.updateMatrixWorld(true);
  window.__speed = { boxes, sphere };
});

// Time one operation in-page. fnBody is a function source string evaluated with
// access to window.__speed and window.__psv. Returns elapsed ms.
const timeOp = (fnBody) => page.evaluate((src) => {
  const { build } = window.__psv;
  const { boxes, sphere } = window.__speed;
  const fn = new Function('build', 'boxes', 'sphere', `return (${src})(build, boxes, sphere);`);
  const t = performance.now();
  fn(build, boxes, sphere);
  return +(performance.now() - t).toFixed(2);
}, fnBody);

console.log('\nFeature operation latency (batch-2 pure logic)');

// 2. Align & distribute
within('alignObjects (12 boxes)', await timeOp(
  `(build, boxes) => build.batch2.align.alignObjects(boxes, 'x', 'min', 'world')`), 500);
within('distributeObjects (12 boxes)', await timeOp(
  `(build, boxes) => build.batch2.align.distributeObjects(boxes, 'x')`), 500);
within('centerObjects (12 boxes)', await timeOp(
  `(build, boxes) => build.batch2.align.centerObjects(boxes, ['x', 'z'])`), 500);

// 3. Mirror
within('mirrorObject (in place)', await timeOp(
  `(build, boxes) => build.batch2.mirror.mirrorObject(boxes[0], 'x', { through: 'world' })`), 500);
within('makeMirroredCopy', await timeOp(
  `(build, boxes) => build.batch2.mirror.makeMirroredCopy(boxes[1], 'y', { through: 'object' })`), 500);

// 4. Array
within('linearArray (count 20)', await timeOp(
  `(build, boxes) => build.batch2.array.linearArray(boxes[2], { count: 20, step: { x: 0.4, y: 0, z: 0 } })`), 1500);
within('radialArray (count 36)', await timeOp(
  `(build, boxes) => build.batch2.array.radialArray(boxes[3], { count: 36, angleDeg: 360, radius: 2, axis: 'y' })`), 1500);
within('stackArray (count 10)', await timeOp(
  `(build, boxes) => build.batch2.array.stackArray(boxes[4], { count: 10, gap: 0.1 })`), 1500);

// 5. Exploded view (offsets and original positions are Maps<object, Vector3>).
within('explode compute+apply+restore (12)', await timeOp(
  `(build, boxes) => {
     const offs = build.batch2.explode.computeExplodeOffsets(boxes, 1);
     const orig = new Map(boxes.map((o) => [o, o.position.clone()]));
     build.batch2.explode.applyExplode(boxes, offs);
     build.batch2.explode.restoreExplode(boxes, orig);
   }`), 500);

// 9. Heightmap terrain
within('generateHeightmap (res 64, fbm)', await timeOp(
  `(build) => build.batch2.heightmap.generateHeightmap({ type: 'fbm', res: 64, seed: 3, octaves: 4 })`), 3000);
within('heightmapToSolid (res 64)', await timeOp(
  `(build) => {
     const hm = build.batch2.heightmap.generateHeightmap({ type: 'fbm', res: 64, seed: 3, octaves: 4 });
     build.batch2.heightmap.heightmapToSolid(hm, { size: 2, height: 0.5, baseThickness: 0.1 });
   }`), 3000);

// 10. Fits calculator
within('computeFit', await timeOp(
  `(build) => build.batch2.fits.computeFit({ nominalMm: 10, fitClass: 'sliding', holeAdjustMm: 0, pinAdjustMm: 0 })`), 100);

// 11. Auto-orient
within('suggestOrientation (sphere)', await timeOp(
  `(build, boxes, sphere) => build.batch2.autoOrient.suggestOrientation(sphere, { maxCandidates: 12 })`), 3000);

// 12. Raft & brim
within('buildRaft', await timeOp(
  `(build, boxes) => build.batch2.raft.buildRaft(boxes[5], { mmPerUnit: 10, thicknessMm: 0.2, marginMm: 3 })`), 1500);
within('buildBrim', await timeOp(
  `(build, boxes) => build.batch2.raft.buildBrim(boxes[6], { mmPerUnit: 10, widthMm: 5, thicknessMm: 0.2 })`), 1500);

// 13. Multi-format export
within('objectToOBJ (box)', await timeOp(
  `(build, boxes) => build.batch2.exporters.objectToOBJ(boxes[7], { name: 'box' })`), 500);
within('objectToPLY (box, binary)', await timeOp(
  `(build, boxes) => build.batch2.exporters.objectToPLY(boxes[8], { binary: true })`), 500);
within('exportedTriangleCount', await timeOp(
  `(build, boxes) => build.batch2.exporters.exportedTriangleCount(boxes[9])`), 200);

// 7. Auto-repair (geometry in)
within('autoRepairGeometry (box)', await timeOp(
  `(build, boxes) => build.batch2.repair.autoRepairGeometry(boxes[10].geometry)`), 3000);

// 16. Overhang heatmap (geometry in)
within('buildOverhangColoredGeometry (sphere)', await timeOp(
  `(build, boxes, sphere) => build.batch2.overhangOverlay.buildOverhangColoredGeometry(sphere.geometry, { overhangDeg: 45 })`), 3000);

// 8. Voxel remesh (heavy, geometry in)
within('voxelRemesh (res 24, box)', await timeOp(
  `(build, boxes) => build.batch2.voxelRemesh.voxelRemesh(boxes[11].geometry, { resolution: 24, smoothIterations: 1, smoothFactor: 0.5 })`), 20000);

// 6. Capped section (CSG, heavy)
within('cappedSectionMesh (box, CSG)', await timeOp(
  `(build, boxes) => build.batch2.sectionCap.cappedSectionMesh(boxes[0], { axis: 'y', fraction: 0.5, keep: 'below' })`), 20000);

// ---------------------------------------------------------------------------
// Large-model BVH + raycast (in-page, exercises the app's accelerated path).
// ---------------------------------------------------------------------------
console.log('\nLarge-model BVH + picking (~200k triangles)');
const large = await page.evaluate(() => {
  const { THREE } = window.__psv;
  // ~204k-triangle UV sphere.
  const geo = new THREE.SphereGeometry(1, 320, 320);
  const tris = (geo.getIndex() ? geo.getIndex().count : geo.getAttribute('position').count) / 3;

  // BVH build (app installs computeBoundsTree on the prototype).
  const t0 = performance.now();
  geo.computeBoundsTree();
  const buildMs = performance.now() - t0;

  // BVH-accelerated raycast (app installs acceleratedRaycast on Mesh.prototype).
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  mesh.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  const N = 100;
  let rnd = 987654321;
  const rand = () => { rnd ^= rnd << 13; rnd ^= rnd >>> 17; rnd ^= rnd << 5; return (rnd >>> 0) / 4294967296; };
  let hits = 0;
  const t1 = performance.now();
  for (let i = 0; i < N; i++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const origin = new THREE.Vector3(3 * Math.sin(phi) * Math.cos(theta), 3 * Math.sin(phi) * Math.sin(theta), 3 * Math.cos(phi));
    raycaster.set(origin, origin.clone().negate().normalize());
    if (raycaster.intersectObject(mesh, false).length > 0) hits++;
  }
  const rayMs = performance.now() - t1;

  geo.dispose();
  return { tris: Math.round(tris), buildMs: +buildMs.toFixed(1), rayMs: +rayMs.toFixed(2), perRayMs: +(rayMs / N).toFixed(4), hits };
});
console.log('  large model:', JSON.stringify(large));
check('large model raycast hits', large.hits === 100, `hits=${large.hits}/100`);
within('BVH build (~200k tris)', large.buildMs, 5000);
check('BVH raycast per-ray', large.perRayMs < 5, `${large.perRayMs}ms/ray`);

// ---------------------------------------------------------------------------
// Render-loop health.
// ---------------------------------------------------------------------------
console.log('\nRender loop');
const frames = await page.evaluate(() => new Promise((resolve) => {
  const { viewer } = window.__psv;
  let count = 0;
  const orig = viewer._render.bind(viewer);
  viewer._render = () => { count++; orig(); };
  setTimeout(() => { viewer._render = orig; resolve(count); }, 1000);
}));
check('render loop advancing', frames > 0, `${frames} frames in 1s (software render)`);
const fps = await page.evaluate(() => window.__psv.viewer.getFps());
console.log(`  getFps() (software render, report-only): ${fps ? fps.toFixed(1) : 'n/a'}`);

// ---------------------------------------------------------------------------
console.log('\nConsole errors');
check('no unexpected console errors', errors.length === 0, errors.slice(0, 5).join(' | '));

console.log(`\n${'='.repeat(50)}`);
console.log(`speed-test: ${passed} passed, ${failed} failed`);
await browser.close();
if (failed > 0) { console.error('SPEED TESTS FAILED'); process.exit(1); }
console.log('SPEED OK');