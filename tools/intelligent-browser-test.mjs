// Headless feature test: Intelligent Cut (Print Prep) + Intelligent Paint.
// Drives the real UI (DOM clicks on the panels) plus the __psv API surface,
// against the vite preview server (http://localhost:4174).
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
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-intelligent-profile',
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

// Helper: load suzanne fresh and select the object.
const loadFresh = () => page.evaluate(async () => {
  const resp = await fetch('/models/suzanne.stl');
  const buf = await resp.arrayBuffer();
  const { viewer } = window.__psv;
  await viewer.loadModel(buf, 'suzanne.stl');
  viewer.applyMaterial();
  const obj = viewer.getObjects()[0];
  viewer.setSelected(obj);
  return { objects: viewer.getObjects().length };
});

// Helper: reset the intelligent-cut inputs to their defaults (state carries
// over between tests in the same page).
const resetIcut = () => page.evaluate(() => {
  const $ = (id) => document.getElementById(id);
  $('bed-mm-per-unit').value = '10';
  $('bed-mm-per-unit').dispatchEvent(new Event('input'));
  $('icut-strategy').value = 'supports';
  $('icut-strategy').dispatchEvent(new Event('change'));
  $('icut-axis').value = 'auto';
  $('icut-bed-w').value = '220';
  $('icut-bed-d').value = '220';
  $('icut-bed-h').value = '250';
  $('icut-connector').value = 'none';
  $('icut-connector').dispatchEvent(new Event('change'));
});

console.log('load:', JSON.stringify(await loadFresh()));

// --- 1. Jump button on the Cut panel -----------------------------------------
const jump = await page.evaluate(() => {
  document.getElementById('btn-cut-to-intelligent').click();
  const btn = document.querySelector('#build-subtabs .subtab[data-subtab="print"]');
  const panel = document.getElementById('panel-intelligent-cut');
  return {
    printActive: !!(btn && btn.classList.contains('active')),
    panelOpen: !!(panel && panel.open),
  };
});
console.log('jump button:', JSON.stringify(jump));
jump.pass = jump.printActive && jump.panelOpen;

// --- 2. Fit to bed: object already fits -> error, no cut ----------------------
await resetIcut();
const fits = await page.evaluate(() => {
  const $ = (id) => document.getElementById(id);
  const { viewer } = window.__psv;
  $('icut-strategy').value = 'bedfit';
  $('icut-strategy').dispatchEvent(new Event('change'));
  // Defaults: 220x220x250 mm bed @ 10 mm/unit; suzanne (~20 mm) fits.
  $('btn-icut-run').click();
  return {
    pieces: viewer.getObjects().length,
    status: $('icut-status').textContent,
    isError: $('icut-status').classList.contains('error'),
  };
});
console.log('bedfit already-fits:', JSON.stringify(fits));
fits.pass = fits.pieces === 1 && fits.isError && /already fits/.test(fits.status);

// --- 3. Fit to bed: preview + apply + undo ------------------------------------
await loadFresh();
await resetIcut();
const bedfit = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  const { viewer, build, THREE } = window.__psv;
  const obj = viewer.getObjects()[0];
  const box = new THREE.Box3().setFromObject(obj);
  const extentY = box.max.y - box.min.y;
  // Scale the scene interpretation so Y overflows the bed height ~3x.
  const mm = 100;
  $('bed-mm-per-unit').value = String(mm);
  $('bed-mm-per-unit').dispatchEvent(new Event('input'));
  $('icut-strategy').value = 'bedfit';
  $('icut-strategy').dispatchEvent(new Event('change'));
  $('icut-bed-h').value = String(Math.max(50, Math.round((extentY * mm) / 3)));
  // Expected plan via the API with the same options the UI uses.
  const plan = build.intelligentCut.planBedFitCuts(obj, {
    bedW: parseFloat($('icut-bed-w').value),
    bedD: parseFloat($('icut-bed-d').value),
    bedH: parseFloat($('icut-bed-h').value),
    mmPerUnit: mm,
    axis: $('icut-axis').value,
  });
  // Preview: report + status, no geometry change.
  $('btn-icut-preview').click();
  const report = $('icut-report').textContent;
  const reportVisible = !$('icut-report').classList.contains('hidden');
  const previewStatus = $('icut-status').textContent;
  const piecesAfterPreview = viewer.getObjects().length;
  // Apply.
  $('btn-icut-run').click();
  await new Promise((r) => setTimeout(r, 500));
  const pieces = viewer.getObjects().length;
  const runStatus = $('icut-status').textContent;
  const runError = $('icut-status').classList.contains('error');
  // Every piece must carry geometry.
  let emptyPieces = 0;
  for (const o of viewer.getObjects()) {
    let tris = 0;
    o.traverse((m) => {
      if (m.geometry) {
        const g = m.geometry;
        tris += (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
      }
    });
    if (tris === 0) emptyPieces++;
  }
  // Undo restores the single object.
  window.__psv.sceneManager.undo();
  const afterUndo = viewer.getObjects().length;
  return {
    extentY, bedH: parseFloat($('icut-bed-h').value),
    expectedSlices: plan.slices, expectedAxis: plan.axis, expectedFits: plan.fits,
    report, reportVisible, previewStatus, piecesAfterPreview,
    pieces, runStatus, runError, emptyPieces, afterUndo,
  };
});
console.log('bedfit apply:', JSON.stringify(bedfit));
bedfit.pass = !bedfit.expectedFits && bedfit.expectedAxis === 'y'
  && bedfit.reportVisible && /Cut axis: Y/.test(bedfit.report)
  && bedfit.previewStatus === 'Plan ready' && bedfit.piecesAfterPreview === 1
  && bedfit.pieces === bedfit.expectedSlices && bedfit.expectedSlices >= 2
  && !bedfit.runError && /Fit-to-bed cut done/.test(bedfit.runStatus)
  && bedfit.emptyPieces === 0 && bedfit.afterUndo === 1;

// --- 4. Minimize supports: preview + apply ------------------------------------
await loadFresh();
await resetIcut();
const supports = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  const { viewer } = window.__psv;
  $('icut-strategy').value = 'supports';
  $('icut-strategy').dispatchEvent(new Event('change'));
  $('btn-icut-preview').click();
  const report = $('icut-report').textContent;
  const previewStatus = $('icut-status').textContent;
  $('btn-icut-run').click();
  await new Promise((r) => setTimeout(r, 500));
  return {
    report, previewStatus,
    pieces: viewer.getObjects().length,
    runStatus: $('icut-status').textContent,
    runError: $('icut-status').classList.contains('error'),
  };
});
console.log('supports apply:', JSON.stringify(supports));
supports.pass = /Best cut plane normal/.test(supports.report)
  && supports.previewStatus === 'Plan ready'
  && supports.pieces === 2 && !supports.runError
  && /Intelligent cut done/.test(supports.runStatus);

// --- 5. Intelligent Paint: direct API -----------------------------------------
await loadFresh();
const paintApi = await page.evaluate(() => {
  const { viewer, build } = window.__psv;
  const obj = viewer.getObjects()[0];
  let mesh = null;
  obj.traverse((o) => { if (!mesh && o.isMesh && o.geometry) mesh = o; });
  const before = {
    hasColor: !!mesh.geometry.attributes.color,
    indexed: !!mesh.geometry.index,
  };
  const faces = build.paint.paintFace(mesh, 0, build.paint.PAINT_MODES.SMART, '#ff0000', { angleThreshold: 30 });
  const col = mesh.geometry.attributes.color;
  let paintedVerts = 0;
  if (col) {
    for (let i = 0; i < col.count; i++) {
      if (!(col.getX(i) === 1 && col.getY(i) === 1 && col.getZ(i) === 1)) paintedVerts++;
    }
  }
  const after = {
    hasColor: !!col,
    indexed: !!mesh.geometry.index,
    faces, paintedVerts,
  };
  // The material provider must hand painted meshes the vertexColors material.
  viewer.applyMaterial();
  const matVertexColors = mesh.material.vertexColors === true;
  // Total faces the colour attribute covers; clearPaint reports exactly this.
  const totalTris = col ? col.count / 3 : 0;
  // Clear paint: attribute removed, material falls back.
  const cleared = build.paint.clearPaint(mesh);
  viewer.applyMaterial();
  return {
    before, after, cleared, matVertexColors, totalTris,
    colorRemoved: !mesh.geometry.attributes.color,
    matVertexColorsAfterClear: mesh.material.vertexColors === true,
  };
});
console.log('paint API:', JSON.stringify(paintApi));
// Semantics: paintFace returns the painted REGION size; clearPaint returns the
// TOTAL face count the colour attribute covered (different when the fill is a
// subset). computeBoundsTree attaches an identity index after painting, and
// suzanne is 3 connected components, so neither the indexed state nor
// cleared===region-size holds — assert the real contract instead.
paintApi.pass = !paintApi.before.hasColor
  && paintApi.after.hasColor
  && paintApi.after.faces > 0 && paintApi.after.paintedVerts > 0
  && paintApi.matVertexColors === true
  && paintApi.cleared === paintApi.totalTris
  && paintApi.colorRemoved && paintApi.matVertexColorsAfterClear === false;

// --- 6. Intelligent Paint: viewport click (UI path) ---------------------------
await loadFresh();
await resetIcut();
const clickPos = await page.evaluate(() => {
  const $ = (id) => document.getElementById(id);
  const { viewer, transformControls, THREE } = window.__psv;
  // Paint mode on. PART fills the clicked face's connected component; the bbox
  // centre lands on suzanne's main body (its largest of 3 components).
  $('paint-enabled').checked = true;
  $('paint-mode').value = 'part';
  $('paint-mode').dispatchEvent(new Event('change'));
  $('paint-color').value = '#ff0000';
  // Keep the transform gizmo out of the click path.
  transformControls.detach();
  transformControls.dragging = false;
  transformControls.axis = null;
  // Screen position of the model's bounding-box center.
  const obj = viewer.getObjects()[0];
  const box = new THREE.Box3().setFromObject(obj);
  const center = box.getCenter(new THREE.Vector3());
  const v = center.clone().project(viewer.camera);
  const rect = viewer.renderer.domElement.getBoundingClientRect();
  return {
    x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
    y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
  };
});
await page.mouse.click(clickPos.x, clickPos.y);
await new Promise((r) => setTimeout(r, 600));
const paintUi = await page.evaluate(() => {
  const { viewer } = window.__psv;
  let paintedVerts = 0;
  let matVertexColors = false;
  for (const o of viewer.getObjects()) {
    o.traverse((m) => {
      if (!m.isMesh) return;
      if (m.material && m.material.vertexColors) matVertexColors = true;
      const col = m.geometry && m.geometry.attributes.color;
      if (!col) return;
      for (let i = 0; i < col.count; i++) {
        if (!(col.getX(i) === 1 && col.getY(i) === 1 && col.getZ(i) === 1)) paintedVerts++;
      }
    });
  }
  return {
    paintedVerts, matVertexColors,
    status: document.getElementById('paint-status').textContent,
    statusError: document.getElementById('paint-status').classList.contains('error'),
  };
});
console.log('paint click:', JSON.stringify(paintUi));
paintUi.pass = paintUi.paintedVerts > 0 && paintUi.matVertexColors
  && !paintUi.statusError && /Painted/.test(paintUi.status);

// --- 7. Paint clear button -----------------------------------------------------
const paintClear = await page.evaluate(() => {
  const $ = (id) => document.getElementById(id);
  const { viewer } = window.__psv;
  $('btn-paint-clear').click();
  let colorAttrs = 0;
  for (const o of viewer.getObjects()) {
    o.traverse((m) => { if (m.isMesh && m.geometry.attributes.color) colorAttrs++; });
  }
  return {
    colorAttrs,
    status: $('paint-status').textContent,
    statusError: $('paint-status').classList.contains('error'),
  };
});
console.log('paint clear:', JSON.stringify(paintClear));
paintClear.pass = paintClear.colorAttrs === 0 && !paintClear.statusError
  && /Cleared paint/.test(paintClear.status);

// --- 8. Help dots for the new controls -----------------------------------------
const helpDots = await page.evaluate(() => {
  const out = {};
  const fieldIds = ['icut-strategy', 'icut-overhang', 'icut-samples', 'icut-axis',
    'icut-bed-w', 'icut-bed-d', 'icut-bed-h', 'icut-connector',
    'icut-conn-size', 'icut-conn-clearance', 'icut-conn-chamfer', 'icut-conn-count',
    'paint-enabled', 'paint-color', 'paint-mode', 'paint-radius', 'paint-angle', 'paint-snap'];
  for (const id of fieldIds) {
    const el = document.getElementById(id);
    const label = el && el.closest('label');
    out[id] = !!(label && label.querySelector('.help-dot'));
  }
  const btns = {
    'btn-cut-to-intelligent': 'cut-to-intelligent',
    'btn-icut-preview': 'icut-preview',
    'btn-icut-run': 'icut-run',
    'btn-paint-clear': 'paint-clear',
  };
  for (const [id, key] of Object.entries(btns)) {
    const el = document.getElementById(id);
    out[id] = !!(el && el.parentElement
      && el.parentElement.querySelector(`.help-dot[data-help="${key}"]`));
  }
  out.panels = ['Intelligent Cut', 'Intelligent Paint'].every((title) => {
    const h2 = [...document.querySelectorAll('.panel summary h2')]
      .find((h) => h.textContent.trim() === title);
    return !!(h2 && h2.parentElement.querySelector('.help-dot'));
  });
  return out;
});
console.log('help dots:', JSON.stringify(helpDots));

// --- Verdict -------------------------------------------------------------------
const allPass = jump.pass && fits.pass && bedfit.pass && supports.pass
  && paintApi.pass && paintUi.pass && paintClear.pass
  && Object.values(helpDots).every(Boolean);

console.log('\n=== CONSOLE ERRORS ===');
const realErrors = errors.filter((e) => !/download/i.test(e));
console.log(realErrors.length ? realErrors.join('\n') : '(none)');
console.log(allPass && !realErrors.length ? '\nALL INTELLIGENT TESTS PASSED' : '\nSOME TESTS FAILED');

await browser.close();
process.exit(allPass && !realErrors.length ? 0 : 1);