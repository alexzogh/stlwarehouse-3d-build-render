// Reconstruct a native engine file produced on the other OS, then resave it.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Box3, Vector3 } from 'three';
import { parseProjectZip, objectsFromProject, collectProject, projectFiles } from '../src/lib/project.js';
import { zipSync } from 'fflate';

let bytes = new Uint8Array(readFileSync(process.argv[2]));
for (let pass = 0; pass < 2; pass++) {
  const project = parseProjectZip(bytes);
  assert.equal(project.meta.mmPerUnit, 10);
  const objects = objectsFromProject(project);
  assert.equal(objects.length, 1);
  const [root] = objects;
  assert.equal(root.userData.sceneName, 'Épreuve 模型 #1');
  const mesh = root.children[0];
  assert.equal(mesh.position.x, 37);
  assert.equal(mesh.scale.x, -1);
  const size = new Box3().setFromObject(root).getSize(new Vector3()).multiplyScalar(project.meta.mmPerUnit);
  assert.deepEqual(size.toArray(), [1000,400,300]);
  const paint = mesh.geometry.attributes.color;
  assert.equal(paint.count,36);
  for (let i = 0; i < paint.count; i++)
    assert.deepEqual([paint.getX(i),paint.getY(i),paint.getZ(i)],i%6<3?[1,0,0]:[0,1,0]);
  bytes = zipSync(projectFiles(collectProject({getObjects:()=>objects},{mmPerUnit:10})));
}
console.log('Project exchange passed on',process.platform,process.arch);
