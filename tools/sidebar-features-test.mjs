// Headless feature test: sidebar rebuild + new features.
// Covers: sub-tabs (panel regrouping), scene tree (hide/lock/color),
// cross-section clipping, threads, print bed, printability, batch ops,
// mesh optimize (Modify panel), 3MF export, project save, recent files.
// Verifies UI wiring end-to-end through __psv + DOM, no console errors.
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
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-sidebar-profile',
    '--disable-gpu-sandbox',
  ],
});

const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });

const errors = [];
page.on('console', (msg) => {
  if (msg.type() !== 'error') return;
  const t = msg.text();
  // Headless Chrome blocks programmatic blob downloads; that is expected in
  // this environment (the desktop app uses the native save dialog instead).
  if (/download/i.test(t)) return;
  errors.push(t);
});
page.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));

await page.goto(URL, { waitUntil: 'networkidle0', timeout: 30000 });
await page.waitForFunction('window.__psv !== undefined', { timeout: 15000 });
await new Promise((r) => setTimeout(r, 1500));

let passed = 0;
let failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.log(`  [FAIL] ${name}${extra ? ` — ${extra}` : ''}`); }
}

// Click via JS (works on elements inside collapsed panels / hidden groups).
const jsClick = (sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) throw new Error(`missing element: ${s}`);
  el.click();
}, sel);

const text = (sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  return el ? el.textContent.trim() : null;
}, sel);

const addBox = () => page.evaluate(() => {
  const { sceneManager, viewer } = window.__psv;
  const mesh = window.__psv.build.makePrimitive('box', { segments: 2 });
  sceneManager.mutate(() => viewer.addObject(mesh, 'TestBox'));
  return viewer.getObjects().length;
});

const trisOf = (objIdx) => page.evaluate((i) => {
  const obj = window.__psv.viewer.getObjects()[i];
  let t = 0;
  obj.traverse((m) => {
    if (!m.geometry) return;
    const g = m.geometry;
    t += (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
  });
  return t;
}, objIdx);

// ---------------------------------------------------------------------------
console.log('1. Build sidebar sub-tabs');
{
  const tabs = await page.evaluate(() =>
    [...document.querySelectorAll('#build-subtabs .subtab')].map((b) => b.dataset.subtab));
  check('4 sub-tab buttons', tabs.join(',') === 'shape,edit,generators,print', tabs.join(','));

  // Default: shape group visible, others hidden.
  let vis = await page.evaluate(() =>
    [...document.querySelectorAll('#section-build > .subtab-group')]
      .map((g) => `${g.dataset.group}:${g.classList.contains('hidden') ? 'hidden' : 'shown'}`));
  check('shape shown by default', vis.join(',') === 'shape:shown,edit:hidden,generators:hidden,print:hidden', vis.join(','));

  // Panels were moved into groups by title.
  const grouped = await page.evaluate(() => {
    const find = (group, title) => {
      const g = document.querySelector(`.subtab-group[data-group="${group}"]`);
      return !!g && [...g.querySelectorAll('details.panel h2')].some((h) => h.textContent.trim() === title);
    };
    return {
      objectsInShape: find('shape', 'Objects'),
      measureInShape: find('shape', 'Measure'),
      booleanInEdit: find('edit', 'Boolean'),
      lithoInEdit: find('edit', 'Lithophane'),
      densifyInEdit: find('edit', 'Densify'),
      paramBoxInGen: find('generators', 'Parametric box'),
      threadsInGen: find('generators', 'Threads'),
      hollowInPrint: find('print', 'Hollow'),
      supportsInPrint: find('print', 'Supports'),
      bedInPrint: find('print', 'Print bed'),
      // No flat panels left directly under #section-build.
      flatLeft: document.querySelectorAll('#section-build > details.panel').length,
    };
  });
  check('Objects panel in Shape group', grouped.objectsInShape);
  check('Measure panel in Shape group', grouped.measureInShape);
  check('Boolean panel in Edit group', grouped.booleanInEdit);
  check('Lithophane panel in Edit group', grouped.lithoInEdit);
  check('Densify panel in Edit group', grouped.densifyInEdit);
  check('Parametric box in Generators group', grouped.paramBoxInGen);
  check('Threads panel in Generators group', grouped.threadsInGen);
  check('Hollow panel in Print group', grouped.hollowInPrint);
  check('Supports panel in Print group', grouped.supportsInPrint);
  check('Print bed panel in Print group', grouped.bedInPrint);
  check('no flat panels left under #section-build', grouped.flatLeft === 0, `flatLeft=${grouped.flatLeft}`);

  // Clicking a tab switches groups.
  await jsClick('.subtab[data-subtab="print"]');
  vis = await page.evaluate(() =>
    [...document.querySelectorAll('#section-build > .subtab-group')]
      .map((g) => `${g.dataset.group}:${g.classList.contains('hidden') ? 'hidden' : 'shown'}`));
  check('print tab shows only print group', vis.join(',') === 'shape:hidden,edit:hidden,generators:hidden,print:shown', vis.join(','));
  await jsClick('.subtab[data-subtab="shape"]');
}

// ---------------------------------------------------------------------------
console.log('2. Scene tree (hide / lock / color)');
{
  const n = await addBox();
  check('box added', n === 1, `n=${n}`);

  const row = await page.evaluate(() => {
    const item = document.querySelector('#object-list .object-item');
    if (!item) return null;
    return {
      hasColor: !!item.querySelector('.obj-color'),
      btnCount: item.querySelectorAll('.obj-btn').length,
      name: item.textContent.trim(),
    };
  });
  check('scene row has color swatch', row && row.hasColor);
  check('scene row has 2 action buttons (eye+lock)', row && row.btnCount === 2, row ? `btnCount=${row.btnCount}` : 'no row');

  // Hide toggle.
  await page.evaluate(() => {
    const item = document.querySelector('#object-list .object-item');
    item.querySelectorAll('.obj-btn')[0].click(); // eye
  });
  let hidden = await page.evaluate(() => window.__psv.viewer.getObjects()[0].visible);
  check('eye hides object', hidden === false);
  await page.evaluate(() => {
    const item = document.querySelector('#object-list .object-item');
    item.querySelectorAll('.obj-btn')[0].click();
  });
  hidden = await page.evaluate(() => window.__psv.viewer.getObjects()[0].visible);
  check('eye shows object again', hidden === true);

  // Lock toggle.
  await page.evaluate(() => {
    const item = document.querySelector('#object-list .object-item');
    item.querySelectorAll('.obj-btn')[1].click(); // lock
  });
  const locked = await page.evaluate(() => {
    const obj = window.__psv.viewer.getObjects()[0];
    return { locked: !!obj.userData.locked, selected: window.__psv.viewer.selected === obj };
  });
  check('lock sets userData.locked', locked.locked);
  check('locking selected object drops selection', locked.selected === false);
  // Row click still selects a locked object (so it can be unlocked).
  await page.evaluate(() => document.querySelector('#object-list .object-item').click());
  const selAfterRowClick = await page.evaluate(() =>
    window.__psv.viewer.selected === window.__psv.viewer.getObjects()[0]);
  check('row click selects locked object', selAfterRowClick);
  await page.evaluate(() => {
    const item = document.querySelector('#object-list .object-item');
    item.querySelectorAll('.obj-btn')[1].click(); // unlock
  });

  // Color override (pointerdown first — that is when the undo snapshot is
  // captured, exactly like a real drag on the swatch).
  await page.evaluate(() => {
    const input = document.querySelector('#object-list .obj-color');
    input.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    input.value = '#ff0000';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const colored = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const obj = viewer.getObjects()[0];
    let meshColor = null;
    obj.traverse((m) => { if (m.isMesh && !meshColor) meshColor = '#' + m.material.color.getHexString(); });
    return { matColor: obj.userData.matColor, meshColor };
  });
  check('color sets userData.matColor', colored.matColor === '#ff0000', JSON.stringify(colored));
  check('mesh material uses override color', colored.meshColor === '#ff0000', JSON.stringify(colored));

  // Undo restores the previous color (pre-drag snapshot).
  await page.evaluate(() => window.__psv.sceneManager.undo());
  const afterUndo = await page.evaluate(() => {
    const obj = window.__psv.viewer.getObjects()[0];
    return obj.userData.matColor ?? null;
  });
  check('undo restores color (matColor cleared)', afterUndo === null, `matColor=${afterUndo}`);
  await page.evaluate(() => window.__psv.sceneManager.redo());
  const afterRedo = await page.evaluate(() =>
    window.__psv.viewer.getObjects()[0].userData.matColor ?? null);
  check('redo re-applies color', afterRedo === '#ff0000', `matColor=${afterRedo}`);
}

// ---------------------------------------------------------------------------
console.log('3. Cross-section clipping');
{
  await page.evaluate(() => {
    document.querySelector('#clip-enabled').checked = true;
    document.querySelector('#clip-enabled').dispatchEvent(new Event('change', { bubbles: true }));
  });
  let planes = await page.evaluate(() => window.__psv.viewer.getClipPlanes().length);
  check('enabling clipping installs 1 plane', planes === 1, `planes=${planes}`);

  const c0 = await page.evaluate(() => window.__psv.viewer.getClipPlanes()[0].constant);
  await page.evaluate(() => {
    const s = document.querySelector('#clip-position');
    s.value = '0.5';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const c1 = await page.evaluate(() => window.__psv.viewer.getClipPlanes()[0].constant);
  check('slider moves plane constant', Math.abs(c1 - c0) > 1e-6, `c0=${c0} c1=${c1}`);

  await page.evaluate(() => {
    const sel = document.querySelector('#clip-axis');
    sel.value = 'y';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const axisOk = await page.evaluate(() => {
    const p = window.__psv.viewer.getClipPlanes()[0];
    return Math.abs(p.normal.x) < 1e-6 && Math.abs(p.normal.y + 1) < 1e-6 && Math.abs(p.normal.z) < 1e-6;
  });
  check('axis switch rebuilds plane (normal = -Y)', axisOk);

  const statusTxt = await text('#clip-status');
  check('clip status reports state', statusTxt && statusTxt.includes('Clipping Y'), statusTxt);

  await page.evaluate(() => {
    document.querySelector('#clip-enabled').checked = false;
    document.querySelector('#clip-enabled').dispatchEvent(new Event('change', { bubbles: true }));
  });
  planes = await page.evaluate(() => window.__psv.viewer.getClipPlanes().length);
  check('disabling clipping removes planes', planes === 0, `planes=${planes}`);
}

// ---------------------------------------------------------------------------
console.log('4. Threads generator + fit calculator');
{
  await jsClick('.subtab[data-subtab="generators"]');
  const sizes = await page.evaluate(() =>
    [...document.querySelectorAll('#thread-size option')].map((o) => o.textContent));
  check('thread size list populated (M3..M24)', sizes.length === 11 && sizes[0].startsWith('M3') && sizes[10].startsWith('M24'), sizes.join('|'));

  // Select M8 (index 4) and generate a bolt.
  await page.evaluate(() => {
    const sel = document.querySelector('#thread-size');
    sel.value = '4';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const before = await page.evaluate(() => window.__psv.viewer.getObjects().length);
  await jsClick('#btn-thread-generate');
  const after = await page.evaluate(() => {
    const objs = window.__psv.viewer.getObjects();
    const last = objs[objs.length - 1];
    let t = 0;
    last.traverse((m) => {
      if (!m.geometry) return;
      const g = m.geometry;
      t += (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
    });
    return { count: objs.length, name: last.userData.sceneName, tris: t };
  });
  check('bolt thread added to scene', after.count === before + 1, JSON.stringify(after));
  check('bolt named M8 bolt 20mm', after.name === 'M8 bolt 20mm', after.name);
  check('bolt has real geometry', after.tris > 500, `tris=${after.tris}`);

  const statusTxt = await text('#thread-status');
  check('thread status reports generation', statusTxt && statusTxt.includes('Generated M8'), statusTxt);

  // Nut type shows fit fields and generates.
  await page.evaluate(() => {
    const sel = document.querySelector('#thread-type');
    sel.value = 'nut';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const fitVisible = await page.evaluate(() =>
    !document.querySelector('#thread-fit-fields').classList.contains('hidden'));
  check('nut type shows fit-class fields', fitVisible);
  await jsClick('#btn-thread-generate');
  const nutName = await page.evaluate(() => {
    const objs = window.__psv.viewer.getObjects();
    return objs[objs.length - 1].userData.sceneName;
  });
  check('nut thread added', nutName === 'M8 nut 20mm', nutName);

  // Fit info.
  await jsClick('#btn-thread-fit-info');
  const fitTxt = await text('#thread-status');
  check('fit info shows clearance', fitTxt && fitTxt.includes('Clearance') && fitTxt.includes('M8'), fitTxt);
}

// ---------------------------------------------------------------------------
console.log('5. Print bed');
{
  await jsClick('.subtab[data-subtab="print"]');
  const presets = await page.evaluate(() =>
    [...document.querySelectorAll('#bed-preset option')].map((o) => o.value));
  check('bed presets populated', presets.includes('ender3') && presets.includes('custom'), presets.join(','));

  await page.evaluate(() => {
    document.querySelector('#bed-enabled').checked = true;
    document.querySelector('#bed-enabled').dispatchEvent(new Event('change', { bubbles: true }));
  });
  const bed = await page.evaluate(() => {
    const g = window.__psv.viewer.scene.children.find((c) => c.name === '__print_bed');
    return { inScene: !!g, underModel: !!window.__psv.viewer.model.getObjectByName('__print_bed') };
  });
  check('bed group added to viewer.scene', bed.inScene);
  check('bed NOT under model root (never picked/exported)', bed.underModel === false);

  // Bed utilization status (checked before the drop overwrites it).
  const utilStatus = await text('#bed-status');
  check('bed status shows utilization', utilStatus.includes('%'), utilStatus);

  // Select the first box and drop it to the bed.
  await page.evaluate(() => window.__psv.viewer.setSelected(window.__psv.viewer.getObjects()[0]));
  await jsClick('#btn-bed-drop');
  const dropped = await page.evaluate(() => {
    const obj = window.__psv.viewer.getObjects()[0];
    obj.updateWorldMatrix(true, true);
    const box = new window.__psv.THREE.Box3().setFromObject(obj);
    return { minY: box.min.y, status: document.querySelector('#bed-status').textContent };
  });
  check('dropped object sits on bed (min.y ~ 0)', Math.abs(dropped.minY) < 1e-3, `minY=${dropped.minY}`);
  check('drop status mentions bed', dropped.status.includes('Dropped to bed'), dropped.status);
}

// ---------------------------------------------------------------------------
console.log('6. Printability report');
{
  await page.evaluate(() => window.__psv.viewer.setSelected(window.__psv.viewer.getObjects()[0]));
  await jsClick('#btn-printability-run');
  await page.waitForFunction(
    () => document.querySelector('#printability-status').textContent.includes('Report ready'),
    { timeout: 20000 });
  const report = await page.evaluate(() => ({
    visible: !document.querySelector('#printability-report').classList.contains('hidden'),
    txt: document.querySelector('#printability-report').textContent,
  }));
  check('report panel visible', report.visible);
  check('report has verdict', report.txt.includes('Verdict'), report.txt.slice(0, 120));
  check('report has dimensions', report.txt.includes('mm'), '');
}

// ---------------------------------------------------------------------------
console.log('7. Batch ops');
{
  // Add a second box so the batch has work to do.
  await addBox();
  const objCount = await page.evaluate(() => window.__psv.viewer.getObjects().length);
  const before = await page.evaluate(() => {
    let t = 0;
    for (const o of window.__psv.viewer.getObjects()) {
      o.traverse((m) => {
        if (!m.geometry) return;
        const g = m.geometry;
        t += (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
      });
    }
    return t;
  });

  // Simplify all at 50% (async with progress overlay).
  await page.evaluate(() => {
    const s = document.querySelector('#batch-simplify-ratio');
    s.value = '50';
  });
  await jsClick('#btn-batch-simplify');
  await page.waitForFunction(
    () => /Processed|Cancelled/.test(document.querySelector('#batch-ops-status').textContent),
    { timeout: 30000 });
  const after = await page.evaluate(() => {
    let t = 0;
    for (const o of window.__psv.viewer.getObjects()) {
      o.traverse((m) => {
        if (!m.geometry) return;
        const g = m.geometry;
        t += (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
      });
    }
    return {
      tris: t,
      status: document.querySelector('#batch-ops-status').textContent,
      reportVisible: !document.querySelector('#batch-ops-report').classList.contains('hidden'),
    };
  });
  check('batch simplify reduced triangles', after.tris < before, `before=${before} after=${after.tris}`);
  check('batch status reports processed count',
    after.status.includes(`Processed ${objCount}/${objCount}`), after.status);
  check('batch report visible', after.reportVisible);

  // One undo restores the whole batch.
  await page.evaluate(() => window.__psv.sceneManager.undo());
  const undone = await page.evaluate(() => {
    let t = 0;
    for (const o of window.__psv.viewer.getObjects()) {
      o.traverse((m) => {
        if (!m.geometry) return;
        const g = m.geometry;
        t += (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
      });
    }
    return t;
  });
  check('single undo restores batch (triangle count back)', undone === before, `undone=${undone} before=${before}`);
  await page.evaluate(() => window.__psv.sceneManager.redo());

  // Reset transforms.
  await page.evaluate(() => {
    const objs = window.__psv.viewer.getObjects();
    objs[0].position.set(1.5, 2.5, -0.5);
  });
  await jsClick('#btn-batch-reset-transforms');
  const reset = await page.evaluate(() => {
    const p = window.__psv.viewer.getObjects()[0].position;
    return { x: p.x, y: p.y, z: p.z, status: document.querySelector('#batch-ops-status').textContent };
  });
  check('reset transforms zeroes position', reset.x === 0 && reset.y === 0 && reset.z === 0, JSON.stringify(reset));
  check('reset status reports count', reset.status.includes(`Reset ${objCount}`), reset.status);
}

// ---------------------------------------------------------------------------
console.log('8. Mesh optimize (Modify panel)');
{
  // Generate a fresh dense thread first: the batch pass in test 7 already
  // simplified the existing threads down to meshoptimizer's error floor,
  // where a second pass correctly refuses further collapse (error-bounded,
  // not ratio-bounded). A fresh mesh exercises the real reduction path.
  await jsClick('.subtab[data-subtab="generators"]');
  await page.evaluate(() => {
    const sel = document.querySelector('#thread-size');
    sel.value = '9'; // M16
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const t = document.querySelector('#thread-type');
    t.value = 'bolt';
    t.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await jsClick('#btn-thread-generate');
  await jsClick('.subtab[data-subtab="edit"]');

  const denseIdx = await page.evaluate(() => window.__psv.viewer.getObjects().length - 1);
  await page.evaluate((i) => window.__psv.viewer.setSelected(window.__psv.viewer.getObjects()[i]), denseIdx);
  const before = await trisOf(denseIdx);
  await page.evaluate(() => {
    const s = document.querySelector('#meshopt-ratio');
    s.value = '50';
  });
  await jsClick('#btn-meshopt-simplify');
  const mid = await trisOf(denseIdx);
  check('panel simplify reduced triangles', mid < before, `before=${before} after=${mid}`);
  const st = await text('#modify-status');
  check('modify status reports simplify', st && st.includes('Simplified'), st);

  await jsClick('#btn-meshopt-optimize');
  const after = await trisOf(denseIdx);
  check('optimize keeps mesh valid (tris > 0)', after > 0, `tris=${after}`);
  const st2 = await text('#modify-status');
  check('modify status reports optimize', st2 && st2.includes('Optimized'), st2);
}

// ---------------------------------------------------------------------------
console.log('9. 3MF export + project save (browser blob path)');
{
  await jsClick('#btn-export-3mf');
  await page.waitForFunction(
    () => /Exported|Cancelled|failed/.test(document.querySelector('#export-status').textContent),
    { timeout: 20000 });
  const expStatus = await text('#export-status');
  check('3MF export reports success', expStatus && expStatus.includes('Exported'), expStatus);

  await jsClick('#btn-project-save');
  await page.waitForFunction(
    () => /Saved|Cancelled|failed|empty/.test(document.querySelector('#project-status').textContent),
    { timeout: 20000 });
  const projStatus = await text('#project-status');
  check('project save reports success', projStatus && projStatus.includes('Saved'), projStatus);
}

// ---------------------------------------------------------------------------
console.log('10. Recent files + project panel state');
{
  const recent = await text('#recent-list');
  check('recent list renders (empty in browser test)', recent && recent.includes('No recent files'), recent);
  const autosave = await page.evaluate(() =>
    document.querySelector('#autosave-enabled').checked);
  check('autosave checkbox defaults on', autosave === true);
}

// ---------------------------------------------------------------------------
console.log('11. Help dots for new features');
{
  const dots = await page.evaluate(() => {
    const count = (sel) => document.querySelectorAll(sel).length;
    return {
      crossSection: !!document.querySelector('#panel-cross-section .help-dot'),
      recentFiles: !!document.querySelector('#panel-recent-files .help-dot'),
      project: !!document.querySelector('#panel-project .help-dot'),
      threads: !!document.querySelector('#panel-threads .help-dot'),
      printBed: !!document.querySelector('#panel-print-bed .help-dot'),
      printability: !!document.querySelector('#panel-printability .help-dot'),
      batchOps: !!document.querySelector('#panel-batch-ops .help-dot'),
      clipEnabled: !!document.querySelector('#clip-enabled')?.closest('label')?.querySelector('.help-dot'),
      threadSize: !!document.querySelector('#thread-size')?.closest('label')?.querySelector('.help-dot'),
      bedPreset: !!document.querySelector('#bed-preset')?.closest('label')?.querySelector('.help-dot'),
      meshoptRatio: !!document.querySelector('#meshopt-ratio')?.closest('label')?.querySelector('.help-dot'),
      btnThreadGen: !!document.querySelector('#btn-thread-generate')?.parentElement?.querySelector('.help-dot'),
      btnExport3mf: !!document.querySelector('#btn-export-3mf')?.parentElement?.querySelector('.help-dot'),
      total: count('.help-dot'),
    };
  });
  for (const [k, v] of Object.entries(dots)) {
    if (k === 'total') continue;
    check(`help dot: ${k}`, v === true);
  }
  check('total help dots grew (>= 150)', dots.total >= 150, `total=${dots.total}`);

  // Modal renders HELP.md with the new sections.
  const modalOk = await page.evaluate(() => {
    document.querySelector('#btn-help').click();
    const body = document.querySelector('#help-body');
    const txt = body.textContent;
    const ok = txt.includes('Threads') && txt.includes('Print bed') &&
      txt.includes('Printability') && txt.includes('Cross section') &&
      txt.includes('Batch ops') && txt.includes('Project');
    document.querySelector('#btn-help-close').click();
    return ok;
  });
  check('help modal contains new sections', modalOk);
}

// ---------------------------------------------------------------------------
console.log('12. Console errors');
{
  check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
}

await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);