// Headless feature test: Support generation (tapered pillars under overhangs).
// Verifies: a goalpost (horizontal bar over empty space) gets pillars, a plain
// box gets none, supports are a SEPARATE object (model untouched), undo removes
// them, spacing controls density, UI wiring + status, help dots, no console errors.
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
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-supports-profile',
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
    tris(obj) {
      let t = 0;
      obj.traverse((m) => {
        if (!m.geometry) return;
        const g = m.geometry;
        t += (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
      });
      return t;
    },
    meshCount(obj) {
      let n = 0;
      obj.traverse((m) => { if (m.isMesh) n++; });
      return n;
    },
    // Remove all top-level objects WITHOUT disposing (shared cached materials).
    resetScene() {
      viewer.setSelected(null);
      const root = viewer.model;
      if (!root) return;
      while (root.children.length) root.remove(root.children[0]);
      viewer.modelBBox.setFromObject(root);
    },
    // A goalpost: two vertical legs + a horizontal top bar. The bar's underside
    // is a true overhang with empty space below (between the legs).
    addGoalpost() {
      const { sceneManager } = window.__psv;
      const mat = new THREE.MeshStandardMaterial({ color: 0xb8c4d8 });
      const group = new THREE.Group();
      const legGeo = new THREE.BoxGeometry(0.3, 2, 0.3);
      // Segmented so the bar's underside has many triangle centroids — lets the
      // spacing test actually measure pillar-density control.
      const barGeo = new THREE.BoxGeometry(2.6, 0.3, 0.3, 12, 1, 3);
      const left = new THREE.Mesh(legGeo, mat);
      left.position.set(-1, 1, 0);
      const right = new THREE.Mesh(legGeo.clone(), mat);
      right.position.set(1, 1, 0);
      const bar = new THREE.Mesh(barGeo, mat);
      bar.position.set(0, 2, 0); // underside at y=1.85, over the empty gap
      group.add(left, right, bar);
      sceneManager.mutate(() => viewer.addObject(group, 'Goalpost', { select: true, normalize: false }));
      return viewer.selected;
    },
    addBox(name = 'Box') {
      const { build, sceneManager } = window.__psv;
      const mesh = build.makePrimitive('box');
      sceneManager.mutate(() => viewer.addObject(mesh, name, { select: true, normalize: false }));
      return viewer.selected;
    },
    findByName(name) {
      return viewer.getObjects().find((o) => (o.userData.sceneName || o.name) === name) || null;
    },
  };
};
await page.evaluate(HELPERS);

// --- 1. Goalpost gets supports as a separate object; model untouched; undo ----
const goalpostTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  const gp = window.__t.addGoalpost();
  const trisBefore = window.__t.tris(gp);
  const meshesBefore = window.__t.meshCount(gp);
  const objectsBefore = viewer.getObjects().length;

  const res = build.generateSupports(sceneManager, {
    angleDeg: 45, spacingPct: 6, radiusPct: 2.5,
  });

  const supports = window.__t.findByName('Supports');
  const objectsAfter = viewer.getObjects().length;
  const gpIntact = window.__t.tris(gp) === trisBefore && window.__t.meshCount(gp) === meshesBefore;

  sceneManager.undo();
  const supportsAfterUndo = window.__t.findByName('Supports');
  const objectsAfterUndo = viewer.getObjects().length;

  return {
    pillars: res.pillars, triangles: res.triangles, overhangSamples: res.overhangSamples,
    supportsAdded: !!supports, supportsTris: supports ? window.__t.tris(supports) : 0,
    objectsBefore, objectsAfter, gpIntact,
    supportsAfterUndo: !!supportsAfterUndo, objectsAfterUndo,
  };
});
console.log('goalpost:', JSON.stringify(goalpostTest));
goalpostTest.pass = goalpostTest.pillars > 0
  && goalpostTest.supportsAdded && goalpostTest.supportsTris > 0
  && goalpostTest.objectsBefore === 1 && goalpostTest.objectsAfter === 2
  && goalpostTest.gpIntact
  && !goalpostTest.supportsAfterUndo && goalpostTest.objectsAfterUndo === 1;

// --- 2. Plain box (no overhang above the bed) gets no pillars -----------------
const boxTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  window.__t.addBox('Box');
  const res = build.generateSupports(sceneManager, {
    angleDeg: 45, spacingPct: 6, radiusPct: 2.5,
  });
  const supports = window.__t.findByName('Supports');
  return { pillars: res.pillars, overhangSamples: res.overhangSamples, supportsAdded: !!supports };
});
console.log('box:', JSON.stringify(boxTest));
// A box's only downward face is its base, sitting on the bed -> pillars skipped.
boxTest.pass = boxTest.pillars === 0 && !boxTest.supportsAdded;

// --- 3. Spacing controls density (smaller spacing -> more/equal pillars) ------
const spacingTest = await page.evaluate(() => {
  const { build, sceneManager } = window.__psv;
  const run = (spacingPct) => {
    window.__t.resetScene();
    window.__t.addGoalpost();
    return build.generateSupports(sceneManager, { angleDeg: 45, spacingPct, radiusPct: 2.5 }).pillars;
  };
  return { dense: run(2), sparse: run(20) };
});
console.log('spacing:', JSON.stringify(spacingTest));
spacingTest.pass = spacingTest.dense > 0 && spacingTest.sparse > 0
  && spacingTest.dense >= spacingTest.sparse;

// --- 4. UI path: button + status ----------------------------------------------
const uiTest = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  const { viewer } = window.__psv;
  window.__t.resetScene();
  window.__t.addGoalpost();
  $('support-angle').value = '45';
  $('support-spacing').value = '6';
  $('support-radius').value = '2.5';
  $('btn-supports').click();
  await new Promise((r) => setTimeout(r, 500));
  const status = $('support-status').textContent;
  const isError = $('support-status').classList.contains('error');
  const supports = window.__t.findByName('Supports');
  return { status, isError, supportsAdded: !!supports, objects: viewer.getObjects().length };
});
console.log('ui:', JSON.stringify(uiTest));
uiTest.pass = !uiTest.isError && /support pillar/i.test(uiTest.status)
  && uiTest.supportsAdded && uiTest.objects === 2;

// --- 5. Help dots for the new controls -----------------------------------------
const helpDots = await page.evaluate(() => {
  const out = {};
  for (const id of ['support-angle', 'support-spacing', 'support-radius']) {
    const el = document.getElementById(id);
    const label = el && el.closest('label');
    out[id] = !!(label && label.querySelector('.help-dot'));
  }
  out.btnSupports = !!document.getElementById('btn-supports')?.parentElement?.querySelector('.help-dot[data-help="support-run"]');
  out.panel = [...document.querySelectorAll('.panel summary h2')]
    .filter((h) => h.textContent.trim() === 'Supports')
    .every((h) => h.parentElement.querySelector('.help-dot'));
  return out;
});
console.log('help dots:', JSON.stringify(helpDots));

// --- Verdict --------------------------------------------------------------------
const allPass = goalpostTest.pass && boxTest.pass && spacingTest.pass && uiTest.pass
  && Object.values(helpDots).every(Boolean);

console.log('\n=== CONSOLE ERRORS ===');
console.log(errors.length ? errors.join('\n') : '(none)');
console.log(allPass ? '\nALL SUPPORT TESTS PASSED' : '\nSOME TESTS FAILED');

await browser.close();
process.exit(allPass && !errors.length ? 0 : 1);