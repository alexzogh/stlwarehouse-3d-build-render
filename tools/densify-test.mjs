// Headless feature test: Densify (midpoint subdivision).
// Verifies: triangle count grows 4^levels, the object is REPLACED (same name,
// still selected), undo restores the original exactly, UI wiring + status,
// help dots, no console errors.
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
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-densify-profile',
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
  const { viewer } = window.__psv;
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
    resetScene() {
      viewer.setSelected(null);
      const root = viewer.model;
      if (!root) return;
      while (root.children.length) root.remove(root.children[0]);
      viewer.modelBBox.setFromObject(root);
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

// --- 1. Densify level 1: tris x4, object replaced (same name, selected) -------
const densifyTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  const box = window.__t.addBox('Box');
  const trisBefore = window.__t.tris(box);

  const res = build.densifySelected(sceneManager, { levels: 1 });

  const after = window.__t.findByName('Box'); // same name
  const trisAfter = after ? window.__t.tris(after) : 0;
  const stillSelected = viewer.selected === after;
  const objectsAfter = viewer.getObjects().length;

  return {
    trisBefore, trisAfter, trisReported: res.triangles,
    nameKept: after !== null, stillSelected, objectsAfter,
    grew4x: trisAfter === trisBefore * 4,
  };
});
console.log('densify L1:', JSON.stringify(densifyTest));
densifyTest.pass = densifyTest.grew4x && densifyTest.nameKept && densifyTest.stillSelected
  && densifyTest.objectsAfter === 1;

// --- 2. Densify level 2: tris x16 ---------------------------------------------
const densify2Test = await page.evaluate(() => {
  const { build, sceneManager } = window.__psv;
  window.__t.resetScene();
  window.__t.addBox('Box');
  const res = build.densifySelected(sceneManager, { levels: 2 });
  const after = window.__t.findByName('Box');
  const trisAfter = after ? window.__t.tris(after) : 0;
  return { trisAfter, grew16x: trisAfter === res.trianglesBefore * 16 };
});
console.log('densify L2:', JSON.stringify(densify2Test));
densify2Test.pass = densify2Test.grew16x;

// --- 3. Undo restores the original exactly ------------------------------------
const undoTest = await page.evaluate(() => {
  const { build, sceneManager } = window.__psv;
  window.__t.resetScene();
  const box = window.__t.addBox('Box');
  const trisBefore = window.__t.tris(box);
  build.densifySelected(sceneManager, { levels: 2 });
  sceneManager.undo();
  const restored = window.__t.findByName('Box');
  const trisAfter = restored ? window.__t.tris(restored) : 0;
  return { trisBefore, trisAfter, exact: trisAfter === trisBefore };
});
console.log('undo:', JSON.stringify(undoTest));
undoTest.pass = undoTest.exact;

// --- 4. UI path: button + status ----------------------------------------------
const uiTest = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  const { viewer } = window.__psv;
  window.__t.resetScene();
  window.__t.addBox('Box');
  $('densify-levels').value = '1';
  $('btn-densify').click();
  await new Promise((r) => setTimeout(r, 500));
  const status = $('densify-status').textContent;
  const isError = $('densify-status').classList.contains('error');
  return { status, isError, objects: viewer.getObjects().length };
});
console.log('ui:', JSON.stringify(uiTest));
uiTest.pass = !uiTest.isError && /Densified/.test(uiTest.status) && uiTest.objects === 1;

// --- 5. Help dots for the new controls -----------------------------------------
const helpDots = await page.evaluate(() => {
  const out = {};
  const el = document.getElementById('densify-levels');
  const label = el && el.closest('label');
  out.levels = !!(label && label.querySelector('.help-dot'));
  out.btn = !!document.getElementById('btn-densify')?.parentElement?.querySelector('.help-dot[data-help="densify-run"]');
  out.panel = [...document.querySelectorAll('.panel summary h2')]
    .filter((h) => h.textContent.trim() === 'Densify')
    .every((h) => h.parentElement.querySelector('.help-dot'));
  return out;
});
console.log('help dots:', JSON.stringify(helpDots));

// --- Verdict --------------------------------------------------------------------
const allPass = densifyTest.pass && densify2Test.pass && undoTest.pass
  && uiTest.pass && Object.values(helpDots).every(Boolean);

console.log('\n=== CONSOLE ERRORS ===');
console.log(errors.length ? errors.join('\n') : '(none)');
console.log(allPass ? '\nALL DENSIFY TESTS PASSED' : '\nSOME TESTS FAILED');

await browser.close();
process.exit(allPass && !errors.length ? 0 : 1);