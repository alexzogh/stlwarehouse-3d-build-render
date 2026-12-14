// Run after building dist and the custom-protocol webview-check example.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';


const folder = await mkdtemp(join(tmpdir(),'studio-webview-'));
try {
  const profile = process.argv.includes('--release') ? 'release' : 'debug';
  const executable = 'webview-check' + (process.platform === 'win32' ? '.exe' : '');
  const engine = process.platform === 'darwin' ? 'WKWebView' : 'WebView2';
  const run = STUDIO_RESTART => execFileSync(join('src-tauri','target',profile,'examples',executable),[],{
    windowsHide:true, stdio:'inherit', timeout:profile === 'debug' ? 480000 : 180000,
    env:{STUDIO_RESTART,...process.env, WEBVIEW2_USER_DATA_FOLDER:folder, STUDIO_TEST_DIR:folder}
  });
  assert.throws(()=>run('interrupt'),e=>e.status===77);
  const root=join(folder,'Bâtch fixtures #1','Studio renders');
  const [job]=await readdir(root);
  const directory=join(root,job);
  const images=await readdir(directory);
  assert.equal(images.length,3);
  const thumb=join(directory,images.find(name=>name.endsWith('-thumb.png')));
  const before=await stat(thumb);
  await delay(1500);
  run('resume');
  assert.equal((await stat(thumb)).mtimeMs,before.mtimeMs);
  assert.equal((await readdir(directory)).length,6);
  console.log(engine+' retained completed output after abrupt exit');
} finally {
  await delay(1200);
  await rm(folder,{recursive:true,force:true,maxRetries:8,retryDelay:300});
}
