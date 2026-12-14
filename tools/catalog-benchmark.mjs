// Deterministic metadata only. Does not read models or visit user folders.
import { createWriteStream, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const dir = mkdtempSync(join(tmpdir(), 'studio-inventory-'));
const file = join(dir,'entries.ndjson');
function* generate() {
  for (let i=0;i<1_000_000;i++) {
    const group = String(Math.floor(i/1000)).padStart(4,'0');
    const name = String(i).padStart(7,'0');
    yield JSON.stringify(['Library/Group'+group+'/Model'+name+'.STL',i+8,0]) + '\n';
  }
}
try {
  await pipeline(Readable.from(generate()), createWriteStream(file));
  execFileSync('cargo',['test','--lib','--locked','--manifest-path','src-tauri/Cargo.toml',
    '--features','custom-protocol','local_inventory','--','--nocapture'],
    {stdio:'inherit',env:{...process.env,STUDIO_LIBRARY_FIXTURE:file}});
} finally {
  rmSync(dir,{force:true,recursive:true});
}
