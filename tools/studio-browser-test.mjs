import { mkdtemp, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, zipSync, strToU8 } from 'fflate';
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
  if (process.env.STUDIO_SCREEN) await page.screenshot({path:process.env.STUDIO_SCREEN});
  assert.equal(await page.$$eval('#journeys button', buttons => buttons.length), 6);
  for (const name of ['library','print','texture','render','build']) {
    await page.click('[data-section="' + name + '"]');
    assert.equal(await page.evaluate(() => document.body.dataset.workspace), name);
  }
  async function openFile(id,name) {
    const [chooser] = await Promise.all([page.waitForFileChooser(),page.evaluate(id=>document.getElementById(id).click(),id)]);
    await chooser.accept([join(downloads,name)]);
  }
  const stl = await page.evaluate(() => {
    const { THREE, texture } = window.__psv;
    document.getElementById('bed-mm-per-unit').value='10';
    return Array.from(texture.objectToBinarySTL(new THREE.Mesh(new THREE.BoxGeometry(100,40,30))));
  });
  await writeFile(join(downloads,'fixture.stl'),Buffer.from(stl));
  await openFile('btn-open-file','fixture.stl');
  await page.waitForFunction(()=>document.getElementById('model-info').textContent==='fixture.stl');
  assert.equal(await page.$eval('#bed-mm-per-unit',e=>Number(e.value)),1);
  await page.evaluate(()=>document.getElementById('btn-export-3mf').click());
  const archive = unzipSync(await download('scene.3mf'));
  const xml = new TextDecoder().decode(archive['3D/3dmodel.model']);
  const vertices = [...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)];
  assert.equal(vertices.length,8);
  assert.deepEqual([1,2,3].map(i=>Math.max(...vertices.map(v=>+v[i]))-Math.min(...vertices.map(v=>+v[i]))),[100,40,30]);
  await openFile('btn-open-file','scene.3mf');
  await page.waitForFunction(()=>document.getElementById('model-info').textContent==='scene.3mf');
  assert.deepEqual(await page.evaluate(()=>window.__psv.viewer.modelBBox.getSize(new window.__psv.THREE.Vector3()).toArray()),[100,40,30]);
  archive['3D/3dmodel.model']=strToU8(xml.replace('unit="millimeter"','unit="inch"')
    .replace('</resources>', '<object id="10" type="model"><components><component objectid="2" transform="1 0 0 0 1 0 0 0 1 3 0 0"/></components></object></resources>')
    .replace(/<build>.*<\/build>/s,'<build><item objectid="10" transform="0 1 0 -1 0 0 0 0 1 0 2 0"/></build>'));
  const box = await page.evaluate(async data=>{
    const {viewer,THREE}=window.__psv;
    const {object}=await viewer.parseModelData(Uint8Array.from(data).buffer,'nested.3mf');
    const b=new THREE.Box3().setFromObject(object);
    return [b.getSize(new THREE.Vector3()).toArray(),b.getCenter(new THREE.Vector3()).toArray()];
  },Array.from(zipSync(archive)));
  assert.deepEqual(box[0],[1016,2540,762]);
  assert.equal(box[1][1],127);
  await page.evaluate(()=>{
    const {viewer,THREE}=window.__psv;
    const group = new THREE.Group();
    const part = new THREE.Mesh(new THREE.BoxGeometry());
    part.position.x=37;
    part.geometry.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(72).fill(0.25),3));
    group.add(part);
    viewer.addObject(group,'Offset',{fit:true});
    document.getElementById('btn-project-save').click();
  });
  await download('project.swh');
  await openFile('btn-project-open','project.swh');
  await page.waitForFunction(()=>document.getElementById('project-status').textContent.includes('Opened'));
  assert.deepEqual(await page.evaluate(()=>{
    const part=window.__psv.viewer.getObjects().at(-1).children[0];
    return [part.position.x,part.geometry.getAttribute('color').array[0]];
  }),[37,0.25]);
  console.log('Verified open/export/reopen scale, nested inch transforms, project offsets and paint');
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
  assert.match(await tool('Compare plans'), /Fewest parts/);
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
  if (process.env.TEST_VIDEO) await page.$eval('#include-video',el=>el.checked=true);
  assert.match(await tool('Create listing ZIP'), /Saved/);
  const files = unzipSync(await download('studio-v1.zip'));
  if (process.env.TEST_VIDEO) assert.equal(Buffer.from(files['images/turntable.mp4']).toString('ascii',4,8),'ftyp');
  assert.ok(files['print/part-1.stl'].length > 84);
  for (const name of ['iso','assembly','dimensions']) assert.ok(files['images/' + name + '.png'].length > 5000);
  assert.ok(files['print/assembly.3mf'].length > 100);
  assert.equal(new TextDecoder().decode(files['LICENSE.txt']), 'Test license');
  const paint = await page.evaluate(async data => {
    const { viewer } = window.__psv;
    const { object } = await viewer.parseModelData(Uint8Array.from(data).buffer, 'assembly.3mf');
    const colors = object.children[0].geometry.getAttribute('color');
    return [colors.count,new Set(colors.array).size];
  },Array.from(files['print/assembly.3mf']));
  assert.ok(paint[0] > 0 && paint[1] > 1);
  console.log('Verified publishing archive and 3MF paint round trip');
  if (process.env.TEST_TRACE) {
    assert.match(await tool('Path trace ISO view to PNG'), /Saved/);
    const png = await download('studio.png');
    assert.equal(png.toString('ascii',1,4),'PNG');
    console.log('Verified traced PNG',png.length);
  }
  const desktop = await browser.newPage();
  desktop.on('pageerror', error => errors.push(error.message));
  const extra = process.env.TEST_BATCH ? 30 : 0;
  await desktop.evaluateOnNewDocument(extra => {
    window.outputs = [];
    const interval = window.setInterval;
    window.setInterval = (fn,ms,...args) => {
      if (ms === 120000) window.checkpoint = fn;
      return interval(fn,ms,...args);
    };
    window.__TAURI_INTERNALS__ = {
      async invoke(command,args,options) {
        switch (command) {
          case 'checkpoint_bytes': window.snapshotLength=args.length; return;
          case 'pick_folder': return 'sample';
          case 'list_presets': return [];
          case 'list_models_in_folder':
            if(window.product)return Array.from({length:10},(_,i)=>({name:i+'.stl',path:i+'.stl',modifiedMs:1,size:684}));
            return ['box.stl','second.stl',...Array.from({length:extra},(_,i)=>i+'.stl')].map(name => ({name, path:name, modifiedMs:1, size:684}));
          case 'read_model_bytes': {
            if (args.path === 'second.stl' && !window.retry) throw Error('Simulated read failure');
            const { THREE, texture } = window.__psv;
            const width=window.product?2**parseInt(args.path):50;
            return texture.objectToBinarySTL(new THREE.Mesh(new THREE.BoxGeometry(width,10,20))).buffer;
          }
          case 'write_output': {
            const {folder,name,kind} = JSON.parse(atob(options.headers['x-studio-output']));
            if (kind === 'Dialog') return null;
            if(window.product){
              const image=await createImageBitmap(new Blob([args],{type:'image/png'}));
              window.outputs.push([name,image.width,image.height]);
              image.close();
            }else window.outputs.push([folder,name,args.byteLength]);
            return folder + '/' + name;
          }
          default: return null;
        }
      },
    };
  },extra);
  await desktop.goto(process.env.STUDIO_URL || 'http://localhost:4174');
  await desktop.waitForFunction(() => !!window.__psv);
  await desktop.evaluate(() => {
    const { THREE, viewer } = window.__psv;
    window.original = new THREE.Mesh(new THREE.BoxGeometry(3,4,5));
    viewer.addObject(window.original,'Original',{fit:true});
    document.getElementById('btn-open-folder').click();
  });
  await desktop.waitForFunction(() => document.getElementById('batch-status').textContent.includes('ready'));
  await desktop.evaluate(()=>{
    document.getElementById('autosave-enabled').checked=true;
    document.getElementById('bed-mm-per-unit').dispatchEvent(new Event('change',{bubbles:true}));
    document.getElementById('btn-project-save').click();
  });
  await desktop.waitForFunction(()=>document.getElementById('project-status').textContent==='Cancelled');
  assert.ok(await desktop.evaluate(async()=>{await window.checkpoint(); return window.snapshotLength>100;}));
  for (const mode of ['new','retry','resume']) {
    await desktop.evaluate(value => {
      window.retry = value !== 'new';
      document.getElementById('batch-mode').value = value;
      document.getElementById('batch-actions').value = 'screenshot';
      document.getElementById('btn-batch-run').click();
    },mode);
    await desktop.waitForFunction(() => !document.getElementById('btn-batch-run').disabled,{timeout:180000});
    const state = await desktop.evaluate(() => ({
      original: window.__psv.viewer.getObjects()[0] === window.original,
      selected: window.__psv.viewer.selected === window.original,
      status: document.getElementById('batch-status').textContent,
      outputs: window.outputs,
    }));
    assert.ok(state.original && state.selected);
    assert.equal(state.outputs.length, extra + (mode === 'new' ? 1 : 2), state.status);
    assert.match(state.status, mode === 'resume' ? /No matching models/ : /Batch complete/);
  }
  await desktop.click('[data-section="library"]');
  await desktop.evaluate(() => {
    [...document.querySelectorAll('#section-library button')].find(b => b.textContent === 'Index a model folder').click();
  });
  await desktop.waitForFunction(() => document.getElementById('studio-message').textContent.includes('indexed'));
  // Both tabs share IndexedDB. Expect the earlier saved project plus one indexed STL.
  assert.equal(await desktop.$$eval('.library-card', els => els.length),2);
  assert.match(await desktop.$eval('#studio-message', el => el.textContent),new RegExp((extra+1)+' duplicates'));
  console.log('Verified folder indexing, duplicate detection, batch isolation, retry and resume with simulated desktop file I/O');
  if(process.env.TEST_BATCH){
    await desktop.evaluate(async()=>{
      window.product=true;
      window.outputs=[];
      const field=id=>document.getElementById(id);
      field('shot-views').value='front, iso';
      field('shot-size').value='320';
      await field('shot-save').onclick();
      field('shot-size').value='512';
      await field('shot-load').onclick();
      field('batch-mode').value='new';
      field('btn-batch-run').click();
    });
    await desktop.waitForFunction(()=>!document.getElementById('btn-batch-run').disabled,{timeout:120000});
    const outputs=await desktop.evaluate(()=>window.outputs);
    assert.equal(outputs.length,40,await desktop.$eval('#batch-status',e=>e.textContent));
    for(const [name,w,h] of outputs){
      assert.match(name,/studio-(front|iso)(-thumb)?\.png$/);
      assert.equal(w,name.includes('thumb')?256:320);
      assert.equal(w,h);
    }
    console.log('Verified saved shot list across ten different sizes, 20 views and 20 thumbnails');
  }
  const recovery = await browser.newPage();
  recovery.on('pageerror',error=>errors.push(error.message));
  await recovery.evaluateOnNewDocument(data=>{
    window.__TAURI_INTERNALS__ = {
      async invoke(command,args) {
        if (command==='list_presets') return [];
        if (command==='has_autosave') return true;
        if (command==='recovery_bytes') return Uint8Array.from(args.previous ? data : [1,2,3]).buffer;
        return null;
      }
    };
  },Array.from(await download('project.swh')));
  await recovery.goto(process.env.STUDIO_URL || 'http://localhost:4174');
  await recovery.waitForFunction(()=>document.getElementById('project-status').textContent.includes('previous recovery copy'));
  assert.equal(await recovery.evaluate(()=>window.__psv.viewer.getObjects().at(-1).children[0].position.x),37);
  console.log('Verified fallback after a corrupt autosave');
  assert.deepEqual(errors, []);
  console.log('Passed 800x600 workspaces, STL dimensions and local library round trip');
} finally {
  await browser.close();
  await rm(downloads,{recursive:true,force:true});
}
