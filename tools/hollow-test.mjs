// Headless feature test: Hollow / shell + drain holes.
// Verifies: material removed (volume), cavity present (ray parity), drain
// holes add geometry, undo restores, UI wiring + help dots, no console errors.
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
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-hollow-profile',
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

// Shared in-page helpers: world-space signed volume + triangle count + ray hits.
const HELPERS = () => {
  const { THREE } = window.__psv;
  window.__t = {
    worldVolume(obj) {
      obj.updateWorldMatrix(true, true);
      let v = 0;
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
      const cr = new THREE.Vector3(), p = new THREE.Vector3();
      obj.traverse((m) => {
        if (!m.geometry || !m.geometry.getAttribute('position')) return;
        const g = m.geometry;
        const pos = g.getAttribute('position');
        const idx = g.getIndex();
        const n = idx ? idx.count : pos.count;
        for (let i = 0; i < n; i += 3) {
          const ia = idx ? idx.getX(i) : i;
          const ib = idx ? idx.getX(i + 1) : i + 1;
          const ic = idx ? idx.getX(i + 2) : i + 2;
          a.copy(p.fromBufferAttribute(pos, ia)).applyMatrix4(m.matrixWorld);
          b.copy(p.fromBufferAttribute(pos, ib)).applyMatrix4(m.matrixWorld);
          c.copy(p.fromBufferAttribute(pos, ic)).applyMatrix4(m.matrixWorld);
          cr.crossVectors(b, c);
          v += a.dot(cr) / 6;
        }
      });
      return Math.abs(v);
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
    rayHitsX(obj) {
      // Horizontal ray through the bbox center along +X; count surface hits.
      const box = new THREE.Box3().setFromObject(obj);
      const center = box.getCenter(new THREE.Vector3());
      const ray = new THREE.Raycaster();
      ray.set(new THREE.Vector3(box.min.x - 10, center.y, center.z), new THREE.Vector3(1, 0, 0));
      return ray.intersectObject(obj, true).length;
    },
    // T-junction-aware, scale-aware leak check. three-bvh-csg 0.0.17 emits
    // zero-width T-junction slits wherever an intersection curve splits one
    // face but not its neighbour (verified inherent: even an axis-aligned
    // box-box cut shows them). Those are geometrically closed and harmless for
    // render/print, so a strict "every edge shared by exactly 2 triangles" bar
    // is unachievable for ANY CSG op in this app. Each single-use ("boundary")
    // edge is therefore classified by how far its midpoint sits from the rest
    // of the surface:
    //   slit     — midpoint lies on another triangle (gap <= EPS): zero-width.
    //   nearSlit — gap <= 2% of the model diagonal: inherent normal-offset CSG
    //              micro-artifact at thin/curved features (measured on suzanne:
    //              worst gap 0.7% of diag; slicer-healable, not structural).
    //   hole     — gap > 2% of diag: a real leak / broken shell. Structural
    //              breakage (e.g. the scrambled-weld bug, gaps up to 10% of
    //              size) and the negative controls (box minus one triangle
    //              ~58% of diag; open cylinder ~7% of diag) stay far above.
    // A good shell has hole === 0. maxGapPct is reported for transparency.
    leakCheck(obj) {
      const EPS = 1e-4, EPS2 = EPS * EPS;
      // Squared distance from point p to triangle abc (Ericson, Real-Time Coll).
      const ptTriDist2 = (p, a, b, c) => {
        const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
        const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
        const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
        const d1 = dot(ab, ap), d2 = dot(ac, ap);
        if (d1 <= 0 && d2 <= 0) return dot(ap, ap);
        const bp = sub(p, b);
        const d3 = dot(ab, bp), d4 = dot(ac, bp);
        if (d3 >= 0 && d4 <= d3) return dot(bp, bp);
        const vc = d1 * d4 - d3 * d2;
        if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); const q = [ap[0] - v * ab[0], ap[1] - v * ab[1], ap[2] - v * ab[2]]; return dot(q, q); }
        const cp = sub(p, c);
        const d5 = dot(ab, cp), d6 = dot(ac, cp);
        if (d6 >= 0 && d5 <= d6) return dot(cp, cp);
        const vb = d5 * d2 - d1 * d6;
        if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); const q = [ap[0] - w * ac[0], ap[1] - w * ac[1], ap[2] - w * ac[2]]; return dot(q, q); }
        const va = d3 * d6 - d5 * d4;
        if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); const q = [b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])]; const d = sub(p, q); return dot(d, d); }
        const den = 1 / (va + vb + vc), u = vb * den, v = vc * den;
        const q = [a[0] + ab[0] * u + ac[0] * v, a[1] + ab[1] * u + ac[1] * v, a[2] + ab[2] * u + ac[2] * v];
        const d = sub(p, q); return dot(d, d);
      };
      let boundary = 0, slit = 0, nearSlit = 0, hole = 0, maxGapPct = 0;
      obj.traverse((m) => {
        if (!m.geometry) return;
        const g = m.geometry;
        const pos = g.getAttribute('position');
        const idx = g.getIndex();
        const n = idx ? idx.count : pos.count;
        const nTri = n / 3;
        if (!nTri) return;
        m.updateWorldMatrix(true, false);
        const mat = m.matrixWorld;
        const p = new THREE.Vector3();
        const PV = (v) => { p.fromBufferAttribute(pos, v).applyMatrix4(mat); return [p.x, p.y, p.z]; };
        const tris = [], aabb = [];
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < nTri; i++) {
          const A = PV(idx ? idx.getX(i * 3) : i * 3);
          const B = PV(idx ? idx.getX(i * 3 + 1) : i * 3 + 1);
          const C = PV(idx ? idx.getX(i * 3 + 2) : i * 3 + 2);
          tris.push([A, B, C]);
          aabb.push([
            Math.min(A[0], B[0], C[0]), Math.min(A[1], B[1], C[1]), Math.min(A[2], B[2], C[2]),
            Math.max(A[0], B[0], C[0]), Math.max(A[1], B[1], C[1]), Math.max(A[2], B[2], C[2]),
          ]);
          for (const V of [A, B, C]) for (let k = 0; k < 3; k++) {
            if (V[k] < lo[k]) lo[k] = V[k];
            if (V[k] > hi[k]) hi[k] = V[k];
          }
        }
        const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
        const maxGapAbs = 0.02 * diag; // 2% of model size = "real hole" bar
        // Exact-key edge census (CSG output stores conforming verts bit-identical;
        // any 1e-16 noise would still be covered by its neighbour -> slit, not hole).
        const edges = new Map();
        const key = (pt) => `${pt[0]},${pt[1]},${pt[2]}`;
        for (let i = 0; i < nTri; i++) {
          const [A, B, C] = tris[i];
          for (const [P, Q] of [[A, B], [B, C], [C, A]]) {
            const ka = key(P), kb = key(Q);
            const e = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
            if (!edges.has(e)) edges.set(e, { count: 0, owner: i, P, Q });
            edges.get(e).count++;
          }
        }
        for (const { count, owner, P, Q } of edges.values()) {
          if (count !== 1) continue;
          boundary++;
          const M = [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2, (P[2] + Q[2]) / 2];
          // Fast path: EPS-expanded AABB pre-reject + early-exit finds slits.
          let covered = false, minD2 = Infinity;
          for (let i = 0; i < nTri; i++) {
            if (i === owner) continue;
            const bb = aabb[i];
            if (M[0] < bb[0] - EPS || M[0] > bb[3] + EPS || M[1] < bb[1] - EPS || M[1] > bb[4] + EPS || M[2] < bb[2] - EPS || M[2] > bb[5] + EPS) continue;
            const d2 = ptTriDist2(M, tris[i][0], tris[i][1], tris[i][2]);
            if (d2 < minD2) minD2 = d2;
            if (minD2 <= EPS2) { covered = true; break; }
          }
          // Fallback: the edge is not a slit. The fast path's minD2 only covers
          // triangles whose EPS-expanded AABB contains M; a pre-rejected triangle
          // is > EPS away but could still be the TRUE nearest (and land under the
          // 2% bar). So for any non-covered edge, measure the true nearest-triangle
          // distance over ALL triangles (no pre-reject) to decide nearSlit vs hole.
          // Only non-slit edges pay this; slits early-exit above.
          if (!covered) {
            for (let i = 0; i < nTri; i++) {
              if (i === owner) continue;
              const d2 = ptTriDist2(M, tris[i][0], tris[i][1], tris[i][2]);
              if (d2 < minD2) minD2 = d2;
            }
          }
          const minD = minD2 === Infinity ? Infinity : Math.sqrt(minD2);
          const pct = minD === Infinity ? 999 : 100 * minD / diag;
          if (pct > maxGapPct) maxGapPct = pct;
          if (covered) slit++;
          else if (minD <= maxGapAbs) nearSlit++;
          else hole++;
        }
      });
      return { boundary, slit, nearSlit, hole, maxGapPct: +maxGapPct.toFixed(3) };
    },
  };
};
await page.evaluate(HELPERS);

// --- 1. Box primitive: hollow geometry facts ----------------------------------
const boxTest = await page.evaluate(async () => {
  const { viewer, sceneManager, build, THREE } = window.__psv;
  // Fresh watertight box, double-sided so ray parity is unambiguous.
  const mesh = build.makePrimitive('box', { segments: 8 });
  mesh.material.side = THREE.DoubleSide;
  mesh.material.needsUpdate = true;
  sceneManager.mutate(() => viewer.addObject(mesh, 'Box', { select: true }));
  const obj = viewer.selected;

  const volSolid = window.__t.worldVolume(obj);
  const hitsSolid = window.__t.rayHitsX(obj);

  // Hollow with drains via the production entry point.
  const res = build.hollowSelected(sceneManager, {
    thicknessPct: 2, drains: true, drainCount: 4, drainRadiusPct: 1,
  });
  const hollow = viewer.selected;
  const volHollow = window.__t.worldVolume(hollow);
  const leak = window.__t.leakCheck(hollow);
  const objectsAfter = viewer.getObjects().length;
  const nameKept = hollow.userData.sceneName || hollow.name;

  // Undo must restore the solid box.
  sceneManager.undo();
  const restored = viewer.getObjects()[0];
  const volRestored = window.__t.worldVolume(restored);

  return {
    volSolid, volHollow, volRestored,
    ratio: volHollow / volSolid,
    leak,
    objectsAfter, nameKept,
    trisReported: res.triangles,
  };
});
console.log('box hollow:', JSON.stringify(boxTest));
boxTest.pass = boxTest.objectsAfter === 1
  && boxTest.ratio < 0.5 && boxTest.ratio > 0.02   // material removed, not destroyed
  && boxTest.leak.hole === 0                        // no true holes (slits are inherent CSG T-junctions)
  && Math.abs(boxTest.volRestored - boxTest.volSolid) < 1e-6; // undo exact

// --- 2. Drain holes add geometry + remove a little material --------------------
const drainTest = await page.evaluate(async () => {
  const { viewer, sceneManager, build, THREE } = window.__psv;
  const run = (drains) => {
    const mesh = build.makePrimitive('box', { segments: 8 });
    mesh.material.side = THREE.DoubleSide;
    sceneManager.mutate(() => viewer.addObject(mesh, 'Box', { select: true }));
    const r = build.hollowSelected(sceneManager, {
      thicknessPct: 2, drains, drainCount: 4, drainRadiusPct: 1,
    });
    const out = { tris: r.triangles, vol: window.__t.worldVolume(viewer.selected) };
    sceneManager.undo();
    return out;
  };
  const without = run(false);
  const withD = run(true);
  return { without, withD };
});
console.log('drains:', JSON.stringify(drainTest));
drainTest.pass = drainTest.withD.tris > drainTest.without.tris
  && drainTest.withD.vol < drainTest.without.vol;

// --- 3. UI path: button + status + drain-fields toggle -------------------------
const uiTest = await page.evaluate(async () => {
  const $ = (id) => document.getElementById(id);
  const { viewer, sceneManager } = window.__psv;
  // Drain-fields visibility follows the checkbox.
  $('hollow-drains').checked = false;
  $('hollow-drains').dispatchEvent(new Event('change'));
  const fieldsHidden = $('hollow-drain-fields').classList.contains('hidden');
  $('hollow-drains').checked = true;
  $('hollow-drains').dispatchEvent(new Event('change'));
  const fieldsShown = !$('hollow-drain-fields').classList.contains('hidden');

  // Load suzanne and hollow through the actual button.
  const resp = await fetch('/models/suzanne.stl');
  const buf = await resp.arrayBuffer();
  await viewer.loadModel(buf, 'suzanne.stl');
  viewer.applyMaterial();
  viewer.setSelected(viewer.getObjects()[0]);
  const volBefore = window.__t.worldVolume(viewer.selected);
  $('hollow-thickness').value = '2';
  $('btn-hollow').click();
  await new Promise((r) => setTimeout(r, 4000));
  return {
    fieldsHidden, fieldsShown,
    objects: viewer.getObjects().length,
    status: $('hollow-status').textContent,
    statusError: $('hollow-status').classList.contains('error'),
    tris: window.__t.tris(viewer.selected),
    leak: window.__t.leakCheck(viewer.selected),
    volRatio: window.__t.worldVolume(viewer.selected) / volBefore,
  };
});
console.log('ui hollow:', JSON.stringify(uiTest));
uiTest.pass = uiTest.fieldsHidden && uiTest.fieldsShown
  && uiTest.objects === 1 && !uiTest.statusError
  && /Hollowed/.test(uiTest.status) && uiTest.tris > 100
  && uiTest.leak.hole === 0                  // no true holes on a real STL
  && uiTest.volRatio < 0.9 && uiTest.volRatio > 0.02; // material removed

// --- 4. Help dots for the new controls -----------------------------------------
const helpDots = await page.evaluate(() => {
  const out = {};
  for (const id of ['hollow-thickness', 'hollow-drains', 'hollow-drain-count', 'hollow-drain-radius']) {
    const el = document.getElementById(id);
    const label = el && el.closest('label');
    out[id] = !!(label && label.querySelector('.help-dot'));
  }
  out.btnHollow = !!document.getElementById('btn-hollow')?.parentElement?.querySelector('.help-dot[data-help="hollow-run"]');
  out.panel = [...document.querySelectorAll('.panel summary h2')]
    .filter((h) => h.textContent.trim() === 'Hollow')
    .every((h) => h.parentElement.querySelector('.help-dot'));
  return out;
});
console.log('help dots:', JSON.stringify(helpDots));

// --- Verdict --------------------------------------------------------------------
const allPass = boxTest.pass && drainTest.pass && uiTest.pass
  && Object.values(helpDots).every(Boolean);

console.log('\n=== CONSOLE ERRORS ===');
console.log(errors.length ? errors.join('\n') : '(none)');
console.log(allPass ? '\nALL HOLLOW TESTS PASSED' : '\nSOME TESTS FAILED');

await browser.close();
process.exit(allPass && !errors.length ? 0 : 1);