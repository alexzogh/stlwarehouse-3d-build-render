import assert from 'node:assert/strict';
import * as T from 'three';
import { margin, pack } from '../src/lib/plates.js';
import { parseMoves } from '../src/lib/slices.js';
import { exportSTL, verifySTL } from '../src/lib/texture/exporter.js';
const cube = new T.Mesh(new T.BoxGeometry());
const bytes = await exportSTL(cube, 10);
assert.throws(() => verifySTL(bytes, cube, 1));
bytes[96] ^= 1;
assert.throws(() => verifySTL(bytes, cube, 10));
const bed = { bedW: 100, bedD: 100, bedH: 100 };
const corner = { x: 1, z: 1, w: 10, d: 10 };
assert.equal(margin(corner, bed), 1);
assert.ok(margin(corner, { ...bed, round: true }) < 0);
assert.equal(margin(corner, { ...bed, zone: corner }), -Infinity);
const parts = ['PLA', 'PETG', 'PLA'].map((material, id) => ({ id, material, w: 45, d: 45 }));
const layout = pack(parts, bed, 5);
assert.deepEqual(
  layout.map((p) => p.plate),
  [1, 2, 1],
);
assert.equal(pack(parts, bed, 5, [layout[2]])[0].x, 50);
assert.throws(() => pack(parts, bed, 20, layout));
const path = parseMoves('G90\nG1 Z1 F600\nG1 X10 E1\nG92 E0\n;TYPE:SUPPORT\nG1 Y20 E2\nG91\nG1 X91 E1', bed);
assert.equal(path.filament, 4);
assert.equal(path.support, 3);
assert.equal(path.outside, 1);
assert.equal(path.layers.length, 1);
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cavities, fitCoupon } from '../src/lib/engineering.js';
import { topology, grow, flat, transfer } from '../src/lib/regions.js';
import { seamReport } from '../src/lib/seams.js';
import { intact } from '../src/lib/batch.js';
const shell = mergeGeometries([new T.BoxGeometry(10, 10, 10), new T.BoxGeometry(6, 6, 6)]);
const trapped = cavities(shell, 40).voids;
assert.equal(trapped.length, 1);
assert.equal(trapped[0].volume, 216);
assert.equal(cavities(cube.geometry, 24).voids.length, 0);
const g = flat(cube);
const topologyInfo = topology(g);
assert.equal(topologyInfo.issues.Open.size, 0);
assert.equal(grow(topologyInfo, 0, 45).size, 2);
assert.equal(grow(topologyInfo, 0, 180).size, 12);
const seam = seamReport(g, new T.Quaternion(), { ...bed, bedW: 0.6 });
assert.equal(seam.parts, 2);
assert.equal(seam.area, 1);
g.setAttribute('keepOut', new T.BufferAttribute(new Uint8Array(36).fill(1), 1));
assert.equal(seamReport(g, new T.Quaternion(), { ...bed, bedW: 0.6 }).blocked, true);
const result = transfer(cube, cube, 0.001, new T.Color());
assert.equal(result.review, 0);
assert.deepEqual(result.mesh.geometry.attributes.uv.array, g.attributes.uv.array);
const [socket, pin] = fitCoupon(4, 0.2, 1);
assert.ok(socket.attributes.position.count > 100 && pin.attributes.position.count > 100);
const proof = { input: 'in', outputs: [{ path: 'out', hash: 'out' }] };
assert.ok(await intact(proof, 'in', async (p) => p));
assert.equal(await intact(proof, 'changed', async (p) => p), false);
assert.equal(await intact(proof, 'in', async (p) => (p === 'out' ? 'corrupt' : p)), false);
assert.equal(
  await intact(proof, 'in', async () => {
    throw Error('missing');
  }),
  false,
);
console.log('Export, plate, slice, cavity, region, seam, surface and resume checks passed');
