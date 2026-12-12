// Headless feature test: Inflate / Deflate (uniform surface offset).
// Verifies: inflate grows the volume, deflate shrinks it, the object is REPLACED
// (same name, still selected), undo restores the original exactly, UI wiring +
// status, help dots, no console errors.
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
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-inflate-profile',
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
    // Signed volume of the first mesh geometry found under obj (divergence thm).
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
    tris(obj) {
      let t = 0;
      obj.traverse((m) => {
        if (!m.geometry) return;
        const g = m.geometry;
        t += (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
      });
      return t;
    },
    // Remove all top-level objects WITHOUT disposing (shared cached materials).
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

// --- 1. Inflate grows the volume; object replaced (same name, selected) -------
const inflateTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  const box = window.__t.addBox('Box');
  const volBefore = window.__t.volume(box);
  const trisBefore = window.__t.tris(box);

  const res = build.inflateSelected(sceneManager, { amountPct: 5 });

  const after = window.__t.findByName('Box'); // same name
  const volAfter = after ? window.__t.volume(after) : 0;
  const stillSelected = viewer.selected === after;
  const objectsAfter = viewer.getObjects().length;

  return {
    volBefore, volAfter, trisBefore, trisAfter: res.triangles,
    nameKept: after !== null, stillSelected, objectsAfter,
    grew: volAfter > volBefore,
  };
});
console.log('inflate:', JSON.stringify(inflateTest));
inflateTest.pass = inflateTest.grew && inflateTest.nameKept && inflateTest.stillSelected
  && inflateTest.objectsAfter === 1;

// --- 2. Deflate shrinks the volume --------------------------------------------
const deflateTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  const box = window.__t.addBox('Box');
  const volBefore = window.__t.volume(box);
  const res = build.inflateSelected(sceneManager, { amountPct: -5 });
  const after = window.__t.findByName('Box');
  const volAfter = after ? window.__t.volume(after) : 0;
  return { volBefore, volAfter, shrunk: volAfter < volBefore, trisAfter: res.triangles };
});
console.log('deflate:', JSON.stringify(deflateTest));
deflateTest.pass = deflateTest.shrunk;

// --- 3. Undo restores the original exactly ------------------------------------
const undoTest = await page.evaluate(() => {
  const { viewer, build, sceneManager } = window.__psv;
  window.__t.resetScene();
  const box = window.__t.addBox('Box');
  const volBefore = window.__t.volume(box);
  const trisBefore = window.__t.tris(box);
  build.inflateSelected(sceneManager, { amountPct: 5 });
  sceneManager.undo();
  const restored = window.__t.findByName('Box');
  const volAfter = restored ? window.__t.volume(restored) : 0;
  const trisAfter = restored ? window.__t.tris(restored) : 0;
  return {
    volBefore, volAfter, trisBefore, trisAfter,
    exact: Math.abs(volAfter - volBefore) < 1e-6 && trisAfter === trisBefore,
  };
});
console.log('undo:', JSON.stringify(undoTest));
undoTest.pass = undoTest.exact;

// --- 4. UI path: button + status ----------------------------------------------
const uiTest = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  const { viewer } = window.__psv;
  window.__t.resetScene();
  window.__t.addBox('Box');
  $('inflate-amount').value = '3';
  $('btn-inflate').click();
  await new Promise((r) => setTimeout(r, 500));
  const status = $('inflate-status').textContent;
  const isError = $('inflate-status').classList.contains('error');
  return { status, isError, objects: viewer.getObjects().length };
});
console.log('ui:', JSON.stringify(uiTest));
uiTest.pass = !uiTest.isError && /Inflated by 3%/.test(uiTest.status) && uiTest.objects === 1;

// --- 5. Zero amount is rejected with an error ---------------------------------
const zeroTest = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  window.__t.resetScene();
  window.__t.addBox('Box');
  $('inflate-amount').value = '0';
  $('btn-inflate').click();
  await new Promise((r) => setTimeout(r, 300));
  const status = $('inflate-status').textContent;
  const isError = $('inflate-status').classList.contains('error');
  return { status, isError };
});
console.log('zero-amount:', JSON.stringify(zeroTest));
zeroTest.pass = zeroTest.isError && /non-zero/.test(zeroTest.status);

// --- 6. Help dots for the new controls -----------------------------------------
const helpDots = await page.evaluate(() => {
  const out = {};
  const el = document.getElementById('inflate-amount');
  const label = el && el.closest('label');
  out.amount = !!(label && label.querySelector('.help-dot'));
  out.btn = !!document.getElementById('btn-inflate')?.parentElement?.querySelector('.help-dot[data-help="inflate-run"]');
  out.panel = [...document.querySelectorAll('.panel summary h2')]
    .filter((h) => h.textContent.trim() === 'Inflate / Deflate')
    .every((h) => h.parentElement.querySelector('.help-dot'));
  return out;
});
console.log('help dots:', JSON.stringify(helpDots));

// --- Verdict --------------------------------------------------------------------
const allPass = inflateTest.pass && deflateTest.pass && undoTest.pass
  && uiTest.pass && zeroTest.pass && Object.values(helpDots).every(Boolean);

console.log('\n=== CONSOLE ERRORS ===');
console.log(errors.length ? errors.join('\n') : '(none)');
console.log(allPass ? '\nALL INFLATE TESTS PASSED' : '\nSOME TESTS FAILED');

await browser.close();
process.exit(allPass && !errors.length ? 0 : 1);