// Test threemf-export.js: build a scene, export to 3MF, unzip and verify the
// package structure + XML content (unit, vertices scaled by mmPerUnit, colors).
import * as THREE from 'three';
import { unzipSync, strFromU8 } from 'fflate';
import { build3MF } from '../src/lib/threemf-export.js';

// --- scene: two boxes, one with a per-object colour override ---
const root = new THREE.Group();
const boxA = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
boxA.name = 'BoxA';
boxA.userData.sceneName = 'Box A';
const boxB = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1));
boxB.name = 'BoxB';
boxB.userData.sceneName = 'Box B';
boxB.userData.matColor = 0xff8800;
root.add(boxA, boxB);

const result = build3MF([boxA, boxB], { mmPerUnit: 10, colors: true });
console.log('export:', {
  objectCount: result.objectCount,
  vertexCount: result.vertexCount,
  triangleCount: result.triangleCount,
  bytes: result.bytes.length,
  colors: result.colors,
});

if (result.objectCount !== 2) throw new Error('expected 2 objects');
if (result.triangleCount !== 24) throw new Error(`expected 24 triangles, got ${result.triangleCount}`);
// Each box: 8 verts after merge (BoxGeometry is indexed: 24 verts, 36 indices...
// actually BoxGeometry has 24 unique verts). 2 boxes => 48 verts.
if (result.vertexCount !== 48) throw new Error(`expected 48 verts, got ${result.vertexCount}`);

// --- unzip and inspect ---
const files = unzipSync(result.bytes);
const names = Object.keys(files);
console.log('zip entries:', names);
if (!names.includes('[Content_Types].xml')) throw new Error('missing [Content_Types].xml');
if (!names.includes('_rels/.rels')) throw new Error('missing _rels/.rels');
if (!names.includes('3D/3dmodel.model')) throw new Error('missing 3D/3dmodel.model');

const model = strFromU8(files['3D/3dmodel.model']);
console.log('model xml length:', model.length);

// Unit must be millimeter.
if (!model.includes('unit="millimeter"')) throw new Error('model unit not millimeter');
// Namespace.
if (!model.includes('schemas.microsoft.com/3dmanufacturing/core/2015/02')) throw new Error('wrong namespace');
// Objects present with names.
if (!model.includes('name="Box A"')) throw new Error('object A name missing');
if (!model.includes('name="Box B"')) throw new Error('object B name missing');
// Build items.
const itemCount = (model.match(/<item objectid=/g) || []).length;
if (itemCount !== 2) throw new Error(`expected 2 build items, got ${itemCount}`);
// Vertices scaled: box A is 1 unit => 10mm. Check a vertex near +5mm.
if (!model.includes('x="5"') && !model.includes('x="5.0"')) {
  // Box A spans -0.5..0.5 units => -5..5 mm.
  throw new Error('vertices not scaled to mm (no x=5 found)');
}
// Color: box B has matColor 0xff8800 => displaycolor FF ff 88 00.
if (!model.includes('displaycolor="FFFF8800"')) throw new Error('box B display color missing');
if (!model.includes('pid="1"')) throw new Error('object B pid missing');
// basematerials present.
if (!model.includes('<basematerials')) throw new Error('basematerials missing');

// Content types + rels sanity.
const ct = strFromU8(files['[Content_Types].xml']);
if (!ct.includes('3dmanufacturing-3dmodel+xml')) throw new Error('content types wrong');
const rels = strFromU8(files['_rels/.rels']);
if (!rels.includes('/3D/3dmodel.model')) throw new Error('rels target wrong');

// --- colors disabled ---
const noColor = build3MF([boxA, boxB], { mmPerUnit: 10, colors: false });
const model2 = strFromU8(unzipSync(noColor.bytes)['3D/3dmodel.model']);
if (model2.includes('basematerials')) throw new Error('colors:false should omit basematerials');
if (model2.includes('pid=')) throw new Error('colors:false should omit pid');

// --- empty scene throws ---
let threw = false;
try { build3MF([], { mmPerUnit: 10 }); } catch (e) { threw = true; }
if (!threw) throw new Error('empty scene should throw');

console.log('3MF EXPORT OK');