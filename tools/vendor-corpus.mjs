// Run locally with paths to 3MF files or folders. Never upload private models.
import { readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { enginePacket } from '../src/lib/engine.js';
import { readNativeAssembly } from '../src/lib/viewer.js';
import { packageOptions } from '../src/lib/threemf-export.js';
import { notePackage, installCompatibility } from '../src/lib/compatibility.js';
import { unzipSync, strFromU8 } from 'fflate';
import { Box3, Vector3 } from 'three';

const dir = mkdtempSync(join(tmpdir(), 'studio-corpus-'));
function run(operation, options) {
  const file = join(dir, 'input'),
    out = join(dir, 'out');
  writeFileSync(file, enginePacket(operation, options).packet);
  execFileSync('src-tauri/target/' + (process.argv.includes('--debug') ? 'debug' : 'release') + '/examples/engine-check' + (process.platform === 'win32' ? '.exe' : ''), [file, out], {
    stdio: 'pipe',
    timeout: 120000,
  });
  return readFileSync(out);
}
function reopen(input) {
  return readNativeAssembly(run('read-3mf', { files: { input } }));
}
const cases = process.argv.slice(2).filter(a => a !== "--debug").flatMap((path) =>
  statSync(path).isDirectory()
    ? readdirSync(path)
        .filter((n) => /\.3mf$/i.test(n))
        .map((n) => join(path, n))
    : [path],
);
assert(cases.length, 'Supply local 3MF fixtures');
let failures = 0;
try {
  for (const path of cases) {
    const result = { bytes: statSync(path).size };
    try {
      if (result.bytes > 128 * 1024 * 1024) {
        result.skipped = 'over 128 MiB';
        continue;
      }
      const data = readFileSync(path);
      result.id = createHash('sha256').update(data).digest('hex').slice(0, 16);
      const xml = unzipSync(data, {
        filter: (f) => /^3d\/3dmodel\.model$/i.test(f.name) && f.originalSize < 100000000,
      });
      const start = strFromU8(Object.values(xml)[0]?.subarray(0, 16000) || new Uint8Array());
      result.vendor = start.match(/BambuStudio|Snapmaker_Orca|OrcaSlicer|PrusaSlicer|Cura/i)?.[0] || 'other';
      const original = notePackage(reopen(data), data);
      const actions = new Map();
      let saved;
      installCompatibility({saveBytes:bytes => { saved=bytes; return true; }},
        {action:(_,name,fn) => actions.set(name,fn), selected:()=>original, section:()=>null});
      await actions.get('Save original 3MF without edits')();
      assert.ok(saved && Buffer.from(saved).equals(data));
      result.exactPackage = true;
      const annotated = run('annotate-3mf',{files:{input:data}, params:{field:'Title',value:'Studio & test'}});
      const entries = bytes => {
        let budget=512*1024*1024;
        return unzipSync(bytes,{filter:entry=>{
          budget -= entry.originalSize;
          if (budget<0) throw Error('Corpus entry exceeds expanded test budget');
          return true;
        }});
      };
      const before = entries(data), after = entries(annotated);
      assert.deepEqual(Object.keys(after).sort(),Object.keys(before).sort());
      for(const [path,bytes] of Object.entries(before)){
        if(path.toLowerCase()==='3d/3dmodel.model'){
          const text = strFromU8(after[path]);
          assert.ok(text.includes('Studio &amp; test'));
          const originalText = strFromU8(bytes);
          assert.ok(text.slice(text.indexOf('<resources'))===originalText.slice(originalText.indexOf('<resources')));
        } else assert.ok(Buffer.from(bytes).equals(after[path]), 'Changed supporting file');
      }
      assert.ok(run('read-3mf',{files:{input:annotated}}).equals(run('read-3mf',{files:{input:data}})));
      result.annotation = true;
      const scaled = entries(run('scale-source-3mf',{files:{input:data},params:{factor:1.25}}));
      assert.deepEqual(Object.keys(scaled).sort(), Object.keys(before).sort());
      for (const [path, bytes] of Object.entries(before)) {
        if (path.toLowerCase()==='3d/3dmodel.model')
          assert.ok(strFromU8(bytes).split('<build')[0]===strFromU8(scaled[path]).split('<build')[0]);
        else assert.ok(Buffer.from(bytes).equals(scaled[path]));
      }
      result.scaled = true;
      const baked = entries(run('scale-source-3mf',{files:{input:data},params:{factor:1.25,bake:true}}));
      for(const [path,bytes] of Object.entries(before)){
        if(!path.toLowerCase().endsWith('.model'))assert.ok(Buffer.from(bytes).equals(baked[path]));
        else {
          const strip = xml=>strFromU8(xml).replace(/<(vertex|component|item)\b[^>]*>/g,'');
          assert.ok(strip(bytes)===strip(baked[path]));
        }
      }
      result.baked=true;
      result.report = original.userData.packageReport.split('\n')[0];
      const out = run('3mf', packageOptions(original.children));
      const roundtrip = reopen(out);
      assert.equal(roundtrip.children.length, original.children.length);
      for (const [i, mesh] of original.children.entries()) {
        const a = mesh.geometry.attributes.position,
          b = roundtrip.children[i].geometry.attributes.position;
        assert.equal(a.count, b.count);
        for (let k = 0; k < a.array.length; k++)
          if (a.array[k] !== b.array[k]) throw Error('Vertex mismatch');
      }
      result.size = new Box3()
        .setFromObject(original)
        .getSize(new Vector3())
        .toArray()
        .map((n) => +n.toFixed(4));
      result.ok = true;
    } catch (e) {
      failures++;
      result.error = (e.stderr?.toString() || e.message).slice(0, 160);
    } finally {
      console.log(JSON.stringify(result));
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (failures) process.exitCode = 1;
