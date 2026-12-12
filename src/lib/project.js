// Project files (feature: .swh save/load + autosave): serialise the whole
// scene — every top-level object's transform, visibility, per-object material
// colour and mesh geometry — into a single ZIP package, and rebuild it.
//
// .swh container layout (ZIP via fflate):
//   project.json          — metadata + per-object records + geometry bin refs
//   geo/<n>.bin           — one binary blob per mesh (positions + indices)
//
// Geometry bin layout (little-endian):
//   [u32 vertexCount][u32 indexCount]
//   [Float32 positions vertexCount*3]
//   [Uint32  indices   indexCount]
//
// This module is pure (no Tauri, no DOM) so it is unit-testable in Node; the
// Tauri/autosave plumbing lives in main.js + the Rust commands.
import * as THREE from 'three';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';

export const PROJECT_FORMAT = 'swh-project';
export const PROJECT_VERSION = 1;

// ---------------------------------------------------------------------------
// Geometry bin encode / decode
// ---------------------------------------------------------------------------

// Encode one geometry into a bin (positions Float32 + indices Uint32).
// Non-indexed geometry is expanded to an identity index buffer so every mesh
// round-trips as indexed. Returns a Uint8Array.
export function encodeGeometryBin(geometry) {
  const pos = geometry.getAttribute('position');
  if (!pos) throw new Error('geometry has no position attribute');
  const index = geometry.getIndex();
  const vertexCount = pos.count;
  const indexCount = index ? index.count : vertexCount;

  const positions = new Float32Array(vertexCount * 3);
  // Copy the position array (may be a subarray of a larger buffer).
  for (let i = 0; i < pos.array.length && i < positions.length; i++) {
    positions[i] = pos.array[i];
  }
  const indices = new Uint32Array(indexCount);
  if (index) {
    for (let i = 0; i < index.count; i++) indices[i] = index.getX(i);
  } else {
    for (let i = 0; i < vertexCount; i++) indices[i] = i;
  }

  const bytes = new Uint8Array(8 + positions.byteLength + indices.byteLength);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, vertexCount, true);
  view.setUint32(4, indexCount, true);
  bytes.set(new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength), 8);
  bytes.set(new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength), 8 + positions.byteLength);
  return bytes;
}

// Decode a geometry bin back into a THREE.BufferGeometry.
// The payload bytes are copied into freshly-allocated (guaranteed-aligned)
// ArrayBuffers before being viewed as Float32/Uint32, because the source may
// be a subarray of a larger buffer at a non-4-byte-aligned offset (fflate).
export function decodeGeometryBin(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vertexCount = view.getUint32(0, true);
  const indexCount = view.getUint32(4, true);
  const posBytes = vertexCount * 12;
  const idxBytes = indexCount * 4;

  const posBuf = new ArrayBuffer(posBytes);
  new Uint8Array(posBuf).set(bytes.subarray(8, 8 + posBytes));
  const idxBuf = new ArrayBuffer(idxBytes);
  new Uint8Array(idxBuf).set(bytes.subarray(8 + posBytes, 8 + posBytes + idxBytes));

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(posBuf), 3));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idxBuf), 1));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

// ---------------------------------------------------------------------------
// Collect / build / parse
// ---------------------------------------------------------------------------

// Collect the scene into { meta, bins }. `bins` is a Map<binName, Uint8Array>.
// options: { mmPerUnit, bed } are written into the metadata.
export function collectProject(viewer, options = {}) {
  const objects = [];
  const bins = new Map();
  let binIndex = 0;

  for (const obj of viewer.getObjects()) {
    const meshes = [];
    let meshIndex = 0;
    obj.traverse((child) => {
      if (!child.isMesh) return;
      const g = child.geometry;
      if (!g || !g.getAttribute('position')) return;
      const binName = `geo/${binIndex}.bin`;
      bins.set(binName, encodeGeometryBin(g));
      meshes.push({
        bin: binName,
        vertexCount: g.getAttribute('position').count,
        indexCount: g.getIndex() ? g.getIndex().count : g.getAttribute('position').count,
      });
      binIndex++;
      meshIndex++;
    });
    if (!meshes.length) continue; // skip empty groups

    objects.push({
      name: obj.userData?.sceneName || obj.name || `Object ${objects.length + 1}`,
      position: obj.position.toArray(),
      quaternion: obj.quaternion.toArray(),
      scale: obj.scale.toArray(),
      visible: obj.visible !== false,
      locked: !!obj.userData?.locked,
      hidden: !!obj.userData?.hidden,
      matColor: obj.userData?.matColor ?? null,
      meshes,
    });
  }

  const meta = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    savedAt: new Date().toISOString(),
    mmPerUnit: options.mmPerUnit ?? 10,
    bed: options.bed ?? null,
    objects,
  };
  return { meta, bins };
}

// Build a .swh ZIP (Uint8Array) from collected project data.
export function buildProjectZip({ meta, bins }) {
  const files = {
    'project.json': strToU8(JSON.stringify(meta, null, 2)),
  };
  for (const [name, bytes] of bins) files[name] = bytes;
  return zipSync(files, { level: 6 });
}

// Parse a .swh ZIP back into { meta, bins }. Throws on a malformed package.
export function parseProjectZip(bytes) {
  const files = unzipSync(bytes);
  const json = files['project.json'];
  if (!json) throw new Error('Not a valid .swh project (missing project.json)');
  const meta = JSON.parse(strFromU8(json));
  if (meta.format !== PROJECT_FORMAT) {
    throw new Error(`Unsupported project format: ${meta.format}`);
  }
  const bins = new Map();
  for (const [name, data] of Object.entries(files)) {
    if (name.startsWith('geo/')) bins.set(name, data);
  }
  return { meta, bins };
}

// Serialise the viewer straight to a .swh ZIP.
export function serializeProject(viewer, options = {}) {
  return buildProjectZip(collectProject(viewer, options));
}

// Rebuild THREE.Group objects from parsed project data. Materials are NOT
// restored (the app's material provider re-applies them on add); only the
// per-object colour override in userData is carried across.
export function objectsFromProject({ meta, bins }) {
  const groups = [];
  for (const rec of meta.objects) {
    const group = new THREE.Group();
    group.name = rec.name;
    group.userData.sceneName = rec.name;
    group.position.fromArray(rec.position);
    group.quaternion.fromArray(rec.quaternion);
    group.scale.fromArray(rec.scale);
    group.visible = rec.visible !== false;
    if (rec.locked) group.userData.locked = true;
    if (rec.hidden) group.userData.hidden = true;
    if (rec.matColor != null) group.userData.matColor = rec.matColor;

    for (const m of rec.meshes) {
      const bin = bins.get(m.bin);
      if (!bin) throw new Error(`Missing geometry bin ${m.bin} for "${rec.name}"`);
      const geo = decodeGeometryBin(bin);
      const mesh = new THREE.Mesh(geo);
      mesh.name = `${rec.name}_mesh`;
      group.add(mesh);
    }
    groups.push(group);
  }
  return groups;
}

// Load a .swh ZIP into the viewer (replacing the current scene). Returns the
// number of objects loaded. options: { fit = true } to frame the camera.
export function loadProjectIntoViewer(viewer, bytes, options = {}) {
  const parsed = parseProjectZip(bytes);
  const groups = objectsFromProject(parsed);

  // Clear the existing scene.
  for (const obj of [...viewer.getObjects()]) viewer.removeObject(obj);

  for (const g of groups) {
    // normalize:false preserves the saved transforms; select:false keeps the
    // first load from stealing selection.
    viewer.addObject(g, g.userData.sceneName, { normalize: false, select: false });
  }
  viewer.modelBBox.setFromObject(viewer.model);
  viewer.applyMaterial();
  if (options.fit !== false) viewer.fitCamera();
  return groups.length;
}