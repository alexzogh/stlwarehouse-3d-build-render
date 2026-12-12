import { desktopEngine, runEngine, extractArchive } from './engine.js';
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
import { zip, zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';

export const PROJECT_FORMAT = 'swh-project';
export const PROJECT_VERSION = 2;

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

  const bytes = new Uint8Array(8 + 12 * vertexCount + 4 * indexCount);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, vertexCount, true);
  view.setUint32(4, indexCount, true);
  const positions = new Float32Array(bytes.buffer, 8, vertexCount * 3);
  if (!pos.isInterleavedBufferAttribute && !pos.normalized && pos.itemSize === 3) {
    positions.set(pos.array);
  } else for (let i = 0; i < vertexCount; i++) {
    positions[3*i] = pos.getX(i);
    positions[3*i+1] = pos.getY(i);
    positions[3*i+2] = pos.getZ(i);
  }
  const indices = new Uint32Array(bytes.buffer, 8 + positions.byteLength, indexCount);
  if (index) indices.set(index.array);
  else for (let i = 0; i < indexCount; i++) indices[i] = i;
  return bytes;
}

// Decode a geometry bin back into a THREE.BufferGeometry.
// The payload bytes are copied into freshly-allocated (guaranteed-aligned)
// ArrayBuffers before being viewed as Float32/Uint32, because the source may
// be a subarray of a larger buffer at a non-4-byte-aligned offset (fflate).
export function decodeGeometryBin(bytes) {
  if (!bytes || bytes.length < 8) throw Error("Missing or truncated mesh");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vertexCount = view.getUint32(0, true);
  const indexCount = view.getUint32(4, true);
  const posBytes = vertexCount * 12;
  const idxBytes = indexCount * 4;

  if (8 + posBytes + idxBytes !== bytes.byteLength || !vertexCount || indexCount % 3) {
    throw Error('Invalid mesh size in project');
  }
  const posBuf = new ArrayBuffer(posBytes);
  new Uint8Array(posBuf).set(bytes.subarray(8, 8 + posBytes));
  const idxBuf = new ArrayBuffer(idxBytes);
  new Uint8Array(idxBuf).set(bytes.subarray(8 + posBytes, 8 + posBytes + idxBytes));

  const indices = new Uint32Array(idxBuf);
  if (indices.some(index => index >= vertexCount)) throw Error('Invalid vertex reference');
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array(posBuf);
  if (positions.some(v => !Number.isFinite(v))) throw Error('Invalid vertex coordinate');
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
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

  // Let Three serialize the material/texture graph, keeping large vertex buffers
  // outside JSON. Use lightweight nodes so live geometry and helpers stay untouched.
  function encodeNode(source, meshes) {
    const node = source.isMesh
      ? new THREE.Mesh(new THREE.BufferGeometry(), source.userData.origMaterial || source.material)
      : new THREE.Group();
    // PMREM render targets belong to the renderer. Restore lighting via settings.
    if (source.isMesh) {
      const portable = material => {
        if (!material.envMap) return material;
        const copy = material.clone();
        copy.envMap = null;
        return copy;
      };
      node.material = Array.isArray(node.material) ? node.material.map(portable) : portable(node.material);
    }
    node.name = source.name;
    node.position.copy(source.position);
    node.quaternion.copy(source.quaternion);
    node.scale.copy(source.scale);
    node.updateMatrix();
    node.visible = source.visible;
    const { origMaterial, ...data } = source.userData;
    node.userData = { ...data };
    if (source.isMesh) {
      const g = source.geometry;
      const bin = `geo/${binIndex++}.bin`;
      bins.set(bin, encodeGeometryBin(g));
      const attributes = {};
      for (const [name, attr] of Object.entries(g.attributes)) {
        if (name === 'position') continue;
        const array = attr.isInterleavedBufferAttribute ? attr.clone().array : attr.array;
        const path = `${bin}.${Object.keys(attributes).length}`;
        bins.set(path, new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
        attributes[name] = { path, type: array.constructor.name, size: attr.itemSize, normalized: attr.normalized };
      }
      node.userData.geometryRecord = meshes.length;
      meshes.push({ bin, attributes, groups: g.groups, indexed: !!g.index });
    }
    for (const child of source.children) {
      if (!child.userData.isEdgeOverlay && !child.isHelper) node.add(encodeNode(child, meshes));
    }
    return node;
  }

  for (const obj of viewer.getObjects()) {
    const meshes = [];
    const tree = encodeNode(obj, meshes).toJSON();
    objects.push({ name: obj.userData.sceneName || obj.name, tree, meshes });
  }

  const meta = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    savedAt: new Date().toISOString(),
    mmPerUnit: options.mmPerUnit ?? 1,
    settings: options.settings,
    thumbnail: options.thumbnail,
    camera: viewer.camera && viewer.controls ? {
      position: viewer.camera.position.toArray(), target: viewer.controls.target.toArray(),
      zoom: viewer.camera.zoom, orthographic: !!viewer.camera.isOrthographicCamera,
    } : null,
    bed: options.bed ?? null,
    objects,
  };
  return { meta, bins };
}

// Build a .swh ZIP (Uint8Array) from collected project data.
export function projectFiles({ meta, bins }) {
  const files = {
    'project.json': strToU8(JSON.stringify(meta, null, 2)),
  };
  for (const [name, bytes] of bins) files[name] = bytes;
  return files;
}

export function buildProjectZip(project) {
  return zipSync(projectFiles(project), { level: 6 });
}

export function compressProject(viewer, options) {
  const files = projectFiles(collectProject(viewer, options));
  if (desktopEngine()) return runEngine('save-project',{files}).then(result=>result.bytes);
  return new Promise((resolve, reject) => {
    zip(files, { level: 4 }, (error, result) => error ? reject(error) : resolve(result));
  });
}

// Parse a .swh ZIP back into { meta, bins }. Throws on a malformed package.
export function parseProjectZip(bytes) {
  const names = new Set();
  let expanded = 0;
  const files = unzipSync(bytes, { filter(entry) {
    if (entry.name !== 'project.json' && !entry.name.startsWith('geo/')) return false;
    if (names.has(entry.name)) throw Error('Duplicate project entry');
    names.add(entry.name);
    expanded += entry.originalSize;
    if (expanded > 2 ** 31) throw Error('Expanded project exceeds 2 GiB');
    return true;
  } });
  return parseProjectFiles(files);
}

export async function readProject(bytes) {
  if (!desktopEngine()) return parseProjectZip(bytes);
  return parseProjectFiles(await extractArchive('project',bytes));
}

function parseProjectFiles(files) {
  const json = files['project.json'];
  if (!json) throw new Error('Not a valid .swh project (missing project.json)');
  const meta = JSON.parse(strFromU8(json));
  if (![1, PROJECT_VERSION].includes(meta.version)) throw new Error('Unsupported project version');
  if (meta.format !== PROJECT_FORMAT) {
    throw new Error(`Unsupported project format: ${meta.format}`);
  }
  if (!Array.isArray(meta.objects) || !meta.objects.length) throw Error('Empty project');
  if (meta.mmPerUnit != null && (!Number.isFinite(meta.mmPerUnit) || meta.mmPerUnit <= 0)) {
    throw Error('Invalid project scale');
  }
  if (meta.camera) {
    const { position, target, zoom } = meta.camera;
    const vector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
    if (!vector(position) || !vector(target) || !Number.isFinite(zoom) || zoom <= 0) {
      throw Error('Invalid camera settings');
    }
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
    if (meta.version === 2) {
      const group = new THREE.ObjectLoader().parse(rec.tree);
      const types = { Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array,
        Int8Array, Int16Array, Int32Array, Uint8ClampedArray };
      group.traverse(node => {
        if (!node.isMesh) return;
        const item = rec.meshes[node.userData.geometryRecord];
        delete node.userData.geometryRecord;
        const geo = decodeGeometryBin(bins.get(item.bin));
        if (!item.indexed) geo.setIndex(null);
        for (const [name, attr] of Object.entries(item.attributes)) {
          const bytes = bins.get(attr.path);
          if (!bytes || !Number.isInteger(attr.size) || attr.size < 1 || !Object.hasOwn(types, attr.type)) throw new Error('Invalid attribute ' + name);
          const array = new types[attr.type](bytes.slice().buffer);
          if (array.length !== geo.attributes.position.count * attr.size) throw new Error('Invalid attribute length');
          geo.setAttribute(name, new THREE.BufferAttribute(array, attr.size, attr.normalized));
        }
        if (!Array.isArray(item.groups)) throw Error('Invalid material groups');
        geo.groups = item.groups;
        node.geometry = geo;
        node.userData.origMaterial = node.material;
      });
      group.userData.sceneName = rec.name;
      groups.push(group);
      continue;
    }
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
  const parsed = options.parsed ?? parseProjectZip(bytes);
  const groups = objectsFromProject(parsed);

  // Validate all objects before replacing the document.
  let meshes = 0;
  for (const group of groups) {
    group.traverse(node => {
      node.updateMatrix();
      if (!node.matrix.elements.every(Number.isFinite)) throw Error('Invalid object transform');
      if (node.isMesh) meshes++;
    });
  }
  if (!meshes) throw Error('Project contains no meshes');

  // Clear the existing scene.
  for (const obj of [...viewer.getObjects()]) viewer.removeObject(obj);

  for (const g of groups) {
    // normalize:false preserves the saved transforms; select:false keeps the
    // first load from stealing selection.
    viewer.addObject(g, g.userData.sceneName, { normalize: false, select: false });
  }
  viewer.modelBBox.setFromObject(viewer.model);
  viewer.applyMaterial();
  options.restore?.(parsed.meta);
  if (options.fit !== false) {
    const view = parsed.meta.camera;
    viewer.fitCamera();
    if (view && viewer.controls) {
      viewer.setOrthographic?.(view.orthographic);
      viewer.camera.position.fromArray(view.position);
      viewer.controls.target.fromArray(view.target);
      viewer.camera.zoom = view.zoom;
      viewer.camera.updateProjectionMatrix();
      viewer.controls.update();
    }
  }
  return groups.length;
}