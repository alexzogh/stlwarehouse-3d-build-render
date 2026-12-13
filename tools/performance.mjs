import puppeteer from 'puppeteer-core';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const output = process.env.QUALIFICATION_OUT || '.qualification-local';
const path =
  process.env.CHROME_PATH ||
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find(existsSync);
const browser = await puppeteer.launch({
  executablePath: path,
  protocolTimeout: 480000,
  args: ['--enable-gpu', '--use-angle=d3d11', '--enable-precise-memory-info'],
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(180000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.evaluateOnNewDocument(() => {
    window.outputs = [];
    window.__TAURI_INTERNALS__ = {
      async invoke(command, args, options) {
        if (command === 'list_presets') return [];
        if (command === 'pick_folder') return 'sample';
        if (command === 'list_models_in_folder')
          return [{ name: 'ring.stl', path: 'ring.stl', size: 12000, modifiedMs: 1 }];
        if (command === 'read_model_bytes') {
          const { THREE, texture } = window.__psv;
          return texture.objectToBinarySTL(new THREE.Mesh(new THREE.TorusKnotGeometry(55, 13, 280, 32)))
            .buffer;
        }
        if (command === 'write_output') {
          const { name } = JSON.parse(atob(options.headers['x-studio-output']));
          if (!name.includes('thumb')) window.outputs.push(new Blob([args], { type: 'image/png' }));
          return name;
        }
        return null;
      },
    };
  });
  await page.goto(process.env.STUDIO_URL || 'http://localhost:4174');
  await page.waitForFunction(() => window.__psv !== undefined);
  console.log(
    'GPU',
    await page.evaluate(() => {
      const gl = window.__psv.viewer.renderer.getContext();
      return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    }),
  );
  await page.evaluate(() => document.getElementById('btn-open-folder').click());
  await page.waitForFunction(() => document.getElementById('batch-status').textContent.includes('ready'));
  for (const [width, height] of [
    [512, 512],
    [768, 432],
    [432, 768],
  ]) {
    for (const preset of ['PLASTER', 'CLAY', 'GOLD']) {
      await page.evaluate(
        async (preset, w, h) => {
          const field = (id) => document.getElementById(id);
          field('material-mode').value = 'PBR';
          field('pbr-preset').value = preset;
          field('background-type').value = 'FLAT';
          field('bg-flat-color').value = '#172031';
          field('ground-shadow').checked = false;
          field('batch-actions').value = 'screenshot';
          field('shot-views').value = 'iso';
          field('shot-size').value = w;
          field('shot-height').value = h;
          field('shot-name').value = preset;
          await field('shot-save').onclick();
          await field('shot-load').onclick();
          field('btn-batch-run').click();
        },
        preset,
        width,
        height,
      );
      await page.waitForFunction(() => !document.getElementById('btn-batch-run').disabled);
    }
  }
  const result = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 900;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#09101d';
    ctx.fillRect(0, 0, 960, 900);
    const metrics = [];
    for (const [i, blob] of window.outputs.entries()) {
      const im = await createImageBitmap(blob),
        w = im.width,
        h = im.height;
      const tmp = document.createElement('canvas');
      tmp.width = w;
      tmp.height = h;
      const pixels = tmp.getContext('2d');
      pixels.drawImage(im, 0, 0);
      const data = pixels.getImageData(0, 0, w, h).data;
      let border = Math.max(w, h),
        foreground = 0;
      for (let j = 0; j < data.length; j += 4) {
        if (
          Math.abs(data[j] - data[0]) + Math.abs(data[j + 1] - data[1]) + Math.abs(data[j + 2] - data[2]) >
          24
        ) {
          const x = (j / 4) % w,
            y = Math.floor(j / 4 / w);
          foreground++;
          border = Math.min(border, x, y, w - 1 - x, h - 1 - y);
        }
      }
      metrics.push({ w, h, border, foreground });
      const scale = Math.min(306 / w, 257 / h),
        cx = 320 * (i % 3) + 160,
        cy = 300 * Math.floor(i / 3) + 136;
      ctx.drawImage(im, cx - (w * scale) / 2, cy - (h * scale) / 2, w * scale, h * scale);
      ctx.fillStyle = '#e2e6ed';
      ctx.font = '15px Segoe UI';
      ctx.textAlign = 'center';
      ctx.fillText(['Plaster', 'Clay', 'Gold'][i % 3] + '   ' + w + ' × ' + h, cx, cy + 150);
      im.close();
    }
    return { png: canvas.toDataURL().split(',')[1], metrics };
  });
  writeFileSync(join(output, 'framing.png'), Buffer.from(result.png, 'base64'));
  console.log('Frames', JSON.stringify(result.metrics));
  assert.equal(result.metrics.length, 9);
  assert.ok(result.metrics.every((m) => m.foreground > 1000 && m.border >= 5));
  await page.evaluate(() => {
    const $ = (id) => document.getElementById(id);
    $('autosave-enabled').checked = false;
    window.action = async (label) => {
      const button = [...document.querySelectorAll('#workflow button')].find((b) => b.textContent === label);
      const start = performance.now();
      await button.onclick();
      return {
        label,
        ms: Math.round(performance.now() - start),
        message: $('studio-message').textContent.slice(0, 110),
        heapMiB: Math.round(performance.memory.usedJSHeapSize / 1048576),
      };
    };
  });
  for (const [x, y] of [
    [360, 300],
    [1440, 768],
  ]) {
    console.log(
      await page.evaluate(
        ([w, h]) => {
          const { THREE, viewer } = window.__psv;
          viewer.clearModel();
          const mesh = new THREE.Mesh(new THREE.SphereGeometry(45, w, h), new THREE.MeshStandardMaterial());
          viewer.addObject(mesh, 'Stress test', { normalize: false, fit: true });
          document.getElementById('revision-name').value = 'Stress ' + w;
          return { triangles: mesh.geometry.index.count / 3 };
        },
        [x, y],
      ),
    );
    for (const label of ['Save checkpoint', 'Restore A', 'Locate issue']) {
      const r = await page.evaluate((label) => window.action(label), label);
      console.log(JSON.stringify(r));
      if (label === 'Save checkpoint') assert.match(r.message, /saved/);
      if (label === 'Restore A') assert.match(r.message, /Restored/);
      if (label === 'Locate issue') assert.match(r.message, /^0 affected faces/);
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
