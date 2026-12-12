// Headless feature test: Nesting / Layout (2D auto-arrange on a print plate).
// Verifies: parts placed without overlap, sitting on the bed (min.y = 0), inside
// the plate + border, spacing respected, rotation enables fit, undo restores
// transforms exactly, UI wiring (buttons/status/auto-fit toggle/next-layout),
// help dots, and no console errors.
import puppeteer from 'puppeteer-core';

const CHROME = 'C:\\Users\\alex\\.cache\\puppeteer\\chrome\\win64-158.0.8127.91\\chrome-win64\\chrome.exe';
const URL = 'http://localhost:4174';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: [
    '--no-sandbox',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-nesting-profile',
    '--disable-gpu-sandbox',
  ],
});

const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });

const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));

await page.goto(URL, { waitUntil: 'networkidle0', timeout: 30000 });
await page.waitForFunction('window.__psv !== undefined', { timeout: 15000 });
await new Promise((r) => setTimeout(r, 2000));

// Shared in-page helpers.
const HELPERS = () => {
  const { THREE, viewer } = window.__psv;
  window.__t = {
    // Root-space XZ footprint + lowest Y of one object.
    footprint(obj) {
      obj.updateWorldMatrix(true, true);
      const root = viewer.model;
      const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
      const box = new THREE.Box3().setFromObject(obj).applyMatrix4(inv);
      return { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, minY: box.min.y };
    },
    // Positive-area AABB overlap on the XZ plane (tolerance allows shared edges).
    overlap(a, b, tol = 1e-6) {
      return a.minX < b.maxX - tol && b.minX < a.maxX - tol
        && a.minZ < b.maxZ - tol && b.minZ < a.maxZ - tol;
    },
    // Minimum gap between two footprints (0 if they overlap on an axis).
    gap(a, b) {
      const gx = Math.max(0, Math.max(a.minX, b.minX) - Math.min(a.maxX, b.maxX));
      const gz = Math.max(0, Math.max(a.minZ, b.minZ) - Math.min(a.maxZ, b.maxZ));
      return Math.hypot(gx, gz);
    },
    // Remove all top-level objects WITHOUT disposing geometry/materials (the
    // material provider caches shared materials, so disposal would poison them).
    resetScene() {
      viewer.setSelected(null);
      const root = viewer.model;
      if (!root) return;
      while (root.children.length) root.remove(root.children[0]);
      viewer.modelBBox.setFromObject(root);
    },
    // Add a box with an explicit world scale (no normalization).
    addBox(sx, sy, sz, name = 'Box') {
      const { build, sceneManager } = window.__psv;
      const mesh = build.makePrimitive('box');
      mesh.scale.set(sx, sy, sz);
      sceneManager.mutate(() => viewer.addObject(mesh, name, { select: false, normalize: false }));
      return viewer.getObjects()[viewer.getObjects().length - 1];
    },
  };
};
await page.evaluate(HELPERS);

// --- 1. Multiple parts, auto-fit plate: no overlap, on bed, in plate ----------
const multiTest = await page.evaluate(() => {
  const { viewer, build } = window.__psv;
  window.__t.resetScene();
  // Four boxes with different footprints (scale multiplies the 1.4 cube).
  window.__t.addBox(1, 1, 1, 'A');
  window.__t.addBox(2, 1, 1, 'B');
  window.__t.addBox(1, 2, 1.5, 'C');
  window.__t.addBox(1.5, 1.5, 1, 'D');

  const res = build.nestObjects(window.__psv.sceneManager, {
    autoFit: true, partClearance: 0.3, borderClearance: 0.4,
    allowRotate: true, sortVariant: 'area-desc',
  });

  const objs = viewer.getObjects();
  const fps = objs.map((o) => window.__t.footprint(o));
  let anyOverlap = false;
  for (let i = 0; i < fps.length; i++)
    for (let j = i + 1; j < fps.length; j++)
      if (window.__t.overlap(fps[i], fps[j])) anyOverlap = true;
  const onBed = fps.every((f) => Math.abs(f.minY) < 1e-6);
  // Inside plate minus border.
  const { width, depth, border } = res.plate;
  const minX = -width / 2 + border, maxX = width / 2 - border;
  const minZ = -depth / 2 + border, maxZ = depth / 2 - border;
  const inPlate = fps.every((f) =>
    f.minX >= minX - 1e-6 && f.maxX <= maxX + 1e-6 && f.minZ >= minZ - 1e-6 && f.maxZ <= maxZ + 1e-6);
  // Spacing respected: min pair gap >= clearance.
  let minGap = Infinity;
  for (let i = 0; i < fps.length; i++)
    for (let j = i + 1; j < fps.length; j++)
      minGap = Math.min(minGap, window.__t.gap(fps[i], fps[j]));

  return {
    placed: res.placed, overflow: res.overflow, plate: res.plate,
    count: objs.length, anyOverlap, onBed, inPlate, minGap,
  };
});
console.log('multi auto-fit:', JSON.stringify(multiTest));
multiTest.pass = multiTest.placed === 4 && multiTest.overflow === 0
  && multiTest.count === 4 && !multiTest.anyOverlap && multiTest.onBed
  && multiTest.inPlate && multiTest.minGap >= 0.3 - 1e-6;

// --- 2. Rotation lets a deep part fit a shallow plate --------------------------
const rotateTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  const run = (allowRotate) => {
    window.__t.resetScene();
    // Deep part: footprint 1.4 (X) x 5.6 (Z) — scale (1,1,4) on the 1.4 cube.
    window.__t.addBox(1, 1, 4, 'Deep');
    const res = build.nestObjects(sceneManager, {
      autoFit: false, plateWidth: 8, plateDepth: 3, borderClearance: 0,
      partClearance: 0, allowRotate, sortVariant: 'area-desc',
    });
    return res.overflow;
  };
  return { withRotate: run(true), withoutRotate: run(false) };
});
console.log('rotation:', JSON.stringify(rotateTest));
// Deep part (5.6 in Z) can't fit a 3-deep plate upright, but a 90° turn (5.6 in
// X, 1.4 in Z) fits the 8-wide plate.
rotateTest.pass = rotateTest.withRotate === 0 && rotateTest.withoutRotate >= 1;

// --- 3. Undo restores transforms exactly ---------------------------------------
const undoTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  window.__t.addBox(1, 1, 1, 'A');
  window.__t.addBox(2, 1, 1, 'B');
  window.__t.addBox(1, 1, 2, 'C');
  const objs = viewer.getObjects();
  const before = objs.map((o) => ({
    p: o.position.toArray(), q: o.quaternion.toArray(), s: o.scale.toArray(),
  }));

  build.nestObjects(sceneManager, {
    autoFit: true, partClearance: 0.2, borderClearance: 0.3,
    allowRotate: true, sortVariant: 'area-desc',
  });
  const moved = objs.some((o, i) =>
    Math.abs(o.position.x - before[i].p[0]) > 1e-9 ||
    Math.abs(o.position.y - before[i].p[1]) > 1e-9 ||
    Math.abs(o.position.z - before[i].p[2]) > 1e-9);

  sceneManager.undo();
  const restored = objs.map((o) => ({
    p: o.position.toArray(), q: o.quaternion.toArray(), s: o.scale.toArray(),
  }));
  let exact = true;
  for (let i = 0; i < before.length; i++) {
    for (let k = 0; k < 3; k++) {
      if (Math.abs(restored[i].p[k] - before[i].p[k]) > 1e-9) exact = false;
      if (Math.abs(restored[i].q[k] - before[i].q[k]) > 1e-9) exact = false;
      if (Math.abs(restored[i].s[k] - before[i].s[k]) > 1e-9) exact = false;
    }
  }
  return { moved, exact };
});
console.log('undo:', JSON.stringify(undoTest));
undoTest.pass = undoTest.moved && undoTest.exact;

// --- 4. UI path: buttons, status, auto-fit toggle, next-layout -----------------
const uiTest = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  const { viewer } = window.__psv;
  window.__t.resetScene();
  window.__t.addBox(1, 1, 1, 'A');
  window.__t.addBox(2, 1, 1, 'B');
  window.__t.addBox(1, 1, 2, 'C');

  // Auto-fit toggle hides/shows the plate width/depth fields.
  $('nest-autofit').checked = true;
  $('nest-autofit').dispatchEvent(new Event('change'));
  const fieldsHidden = $('nest-plate-fields').classList.contains('hidden');
  $('nest-autofit').checked = false;
  $('nest-autofit').dispatchEvent(new Event('change'));
  const fieldsShown = !$('nest-plate-fields').classList.contains('hidden');
  $('nest-autofit').checked = true;
  $('nest-autofit').dispatchEvent(new Event('change'));

  // Nest through the actual button.
  $('btn-nest').click();
  await new Promise((r) => setTimeout(r, 300));
  const status1 = $('nest-status').textContent;
  const err1 = $('nest-status').classList.contains('error');

  // Next layout re-packs (status updates, still valid).
  $('btn-nest-next').click();
  await new Promise((r) => setTimeout(r, 300));
  const status2 = $('nest-status').textContent;
  const err2 = $('nest-status').classList.contains('error');

  // After nesting, parts must still not overlap and sit on the bed.
  const fps = viewer.getObjects().map((o) => window.__t.footprint(o));
  let anyOverlap = false;
  for (let i = 0; i < fps.length; i++)
    for (let j = i + 1; j < fps.length; j++)
      if (window.__t.overlap(fps[i], fps[j])) anyOverlap = true;
  const onBed = fps.every((f) => Math.abs(f.minY) < 1e-6);

  return { fieldsHidden, fieldsShown, status1, err1, status2, err2, anyOverlap, onBed };
});
console.log('ui:', JSON.stringify(uiTest));
uiTest.pass = uiTest.fieldsHidden && uiTest.fieldsShown
  && !uiTest.err1 && /Nested 3 parts/.test(uiTest.status1)
  && !uiTest.err2 && /Nested 3 parts/.test(uiTest.status2)
  && !uiTest.anyOverlap && uiTest.onBed;

// --- 5. Help dots for the new controls -----------------------------------------
const helpDots = await page.evaluate(() => {
  const out = {};
  for (const id of ['nest-autofit', 'nest-plate-width', 'nest-plate-depth', 'nest-clearance', 'nest-border', 'nest-rotate']) {
    const el = document.getElementById(id);
    const label = el && el.closest('label');
    out[id] = !!(label && label.querySelector('.help-dot'));
  }
  out.btnNest = !!document.getElementById('btn-nest')?.parentElement?.querySelector('.help-dot[data-help="nest-run"]');
  out.btnNestNext = !!document.getElementById('btn-nest-next')?.parentElement?.querySelector('.help-dot[data-help="nest-next"]');
  out.panel = [...document.querySelectorAll('.panel summary h2')]
    .filter((h) => h.textContent.trim() === 'Nest / Layout')
    .every((h) => h.parentElement.querySelector('.help-dot'));
  return out;
});
console.log('help dots:', JSON.stringify(helpDots));

// --- Verdict --------------------------------------------------------------------
const allPass = multiTest.pass && rotateTest.pass && undoTest.pass && uiTest.pass
  && Object.values(helpDots).every(Boolean);

console.log('\n=== CONSOLE ERRORS ===');
console.log(errors.length ? errors.join('\n') : '(none)');
console.log(allPass ? '\nALL NESTING TESTS PASSED' : '\nSOME TESTS FAILED');

await browser.close();
process.exit(allPass && !errors.length ? 0 : 1);