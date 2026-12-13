import { nativeMeshes, surface } from '../src/lib/native-mesh.js';
import { fitCoupon, cavities } from '../src/lib/engineering.js';
import { export3MF } from '../src/lib/threemf-export.js';
import * as T from 'three';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const out = process.env.QUALIFICATION_OUT || '.qualification-local/kit';
mkdirSync(out, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), 'studio-test-models-'));
globalThis.window = {
  __TAURI_INTERNALS__: {
    transformCallback() {},
    invoke(cmd, bytes) {
      assert.equal(cmd, 'run_engine');
      writeFileSync(join(dir, 'input'), bytes);
      execFileSync(
        'src-tauri/target/release/examples/engine-check.exe',
        [join(dir, 'input'), join(dir, 'out')],
        { stdio: 'pipe', timeout: 30000 },
      );
      return new Uint8Array(readFileSync(join(dir, 'out')));
    },
  },
};
function part(g, x, z, name) {
  const mesh = new T.Mesh(g, new T.MeshStandardMaterial());
  mesh.name = name;
  mesh.position.set(x, 0, z);
  mesh.position.y = -new T.Box3().setFromObject(mesh, true).min.y;
  return mesh;
}
async function plate(name, models) {
  for (const m of models) {
    const p = m.position.clone();
    m.rotation.x = Math.PI / 2;
    m.position.set(p.x + 100, 100 - p.z, p.y);
  }
  const res = await export3MF(models, { mmPerUnit: 1, colors: false });
  assert.equal(res.objectCount, models.length);
  writeFileSync(join(out, name + '.3mf'), res.bytes);
  const slicer = process.env.PRUSA_CONSOLE;
  if (slicer) {
    const info = execFileSync(slicer, ['--info', join(out, name+'.3mf')], { encoding:'utf8' });
    assert.equal((info.match(/manifold = yes/g)||[]).length, models.length, name+' has open geometry');
    assert.doesNotMatch(info,/manifold = no/);
  }
  console.log(name, res.triangleCount, 'triangles');
}
try {
  const coupons = [];
  for (const diameter of [4, 6])
    for (let i = 0; i < 5; i++) {
      const gap = (10 + i * 5) / 100;
      const pair = fitCoupon(diameter, gap, 1);
      pair.forEach((g, j) =>
        coupons.push(
          part(g, (i - 2) * 17, (diameter - 5) * 17, (j ? 'Pin ' : 'Ring ') + diameter + ' mm gap ' + gap),
        ),
      );
    }
  await plate('01-clearances', coupons);
  const block = new T.Mesh(new T.BoxGeometry(60, 20, 25));
  const split = await nativeMeshes('segment', [block], {
    limits: [40, 40, 40],
    order: 'xyz',
    connector: { type: 'dowel', size: 4, depth: 6, clearance: 0.2 },
  });
  assert.equal(split.parts.length, 2);
  const pieces = split.parts.map((m, i) => {
    const g = surface(m);
    g.center();
    return part(g, i ? 25 : -25, 0, 'Segment ' + (i + 1));
  });
  await plate('02-joint', pieces);
  const box = new T.Mesh(new T.BoxGeometry(24, 24, 24));
  const shell = await nativeMeshes('hollow', [box], {
    thickness: 2,
    drains: true,
    drainCount: 2,
    drainRadius: 2,
  });
  const g = surface(shell.parts[0]);
  assert.equal(cavities(g).voids.length, 0);
  await plate('03-drained', [part(g, 0, 0, 'Vented cube')]);
  const stem = new T.Mesh(new T.BoxGeometry(8, 16, 12));
  stem.position.set(-11, 8, 0);
  const beam = new T.Mesh(new T.BoxGeometry(30, 4, 12));
  beam.position.y = 18;
  const union = await nativeMeshes('union', [stem, beam], {});
  const body = new T.Mesh(surface(union.parts[0]));
  const pillars = await nativeMeshes('supports', [body], { radiusPct: 2, spacingPct: 12 });
  assert.ok(pillars.meta.pillars);
  await plate('04-supports', [
    part(body.geometry, 0, 0, 'Overhang'),
    part(surface(pillars.parts[0]), 0, 0, 'Pillars'),
  ]);
  writeFileSync(
    join(out, 'measurements-template.csv'),
    'printer,material,orientation,plate,estimate_hours,actual_hours,estimate_grams,actual_grams,estimated_cost,actual_cost,measured_gap_mm,outcome,notes\n',
  );
} finally {
  rmSync(dir, { force: true, recursive: true });
}
