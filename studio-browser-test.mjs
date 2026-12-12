import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';
const executablePath = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(existsSync);
const downloads = await mkdtemp(join(tmpdir(), 'studio-'));
const browser = await puppeteer.launch({ executablePath, args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text().slice(0,500)); });
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.error(error); });
  await page.setViewport({ width: 800, height: 600 });
  await page.goto(process.env.STUDIO_URL || 'http://localhost:4174');
  await page.waitForFunction(() => !!window.__psv);
  assert.equal(await page.$$eval('#journeys button', buttons => buttons.length), 6);
  for (const name of ['library','print','texture','render','build']) {
    await page.click('[data-section="' + name + '"]');
    assert.equal(await page.evaluate(() => document.body.dataset.workspace), name);
  }
  const dims = await page.evaluate(async () => {
    const { THREE, viewer, texture } = window.__psv;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(100,40,30));
    const bytes = texture.objectToBinarySTL(mesh);
    await viewer.loadModel(bytes.buffer || bytes, 'test.stl');
    viewer.setSelected(viewer.getObjects()[0]);
    return viewer.modelBBox.getSize(new THREE.Vector3()).toArray();
  });
  assert.deepEqual(dims, [100,40,30]);
  await page.click('[data-section="library"]');
  await page.click('#catalog');
  await page.waitForSelector('.library-card', { timeout: 10000 });
  await page.click('.library-card');
  await page.waitForFunction(() => document.body.dataset.workspace === 'build');
  async function tool(name) {
    await page.evaluate(label => {
      const button = [...document.querySelectorAll('#workflow button')].find(b => b.textContent === label);
      button.closest('details').open = true;
      button.click();
    }, name);
    await page.waitForFunction(label => [...document.querySelectorAll('#workflow button')]
      .some(b => b.textContent === label && !b.disabled), { timeout: 90000 }, name);
    return page.$eval('#studio-message', el => el.textContent);
  }
  await page.click('[data-section="print"]');
  assert.match(await tool('Prepare for printing'), /Fits this build volume/);
  assert.match(await tool('Map wall thickness'), /30.000 to 100.000/);
  await page.click('[data-section="build"]');
  await tool('Add step');
  assert.match(await tool('Create variant · keep original'), /Original hidden/);
  await page.click('[data-section="texture"]');
  await tool('Paint matching faces on copy');
  assert.equal(await page.evaluate(() => window.__psv.viewer.selected.name), 'Masked');
  await page.click('[data-section="render"]');
  await page.evaluate(() => {
    document.getElementById('license-text').value = 'Test license';
    document.getElementById('samples').value = '1';
  });
  async function download(name) {
    for (let i = 0; i < 60; i++) {
      if ((await readdir(downloads)).includes(name)) return readFile(join(downloads,name));
      await new Promise(resolve => setTimeout(resolve,100));
    }
    throw Error('Missing download ' + name);
  }
  assert.match(await tool('Create listing ZIP'), /Saved/);
  const files = unzipSync(await download('studio-v1.zip'));
  assert.ok(files['print/part-1.stl'].length > 84);
  assert.ok(files['images/iso.png'].length > 5000);
  assert.ok(files['print/assembly.3mf'].length > 100);
  assert.equal(new TextDecoder().decode(files['LICENSE.txt']), 'Test license');
  console.log('Verified publishing archive');
  if (process.env.TEST_TRACE) {
    assert.match(await tool('Path trace ISO view to PNG'), /Saved/);
    const png = await download('studio.png');
    assert.equal(png.toString('ascii',1,4),'PNG');
    console.log('Verified traced PNG',png.length);
  }
  assert.deepEqual(errors, []);
  console.log('Passed 800x600 workspaces, STL dimensions and local library round trip');
} finally {
  await browser.close();
  await rm(downloads,{recursive:true,force:true});
}
