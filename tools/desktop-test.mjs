// Run after building dist and the custom-protocol webview-check example.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { parseProjectZip } from '../src/lib/project.js';

const folder = await mkdtemp(join(tmpdir(),'studio-webview-'));
try {
  const profile = process.argv.includes('--release') ? 'release' : 'debug';
  execFileSync('src-tauri/target/'+profile+'/examples/webview-check.exe',[],{
    windowsHide:true, stdio:'inherit', timeout:profile === 'debug' ? 480000 : 180000,
    env:{...process.env, WEBVIEW2_USER_DATA_FOLDER:folder, STUDIO_TEST_DIR:folder}
  });
  const project = parseProjectZip(new Uint8Array(await readFile(join(folder,'project.swh'))));
  const batch = await readFile(join(folder,'batch.3mf'));
  assert.equal(batch.toString('ascii',0,2),'PK');
  assert.equal(project.meta.mmPerUnit,1);
  assert.equal(project.meta.objects.length,2);
  console.log('WebView2 engine, 3MF dimensions and binary output passed');
} finally {
  await delay(1200);
  await rm(folder,{recursive:true,force:true,maxRetries:8,retryDelay:300});
}
