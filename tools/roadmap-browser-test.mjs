import { unzipSync, strFromU8, zipSync, strToU8 } from 'fflate';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { chromePath } from './chrome-path.mjs';
const executablePath = chromePath();
const browser = await puppeteer.launch({ executablePath, args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage(),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(process.env.STUDIO_URL || 'http://localhost:4174');
  const ready = () => page.waitForFunction(() => !!window.__psv);
  await ready();
  const click = async (label) =>
    page.evaluate(async (text) => {
      const button = [...document.querySelectorAll('#workflow button')].find((b) => b.textContent === text);
      if (!button) throw Error(text + ' missing');
      await button.onclick();
      return document.getElementById('studio-message').textContent;
    }, label);
  const edit = (id, v) => page.evaluate((id, v) => (document.getElementById(id).value = v), id, v);
  const count = () => page.evaluate(() => window.__psv.viewer.getObjects().length);
  await page.click('[data-section="print"]');
  await click('Create 20 mm calibration cube');
  assert.equal(await count(), 1);
  assert.match(await click('Pack selection'), /1 pieces on 1 plates/);
  await page.evaluate(() => {
    const original = URL.createObjectURL;
    URL.createObjectURL = function (blob) {
      if (blob instanceof Blob) window.plateFile = blob;
      return original.call(this, blob);
    };
    document.addEventListener(
      'click',
      (e) => {
        if (e.target.download) e.preventDefault();
      },
      true,
    );
  });
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' });
  assert.match(await click('Export plates ZIP'), /1 pieces exported/);
  const archive = await page.evaluate(async () => [...new Uint8Array(await window.plateFile.arrayBuffer())]);
  const files = unzipSync(new Uint8Array(archive));
  assert.equal(JSON.parse(strFromU8(files['inventory.json'])).length, 1);
  const source = unzipSync(files['plate-001.3mf']);
  const model = '3D/3dmodel.model';
  source[model] = strToU8(strFromU8(source[model]).replace('<resources>',
    '<metadata name="Title">A &amp; B</metadata><metadata name="Private">omit</metadata><resources>'));
  const bounds = await page.evaluate(
    async (input) => {
      const { viewer, THREE } = window.__psv;
      const { object } = await viewer.parseModelData(new Uint8Array(input).buffer, 'plate.3mf');
      const metadata = object.userData.document3mf;
      if (metadata?.Title !== 'A & B' || metadata.Private) throw Error('Document import failed');
      const b = new THREE.Box3().setFromObject(object);
      return [...b.min.toArray(), ...b.getSize(new THREE.Vector3()).toArray()];
    },
    [...zipSync(source)],
  );
  assert.ok(
    bounds.slice(0, 3).every((n) => n >= -1e-5),
    String(bounds),
  );
  assert.deepEqual(bounds.slice(3), [20, 20, 20]);
  assert.match(await click('Locate issue'), /0 affected/);
  assert.match(await click('Save connected region'), /2 faces stored/);
  assert.match(await click('Measure region walls'), /20.000 mm/);
  assert.match(await click('Check for trapped volume'), /0 sealed/);
  await edit('revision-name', 'first');
  assert.match(await click('Save checkpoint'), /Checkpoint saved/);
  await click('Create 20 mm calibration cube');
  assert.equal(await count(), 2);
  await edit('revision-name', 'second');
  assert.match(await click('Save checkpoint'), /Checkpoint saved/);
  await click('Compare A to B');
  assert.match(
    await page.$eval('#revision-name', (e) => e.closest('details').querySelector('pre').textContent),
    /transform/,
  );
  await page.reload();
  await ready();
  await page.evaluate(() => (document.getElementById('rev-a').closest('details').open = true));
  await page.waitForFunction(() => document.getElementById('rev-a').length === 2);
  assert.match(await click('Export A as project'), /Verified checkpoint exported/);
  page.once('dialog', dialog => dialog.accept());
  assert.match(await click('Delete A'), /Checkpoint removed/);
  assert.equal(await page.$eval('#rev-a', e => e.length), 1);
  await page.select(
    '#rev-a',
    await page.$eval('#rev-a', (e) => [...e.options].find((o) => o.text.startsWith('first')).value),
  );
  assert.match(await click('Restore A'), /Restored first/);
  assert.equal(await count(), 1);
  assert.equal(await click('Show region'), '');
  await click('Paint region');
  assert.equal(await count(), 2);
  assert.match(await click('Generate five fit pairs'), /Left to right/);
  assert.equal(await count(), 12);
  await edit('fit-gap', '0.25');
  assert.match(await click('Save and apply fit'), /0.25 mm/);
  assert.equal(await page.$eval('#profile-clearance', (e) => e.value), '0.25');
  await page.evaluate(() => document.getElementById('btn-pbox').click());
  await page.waitForFunction(
    () => window.__psv.viewer.getObjects().filter((o) => o.userData.box).length === 2,
  );
  const spec = () =>
    page.evaluate(() =>
      window.__psv.viewer
        .getObjects()
        .filter((o) => o.userData.box)
        .map((o) => o.userData.box),
    );
  const start = await spec();
  assert.equal(start.length, 2);
  await edit('revision-width', '40');
  assert.match(await click('Resize box and lid'), /clearance preserved/);
  const end = await spec();
  assert.equal(end[0].wall, start[0].wall);
  assert.equal(end[1].clearance, start[1].clearance);
  assert.equal(end[1].width, end[0].width);
  await page.evaluate(() => window.__psv.sceneManager.undo());
  assert.deepEqual(await spec(), start);
  await page.evaluate(() => {
    const { THREE, texture } = window.__psv;
    const data = texture.objectToBinarySTL(new THREE.Mesh(new THREE.BoxGeometry(25, 30, 35)));
    const files = new DataTransfer();
    files.items.add(new File([data], 'replacement.stl'));
    document.getElementById('source-file').files = files.files;
  });
  assert.match(await click('Preview replacement'), /New SHA-256/);
  assert.match(await click('Update selected variants'), /Regenerated/);
  assert.equal(await click('Preview replacement'), 'Source unchanged');
  await page.evaluate(() => {
    const files = new DataTransfer();
    files.items.add(new File([';TIME:3600\nG1 Z0.2 F2400\nG1 X10 E1\nG1 Y10 E2'], 'test.gcode'));
    document.getElementById('slice-file').files = files.files;
  });
  assert.equal(await click('Inspect G-code'), '');
  assert.match(await click('Estimate job'), /1.00 h/);
  await edit('slice-actual', '5.25');
  assert.match(await click('Record actual cost'), /5.25/);
  await page.evaluate(() => {
    const { viewer, THREE } = window.__psv;
    const cube = () => new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
    const a = cube(),
      b = cube();
    b.position.x = 5;
    viewer.addObject(a, 'Fixed', { normalize: false });
    viewer.addObject(b, 'Moving', { normalize: false, select: false });
    viewer.toggleSelect(b);
  });
  await edit('mate-angle', '0');
  assert.match(await click('Measure hinge sweep'), /500.000 mm³/);
  assert.equal(await click('Clear collision preview'), '');
  await page.evaluate(()=>{
    const {viewer,THREE}=window.__psv;
    const original=new THREE.Mesh(new THREE.BoxGeometry(10,15,25));
    original.geometry.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(24*3).fill(0.3),3));
    viewer.addObject(original,'Chain source',{normalize:false});
    viewer.setSelected(original);
    window.chainRoot=original;
  });
  await edit('modifier','Lock X (mm)');
  await edit('amount','30');
  await click('Add step');
  assert.match(await click('Create variant · keep original'),/Original hidden/);
  await page.evaluate(()=>document.getElementById('chain-variant').checked=true);
  await edit('modifier','Weld (mm)');
  await edit('amount','0.01');
  await click('Add step');
  assert.match(await click('Create variant · keep original'),/Original hidden|paint review/);
  assert.ok(await page.evaluate(()=>!!window.__psv.viewer.selected.geometry.attributes.color));
  await page.evaluate(()=>window.__psv.viewer.setSelected(window.chainRoot));
  assert.match(await click('Preview replacement'), /2 dependent variants/);
  assert.match(await click('Update selected variants'), /Regenerated 2 variants/);
  assert.ok(await page.evaluate(()=>{
    const objects=window.__psv.viewer.getObjects();
    const [root,middle,last]=objects.slice(-3);
    return last.visible && !middle.visible && middle.userData.basedOn===root.userData.sourceId &&
      last.userData.basedOn===middle.userData.sourceId;
  }));
  assert.deepEqual(errors, []);
  console.log(
    'Verified plate plan, diagnostics, checkpoint reload and restore, region paint and joint calibration',
  );
} finally {
  await browser.close();
}
