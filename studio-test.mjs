import assert from 'node:assert/strict';
import * as THREE from 'three';
import { unzipSync, strFromU8 } from 'fflate';
import { captureScene } from './src/lib/scene.js';
import { build3MF } from './src/lib/threemf-export.js';
import { serializeProject, parseProjectZip, objectsFromProject, encodeGeometryBin } from './src/lib/project.js';

const root = new THREE.Group();
const part = new THREE.Mesh(new THREE.BoxGeometry(100, 40, 30), new THREE.MeshStandardMaterial());
part.position.x = 37;
part.geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(72).fill(0.25), 3));
root.add(part);
const viewer = { getObjects: () => [root] };
const saved = parseProjectZip(serializeProject(viewer));
const [loaded] = objectsFromProject(saved);
const child = loaded.children[0];
assert.equal(child.position.x, 37);
assert.equal(child.geometry.attributes.color.getX(1), 0.25);
assert.deepEqual(child.geometry.attributes.uv.array, part.geometry.attributes.uv.array);
const xml = strFromU8(unzipSync(build3MF([loaded]).bytes)['3D/3dmodel.model']);
for (const [axis, size] of [['x',100], ['y',40], ['z',30]]) {
  const coords = Array.from(xml.matchAll(new RegExp(' ' + axis + '="([^"]+)"', 'g')), m => Number(m[1]));
  assert.equal(Math.max(...coords) - Math.min(...coords), size);
}
const snapshot = () => captureScene(viewer).objects[0].meshes[0].geometry;
const original = snapshot();
root.position.x++;
assert.equal(snapshot(), original);
part.geometry.attributes.color.setX(1, 1);
assert.notEqual(snapshot(), original);
assert.equal(original.attributes.color.getX(1), 0.25);
const legacy = objectsFromProject({
  meta: { version: 1, objects: [{ name:'Part', position:[0,0,0], quaternion:[0,0,0,1], scale:[1,1,1], meshes:[{bin:'old'}] }] },
  bins: new Map([['old', encodeGeometryBin(part.geometry)]]),
});
assert.equal(legacy[0].children.length, 1);
console.log('Studio project, physical dimensions, legacy import and history passed');
