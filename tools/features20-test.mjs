// Headless feature test: the "next 20 features" batch (batch 2).
// Covers, end-to-end through the real UI wiring + __psv hook:
//   1 multi-select, 2 align & distribute, 3 mirror, 4 array, 5 exploded view,
//   6 capped section, 7 auto-repair, 8 voxel remesh, 9 heightmap terrain,
//  10 fits calculator, 11 auto-orient, 12 raft & brim, 13 multi-format export,
//  14 x-ray, 15 wireframe overlay, 16 overhang heatmap, 17 camera views &
//  bookmarks, 18 object search & reorder, 19 snap to grid, 20 context menu /
//  command palette / history timeline. Plus help-dot coverage and F1.
// Requires: `npx vite preview --port 4174 --strictPort` running.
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
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-features20-profile',
    '--disable-gpu-sandbox',
  ],
});

const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });

const errors = [];
page.on('console', (msg) => {
  if (msg.type() !== 'error') return;
  const t = msg.text();
  // Headless Chrome blocks programmatic blob downloads; expected here (the
  // desktop app uses the native save dialog instead).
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

// Poll a status element until its text matches a pattern (async ops).
async function waitForStatus(sel, pattern, timeoutMs = 20000) {
  try {
    await page.waitForFunction(
      ([s, p]) => {
        const el = document.querySelector(s);
        return !!el && new RegExp(p).test(el.textContent);
      },
      { timeout: timeoutMs, polling: 100 },
      [sel, pattern],
    );
    return true;
  } catch {
    return false;
  }
}

// Add a box at a known position (no normalize) and return the object count.
const addBoxAt = (name, x, y, z) => page.evaluate(([name, x, y, z]) => {
  const { sceneManager, viewer, build } = window.__psv;
  const mesh = build.makePrimitive('box', { segments: 1 });
  sceneManager.mutate(() => viewer.addObject(mesh, name, { normalize: false }));
  const obj = viewer.getObjects().find((o) => o.userData.sceneName === name);
  if (obj) obj.position.set(x, y, z);
  return viewer.getObjects().length;
}, [name, x, y, z]);

const objCount = () => page.evaluate(() => window.__psv.viewer.getObjects().length);

// Find a top-level object by scene name and run a callback on it in-page.
const withObj = (name, fnBody) => page.evaluate(([name, fnBody]) => {
  const { viewer } = window.__psv;
  const obj = viewer.getObjects().find((o) => o.userData.sceneName === name);
  if (!obj) throw new Error(`object not found: ${name}`);
  // eslint-disable-next-line no-new-func
  return new Function('obj', 'viewer', `return (${fnBody})(obj, viewer);`)(obj, viewer);
}, [name, fnBody]);

// World-space bbox of a top-level object, as a plain array.
const worldBox = (name) => withObj(name, `(obj) => {
  const THREE = window.__psv.THREE;
  const b = new THREE.Box3().setFromObject(obj);
  return { min: b.min.toArray(), max: b.max.toArray() };
}`);

// ===========================================================================
console.log('1. Multi-select');
{
  await addBoxAt('A', 0, 0, 0);
  await addBoxAt('B', 2, 0, 0);
  await addBoxAt('C', 4, 0, 0);

  const r = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const objs = viewer.getObjects();
    const a = objs.find((o) => o.userData.sceneName === 'A');
    const b = objs.find((o) => o.userData.sceneName === 'B');
    viewer.setSelected(a);
    viewer.toggleSelect(b);
    return {
      setSize: viewer.selectedSet.size,
      listLen: viewer.getSelectedList().length,
      primaryIsB: viewer.selected === b,
    };
  });
  check('toggleSelect adds to selection', r.setSize === 2 && r.listLen === 2, JSON.stringify(r));
  check('primary selection follows last toggle', r.primaryIsB);

  // Ctrl+click a row in the object list toggles that object out.
  const rowToggle = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const rows = [...document.querySelectorAll('#object-list .object-item')];
    const rowB = rows.find((el) => el.textContent.includes('B'));
    if (!rowB) return { found: false };
    rowB.dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true }));
    const b = viewer.getObjects().find((o) => o.userData.sceneName === 'B');
    const inSet = viewer.selectedSet.has(b);
    rowB.dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true }));
    return { found: true, removed: !inSet, restored: viewer.selectedSet.has(b) };
  });
  check('Ctrl+click row toggles selection', rowToggle.found && rowToggle.removed && rowToggle.restored,
    JSON.stringify(rowToggle));

  // Selection helpers: one BoxHelper per selected object.
  const helpers = await page.evaluate(() => {
    const { viewer } = window.__psv;
    viewer.setSelected(viewer.getObjects().find((o) => o.userData.sceneName === 'A'));
    viewer.toggleSelect(viewer.getObjects().find((o) => o.userData.sceneName === 'B'));
    return viewer.selectionHelpers.length;
  });
  check('one selection helper per selected object', helpers === 2, `helpers=${helpers}`);
}

// ===========================================================================
console.log('2. Align & distribute');
{
  // Select A, B, C and align min X to the selection.
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    const names = ['A', 'B', 'C'];
    viewer.setSelected(null);
    for (const n of names) {
      const o = viewer.getObjects().find((x) => x.userData.sceneName === n);
      viewer.toggleSelect(o);
    }
  });
  await jsClick('#btn-align-x-min');
  const aligned = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const THREE = window.__psv.THREE;
    const minXs = ['A', 'B', 'C'].map((n) => {
      const o = viewer.getObjects().find((x) => x.userData.sceneName === n);
      return new THREE.Box3().setFromObject(o).min.x;
    });
    return { spread: Math.max(...minXs) - Math.min(...minXs), status: document.getElementById('align-status').textContent };
  });
  check('align min X: all min.x equal', aligned.spread < 1e-6, JSON.stringify(aligned));
  check('align status reported', /Aligned 3/.test(aligned.status), aligned.status);

  // Distribute X: equal gaps.
  await jsClick('#btn-distribute-x');
  const dist = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const THREE = window.__psv.THREE;
    const boxes = ['A', 'B', 'C'].map((n) => {
      const o = viewer.getObjects().find((x) => x.userData.sceneName === n);
      return new THREE.Box3().setFromObject(o);
    }).sort((p, q) => p.min.x - q.min.x);
    const gap1 = boxes[1].min.x - boxes[0].max.x;
    const gap2 = boxes[2].min.x - boxes[1].max.x;
    return { gap1, gap2, equal: Math.abs(gap1 - gap2) < 1e-6 };
  });
  check('distribute X: equal gaps', dist.equal, JSON.stringify(dist));

  // Center on origin (X/Z).
  await jsClick('#btn-center-xz');
  const centered = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const THREE = window.__psv.THREE;
    const union = new THREE.Box3();
    for (const n of ['A', 'B', 'C']) {
      const o = viewer.getObjects().find((x) => x.userData.sceneName === n);
      union.union(new THREE.Box3().setFromObject(o));
    }
    const c = union.getCenter(new THREE.Vector3());
    return { x: c.x, z: c.z };
  });
  check('center XZ: combined center at origin', Math.abs(centered.x) < 1e-6 && Math.abs(centered.z) < 1e-6,
    JSON.stringify(centered));

  // World-origin reference: align min X to 0.
  await page.evaluate(() => { document.getElementById('align-reference-world').checked = true; });
  await jsClick('#btn-align-x-min');
  const worldAlign = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const THREE = window.__psv.THREE;
    return Math.max(...['A', 'B', 'C'].map((n) => {
      const o = viewer.getObjects().find((x) => x.userData.sceneName === n);
      return new THREE.Box3().setFromObject(o).min.x;
    }));
  });
  check('align to world origin: min.x = 0', Math.abs(worldAlign) < 1e-6, `min.x=${worldAlign}`);
  await page.evaluate(() => { document.getElementById('align-reference-world').checked = false; });
}

// ===========================================================================
console.log('3. Mirror');
{
  await addBoxAt('M', 2, 0, 0);
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    viewer.setSelected(viewer.getObjects().find((o) => o.userData.sceneName === 'M'));
    document.getElementById('mirror-axis').value = 'x';
    document.getElementById('mirror-through').value = 'world';
  });
  await jsClick('#btn-mirror');
  const mirrored = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const THREE = window.__psv.THREE;
    const o = viewer.getObjects().find((x) => x.userData.sceneName === 'M');
    const b = new THREE.Box3().setFromObject(o);
    const c = b.getCenter(new THREE.Vector3());
    let nan = 0;
    o.traverse((m) => {
      if (!m.geometry) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.array.length; i++) if (!Number.isFinite(pos.array[i])) nan++;
    });
    return { cx: c.x, nan, status: document.getElementById('mirror-status').textContent };
  });
  check('mirror through world X: center flips to -x', mirrored.cx < -1, JSON.stringify(mirrored));
  check('mirror: no NaN', mirrored.nan === 0);
  check('mirror status reported', /Mirrored/.test(mirrored.status), mirrored.status);

  const before = await objCount();
  await jsClick('#btn-mirror-copy');
  const after = await objCount();
  check('mirror as copy adds an object', after === before + 1, `${before} -> ${after}`);
  const copyName = await page.evaluate(() =>
    window.__psv.viewer.getObjects().some((o) => /mirror/i.test(o.userData.sceneName || '')));
  check('mirror copy is named', copyName);
}

// ===========================================================================
console.log('4. Array');
{
  // Distinct source objects per pattern: linear/stack copies are named
  // "NAME 2,3,...", radial copies "NAME r2..rN".
  await addBoxAt('AL', 0, 0, 0);
  await addBoxAt('AR', 0, 0, 0);
  await addBoxAt('AS', 0, 0, 0);

  // Linear: count 4, step X 1 => 3 copies at x = 1, 2, 3.
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    viewer.setSelected(viewer.getObjects().find((o) => o.userData.sceneName === 'AL'));
    document.getElementById('array-type').value = 'linear';
    document.getElementById('array-type').dispatchEvent(new Event('change'));
    document.getElementById('array-count').value = '4';
    document.getElementById('array-step-x').value = '1';
    document.getElementById('array-step-y').value = '0';
    document.getElementById('array-step-z').value = '0';
  });
  await jsClick('#btn-array-generate');
  const lin = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const copies = viewer.getObjects().filter((o) => /^AL \d+$/.test(o.userData.sceneName || ''));
    const xs = copies.map((c) => c.position.x).sort((p, q) => p - q);
    return { n: copies.length, xs, status: document.getElementById('array-status').textContent };
  });
  check('linear array: 3 copies', lin.n === 3, JSON.stringify(lin));
  check('linear array: 1-unit spacing',
    lin.xs.length === 3 && Math.abs(lin.xs[1] - lin.xs[0] - 1) < 1e-6 && Math.abs(lin.xs[2] - lin.xs[1] - 1) < 1e-6,
    JSON.stringify(lin.xs));
  check('linear array status', /Added 3 copies/.test(lin.status), lin.status);

  // Radial: count 6, radius 2 => 5 copies at radius ~2 from the Y axis.
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    viewer.setSelected(viewer.getObjects().find((o) => o.userData.sceneName === 'AR'));
    document.getElementById('array-type').value = 'radial';
    document.getElementById('array-type').dispatchEvent(new Event('change'));
    document.getElementById('array-count').value = '6';
    document.getElementById('array-radial-angle').value = '360';
    document.getElementById('array-radial-radius').value = '2';
    document.getElementById('array-radial-axis').value = 'y';
  });
  await jsClick('#btn-array-generate');
  const rad = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const THREE = window.__psv.THREE;
    const copies = viewer.getObjects().filter((o) => /^AR r\d+$/.test(o.userData.sceneName || ''));
    const radii = copies.map((c) => {
      const b = new THREE.Box3().setFromObject(c);
      const ctr = b.getCenter(new THREE.Vector3());
      return Math.hypot(ctr.x, ctr.z);
    });
    return { n: copies.length, minR: Math.min(...radii), maxR: Math.max(...radii) };
  });
  check('radial array: 5 copies', rad.n === 5, JSON.stringify(rad));
  check('radial array: ring radius 2',
    rad.n === 5 && Math.abs(rad.minR - 2) < 0.2 && Math.abs(rad.maxR - 2) < 0.2, JSON.stringify(rad));

  // Stack: count 3, gap 0.5 => 2 copies stacked upward (step = height + gap).
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    viewer.setSelected(viewer.getObjects().find((o) => o.userData.sceneName === 'AS'));
    document.getElementById('array-type').value = 'stack';
    document.getElementById('array-type').dispatchEvent(new Event('change'));
    document.getElementById('array-count').value = '3';
    document.getElementById('array-stack-gap').value = '0.5';
  });
  await jsClick('#btn-array-generate');
  const stack = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const copies = viewer.getObjects().filter((o) => /^AS \d+$/.test(o.userData.sceneName || ''));
    const ys = copies.map((c) => c.position.y).sort((p, q) => p - q);
    return { n: copies.length, ys };
  });
  check('stack array: 2 copies', stack.n === 2, JSON.stringify(stack));
  check('stack array: stacked upward', stack.ys.length === 2 && stack.ys[1] > stack.ys[0], JSON.stringify(stack.ys));
}

// ===========================================================================
console.log('5. Exploded view');
{
  // Snapshot positions of all objects, then spread.
  const before = await page.evaluate(() => {
    const { viewer } = window.__psv;
    return viewer.getObjects().map((o) => o.position.toArray());
  });
  await page.evaluate(() => {
    const el = document.getElementById('explode-factor');
    el.value = '0.6';
    el.dispatchEvent(new Event('input'));
  });
  const spread = await page.evaluate((before) => {
    const { viewer } = window.__psv;
    const objs = viewer.getObjects();
    let moved = 0;
    objs.forEach((o, i) => {
      const p = o.position;
      if (Math.abs(p.x - before[i][0]) > 1e-6 || Math.abs(p.y - before[i][1]) > 1e-6 || Math.abs(p.z - before[i][2]) > 1e-6) moved++;
    });
    return { moved, total: objs.length, status: document.getElementById('explode-status').textContent };
  }, before);
  check('explode: objects moved', spread.moved > 0, JSON.stringify(spread));
  check('explode status reported', /Spread 60%/.test(spread.status), spread.status);

  // Reset reassembles.
  await jsClick('#btn-explode-reset');
  const restored = await page.evaluate((before) => {
    const { viewer } = window.__psv;
    const objs = viewer.getObjects();
    let allBack = objs.length === before.length;
    if (allBack) {
      objs.forEach((o, i) => {
        const p = o.position;
        if (Math.abs(p.x - before[i][0]) > 1e-6 || Math.abs(p.y - before[i][1]) > 1e-6 || Math.abs(p.z - before[i][2]) > 1e-6) allBack = false;
      });
    }
    return { allBack, status: document.getElementById('explode-status').textContent };
  }, before);
  check('explode reset: positions restored', restored.allBack, JSON.stringify(restored));
  check('explode reset status', /Reassembled/.test(restored.status), restored.status);
}

// ===========================================================================
console.log('6. Capped section');
{
  await addBoxAt('SEC', 0, 0, 0);
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    viewer.setSelected(viewer.getObjects().find((o) => o.userData.sceneName === 'SEC'));
    document.getElementById('section-axis').value = 'y';
    document.getElementById('section-fraction').value = '0.75';
    document.getElementById('section-keep').value = 'below';
  });
  const before = await objCount();
  await jsClick('#btn-section-cap');
  const done = await waitForStatus('#section-cap-status', 'Capped section added|Section failed');
  const sec = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const THREE = window.__psv.THREE;
    const obj = viewer.getObjects().find((o) => o.userData.sceneName === 'Section');
    if (!obj) return { found: false };
    const b = new THREE.Box3().setFromObject(obj);
    let nan = 0;
    obj.traverse((m) => {
      if (!m.geometry) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.array.length; i++) if (!Number.isFinite(pos.array[i])) nan++;
    });
    return { found: true, maxY: b.max.y, minY: b.min.y, nan, status: document.getElementById('section-cap-status').textContent };
  });
  check('section cap: object added', done && sec.found, JSON.stringify(sec));
  // Box is 1.4^3 centered at origin (min.y=-0.7); cut at 0.75 => y = -0.7 + 0.75*1.4 = 0.35.
  check('section cap: cut at 0.75 of bbox (max.y = 0.35)', sec.found && Math.abs(sec.maxY - 0.35) < 1e-3,
    `maxY=${sec.maxY}`);
  check('section cap: no NaN', sec.found && sec.nan === 0);
  check('section cap: object count +1', (await objCount()) === before + 1);
}

// ===========================================================================
console.log('7. Auto-repair');
{
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    viewer.setSelected(viewer.getObjects().find((o) => o.userData.sceneName === 'SEC'));
  });
  await jsClick('#btn-auto-repair');
  const rep = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const o = viewer.getObjects().find((x) => x.userData.sceneName === 'SEC');
    let verts = 0;
    o.traverse((m) => { if (m.geometry) verts += m.geometry.getAttribute('position').count; });
    return { verts, status: document.getElementById('modify-status').textContent };
  });
  check('auto-repair: geometry survives', rep.verts > 0, JSON.stringify(rep));
  check('auto-repair status reported', /Repaired|Nothing to repair/.test(rep.status), rep.status);
}

// ===========================================================================
console.log('8. Voxel remesh');
{
  const before = await objCount();
  await page.evaluate(() => {
    document.getElementById('remesh-resolution').value = '24';
  });
  await jsClick('#btn-voxel-remesh');
  const done = await waitForStatus('#modify-status', 'Remeshed at 24|Remesh failed');
  const rem = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const o = viewer.getObjects().find((x) => x.userData.sceneName === 'SEC');
    if (!o) return { found: false };
    let verts = 0;
    let nan = 0;
    o.traverse((m) => {
      if (!m.geometry) return;
      const pos = m.geometry.getAttribute('position');
      verts += pos.count;
      for (let i = 0; i < pos.array.length; i++) if (!Number.isFinite(pos.array[i])) nan++;
    });
    return { found: true, verts, nan, status: document.getElementById('modify-status').textContent };
  });
  check('voxel remesh: completed', done && rem.found, JSON.stringify(rem));
  check('voxel remesh: produced geometry', rem.found && rem.verts > 100, `verts=${rem.verts}`);
  check('voxel remesh: no NaN', rem.found && rem.nan === 0);
  check('voxel remesh: replaced in place (count unchanged)', (await objCount()) === before,
    `${before} -> ${await objCount()}`);
}

// ===========================================================================
console.log('9. Heightmap terrain');
{
  const before = await objCount();
  // Options must be populated at boot.
  const opts = await page.evaluate(() => ({
    types: [...document.getElementById('heightmap-type').options].map((o) => o.value),
  }));
  check('heightmap types populated (6)', opts.types.length === 6, opts.types.join(','));

  await page.evaluate(() => {
    document.getElementById('heightmap-type').value = 'fbm';
    document.getElementById('heightmap-res').value = '48';
    document.getElementById('heightmap-seed').value = '42';
    document.getElementById('heightmap-octaves').value = '4';
    document.getElementById('heightmap-size').value = '2';
    document.getElementById('heightmap-height').value = '0.5';
  });
  await jsClick('#btn-heightmap-generate');
  const gen = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const terrains = viewer.getObjects().filter((o) => (o.userData.sceneName || '').startsWith('Terrain'));
    const t = terrains[terrains.length - 1];
    if (!t) return { found: false };
    let tris = 0;
    t.traverse((m) => {
      if (m.geometry) tris += (m.geometry.getIndex() ? m.geometry.getIndex().count : m.geometry.getAttribute('position').count) / 3;
    });
    return { found: true, tris, status: document.getElementById('heightmap-status').textContent };
  });
  check('heightmap: terrain added', gen.found, JSON.stringify(gen));
  check('heightmap: has triangles', gen.found && gen.tris > 1000, `tris=${gen.tris}`);
  check('heightmap status reported', /Terrain: 48/.test(gen.status), gen.status);
  check('heightmap: object count +1', (await objCount()) === before + 1);

  // Reroll changes the seed and adds another terrain.
  const seedBefore = await page.evaluate(() => document.getElementById('heightmap-seed').value);
  await jsClick('#btn-heightmap-reroll');
  const reroll = await page.evaluate((seedBefore) => {
    const { viewer } = window.__psv;
    const terrains = viewer.getObjects().filter((o) => (o.userData.sceneName || '').startsWith('Terrain'));
    return {
      seedChanged: document.getElementById('heightmap-seed').value !== seedBefore,
      terrains: terrains.length,
    };
  }, seedBefore);
  check('heightmap reroll: new seed', reroll.seedChanged);
  check('heightmap reroll: second terrain added', reroll.terrains === 2, JSON.stringify(reroll));
}

// ===========================================================================
console.log('10. Fits calculator');
{
  const opts = await page.evaluate(() =>
    [...document.getElementById('fits-class').options].map((o) => o.value));
  check('fit classes populated (4)', opts.length === 4, opts.join(','));

  await page.evaluate(() => {
    document.getElementById('fits-nominal').value = '10';
    document.getElementById('fits-class').value = 'sliding';
    document.getElementById('fits-hole-adjust').value = '0';
    document.getElementById('fits-pin-adjust').value = '0';
  });
  await jsClick('#btn-fits-compute');
  const fit = await page.evaluate(() => {
    const el = document.getElementById('fits-result');
    return { visible: !el.classList.contains('hidden'), text: el.textContent };
  });
  check('fits result visible', fit.visible);
  check('fits result has hole/pin/clearance',
    /Hole:/.test(fit.text) && /Pin:/.test(fit.text) && /Clearance:/.test(fit.text), fit.text.slice(0, 120));
  const holeGtPin = await page.evaluate(() => {
    const t = document.getElementById('fits-result').textContent;
    const hole = parseFloat(t.match(/Hole:\s+([\d.]+)/)[1]);
    const pin = parseFloat(t.match(/Pin:\s+([\d.]+)/)[1]);
    return hole > pin;
  });
  check('sliding fit: hole > pin', holeGtPin);
}

// ===========================================================================
console.log('11. Auto-orient');
{
  await addBoxAt('OR', 0, 0.5, 0);
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    const o = viewer.getObjects().find((x) => x.userData.sceneName === 'OR');
    viewer.setSelected(o);
    o.quaternion.setFromEuler(new window.__psv.THREE.Euler(0, 0, Math.PI / 2)); // tip it over
    o.updateMatrixWorld(true);
  });
  const quatBefore = await page.evaluate(() =>
    window.__psv.viewer.getObjects().find((x) => x.userData.sceneName === 'OR').quaternion.toArray());
  await jsClick('#btn-orient-suggest');
  const sug = await page.evaluate(() => {
    const el = document.getElementById('orient-report');
    return { visible: !el.classList.contains('hidden'), text: el.textContent, status: document.getElementById('orient-status').textContent };
  });
  check('orient suggestion shown', sug.visible && /Best:/.test(sug.text), sug.text.slice(0, 80));
  check('orient suggestion lists candidates', /Candidates/.test(sug.text));

  await jsClick('#btn-orient-apply');
  const applied = await page.evaluate((quatBefore) => {
    const o = window.__psv.viewer.getObjects().find((x) => x.userData.sceneName === 'OR');
    const q = o.quaternion.toArray();
    const changed = q.some((v, i) => Math.abs(v - quatBefore[i]) > 1e-6);
    return { changed, status: document.getElementById('orient-status').textContent };
  }, quatBefore);
  check('orient apply: quaternion changed', applied.changed, JSON.stringify(applied));
  check('orient apply status', /Orientation applied/.test(applied.status), applied.status);
}

// ===========================================================================
console.log('12. Raft & brim');
{
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    viewer.setSelected(viewer.getObjects().find((o) => o.userData.sceneName === 'OR'));
  });
  const before = await objCount();
  await jsClick('#btn-build-raft');
  const raft = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const r = viewer.getObjects().find((o) => o.userData.sceneName === 'Raft');
    return { found: !!r, status: document.getElementById('raft-status').textContent };
  });
  check('raft built', raft.found, JSON.stringify(raft));
  check('raft object count +1', (await objCount()) === before + 1);

  await jsClick('#btn-build-brim');
  const brim = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const b = viewer.getObjects().find((o) => o.userData.sceneName === 'Brim');
    return { found: !!b, count: viewer.getObjects().length };
  });
  check('brim built', brim.found, JSON.stringify(brim));
  check('brim object count +1', brim.count === before + 2);

  await jsClick('#btn-remove-raft');
  const removed = await page.evaluate(() => ({
    count: window.__psv.viewer.getObjects().length,
    status: document.getElementById('raft-status').textContent,
  }));
  check('remove last raft/brim', removed.count === before + 1, JSON.stringify(removed));
  check('remove status', /Removed/.test(removed.status), removed.status);
}

// ===========================================================================
console.log('13. Multi-format export (OBJ / PLY / GLB)');
{
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    viewer.setSelected(viewer.getObjects().find((o) => o.userData.sceneName === 'OR'));
  });
  // Pure-function sanity through the hook.
  const pure = await page.evaluate(() => {
    const { viewer, build } = window.__psv;
    const obj = viewer.getObjects().find((o) => o.userData.sceneName === 'OR');
    const objText = build.batch2.exporters.objectToOBJ(obj, { name: 'OR' });
    const ply = build.batch2.exporters.objectToPLY(obj, { binary: true });
    return {
      objHasVerts: objText.includes('v '),
      objHasFaces: objText.includes('f '),
      plyMagic: String.fromCharCode(ply[0], ply[1], ply[2]),
      tris: build.batch2.exporters.exportedTriangleCount(obj),
    };
  });
  check('OBJ export: vertex + face lines', pure.objHasVerts && pure.objHasFaces, JSON.stringify(pure));
  check('PLY export: ply magic', pure.plyMagic === 'ply');
  check('triangle count > 0', pure.tris > 0, `tris=${pure.tris}`);

  // Button path (browser fallback = blob download; console errors filtered).
  await jsClick('#btn-export-obj');
  const objStatus = await waitForStatus('#export-status', 'Saved: .*\\.obj|Export failed|Cancelled');
  check('OBJ button saves', objStatus && /Saved/.test(await text('#export-status')), await text('#export-status'));

  await jsClick('#btn-export-ply');
  const plyStatus = await waitForStatus('#export-status', 'Saved: .*\\.ply|Export failed|Cancelled');
  check('PLY button saves', plyStatus && /Saved/.test(await text('#export-status')), await text('#export-status'));

  await jsClick('#btn-export-glb');
  const glbStatus = await waitForStatus('#export-status', 'Saved: .*\\.glb|Export failed|Cancelled');
  check('GLB button saves', glbStatus && /Saved/.test(await text('#export-status')), await text('#export-status'));
}

// ===========================================================================
console.log('14. X-ray');
{
  const r = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const el = document.getElementById('display-xray');
    el.checked = true;
    el.dispatchEvent(new Event('change'));
    let transparent = 0;
    let total = 0;
    viewer.model.traverse((o) => {
      if (!o.isMesh || o.userData.isEdgeOverlay) return;
      total++;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.some((m) => m.transparent && m.opacity < 1)) transparent++;
    });
    return { xray: viewer.xray, transparent, total, status: document.getElementById('display-status').textContent };
  });
  check('x-ray: viewer flag set', r.xray === true);
  check('x-ray: materials translucent', r.total > 0 && r.transparent === r.total, JSON.stringify(r));
  check('x-ray status', /X-ray on/.test(r.status), r.status);

  const off = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const el = document.getElementById('display-xray');
    el.checked = false;
    el.dispatchEvent(new Event('change'));
    let restored = 0;
    let total = 0;
    viewer.model.traverse((o) => {
      if (!o.isMesh || o.userData.isEdgeOverlay) return;
      total++;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.every((m) => !m.transparent || m.opacity === 1)) restored++;
    });
    return { xray: viewer.xray, restored, total };
  });
  check('x-ray off: materials restored', off.xray === false && off.restored === off.total, JSON.stringify(off));
}

// ===========================================================================
console.log('15. Wireframe overlay');
{
  const on = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const el = document.getElementById('display-edges');
    el.checked = true;
    el.dispatchEvent(new Event('change'));
    let wires = 0;
    let meshes = 0;
    viewer.model.traverse((o) => {
      if (o.userData.isEdgeOverlay) wires++;
      else if (o.isMesh) meshes++;
    });
    return { wires, meshes, status: document.getElementById('display-status').textContent };
  });
  check('wireframe: one twin per mesh', on.meshes > 0 && on.wires === on.meshes, JSON.stringify(on));
  check('wireframe status', /Wireframe overlay on/.test(on.status), on.status);

  const off = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const el = document.getElementById('display-edges');
    el.checked = false;
    el.dispatchEvent(new Event('change'));
    let wires = 0;
    viewer.model.traverse((o) => { if (o.userData.isEdgeOverlay) wires++; });
    return { wires };
  });
  check('wireframe off: twins removed', off.wires === 0, JSON.stringify(off));
}

// ===========================================================================
console.log('16. Overhang heatmap');
{
  await page.evaluate(() => {
    const { viewer } = window.__psv;
    viewer.setSelected(viewer.getObjects().find((o) => o.userData.sceneName === 'OR'));
  });
  const on = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const o = viewer.getObjects().find((x) => x.userData.sceneName === 'OR');
    const el = document.getElementById('display-heatmap');
    el.checked = true;
    el.dispatchEvent(new Event('change'));
    let colored = 0;
    let meshes = 0;
    o.traverse((m) => {
      if (!m.isMesh) return;
      meshes++;
      if (m.geometry.getAttribute('color') && m.material.vertexColors) colored++;
    });
    return { colored, meshes, status: document.getElementById('display-status').textContent };
  });
  check('heatmap: meshes get vertex colors', on.meshes > 0 && on.colored === on.meshes, JSON.stringify(on));
  check('heatmap status', /Heatmap on/.test(on.status), on.status);

  const off = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const o = viewer.getObjects().find((x) => x.userData.sceneName === 'OR');
    const el = document.getElementById('display-heatmap');
    el.checked = false;
    el.dispatchEvent(new Event('change'));
    let restored = 0;
    let meshes = 0;
    o.traverse((m) => {
      if (!m.isMesh) return;
      meshes++;
      if (!m.geometry.getAttribute('color')) restored++;
    });
    return { restored, meshes };
  });
  check('heatmap off: originals restored', off.restored === off.meshes, JSON.stringify(off));
}

// ===========================================================================
console.log('17. Camera views & bookmarks');
{
  // Top view: camera above the scene looking down.
  await jsClick('[data-view="top"]');
  const top = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const dir = new window.__psv.THREE.Vector3();
    viewer.camera.getWorldDirection(dir);
    return { y: viewer.camera.position.y, dirY: dir.y };
  });
  check('top view: camera above', top.y > 0, JSON.stringify(top));
  check('top view: looking down', top.dirY < -0.9, JSON.stringify(top));

  // Fit to scene runs without error.
  await jsClick('#btn-camera-fit');
  check('camera fit runs', true);

  // Orthographic toggle.
  const ortho = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const el = document.getElementById('camera-ortho');
    el.checked = true;
    el.dispatchEvent(new Event('change'));
    const on = viewer.isOrthographic;
    el.checked = false;
    el.dispatchEvent(new Event('change'));
    return { on, off: viewer.isOrthographic };
  });
  check('orthographic toggle on', ortho.on === true);
  check('orthographic toggle off', ortho.off === false);

  // Bookmark: save (prompt overridden), restore after moving, delete.
  await page.evaluate(() => { window.prompt = () => 'TestView'; });
  await jsClick('[data-view="iso"]');
  await jsClick('#btn-bookmark-save');
  const saved = await page.evaluate(() => {
    const sel = document.getElementById('camera-bookmark-select');
    return {
      options: [...sel.options].map((o) => o.value),
      selected: sel.value,
      status: document.getElementById('camera-status').textContent,
    };
  });
  check('bookmark saved + listed', saved.options.includes('TestView') && saved.selected === 'TestView',
    JSON.stringify(saved));
  check('bookmark save status', /Saved view "TestView"/.test(saved.status), saved.status);

  // Move the camera away, then restore.
  await jsClick('[data-view="front"]');
  await page.evaluate(() => {
    const sel = document.getElementById('camera-bookmark-select');
    sel.value = 'TestView';
  });
  await jsClick('#btn-bookmark-restore');
  const restored = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const bm = viewer.listCameraBookmarks().find((b) => b.name === 'TestView');
    const p = viewer.camera.position;
    const d = Math.hypot(p.x - bm.position[0], p.y - bm.position[1], p.z - bm.position[2]);
    return { d, status: document.getElementById('camera-status').textContent };
  });
  check('bookmark restore: camera back', restored.d < 1e-6, JSON.stringify(restored));
  check('bookmark restore status', /Restored "TestView"/.test(restored.status), restored.status);

  await jsClick('#btn-bookmark-delete');
  const deleted = await page.evaluate(() => ({
    options: [...document.getElementById('camera-bookmark-select').options].map((o) => o.value),
    status: document.getElementById('camera-status').textContent,
  }));
  check('bookmark deleted', !deleted.options.includes('TestView'), JSON.stringify(deleted));
}

// ===========================================================================
console.log('18. Object search & reorder');
{
  // Search filters the list.
  const filtered = await page.evaluate(() => {
    const input = document.getElementById('object-search');
    input.value = 'Terrain';
    input.dispatchEvent(new Event('input'));
    const rows = [...document.querySelectorAll('#object-list .object-item')];
    const allMatch = rows.every((r) => /terrain/i.test(r.textContent));
    input.value = '';
    input.dispatchEvent(new Event('input'));
    const allRows = document.querySelectorAll('#object-list .object-item').length;
    return { filtered: rows.length, allMatch, allRows };
  });
  check('search: filters to matching rows', filtered.filtered > 0 && filtered.allMatch, JSON.stringify(filtered));
  check('search: cleared shows all', filtered.allRows > filtered.filtered, JSON.stringify(filtered));

  // Reorder: move the selected object up, then down.
  const reorder = await page.evaluate(() => {
    const { viewer, sceneManager } = window.__psv;
    const o = viewer.getObjects().find((x) => x.userData.sceneName === 'OR');
    viewer.setSelected(o);
    const idxBefore = sceneManager.list().findIndex((it) => it.object === o);
    document.getElementById('btn-move-up').click();
    const idxUp = sceneManager.list().findIndex((it) => it.object === o);
    document.getElementById('btn-move-down').click();
    const idxDown = sceneManager.list().findIndex((it) => it.object === o);
    return { idxBefore, idxUp, idxDown };
  });
  check('move up: index decreases', reorder.idxUp === reorder.idxBefore - 1, JSON.stringify(reorder));
  check('move down: index restored', reorder.idxDown === reorder.idxBefore, JSON.stringify(reorder));
}

// ===========================================================================
console.log('19. Snap to grid');
{
  const snap = await page.evaluate(() => {
    const { transformControls } = window.__psv;
    const el = document.getElementById('snap-enabled');
    el.checked = true;
    el.dispatchEvent(new Event('change'));
    const fieldVisible = !document.getElementById('snap-size-field').classList.contains('hidden');
    const snapOn = transformControls.translationSnap;
    el.checked = false;
    el.dispatchEvent(new Event('change'));
    const fieldHidden = document.getElementById('snap-size-field').classList.contains('hidden');
    return { fieldVisible, snapOn, fieldHidden, snapOff: transformControls.translationSnap };
  });
  check('snap on: step field shown', snap.fieldVisible);
  check('snap on: translation snap = 0.25', snap.snapOn === 0.25, `snap=${snap.snapOn}`);
  check('snap off: step field hidden', snap.fieldHidden);
  check('snap off: translation snap null', snap.snapOff === null, `snap=${snap.snapOff}`);
}

// ===========================================================================
console.log('20. Context menu / command palette / history timeline');
{
  // --- Context menu: single object centered, right-click at canvas center ---
  await page.evaluate(() => {
    const { viewer, sceneManager } = window.__psv;
    // Keep only one object so it is guaranteed under the cursor.
    for (const o of [...viewer.getObjects()]) {
      if (o.userData.sceneName !== 'OR') sceneManager.mutate(() => viewer.removeObject(o), 'test cleanup');
    }
    const o = viewer.getObjects()[0];
    o.position.set(0, 0, 0);
    viewer.setSelected(o);
    viewer.fitCamera();
  });
  const ctx = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const canvas = viewer.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    canvas.dispatchEvent(new MouseEvent('contextmenu', {
      clientX: cx, clientY: cy, bubbles: true, cancelable: true,
    }));
    const menu = document.getElementById('context-menu');
    const items = [...menu.querySelectorAll('.ctx-item')].map((b) => b.textContent.trim());
    return { hidden: menu.classList.contains('hidden'), items };
  });
  check('context menu opens', !ctx.hidden, JSON.stringify(ctx));
  check('context menu has actions',
    ctx.items.some((t) => /Duplicate/.test(t)) && ctx.items.some((t) => /Mirror X/.test(t)) &&
    ctx.items.some((t) => /Delete/.test(t)), ctx.items.join('|'));

  // Duplicate via the menu.
  const beforeDup = await objCount();
  await page.evaluate(() => {
    const menu = document.getElementById('context-menu');
    const dup = [...menu.querySelectorAll('.ctx-item')].find((b) => /Duplicate/.test(b.textContent));
    dup.click();
  });
  check('context menu duplicate works', (await objCount()) === beforeDup + 1);

  // Menu dismisses on outside click.
  await page.evaluate(() => {
    window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  });
  const dismissed = await page.evaluate(() =>
    document.getElementById('context-menu').classList.contains('hidden'));
  check('context menu dismisses on outside click', dismissed);

  // --- Command palette: Ctrl+K opens, filter, Enter runs ---
  await page.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
  });
  const palOpen = await page.evaluate(() => !document.getElementById('palette-modal').classList.contains('hidden'));
  check('Ctrl+K opens palette', palOpen);

  const palFilter = await page.evaluate(() => {
    const input = document.getElementById('palette-input');
    input.value = 'view: top';
    input.dispatchEvent(new Event('input'));
    const items = [...document.querySelectorAll('#palette-list .palette-item')].map((b) => b.textContent.trim());
    return { items };
  });
  check('palette filters commands', palFilter.items.length >= 1 && palFilter.items.every((t) => /top/i.test(t)),
    palFilter.items.join('|'));

  // Enter runs the active command (View: Top => camera looks down).
  await page.evaluate(() => {
    const input = document.getElementById('palette-input');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  const palRun = await page.evaluate(() => {
    const { viewer } = window.__psv;
    const dir = new window.__psv.THREE.Vector3();
    viewer.camera.getWorldDirection(dir);
    return {
      closed: document.getElementById('palette-modal').classList.contains('hidden'),
      dirY: dir.y,
    };
  });
  check('palette Enter closes modal', palRun.closed);
  check('palette Enter ran View: Top', palRun.dirY < -0.9, JSON.stringify(palRun));

  // --- History timeline: rows listed, click rewinds ---
  const tlOpen = await page.evaluate(() => {
    document.getElementById('btn-history-timeline').click();
    const modal = document.getElementById('timeline-modal');
    const rows = [...modal.querySelectorAll('.timeline-item')].map((b) => b.textContent.trim());
    return { hidden: modal.classList.contains('hidden'), rows: rows.length, sample: rows.slice(0, 3) };
  });
  check('timeline opens with rows', !tlOpen.hidden && tlOpen.rows > 0, JSON.stringify(tlOpen));

  // Record the current object count, rewind to an early step, expect change.
  const rewind = await page.evaluate(() => {
    const { viewer, sceneManager } = window.__psv;
    const countBefore = viewer.getObjects().length;
    const rows = sceneManager.history.timeline();
    // Click the oldest row (rewinds to the earliest captured state).
    const modal = document.getElementById('timeline-modal');
    const items = [...modal.querySelectorAll('.timeline-item')];
    const oldest = items[items.length - 1];
    oldest.click();
    return {
      countBefore,
      countAfter: viewer.getObjects().length,
      closed: modal.classList.contains('hidden'),
      status: document.getElementById('history-status').textContent,
      steps: rows.length,
    };
  });
  check('timeline rewind closes modal', rewind.closed);
  check('timeline rewind status', /Rewound to/.test(rewind.status), rewind.status);
  check('timeline rewind changed scene (or was a no-op step)',
    rewind.countAfter !== rewind.countBefore || rewind.steps === 0,
    JSON.stringify(rewind));
}

// ===========================================================================
console.log('Help system coverage');
{
  const dots = await page.evaluate(() => {
    const all = document.querySelectorAll('.help-dot').length;
    const panelDots = ['panel-align', 'panel-mirror', 'panel-array', 'panel-explode',
      'panel-section-cap', 'panel-heightmap', 'panel-fits', 'panel-auto-orient', 'panel-raft']
      .map((id) => !!document.querySelector(`#${id} .help-dot`));
    // Display + Camera panels have no id; find by h2 text.
    const byTitle = (title) => {
      const h2 = [...document.querySelectorAll('.panel h2')].find((h) => h.textContent.trim() === title);
      return !!(h2 && h2.parentElement.querySelector('.help-dot'));
    };
    return {
      all,
      panelDots,
      displayDot: byTitle('Display'),
      cameraDot: byTitle('Camera'),
      keys: [...document.querySelectorAll('.help-dot')].slice(0, 5).map((d) => d.dataset.help),
    };
  });
  check('help dots present app-wide (>= 120)', dots.all >= 120, `dots=${dots.all}`);
  check('every batch-2 panel has a dot', dots.panelDots.every(Boolean), JSON.stringify(dots.panelDots));
  check('Display panel dot', dots.displayDot);
  check('Camera panel dot', dots.cameraDot);

  // F1 toggles the help modal.
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1', bubbles: true, cancelable: true }));
  });
  const f1 = await page.evaluate(() => {
    const modal = document.getElementById('help-modal');
    const open = !modal.classList.contains('hidden');
    const hasBatch2 = /20 features/i.test(modal.textContent);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1', bubbles: true, cancelable: true }));
    const closed = modal.classList.contains('hidden');
    return { open, hasBatch2, closed };
  });
  check('F1 opens help modal', f1.open);
  check('help modal documents the 20 features', f1.hasBatch2);
  check('F1 closes help modal', f1.closed);
}

// ===========================================================================
console.log('Console errors');
{
  check('no unexpected console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
}

// ===========================================================================
console.log(`\n${'='.repeat(50)}`);
console.log(`features20-test: ${passed} passed, ${failed} failed`);
await browser.close();
if (failed > 0) { console.error('FEATURES20 TESTS FAILED'); process.exit(1); }
console.log('FEATURES20 OK');