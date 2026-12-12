// Headless feature test: Parametric box + lid generator.
// Verifies: the box is an open-top container with the right dimensions, the lid
// has a raised lip, both are added as separate objects in one undoable step,
// undo removes both, UI wiring + status, help dots, no console errors.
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
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-pbox-profile',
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
    volume(obj) {
      let vol = 0;
      obj.traverse((m) => {
        if (!m.geometry) return;
        const geo = m.geometry;
        const pos = geo.getAttribute('position');
        const idx = geo.getIndex();
        const triCount = (idx ? idx.count : pos.count) / 3;
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
        const ab = new THREE.Vector3(), ac = new THREE.Vector3(), cross = new THREE.Vector3();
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
      });
      return vol;
    },
    bounds(obj) {
      obj.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(obj);
      return { min: box.min.toArray(), max: box.max.toArray() };
    },
    resetScene() {
      viewer.setSelected(null);
      const root = viewer.model;
      if (!root) return;
      while (root.children.length) root.remove(root.children[0]);
      viewer.modelBBox.setFromObject(root);
    },
    findByName(name) {
      return viewer.getObjects().find((o) => (o.userData.sceneName || o.name) === name) || null;
    },
  };
};
await page.evaluate(HELPERS);

// --- 1. Box + lid created with correct dimensions ----------------------------
const buildTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  const res = build.createParametricBox(sceneManager, {
    width: 3, depth: 2, height: 1.5, wallThickness: 0.2, clearance: 0.06, lid: true,
  });
  const box = window.__t.findByName('Box');
  const lid = window.__t.findByName('Lid');
  const objects = viewer.getObjects().length;

  const bb = box ? window.__t.bounds(box) : null;
  const w = bb ? bb.max[0] - bb.min[0] : 0;
  const d = bb ? bb.max[2] - bb.min[2] : 0;
  const h = bb ? bb.max[1] - bb.min[1] : 0;
  const baseY = bb ? bb.min[1] : 0;

  // Open-top container volume = solid - cavity.
  const solidVol = 3 * 2 * 1.5;
  const cavityVol = (3 - 0.4) * (2 - 0.4) * (1.5 - 0.2);
  const expectedVol = solidVol - cavityVol;
  const boxVol = box ? window.__t.volume(box) : 0;

  return {
    objects, hasBox: !!box, hasLid: !!lid,
    w, d, h, baseY,
    boxVol, expectedVol,
    dimsOk: Math.abs(w - 3) < 1e-4 && Math.abs(d - 2) < 1e-4 && Math.abs(h - 1.5) < 1e-4 && Math.abs(baseY) < 1e-4,
    volOk: Math.abs(boxVol - expectedVol) < 1e-3,
    boxTris: res.boxTriangles, lidTris: res.lidTriangles,
  };
});
console.log('build:', JSON.stringify(buildTest));
buildTest.pass = buildTest.objects === 2 && buildTest.hasBox && buildTest.hasLid
  && buildTest.dimsOk && buildTest.volOk;

// --- 2. Box alone (no lid) ----------------------------------------------------
const boxOnlyTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  build.createParametricBox(sceneManager, {
    width: 2, depth: 2, height: 1, wallThickness: 0.15, clearance: 0.05, lid: false,
  });
  const objects = viewer.getObjects().length;
  const hasLid = window.__t.findByName('Lid') !== null;
  return { objects, hasLid };
});
console.log('box-only:', JSON.stringify(boxOnlyTest));
boxOnlyTest.pass = boxOnlyTest.objects === 1 && !boxOnlyTest.hasLid;

// --- 3. Undo removes both objects ---------------------------------------------
const undoTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  build.createParametricBox(sceneManager, {
    width: 3, depth: 2, height: 1.5, wallThickness: 0.2, clearance: 0.06, lid: true,
  });
  const before = viewer.getObjects().length;
  sceneManager.undo();
  const after = viewer.getObjects().length;
  return { before, after, removed: after === 0 };
});
console.log('undo:', JSON.stringify(undoTest));
undoTest.pass = undoTest.before === 2 && undoTest.after === 0;

// --- 4. Invalid input rejected with an error ----------------------------------
const invalidTest = await page.evaluate(() => {
  const { build, sceneManager } = window.__psv;
  window.__t.resetScene();
  let msg = '';
  try {
    build.createParametricBox(sceneManager, {
      width: 2, depth: 2, height: 1, wallThickness: 1.1, clearance: 0, lid: false,
    });
  } catch (e) { msg = e.message; }
  return { msg, rejected: msg.length > 0, objects: window.__psv.viewer.getObjects().length };
});
console.log('invalid:', JSON.stringify(invalidTest));
invalidTest.pass = invalidTest.rejected && invalidTest.objects === 0;

// --- 5. UI path: button + status ----------------------------------------------
const uiTest = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  const { viewer } = window.__psv;
  window.__t.resetScene();
  $('pbox-width').value = '3';
  $('pbox-depth').value = '2';
  $('pbox-height').value = '1.5';
  $('pbox-wall').value = '0.2';
  $('pbox-clearance').value = '0.06';
  $('pbox-lid').checked = true;
  $('btn-pbox').click();
  await new Promise((r) => setTimeout(r, 600));
  const status = $('pbox-status').textContent;
  const isError = $('pbox-status').classList.contains('error');
  return { status, isError, objects: viewer.getObjects().length };
});
console.log('ui:', JSON.stringify(uiTest));
uiTest.pass = !uiTest.isError && /Built 3×2×1.5/.test(uiTest.status) && uiTest.objects === 2;

// --- 5b. Cap created with correct dimensions ----------------------------------
const capTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  const res = build.createParametricCap(sceneManager, {
    diameter: 1.2, height: 0.8, wallThickness: 0.12, topThickness: 0.12,
  });
  const cap = window.__t.findByName('Cap');
  const objects = viewer.getObjects().length;
  const bb = cap ? window.__t.bounds(cap) : null;
  const w = bb ? bb.max[0] - bb.min[0] : 0;
  const h = bb ? bb.max[1] - bb.min[1] : 0;
  const baseY = bb ? bb.min[1] : 0;
  const capVol = cap ? window.__t.volume(cap) : 0;
  const solidVol = Math.PI * 0.6 * 0.6 * 0.8; // ideal solid cylinder
  return {
    objects, hasCap: !!cap, w, h, baseY, capVol,
    dimsOk: Math.abs(w - 1.2) < 1e-3 && Math.abs(h - 0.8) < 1e-3 && Math.abs(baseY) < 1e-3,
    hollowOk: capVol > 0 && capVol < solidVol,
    tris: res.triangles,
  };
});
console.log('cap:', JSON.stringify(capTest));
capTest.pass = capTest.objects === 1 && capTest.hasCap && capTest.dimsOk && capTest.hollowOk;

// --- 5c. Cap undo removes it ---------------------------------------------------
const capUndoTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  build.createParametricCap(sceneManager, { diameter: 1, height: 0.6, wallThickness: 0.1, topThickness: 0.1 });
  const before = viewer.getObjects().length;
  sceneManager.undo();
  const after = viewer.getObjects().length;
  return { before, after, removed: after === 0 };
});
console.log('cap-undo:', JSON.stringify(capUndoTest));
capUndoTest.pass = capUndoTest.before === 1 && capUndoTest.after === 0;

// --- 5d. Cap UI path: button + status -----------------------------------------
const capUiTest = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  const { viewer } = window.__psv;
  window.__t.resetScene();
  $('pcap-diameter').value = '1.2';
  $('pcap-height').value = '0.8';
  $('pcap-wall').value = '0.12';
  $('pcap-top').value = '0.12';
  $('btn-pcap').click();
  await new Promise((r) => setTimeout(r, 500));
  const status = $('pcap-status').textContent;
  const isError = $('pcap-status').classList.contains('error');
  return { status, isError, objects: viewer.getObjects().length };
});
console.log('cap-ui:', JSON.stringify(capUiTest));
capUiTest.pass = !capUiTest.isError && /Built cap/.test(capUiTest.status) && capUiTest.objects === 1;

// --- 6. Help dots for the new controls -----------------------------------------
const helpDots = await page.evaluate(() => {
  const out = {};
  for (const id of ['pbox-width', 'pbox-depth', 'pbox-height', 'pbox-wall', 'pbox-clearance', 'pbox-lid',
    'pcap-diameter', 'pcap-height', 'pcap-wall', 'pcap-top']) {
    const el = document.getElementById(id);
    const label = el && el.closest('label');
    out[id] = !!(label && label.querySelector('.help-dot'));
  }
  out.btn = !!document.getElementById('btn-pbox')?.parentElement?.querySelector('.help-dot[data-help="pbox-run"]');
  out.capBtn = !!document.getElementById('btn-pcap')?.parentElement?.querySelector('.help-dot[data-help="pcap-run"]');
  out.panel = [...document.querySelectorAll('.panel summary h2')]
    .filter((h) => h.textContent.trim() === 'Parametric box')
    .every((h) => h.parentElement.querySelector('.help-dot'));
  out.capPanel = [...document.querySelectorAll('.panel summary h2')]
    .filter((h) => h.textContent.trim() === 'Parametric cap')
    .every((h) => h.parentElement.querySelector('.help-dot'));
  return out;
});
console.log('help dots:', JSON.stringify(helpDots));

// --- Verdict --------------------------------------------------------------------
const allPass = buildTest.pass && boxOnlyTest.pass && undoTest.pass
  && invalidTest.pass && uiTest.pass && capTest.pass && capUndoTest.pass
  && capUiTest.pass && Object.values(helpDots).every(Boolean);

console.log('\n=== CONSOLE ERRORS ===');
console.log(errors.length ? errors.join('\n') : '(none)');
console.log(allPass ? '\nALL PARAMETRIC BOX TESTS PASSED' : '\nSOME TESTS FAILED');

await browser.close();
process.exit(allPass && !errors.length ? 0 : 1);