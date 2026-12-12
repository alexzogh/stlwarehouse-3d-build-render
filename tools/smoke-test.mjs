// Headless smoke test for STLWarehouse 3d build and render.
// Boots the built app, exercises Build tools (primitives, boolean, split,
// extrude, text, emboss, smooth, repair, undo/redo), the Texture pipeline
// (pattern, displacement, subdivision, decimation, binary STL export) and
// the Render section (materials, lighting, capture).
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
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-smoke-profile',
    '--disable-gpu-sandbox',
  ],
});

const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });

const errors = [];
const warnings = [];
page.on('console', (msg) => {
  const t = msg.type();
  if (t === 'error') errors.push(msg.text());
  else if (t === 'warning') warnings.push(msg.text());
});
page.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));
page.on('requestfailed', (req) => {
  const u = req.url();
  if (!u.includes('__TAURI')) errors.push(`REQFAIL: ${u} ${req.failure()?.errorText}`);
});

console.log('goto', URL);
await page.goto(URL, { waitUntil: 'networkidle0', timeout: 30000 });
await page.waitForFunction('window.__psv !== undefined', { timeout: 15000 });
console.log('app booted');
await new Promise((r) => setTimeout(r, 2500));

// --- Section tabs -----------------------------------------------------------
const tabs = await page.evaluate(() => {
  const results = {};
  const click = (name) => {
    document.querySelector(`#section-tabs .tab[data-section="${name}"]`).click();
    results[name] = {
      build: !document.getElementById('section-build').classList.contains('hidden'),
      render: !document.getElementById('section-render').classList.contains('hidden'),
      texture: !document.getElementById('section-texture').classList.contains('hidden'),
    };
  };
  click('render');
  click('texture');
  click('build');
  return results;
});
console.log('tabs:', JSON.stringify(tabs));
if (!tabs.build.build || tabs.build.render || tabs.build.texture) {
  errors.push(`tab switching failed: ${JSON.stringify(tabs)}`);
}

// --- Load a model ------------------------------------------------------------
const loadResult = await page.evaluate(async () => {
  try {
    const resp = await fetch('/models/suzanne.stl');
    const buf = await resp.arrayBuffer();
    const { viewer } = window.__psv;
    await viewer.loadModel(buf, 'suzanne.stl');
    viewer.applyMaterial();
    return { ok: true, objects: viewer.getObjects().length };
  } catch (e) {
    return { ok: false, error: String((e && e.stack) || e) };
  }
});
console.log('load suzanne:', JSON.stringify(loadResult));
if (!loadResult.ok) errors.push(`model load failed: ${loadResult.error}`);

// --- Build: primitives + boolean ----------------------------------------------
const buildTest = await page.evaluate(() => {
  try {
    const { THREE, viewer, sceneManager, build } = window.__psv;
    const out = {};
    const trisOf = (geo) => {
      const idx = geo.getIndex();
      return (idx ? idx.count : geo.getAttribute('position').count) / 3;
    };

    // Two overlapping boxes.
    const boxA = build.makePrimitive('box');
    const boxB = build.makePrimitive('box');
    boxB.position.set(0.9, 0, 0);
    sceneManager.mutate(() => {
      viewer.addObject(boxA, 'BoxA');
      viewer.addObject(boxB, 'BoxB', { select: false });
    });
    out.objectsAfterAdd = viewer.getObjects().length;

    // Union: volume should be larger than one box.
    viewer.setSelected(boxA);
    const uni = build.booleanObjects(boxA, boxB, 'union');
    out.unionTris = trisOf(uni.geometry);

    // Subtract on fresh boxes.
    const boxC = build.makePrimitive('box');
    const boxD = build.makePrimitive('box');
    boxD.position.set(0.9, 0, 0);
    const sub = build.booleanObjects(boxC, boxD, 'subtract');
    out.subtractTris = trisOf(sub.geometry);
    out.intersectTris = (() => {
      const i = build.booleanObjects(build.makePrimitive('box'), (() => {
        const b = build.makePrimitive('box');
        b.position.set(0.9, 0, 0);
        return b;
      })(), 'intersect');
      return trisOf(i.geometry);
    })();

    // Split a box horizontally.
    const boxE = build.makePrimitive('box');
    viewer.addObject(boxE, 'BoxE');
    const box = new THREE.Box3().setFromObject(boxE);
    const center = box.getCenter(new THREE.Vector3());
    const parts = build.splitObject(boxE, center, new THREE.Vector3(0, 1, 0), 'both');
    out.splitParts = [!!parts.top, !!parts.bottom];

    // Face extrude on a box.
    const boxF = build.makePrimitive('box');
    const prism = build.extrudeFace(boxF, 0, 0.3);
    out.extrudePrismTris = prism ? prism.geometry.getAttribute('position').count / 3 : 0;

    // Text mesh + emboss.
    const textMesh = build.makeTextMesh('Hi', { size: 0.4, depth: 0.1 });
    out.textTris = textMesh.geometry.getAttribute('position').count / 3;
    const imageData = build.textToImageData('AB', { fontSize: 64 });
    const boxG = build.makePrimitive('box', { segments: 24 });
    build.embossMesh(boxG, imageData, { depth: 0.05, axis: 'top' });
    out.embossOk = boxG.geometry.getAttribute('position').count > 0;

    // Smooth + repair + inspect via the scene wrappers.
    const sph = build.makePrimitive('sphere');
    sceneManager.mutate(() => viewer.addObject(sph, 'SmoothSphere'));
    viewer.setSelected(sph);
    const smoothTouched = build.smoothSelected(sceneManager, { iterations: 4 });
    const repairReport = build.repairSelected(sceneManager);
    const inspect = build.inspectSelected(sceneManager);
    out.smoothTouched = smoothTouched;
    out.repairReport = repairReport;
    out.inspect = inspect;
    return { ok: true, ...out };
  } catch (e) {
    return { ok: false, error: String((e && e.stack) || e) };
  }
});
console.log('build tools:', JSON.stringify(buildTest));
if (!buildTest.ok) errors.push(`build tools failed: ${buildTest.error}`);
if (buildTest.unionTris <= 0 || buildTest.subtractTris <= 0 || buildTest.intersectTris <= 0) {
  errors.push(`boolean produced degenerate results: ${JSON.stringify(buildTest)}`);
}
if (buildTest.splitParts[0] !== true || buildTest.splitParts[1] !== true) {
  errors.push(`split failed: ${JSON.stringify(buildTest.splitParts)}`);
}
if (buildTest.extrudePrismTris < 8) errors.push('face extrude produced too few triangles');
if (buildTest.smoothTouched !== 1) errors.push(`smooth touched ${buildTest.smoothTouched} meshes (expected 1)`);
if (!buildTest.inspect || buildTest.inspect.triangles <= 0) {
  errors.push(`inspect report invalid: ${JSON.stringify(buildTest.inspect)}`);
}

// --- Build: undo/redo ----------------------------------------------------------
// Undo steps back one mutation at a time; walk the stack until objects were
// removed, then redo everything back to the original count.
const undoTest = await page.evaluate(() => {
  try {
    const { viewer, sceneManager } = window.__psv;
    const before = viewer.getObjects().length;
    const counts = [before];
    for (let i = 0; i < 12 && sceneManager.history.canUndo; i++) {
      sceneManager.undo();
      counts.push(viewer.getObjects().length);
    }
    const min = Math.min(...counts);
    for (let i = 0; i < 12 && sceneManager.history.canRedo; i++) {
      sceneManager.redo();
    }
    const afterRedo = viewer.getObjects().length;
    return { ok: true, before, counts, min, afterRedo };
  } catch (e) {
    return { ok: false, error: String((e && e.stack) || e) };
  }
});
console.log('undo/redo:', JSON.stringify(undoTest));
if (!undoTest.ok || undoTest.min >= undoTest.before || undoTest.afterRedo !== undoTest.before) {
  errors.push(`undo/redo failed: ${JSON.stringify(undoTest)}`);
}

// --- Texture pipeline -----------------------------------------------------------
const textureTest = await page.evaluate(async () => {
  try {
    const { THREE, viewer, sceneManager, texture, build } = window.__psv;

    // Source pattern.
    const canvas = texture.renderPattern('honeycomb');

    // Build a dense plane to displace.
    const geo = new THREE.PlaneGeometry(2, 2, 64, 64);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
    const group = new THREE.Group();
    group.add(mesh);
    sceneManager.mutate(() => viewer.addObject(group, 'TextureTarget'));

    // Subdivide once, displace, decimate.
    const subdiv = texture.subdivideGeometry(geo, 1);
    const beforeTris = subdiv.getIndex().count / 3;

    // Heightmap from the pattern canvas via the app's own module graph:
    // use the exposed applyDisplacement with a heightmap built inline.
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hm = { width: img.width, height: img.height, data: new Float32Array(img.width * img.height) };
    for (let i = 0; i < hm.data.length; i++) {
      const j = i * 4;
      hm.data[i] = (img.data[j] * 0.299 + img.data[j + 1] * 0.587 + img.data[j + 2] * 0.114) / 255;
    }
    const displaced = texture.applyDisplacement(subdiv, [{ heightmap: hm, mode: 'planar-xy', scale: 1, offset: [0, 0] }], { amplitude: 0.15 });
    const decimated = texture.decimateGeometry(subdiv, Math.floor(beforeTris / 2));
    const afterTris = decimated.getIndex().count / 3;

    // Binary STL export of the displaced mesh.
    const stlMesh = new THREE.Mesh(decimated, new THREE.MeshStandardMaterial());
    const stl = texture.objectToBinarySTL(stlMesh);
    const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    const stlTris = view.getUint32(80, true);
    const headerOk = String.fromCharCode(...stl.slice(0, 20)).startsWith('STLWarehouse');
    const sizeOk = stl.length === 84 + stlTris * 50;

    return {
      ok: true, displaced, beforeTris, afterTris,
      stlTris, headerOk, sizeOk, stlSize: stl.length,
    };
  } catch (e) {
    return { ok: false, error: String((e && e.stack) || e) };
  }
});
console.log('texture pipeline:', JSON.stringify(textureTest));
if (!textureTest.ok) errors.push(`texture pipeline failed: ${textureTest.error}`);
if (textureTest.afterTris >= textureTest.beforeTris) {
  errors.push(`decimation did not reduce triangles: ${JSON.stringify(textureTest)}`);
}
if (!textureTest.headerOk || !textureTest.sizeOk) {
  errors.push(`binary STL invalid: ${JSON.stringify(textureTest)}`);
}

// --- Render section ---------------------------------------------------------------
for (const mode of ['WIREFRAME', 'PBR', 'PARTS']) {
  const r = await page.evaluate((m) => {
    try {
      const { materials, viewer } = window.__psv;
      materials.setMode(m);
      viewer.applyMaterial();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }, mode);
  console.log(`material mode ${mode}:`, JSON.stringify(r));
  if (!r.ok) errors.push(`material mode ${mode}: ${r.error}`);
}

const lighting = await page.evaluate(async () => {
  try {
    const { lighting, materials, viewer } = window.__psv;
    const env = await lighting.setPreset('STUDIO');
    materials.setEnv(env, 1.0);
    viewer.applyMaterial();
    return { ok: !!env };
  } catch (e) {
    return { ok: false, error: String((e && e.stack) || e) };
  }
});
console.log('lighting STUDIO:', JSON.stringify(lighting));
if (!lighting.ok) errors.push(`lighting failed: ${lighting.error}`);

const capture = await page.evaluate(async () => {
  try {
    const blob = await window.__psv.viewer.captureFrame();
    return { ok: !!blob, size: blob ? blob.size : 0 };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});
console.log('captureFrame:', JSON.stringify(capture));
if (!capture.ok) errors.push(`capture failed: ${capture.error}`);

await new Promise((r) => setTimeout(r, 800));
await page.screenshot({ path: 'D:\\REA\\sbr-smoke-screenshot.png' });
console.log('screenshot saved');

console.log('\n=== CONSOLE ERRORS ===');
console.log(errors.length ? errors.join('\n') : '(none)');
console.log('\n=== CONSOLE WARNINGS (first 10) ===');
console.log(warnings.slice(0, 10).join('\n') || '(none)');

await browser.close();
process.exit(errors.length > 0 ? 1 : 0);