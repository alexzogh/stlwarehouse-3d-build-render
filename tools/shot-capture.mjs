// Capture README / social-preview screenshots of the built frontend.
// Dev utility: run `npx vite preview --port 4174 --strictPort` first, then
// `node tools/shot-capture.mjs`. Writes PNGs to docs/screenshots/.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const CHROME = 'C:\\Users\\alex\\.cache\\puppeteer\\chrome\\win64-158.0.8127.91\\chrome-win64\\chrome.exe';
const APP_URL = 'http://localhost:4174';
const OUT = new URL('../docs/screenshots', import.meta.url).pathname.replace(/^\//, '');

fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: [
    '--no-sandbox',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--user-data-dir=C:\\Users\\alex\\AppData\\Local\\Temp\\opencode\\sbr-shots-profile',
    '--disable-gpu-sandbox',
  ],
});

const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
page.on('pageerror', (err) => console.error('PAGEERROR:', err.message));

await page.goto(APP_URL, { waitUntil: 'networkidle0', timeout: 30000 });
await page.waitForFunction('window.__psv !== undefined', { timeout: 15000 });
await new Promise((r) => setTimeout(r, 2500));
console.log('app booted');

// Load the sample model.
await page.evaluate(async () => {
  const resp = await fetch('/models/suzanne.stl');
  const buf = await resp.arrayBuffer();
  const { viewer } = window.__psv;
  await viewer.loadModel(buf, 'suzanne.stl');
  viewer.applyMaterial();
  // A programmatic load does not fire the selection event, so the welcome
  // overlay would stay up over the viewport. Refresh the workspace chrome the
  // same way a real load does so the hero shots show the model.
  document.dispatchEvent(new Event('studio-selection'));
});
await new Promise((r) => setTimeout(r, 1500));
console.log('model loaded');

const clickTab = (name) =>
  page.evaluate((n) => {
    document.querySelector(`#section-tabs .tab[data-section="${n}"]`).click();
  }, name);

// Dolly the camera closer than setViewPreset's default for a tighter hero frame.
const frameTighter = (factor = 0.72) =>
  page.evaluate((f) => {
    const { viewer } = window.__psv;
    const cam = viewer.camera;
    const ctl = viewer.controls;
    const dir = cam.position.clone().sub(ctl.target);
    const len = dir.length();
    if (len > 0) {
      cam.position.copy(ctl.target).addScaledVector(dir.normalize(), len * f);
      ctl.update();
    }
  }, factor);

// --- 1. Hero: Build section, iso view ---------------------------------------
await clickTab('build');
await page.evaluate(() => window.__psv.viewer.setViewPreset('iso'));
await frameTighter();
await new Promise((r) => setTimeout(r, 1200));
await page.screenshot({ path: `${OUT}/hero-build.png` });
console.log('hero-build.png captured');

// --- 2. Render: studio HDR + gold PBR ---------------------------------------
await clickTab('render');
await page.evaluate(async () => {
  const { viewer, materials, lighting } = window.__psv;
  await lighting.setPreset('STUDIO');
  materials.setMode('PBR');
  materials.setPreset('GOLD');
  viewer.applyMaterial();
  viewer.setViewPreset('iso');
});
await frameTighter();
await new Promise((r) => setTimeout(r, 3000));
await page.screenshot({ path: `${OUT}/render-studio.png` });
console.log('render-studio.png captured');

// --- 3. Texture: honeycomb displacement --------------------------------------
await clickTab('texture');
await page.evaluate(() => {
  const { viewer, materials, sceneManager, texture } = window.__psv;
  materials.setMode('PBR');
  materials.setPreset('PLASTER');
  viewer.applyMaterial();
  // Do not select: the model is not auto-selected, so skipping setSelected
  // keeps the selection box + transform gizmo out of the shot.
  const obj = viewer.getObjects()[0];
  sceneManager.mutate(() => {
    obj.traverse((mesh) => {
      if (!mesh.isMesh) return;
      let geo = mesh.geometry;
      // Weld the triangle soup first so normals are shared/smooth; otherwise
      // displacement tears the surface (the "frankenstein scar" artifact).
      texture.repairMesh(geo);
      // Subdivide densely so vertex spacing is well under the pattern's line
      // width; otherwise the sharp pattern averages into soft lumps.
      for (let i = 0; i < 4; i++) {
        const next = texture.subdivideGeometry(geo, 1);
        geo.dispose();
        geo = next;
      }
      mesh.geometry = geo;
      // renderPattern returns a canvas; convert to a {width,height,data}
      // heightmap (luminance 0..1) the way the app does via canvasToHeightmap.
      const canvas = texture.renderPattern('honeycomb');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = new Float32Array(canvas.width * canvas.height);
      for (let i = 0; i < data.length; i++) {
        const j = i * 4;
        data[i] = (img.data[j] * 0.299 + img.data[j + 1] * 0.587 + img.data[j + 2] * 0.114) / 255;
      }
      const hm = { width: canvas.width, height: canvas.height, data };
      texture.applyDisplacement(
        geo,
        [{ heightmap: hm, mode: 'triplanar', scale: 6 }],
        { amplitude: 0.05 }
      );
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
    });
  });
  viewer.setViewPreset('iso');
});
await frameTighter();
await new Promise((r) => setTimeout(r, 1500));
await page.screenshot({ path: `${OUT}/texture-displacement.png` });
console.log('texture-displacement.png captured');

await browser.close();
console.log('done');
