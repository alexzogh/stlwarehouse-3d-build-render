import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';
const executablePath=process.env.CHROME_PATH||[
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(existsSync);
const browser=await puppeteer.launch({executablePath,args:['--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(process.env.STUDIO_URL||'http://localhost:4174');
  const ready=()=>page.waitForFunction(()=>!!window.__psv);
  await ready();
  const click=async label=>page.evaluate(async text=>{
    const button=[...document.querySelectorAll('#workflow button')].find(b=>b.textContent===text);
    if(!button)throw Error(text+' missing');
    await button.onclick();
    return document.getElementById('studio-message').textContent;
  },label);
  const edit=(id,v)=>page.evaluate((id,v)=>document.getElementById(id).value=v,id,v);
  const count=()=>page.evaluate(()=>window.__psv.viewer.getObjects().length);
  await page.click('[data-section="print"]');
  await click('Create 20 mm calibration cube');
  assert.equal(await count(),1);
  assert.match(await click('Pack selection'),/1 pieces on 1 plates/);
  assert.match(await click('Locate issue'),/0 affected/);
  assert.match(await click('Save connected region'),/2 faces stored/);
  assert.match(await click('Check for trapped volume'),/0 sealed/);
  await edit('revision-name','first');
  assert.match(await click('Save checkpoint'),/Checkpoint saved/);
  await click('Create 20 mm calibration cube');
  assert.equal(await count(),2);
  await edit('revision-name','second');
  assert.match(await click('Save checkpoint'),/Checkpoint saved/);
  await click('Compare A to B');
  assert.match(await page.$eval('#revision-name',e=>e.closest('details').querySelector('pre').textContent),/transform/);
  await page.reload();await ready();
  await page.evaluate(()=>document.getElementById('rev-a').closest('details').open=true);
  await page.waitForFunction(()=>document.getElementById('rev-a').length===2);
  await page.select('#rev-a',await page.$eval('#rev-a',e=>[...e.options].find(o=>o.text.startsWith('first')).value));
  assert.match(await click('Restore A'),/Restored first/);
  assert.equal(await count(),1);
  assert.equal(await click('Show region'),'');
  await click('Paint region');
  assert.equal(await count(),2);
  assert.match(await click('Generate five fit pairs'),/Left to right/);
  assert.equal(await count(),12);
  await edit('fit-gap','0.25');
  assert.match(await click('Save and apply fit'),/0.25 mm/);
  assert.equal(await page.$eval('#profile-clearance',e=>e.value),'0.25');
  assert.deepEqual(errors,[]);
  console.log('Verified plate plan, diagnostics, checkpoint reload and restore, region paint and joint calibration');
}finally{await browser.close();}
