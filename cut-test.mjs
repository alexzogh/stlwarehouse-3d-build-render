// Headless feature test: Cut toolbox, connectors, recommended cut, lithophane.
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
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-cut-profile',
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
  // Count triangles of the selected object.
  let tris = 0;
  obj.traverse((m) => {
    if (m.geometry) {
      const g = m.geometry;
      tris += (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
    }
  });
  return { objects: viewer.getObjects().length, tris };
});

// Helper: run a UI cut with the given cut type + connector, return pieces + status.
const runUICut = (cutType, connector) => page.evaluate(async (cutType, connector) => {
  const $ = (id) => document.getElementById(id);
  $('cut-type').value = cutType;
  $('cut-type').dispatchEvent(new Event('change'));
  $('cut-connector').value = connector;
  $('cut-connector').dispatchEvent(new Event('change'));
  $('btn-cut').click();
  await new Promise((r) => setTimeout(r, 400));
  const { viewer } = window.__psv;
  const objs = viewer.getObjects();
  let tris = 0;
  for (const o of objs) {
    o.traverse((m) => {
      if (m.geometry) {
        const g = m.geometry;
        tris += (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
      }
    });
  }
  return {
    pieces: objs.length,
    tris,
    status: $('cut-status').textContent,
    statusError: $('cut-status').classList.contains('error'),
  };
}, cutType, connector);

console.log('load:', JSON.stringify(await loadFresh()));

// --- Cut types ---------------------------------------------------------------
const cutResults = {};
for (const [type, connector, expectPieces] of [
  ['planar', 'none', 2],
  ['grid', 'none', 3],
  ['radial', 'none', 4],
  ['regional', 'none', 2],
  ['conic', 'none', 2],
  ['wormhole', 'none', 1],
  ['flexi', 'none', 2],
  ['puzzle', 'none', 2],
]) {
  await loadFresh();
  const r = await runUICut(type, connector);
  cutResults[type] = { ...r, expectPieces, pass: r.pieces === expectPieces && !r.statusError };
  console.log(`cut ${type}:`, JSON.stringify(cutResults[type]));
}

// --- Connectors (planar) -----------------------------------------------------
const connResults = {};
for (const connector of ['dowel', 'magnet', 'screw']) {
  await loadFresh();
  const plain = await runUICut('planar', 'none');
  await loadFresh();
  const withConn = await runUICut('planar', connector);
  connResults[connector] = {
    plainTris: plain.tris, connTris: withConn.tris,
    pieces: withConn.pieces, statusError: withConn.statusError,
    pass: withConn.pieces === 2 && !withConn.statusError && withConn.tris > plain.tris,
  };
  console.log(`connector ${connector}:`, JSON.stringify(connResults[connector]));
}

// --- Recommended cut ---------------------------------------------------------
await loadFresh();
const rec = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  $('btn-recommended-cut').click();
  await new Promise((r) => setTimeout(r, 2500));
  const { viewer } = window.__psv;
  return {
    pieces: viewer.getObjects().length,
    status: $('cut-status').textContent,
    statusError: $('cut-status').classList.contains('error'),
  };
});
console.log('recommended cut:', JSON.stringify(rec));
rec.pass = rec.pieces === 2 && !rec.statusError;

// --- Recommended cut analysis values ----------------------------------------
const recAnalysis = await page.evaluate(() => {
  const { viewer, build } = window.__psv;
  const obj = viewer.getObjects()[0];
  const res = build.analyzeRecommendedCut(obj, { thresholdDeg: 45, upAxis: 'y', samples: 7 });
  return {
    onePieceArea: res.onePieceArea,
    bestArea: res.bestArea,
    reductionPct: res.reductionPct,
    evaluated: res.evaluated,
    hasPlane: !!(res.normal && res.point),
  };
});
console.log('recommended analysis:', JSON.stringify(recAnalysis));

// --- Lithophane --------------------------------------------------------------
const litho = await page.evaluate(() => {
  const { build } = window.__psv;
  // Synthetic gradient image: 64x48, dark left -> bright right.
  const w = 64, h = 48;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = Math.round((x / (w - 1)) * 255);
      data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  // Use a real ImageData (width/height) — the exact shape the app passes from
  // canvas.getImageData — so this test exercises the production code path.
  const imageData = new ImageData(data, w, h);
  const mesh = build.lithophaneFromImage(imageData, {
    widthMm: 60, minThickness: 0.4, maxThickness: 2.5,
    curvatureX: 1, curvatureY: 0.5, borderMm: 3,
    keychainHole: true, keychainHoleRadius: 2, resolution: 64,
  });
  const g = mesh.geometry;
  const tris = (g.getIndex() ? g.getIndex().count : g.getAttribute('position').count) / 3;
  // Bounding box sanity: width ~60mm, thickness range within [min, max]+curve.
  g.computeBoundingBox();
  const bb = g.boundingBox;
  return {
    tris,
    widthMm: bb.max.x - bb.min.x,
    heightMm: bb.max.y - bb.min.y,
    zRange: [bb.min.z, bb.max.z],
    hasIndex: !!g.getIndex(),
  };
});
console.log('lithophane:', JSON.stringify(litho));
litho.pass = litho.tris > 100 && Math.abs(litho.widthMm - 60) < 1 && litho.hasIndex;

// --- Lithophane on a model surface -------------------------------------------
await loadFresh();
const lithoSurface = await page.evaluate(() => {
  const { build, viewer, THREE } = window.__psv;
  const sel = viewer.selected;
  let mesh = null;
  sel.traverse((o) => { if (!mesh && o.geometry) mesh = o; });
  const gBefore = mesh.geometry;
  const count = gBefore.getAttribute('position').count;
  // Snapshot positions before (the apply disposes the old geometry).
  const before = new Float32Array(count * 3);
  const pB = gBefore.getAttribute('position');
  for (let i = 0; i < count; i++) {
    before[i * 3] = pB.getX(i); before[i * 3 + 1] = pB.getY(i); before[i * 3 + 2] = pB.getZ(i);
  }
  gBefore.computeBoundingBox();
  const diag = gBefore.boundingBox.getSize(new THREE.Vector3()).length();

  // Gradient image: dark left -> bright right, 64x48.
  const w = 64, h = 48;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = Math.round((x / (w - 1)) * 255);
      data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  const reliefFraction = 0.05;
  // subdivide:false keeps the vertex count constant so displacement is measurable.
  build.lithophaneOnSurfaceMesh(mesh, new ImageData(data, w, h), {
    reliefFraction, mode: 'planar-xy', subdivide: false,
  });

  const posAfter = mesh.geometry.getAttribute('position');
  let moved = 0, maxDisp = 0;
  for (let i = 0; i < count; i++) {
    const dx = posAfter.getX(i) - before[i * 3];
    const dy = posAfter.getY(i) - before[i * 3 + 1];
    const dz = posAfter.getZ(i) - before[i * 3 + 2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > 1e-12) moved++;
    maxDisp = Math.max(maxDisp, Math.sqrt(d2));
  }
  const amplitude = reliefFraction * diag;
  return {
    count, moved, maxDisp, amplitude,
    sameCount: posAfter.count === count,
    valid: count > 0 && isFinite(maxDisp),
  };
});
console.log('litho surface:', JSON.stringify(lithoSurface));
// Displacement must occur, stay within the requested amplitude, and actually
// approach it (the darkest column has relief=1 -> displacement == amplitude).
lithoSurface.pass = lithoSurface.valid && lithoSurface.sameCount
  && lithoSurface.moved > 0
  && lithoSurface.maxDisp > lithoSurface.amplitude * 0.5
  && lithoSurface.maxDisp <= lithoSurface.amplitude * 1.05;

// --- Interactive lithophane placement (gizmo + live deformation + undo) ------
await loadFresh();
const placement = await page.evaluate(() => {
  const { viewer, sceneManager } = window.__psv;
  const tool = window.__psv.lithoPlacement;
  const sel = viewer.selected;
  let mesh = null;
  sel.traverse((o) => { if (!mesh && o.geometry) mesh = o; });

  // Snapshot the pristine geometry (the tool subdivides + deforms in place).
  const origCount = mesh.geometry.getAttribute('position').count;
  const origPos = new Float32Array(mesh.geometry.getAttribute('position').array);

  // Uniform-dark image -> relief = 1 everywhere, so every vertex inside the
  // region is displaced. Makes the region-limiting assertion unambiguous.
  const w = 32, h = 32;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const j = i * 4;
    data[j] = 0; data[j + 1] = 0; data[j + 2] = 0; data[j + 3] = 255;
  }
  const imageData = new ImageData(data, w, h);

  tool.start(imageData, { mode: 'planar-xy', reliefFraction: 0.05, invert: false });
  const startedActive = tool.active;
  const gizmoVisible = tool.group.visible;
  const hasHandles = !!tool.handles && tool.handles.length === 4;

  // Start subdivides for detail and applies the full-region deformation.
  const geo = mesh.geometry;
  const count = geo.getAttribute('position').count;
  const subdivided = count > origCount;
  const base = tool.meshData[0].basePositions;
  const cur = geo.getAttribute('position').array;
  const countMoved = () => {
    let n = 0;
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const dx = cur[i3] - base[i3], dy = cur[i3 + 1] - base[i3 + 1], dz = cur[i3 + 2] - base[i3 + 2];
      if (dx * dx + dy * dy + dz * dz > 1e-14) n++;
    }
    return n;
  };
  const movedFull = countMoved();

  // Shrink the region to a small central patch and re-deform: only vertices
  // inside the patch may move.
  tool.region.halfU *= 0.2;
  tool.region.halfV *= 0.2;
  tool._updateDeformation();
  const movedRegion = countMoved();
  const regionLimited = movedRegion > 0 && movedRegion < movedFull;

  // Commit hands back the final geometry and restores the original on the mesh.
  const finals = tool.commit();
  const committedCount = finals.length === 1 ? finals[0].geometry.getAttribute('position').count : 0;
  const meshRestoredToOrig = mesh.geometry.getAttribute('position').count === origCount;
  const toolInactive = !tool.active && !tool.group.visible;

  // Apply the final geometry as one undoable step (mirrors the UI handler).
  sceneManager.mutate(() => {
    for (const { mesh: m, geometry } of finals) {
      if (m.geometry && m.geometry !== geometry) m.geometry.dispose();
      m.geometry = geometry;
    }
  });
  const appliedCount = mesh.geometry.getAttribute('position').count;

  // Undo must restore the pristine geometry exactly.
  sceneManager.undo();
  const afterUndoCount = mesh.geometry.getAttribute('position').count;
  let undoMatchesOrig = afterUndoCount === origCount;
  if (undoMatchesOrig) {
    const p = mesh.geometry.getAttribute('position').array;
    for (let i = 0; i < origCount * 3; i++) {
      if (Math.abs(p[i] - origPos[i]) > 1e-6) { undoMatchesOrig = false; break; }
    }
  }

  return {
    startedActive, gizmoVisible, hasHandles,
    origCount, count, subdivided, movedFull, movedRegion, regionLimited,
    committedCount, meshRestoredToOrig, toolInactive, appliedCount,
    afterUndoCount, undoMatchesOrig,
  };
});
console.log('litho placement:', JSON.stringify(placement));
placement.pass = placement.startedActive && placement.gizmoVisible && placement.hasHandles
  && placement.subdivided && placement.movedFull > 0
  && placement.regionLimited
  && placement.meshRestoredToOrig && placement.toolInactive
  && placement.appliedCount === placement.committedCount && placement.committedCount > placement.origCount
  && placement.afterUndoCount === placement.origCount && placement.undoMatchesOrig;

// --- Cancel path: restores the original geometry ------------------------------
await loadFresh();
const placementCancel = await page.evaluate(() => {
  const { viewer } = window.__psv;
  const tool = window.__psv.lithoPlacement;
  const sel = viewer.selected;
  let mesh = null;
  sel.traverse((o) => { if (!mesh && o.geometry) mesh = o; });
  const origCount = mesh.geometry.getAttribute('position').count;
  const origPos = new Float32Array(mesh.geometry.getAttribute('position').array);

  const w = 16, h = 16;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const j = i * 4; data[j + 3] = 255; }
  tool.start(new ImageData(data, w, h), { mode: 'planar-xz', reliefFraction: 0.05 });
  const deformed = mesh.geometry.getAttribute('position').count !== origCount;
  tool.cancel();
  const restoredCount = mesh.geometry.getAttribute('position').count === origCount;
  let restoredExact = restoredCount;
  if (restoredCount) {
    const p = mesh.geometry.getAttribute('position').array;
    for (let i = 0; i < origCount * 3; i++) {
      if (Math.abs(p[i] - origPos[i]) > 1e-6) { restoredExact = false; break; }
    }
  }
  return { deformed, restoredCount, restoredExact, inactive: !tool.active };
});
console.log('litho placement cancel:', JSON.stringify(placementCancel));
placementCancel.pass = placementCancel.deformed && placementCancel.restoredCount
  && placementCancel.restoredExact && placementCancel.inactive;

// --- Undo after cut ----------------------------------------------------------
await loadFresh();
await runUICut('planar', 'none');
const undo = await page.evaluate(() => {
  const { sceneManager, viewer } = window.__psv;
  const before = viewer.getObjects().length;
  sceneManager.undo();
  const afterUndo = viewer.getObjects().length;
  sceneManager.redo();
  const afterRedo = viewer.getObjects().length;
  return { before, afterUndo, afterRedo };
});
console.log('undo/redo after cut:', JSON.stringify(undo));
undo.pass = undo.before === 2 && undo.afterUndo === 1 && undo.afterRedo === 2;

// --- Help dots for new controls ----------------------------------------------
const helpDots = await page.evaluate(() => {
  const ids = ['cut-type', 'cut-axis', 'cut-connector', 'cut-conn-size',
    'litho-width', 'litho-min-t', 'litho-res'];
  const out = {};
  for (const id of ids) {
    const el = document.getElementById(id);
    const label = el && el.closest('label');
    out[id] = !!(label && label.querySelector('.help-dot'));
  }
  out.btnCut = !!document.querySelector('#btn-cut + .help-dot') ||
    !!document.getElementById('btn-cut')?.parentElement?.querySelector('.help-dot[data-help="cut-run"]');
  out.btnRec = !!document.getElementById('btn-recommended-cut')?.parentElement?.querySelector('.help-dot[data-help="cut-recommended"]');
  out.btnPlace = !!document.getElementById('btn-litho-place')?.parentElement?.querySelector('.help-dot[data-help="litho-place"]');
  out.panels = [...document.querySelectorAll('.panel summary h2')]
    .filter((h) => ['Cut', 'Lithophane'].includes(h.textContent.trim()))
    .every((h) => h.parentElement.querySelector('.help-dot'));
  return out;
});
console.log('help dots:', JSON.stringify(helpDots));

// --- Verdict ------------------------------------------------------------------
const allPass = Object.values(cutResults).every((r) => r.pass)
  && Object.values(connResults).every((r) => r.pass)
  && rec.pass && litho.pass && lithoSurface.pass && placement.pass && placementCancel.pass && undo.pass
  && Object.values(helpDots).every(Boolean);

console.log('\n=== CONSOLE ERRORS ===');
console.log(errors.length ? errors.join('\n') : '(none)');
console.log(allPass ? '\nALL CUT/LITHO TESTS PASSED' : '\nSOME TESTS FAILED');

await browser.close();
process.exit(allPass && !errors.length ? 0 : 1);