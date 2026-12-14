// 3MF export (feature: write the 3D Manufacturing Format): serialises the
// scene to a spec-compliant .3mf package (ZIP + XML) using fflate.
//
// 3MF container layout (OPC package):
//   [Content_Types].xml   — MIME types for the package parts
//   _rels/.rels           — relationship pointing at the model part
//   3D/3dmodel.model      — the mesh data (vertices/triangles per object)
//
// Conventions:
//   - Scenes default to millimeters. The package declares unit="millimeter" and every
//     vertex is scaled by `mmPerUnit` (shared with the print-bed / report
//     panels) so exported parts come out at real-world size.
//   - Each top-level scene object becomes one <object>; its child meshes are
//     merged with their world transforms baked in.
//   - Per-object colour (userData.matColor or the material colour) is written
//     as a <basematerials> entry referenced by the object (pid/pindex).
//
// This is the write-side counterpart of the threemf.js loader.
import { printableMetadata } from './compatibility.js';
import * as THREE from 'three';
import { zipSync, unzipSync, strFromU8, strToU8 } from 'fflate';
import { desktopEngine, runEngine } from './engine.js';
import { parseThreeMF } from './threemf.js';
import { eachMesh } from './build/meshops.js';

const NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

// Escape a string for XML text/attribute content.
function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Collect (positions, indices) for one mesh with its world transform baked in,
// scaled by `scale`. Returns { positions: number[], indices: number[] } where
// positions is a flat [x,y,z,...] list (already scaled) and indices reference
// it. Non-indexed geometry is expanded to consecutive triples.
function meshArrays(mesh, scale) {
  const g = mesh.geometry;
  const pos = g.getAttribute('position');
  if (!pos) return { positions: [], indices: [] };
  const index = g.getIndex();
  const m = new THREE.Matrix4().copy(mesh.matrixWorld);
  const v = new THREE.Vector3();
  const positions = new Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(m).multiplyScalar(scale);
    positions[i * 3] = v.x;
    positions[i * 3 + 1] = v.y;
    positions[i * 3 + 2] = v.z;
  }
  let indices;
  if (index) {
    indices = new Array(index.count);
    for (let i = 0; i < index.count; i++) indices[i] = index.getX(i);
  } else {
    indices = new Array(pos.count);
    for (let i = 0; i < pos.count; i++) indices[i] = i;
  }
  if (m.determinant() < 0) {
    for (let i=0; i<indices.length; i+=3) [indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];
  }
  return { positions, indices, paint: g.getAttribute('color') };
}

// Merge several meshArrays into one (offsetting indices).
function mergeArrays(parts) {
  const positions = [];
  const indices = [];
  for (const p of parts) {
    const unique = new Map();
    const ids = [];
    for (let i=0;i<p.positions.length/3;i++) {
      const x=p.positions[3*i], y=p.positions[3*i+1], z=p.positions[3*i+2];
      const key = [fmt(x),fmt(y),fmt(z)].join(',');
      if (!unique.has(key)) {
        unique.set(key,positions.length/3);
        positions.push(x,y,z);
      }
      ids.push(unique.get(key));
    }
    for (const i of p.indices) indices.push(ids[i]);
  }
  return { positions, indices };
}

// Resolve an object's display colour as 0xRRGGBB (or null).
function objectColor(object) {
  const override = object.userData?.matColor;
  if (override != null && override !== '') {
    if (typeof override === 'number') return override;
    return parseInt(String(override).replace(/^#/, ''), 16);
  }
  let found = null;
  eachMesh(object, (mesh) => {
    if (found) return;
    const mat = mesh.material;
    const m = Array.isArray(mat) ? mat[0] : mat;
    if (m && m.color) found = m.color.getHex();
  });
  return found;
}

// Rounding here can weld unrelated vertices across a narrow seam.
function fmt(n) {
  if (!Number.isFinite(n)) throw Error('Invalid 3MF coordinate');
  return String(n);
}

// Build the 3dmodel.model XML for a list of objects.
// Returns { xml, objectCount, vertexCount, triangleCount, colors }.
function buildModelXml(objects, mmPerUnit, withColors, metadata) {
  const scale = mmPerUnit;
  const resources = [];
  const buildItems = [];
  let objectId = 2;
  const palette = new Map();
  let vertexCount = 0;
  let triangleCount = 0;
  const colors = [];

  const matLines = []; // basematerials entries
  const objectLines = [];

  function materialIndex(color) {
    if (!palette.has(color)) {
      const index = palette.size;
      palette.set(color, index);
      const rgb = '#' + color.toString(16).padStart(6, '0').toUpperCase();
      matLines.push(`<base name="mat${index}" displaycolor="${rgb}"/>`);
    }
    return palette.get(color);
  }

  for (const obj of objects) {
    obj.updateWorldMatrix(true, true);
    const parts = [];
    eachMesh(obj, (mesh) => {
      const a = meshArrays(mesh, scale);
      if (a.positions.length) parts.push(a);
    });
    if (!parts.length) continue;
    const { positions, indices } = mergeArrays(parts);
    if (!indices.length) continue;

    const color = withColors ? objectColor(obj) : null;
    let pidAttr = '';
    if (color != null) {
      pidAttr = ` pid="1" pindex="${materialIndex(color)}"`;
      colors.push({ objectId, color: '#' + color.toString(16).padStart(6, '0') });

    }

    const vLines = [];
    for (let i = 0; i < positions.length; i += 3) {
      vLines.push(`<vertex x="${fmt(positions[i])}" y="${fmt(positions[i + 1])}" z="${fmt(positions[i + 2])}"/>`);
    }
    const tLines = [];
    const sample = new THREE.Color();
    const vertex = new THREE.Color();
    let i = 0;
    for (const part of parts) {
      for (let j = 0; j < part.indices.length; j += 3, i += 3) {
        let paint = '';
        if (withColors && part.paint) {
          sample.setRGB(0,0,0);
          for (let k = 0; k < 3; k++) {
            sample.add(vertex.fromBufferAttribute(part.paint, part.indices[j+k]));
          }
          const index = materialIndex(sample.multiplyScalar(1/3).getHex());
          paint = ` pid="1" p1="${index}"`;
        }
        tLines.push(`<triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"${paint}/>`);
      }
    }
    vertexCount += positions.length / 3;
    triangleCount += indices.length / 3;

    objectLines.push(
      `<object id="${objectId}" type="model"${pidAttr} name="${esc(obj.userData?.sceneName || obj.name || `Object ${objectId}`)}">` +
      `<mesh><vertices>${vLines.join('')}</vertices><triangles>${tLines.join('')}</triangles></mesh>` +
      `</object>`
    );
    buildItems.push(`<item objectid="${objectId}"/>`);
    objectId++;
  }

  const hasMaterials = matLines.length > 0;
  let resourcesXml = '';
  if (hasMaterials) {
    resourcesXml += `<basematerials id="1">${matLines.join('')}</basematerials>`;
  }
  resourcesXml += objectLines.join('');

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<model unit="millimeter" xml:lang="en-US" xmlns="${NS}">` +
    Object.entries(printableMetadata(metadata)).map(([key, value]) =>
      '<metadata name="' + key + '">' + esc(value) + '</metadata>').join('') +
    `<resources>${resourcesXml}</resources>` +
    `<build>${buildItems.join('')}</build>` +
    `</model>`;

  return { xml, objectCount: buildItems.length, vertexCount, triangleCount, colors };
}

const CONTENT_TYPES =
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<Types xmlns="${CT_NS}">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>` +
  `</Types>`;

const RELS =
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<Relationships xmlns="${REL_NS}">` +
  `<Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>` +
  `</Relationships>`;

// Build a complete .3mf package (Uint8Array, ZIP) from a list of objects.
// options: { mmPerUnit = 1, colors = true }.
export function build3MF(objects, options = {}) {
  const mmPerUnit = options.mmPerUnit ?? 1;
  const withColors = options.colors !== false;
  const { xml, objectCount, vertexCount, triangleCount, colors } = buildModelXml(objects, mmPerUnit, withColors, options.metadata);
  if (!objectCount) throw new Error('No exportable meshes in the scene');

  const zipped = zipSync({
    '[Content_Types].xml': strToU8(CONTENT_TYPES),
    '_rels/.rels': strToU8(RELS),
    '3D/3dmodel.model': strToU8(xml),
  }, { level: 6 });

  const model = unzipSync(zipped)['3D/3dmodel.model'];
  if (!model || strFromU8(model) !== xml) throw Error('3MF package verification failed');
  return {
    bytes: zipped,
    objectCount,
    vertexCount,
    triangleCount,
    colors,
  };
}
export function packageOptions(objects, options = {}) {
  return {
    files: { '[Content_Types].xml': strToU8(CONTENT_TYPES), '_rels/.rels': strToU8(RELS) },
    objects,
    objectColor: options.colors === false ? undefined : objectColor,
    params: { metadata: printableMetadata(options.metadata) },
    scale: options.mmPerUnit ?? 1,
  };
}

export async function export3MF(objects, options = {}) {
  if (!desktopEngine()) {
    const result=build3MF(objects,options);
    if(typeof DOMParser!=='undefined'){
      const reopened=parseThreeMF(result.bytes).object;
      let part=0;
      for(const obj of objects){
        let cursor=0;
        const g=reopened.children[part]?.geometry;
        eachMesh(obj,mesh=>{
          const {positions,indices}=meshArrays(mesh,options.mmPerUnit??1);
          for(const id of indices){
            const index=g?.index?g.index.getX(cursor):cursor;
            for(let k=0;k<3;k++){
              if(!g || g.attributes.position.getComponent(index,k)!==Math.fround(positions[id*3+k]))
                throw Error('3MF geometry changed during export');
            }
            cursor++;
          }
        });
        if(!cursor)continue;
        if((g.index||g.attributes.position).count!==cursor)throw Error('3MF triangle count changed');
        part++;
      }
      if(part!==reopened.children.length)throw Error('3MF part count changed');
    }
    return result;
  }
  return runEngine('3mf',packageOptions(objects,options));
}
