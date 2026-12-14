import assert from 'node:assert/strict';
import * as T from 'three';
import { margin, pack } from '../src/lib/plates.js';
import { parseMoves } from '../src/lib/slices.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { exportSTL, verifySTL, geometryToBinarySTL } from '../src/lib/texture/exporter.js';
const rawBox = new STLLoader().parse(geometryToBinarySTL(new T.BoxGeometry(20, 30, 40)).buffer);
rawBox.computeBoundingBox();
assert.deepEqual(rawBox.boundingBox.getSize(new T.Vector3()).toArray(), [20, 30, 40]);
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
import { analyze } from '../src/lib/face-graph.js';
import { flat, transfer } from '../src/lib/regions.js';
import { seamReport } from '../src/lib/seams.js';
import { intact } from '../src/lib/batch.js';
const shell = mergeGeometries([new T.BoxGeometry(10, 10, 10), new T.BoxGeometry(6, 6, 6)]);
const trapped = cavities(shell, 40).voids;
assert.equal(trapped.length, 1);
assert.equal(trapped[0].volume, 216);
assert.equal(cavities(cube.geometry, 24).voids.length, 0);
const g = flat(cube);
const xyz = g.attributes.position.array;
assert.equal(analyze(xyz, 'Open').ids.length, 0);
assert.equal(analyze(xyz, 'Region', 45, 0).ids.length, 2);
assert.equal(analyze(xyz, 'Region', 180, 0).ids.length, 12);
assert.equal(analyze(xyz.slice(9), 'Open').ids.length, 3);
assert.equal(
  analyze(new T.SphereGeometry(45, 360, 300).toNonIndexed().attributes.position.array, 'Open').ids.length,
  0,
);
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
for (const solid of [socket, pin]) {
  const verts = solid.toNonIndexed().attributes.position.array;
  assert.equal(analyze(verts, 'Open').ids.length, 0);
  assert.equal(analyze(verts, 'Nonmanifold').ids.length, 0);
}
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


import { firstContact } from '../src/lib/sweep.js';
import { accuracy } from '../src/lib/slices.js';
import { footprint } from '../src/lib/footprint.js';
const moving = new T.BoxGeometry(0.4, 0.4, 0.4).translate(100, 0, 0);
const fixed = moving.clone().rotateY(Math.PI / 36);
const contact = await firstContact(moving, fixed, new T.Vector3(), new T.Vector3(0, 1, 0), 10, 0.01);
assert.ok(contact.from > 4 && contact.to < 6, JSON.stringify(contact));
const safe = await firstContact(
  moving,
  fixed.translate(0, 5, 0),
  new T.Vector3(),
  new T.Vector3(0, 1, 0),
  -70,
  0.01,
);
assert.equal(safe.state, 'clear');
const narrow = { ...bed, bedD: 60 };
const turned = pack([{ w: 40, d: 90, shape: [{ x: 0, z: 0, w: 40, d: 90 }], id: 'r' }], narrow, 0);
assert.equal(turned[0].turns, 1);
const L = new T.Mesh(
  mergeGeometries([
    new T.BoxGeometry(20, 2, 80).translate(10, 1, 40),
    new T.BoxGeometry(80, 2, 20).translate(40, 1, 10),
  ]),
);
const shape = footprint(L, new T.Box3().setFromObject(L), 1);
assert.ok(shape.length >= 2);
const pieces = pack(
  [
    { id: 'a', w: 80, d: 80, shape },
    { id: 'b', w: 50, d: 50 },
  ],
  bed,
  1,
);
assert.equal(pieces[1].plate, 1);
assert.equal(accuracy([]), null);
assert.deepEqual(
  accuracy([
    { cost: 12, actual: 10 },
    { cost: 8, actual: 10 },
  ]),
  { count: 2, mae: 2, bias: 0, mape: 20 },
);

import { descendants } from '../src/lib/dependencies.js';
import { calibration } from '../src/lib/slices.js';
import { modifiers } from '../src/lib/modifiers.js';
const dep = (sourceId,basedOn)=>({userData:{sourceId,basedOn,recipe:[]}});
const [root,a,b]=[dep('root'),dep('a','root'),dep('b','a')];
assert.deepEqual(descendants(root,[b,a,root]),[a,b]);
root.userData.basedOn='b';
assert.throws(()=>descendants(root,[b,a,root]),/Cycle/);
const sized = modifiers['Lock X (mm)'](new T.BoxGeometry().translate(3,0,0),24,2);
assert.equal(sized.boundingBox.min.x,-3);
assert.equal(sized.boundingBox.max.x,9);
assert.equal(parseMoves('G1 X10 F600\n; estimated printing time (normal mode) = 45m 25s\n; estimated printing time (silent mode) = 1h',bed).seconds,2725);
assert.equal(parseMoves('G1 X10 F600\n; model printing time: 30s; total estimated time: 1m 1s',bed).seconds,61);
assert.equal(calibration([1,2,100].map(elapsed=>({elapsed,seconds:1,source:'slicer'})),'slicer').factor,2);

import { partition, estimateMemory } from '../src/lib/batch.js';
const files = Array.from({length:100},(_,i)=>({name:i+'.stl',size:80}));
assert.deepEqual([1,2,3].flatMap(i=>partition(files,i,3)).map(f=>f.name).sort(),files.map(f=>f.name).sort());
assert.throws(()=>partition(files,0,2));
assert.ok(estimateMemory(files[0],cube,100,true).gpu>4000);

import {backup, unpack, reconcile} from '../src/lib/library-backup.js';
const record={id:'original',path:'private',folder:'private',name:'test',tags:'one',info:'test',size:3,image:'data:image/png;base64,AA==',hash:'a'.repeat(64)};
const savedLibrary=unpack(await backup([record],null,[]));
assert.equal(savedLibrary.entries[0].card.path,undefined);
assert.notEqual(savedLibrary.entries[0].card.id,record.id);
const replacement={size:3,path:'moved'};
assert.equal((await reconcile([record],[replacement],async()=>record.hash))[0].path,'moved');
assert.equal((await reconcile([record],[replacement,replacement],async()=>record.hash)).length,0);

console.log('Roadmap checks passed');
