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
import { notePackage } from '../src/lib/compatibility.js';
import { unzipSync, strFromU8 } from 'fflate';
import { Box3, Vector3 } from 'three';

const dir = mkdtempSync(join(tmpdir(), 'studio-corpus-'));
function run(operation, options) {
  const file = join(dir, 'input'),
    out = join(dir, 'out');
  writeFileSync(file, enginePacket(operation, options).packet);
  execFileSync('src-tauri/target/release/examples/engine-check.exe', [file, out], {
    stdio: 'pipe',
    timeout: 120000,
  });
  return readFileSync(out);
}
function reopen(input) {
  return readNativeAssembly(run('read-3mf', { files: { input } }));
}
const cases = process.argv.slice(2).flatMap((path) =>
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
