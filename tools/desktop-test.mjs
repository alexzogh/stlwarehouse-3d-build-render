// Run after building dist and the custom-protocol webview-check example.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { parseProjectZip } from '../src/lib/project.js';

const folder = await mkdtemp(join(tmpdir(),'studio-webview-'));
try {
  const profile = process.argv.includes('--release') ? 'release' : 'debug';
  const executable = 'webview-check' + (process.platform === 'win32' ? '.exe' : '');
  const engine = process.platform === 'darwin' ? 'WKWebView' : 'WebView2';
  execFileSync(join('src-tauri','target',profile,'examples',executable),[],{
    windowsHide:true, stdio:'inherit', timeout:profile === 'debug' ? 480000 : 180000,
    env:{...process.env, WEBVIEW2_USER_DATA_FOLDER:folder, STUDIO_TEST_DIR:folder}
  });
  const project = parseProjectZip(new Uint8Array(await readFile(join(folder,'project.swh'))));
  const batch = await readFile(join(folder,'batch.3mf'));
  assert.equal(batch.toString('ascii',0,2),'PK');
  assert.equal(project.meta.mmPerUnit,1);
  assert.equal(project.meta.objects.length,2);
  if (process.platform === 'darwin') {
    const png = await readFile(join(folder,'studio.png'));
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1200,1200]);
    assert.equal((await readFile(join(folder,'turntable.mp4'))).toString('ascii',4,8),'ftyp');
  }
  {
    const output = join(folder,'Bâtch fixtures #1','Studio renders');
    const jobs = await readdir(output);
    assert.equal(jobs.length,1);
    const images = await readdir(join(output,jobs[0]));
    assert.equal(images.length,6);
    for (const file of images) {
      const image = await readFile(join(output,jobs[0],file));
      const size = file.endsWith('-thumb.png') ? 256 : 2048;
      assert.deepEqual([image.readUInt32BE(16),image.readUInt32BE(20)],[size,size]);
    }
  }
  console.log(engine + ' engine, 3MF dimensions and binary output passed');
} finally {
  await delay(1200);
  await rm(folder,{recursive:true,force:true,maxRetries:8,retryDelay:300});
}
