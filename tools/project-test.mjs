// Test project.js: serialize a scene to .swh, parse it back, rebuild objects,
// verify geometry round-trips exactly (positions + indices + transforms).
import * as THREE from 'three';
import {
  encodeGeometryBin, decodeGeometryBin, collectProject, buildProjectZip,
  parseProjectZip, serializeProject, objectsFromProject, PROJECT_FORMAT,
} from '../src/lib/project.js';

// --- geometry bin round-trip ---
{
  const box = new THREE.BoxGeometry(1, 2, 3); // indexed
  const bin = encodeGeometryBin(box);
  const back = decodeGeometryBin(bin);
  const p0 = box.getAttribute('position');
  const p1 = back.getAttribute('position');
  if (p0.count !== p1.count) throw new Error('vert count mismatch');
  for (let i = 0; i < p0.array.length; i++) {
    if (Math.abs(p0.array[i] - p1.array[i]) > 1e-6) throw new Error(`pos mismatch at ${i}`);
  }
  const i0 = box.getIndex(), i1 = back.getIndex();
  if (i0.count !== i1.count) throw new Error('index count mismatch');
  for (let i = 0; i < i0.count; i++) {
    if (i0.getX(i) !== i1.getX(i)) throw new Error(`index mismatch at ${i}`);
  }
  console.log('geometry bin round-trip ok:', p0.count, 'verts,', i0.count, 'indices');
}

// --- non-indexed geometry round-trip ---
{
  const soup = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const bin = encodeGeometryBin(soup);
  const back = decodeGeometryBin(bin);
  if (!back.getIndex()) throw new Error('non-indexed should become indexed');
  if (back.getIndex().count !== soup.getAttribute('position').count) {
    throw new Error('identity index wrong length');
  }
  console.log('non-indexed round-trip ok:', back.getIndex().count, 'indices');
}

// --- fake viewer with two objects ---
function makeViewer() {
  const root = new THREE.Group();
  const a = new THREE.Group();
  a.name = 'ObjA';
  a.userData.sceneName = 'ObjA';
  a.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)));
  const b = new THREE.Group();
  b.name = 'ObjB';
  b.userData.sceneName = 'ObjB';
  b.userData.matColor = 0x00ff88;
  b.userData.locked = true;
  b.position.set(3, 1, -2);
  b.rotation.y = Math.PI / 4;
  b.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6)));
  root.add(a, b);
  return {
    getObjects: () => [...root.children],
    _root: root,
  };
}

const viewer = makeViewer();
const collected = collectProject(viewer, { mmPerUnit: 12, bed: { presetId: 'ender3', w: 220, d: 220 } });
console.log('collected objects:', collected.meta.objects.length, 'bins:', collected.bins.size);
if (collected.meta.objects.length !== 2) throw new Error('expected 2 objects');
if (collected.bins.size !== 6) throw new Error('expected 2 geometry bins plus normals and UVs');
if (collected.meta.mmPerUnit !== 12) throw new Error('mmPerUnit not stored');
if (collected.meta.format !== PROJECT_FORMAT) throw new Error('wrong format');

// ObjB metadata preserved.
const objB = collected.meta.objects.find((o) => o.name === 'ObjB');
if (objB.tree.object.userData.matColor !== 0x00ff88) throw new Error('matColor not stored');
if (!objB.tree.object.userData.locked) throw new Error('locked not stored');
if (Math.abs(objB.tree.object.matrix[12] - 3) > 1e-6) throw new Error('position not stored');

// --- zip round-trip ---
const zip = buildProjectZip(collected);
const parsed = parseProjectZip(zip);
if (parsed.meta.objects.length !== 2) throw new Error('zip lost objects');
if (parsed.bins.size !== 6) throw new Error('zip lost bins');

// --- rebuild objects and verify geometry + transforms ---
const groups = objectsFromProject(parsed);
if (groups.length !== 2) throw new Error('rebuild lost objects');
const gA = groups.find((g) => g.userData.sceneName === 'ObjA');
const gB = groups.find((g) => g.userData.sceneName === 'ObjB');
if (!gA || !gB) throw new Error('rebuilt names wrong');
if (gB.userData.matColor !== 0x00ff88) throw new Error('rebuilt matColor wrong');
if (!gB.userData.locked) throw new Error('rebuilt locked wrong');
if (Math.abs(gB.position.x - 3) > 1e-6) throw new Error('rebuilt position wrong');

// Geometry matches the source.
const srcBox = viewer._root.children[0].children[0].geometry;
const rebuiltBox = gA.children[0].geometry;
if (srcBox.getAttribute('position').count !== rebuiltBox.getAttribute('position').count) {
  throw new Error('rebuilt box vert count wrong');
}
console.log('rebuild ok: ObjA', rebuiltBox.getAttribute('position').count, 'verts');

// --- serializeProject end-to-end + parse ---
const zip2 = serializeProject(viewer, { mmPerUnit: 10 });
const parsed2 = parseProjectZip(zip2);
if (parsed2.meta.objects.length !== 2) throw new Error('serializeProject lost objects');
console.log('serializeProject ok,', zip2.length, 'bytes');

// --- malformed package throws ---
let threw = false;
try { parseProjectZip(new Uint8Array([1, 2, 3, 4])); } catch (e) { threw = true; }
if (!threw) throw new Error('malformed zip should throw');

console.log('PROJECT OK');