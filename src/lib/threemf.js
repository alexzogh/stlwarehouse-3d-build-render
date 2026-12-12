// 3MF (Additive Manufacturing Format) loader.
//
// A .3mf file is an OPC/ZIP container whose primary part is an XML model
// (usually 3D/3dmodel.model). This parser:
//   - unzips the container with fflate,
//   - locates the model part via [Content_Types].xml (fallback: *.model),
//   - parses the model XML namespace-agnostically (matches on localName),
//   - builds three.js BufferGeometry per build item,
//   - applies per-item 3x4 transforms,
//   - resolves colors from object <color>, <colorgroup> and <basematerials>.
//
// Geometry and colors only. Texture2d images are not mapped.
import * as THREE from 'three';
import { unzipSync, strFromU8 } from 'fflate';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function toUint8(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  throw new Error('3MF: unsupported input type');
}

// Direct child elements with the given localName (namespace-agnostic).
function children(el, localName) {
  const out = [];
  for (const c of el.children) if (c.localName === localName) out.push(c);
  return out;
}

function child(el, localName) {
  for (const c of el.children) if (c.localName === localName) return c;
  return null;
}

// First descendant (depth-first) with the given localName.
function findDeep(root, localName) {
  if (!root) return null;
  if (root.localName === localName) return root;
  for (const c of root.children) {
    const found = findDeep(c, localName);
    if (found) return found;
  }
  return null;
}

// Parse "#RRGGBB" or "#RRGGBBAA" into a THREE.Color (alpha ignored).
function parseColor(str) {
  if (str == null) return null;
  let s = String(str).trim();
  if (!s) return null;
  if (s[0] !== '#') s = '#' + s;
  if (s.length === 9) s = s.slice(0, 7); // drop alpha for three.js
  try {
    return new THREE.Color(s);
  } catch {
    return null;
  }
}

// Locate the 3D model part inside the unzipped container.
function findModelPath(files) {
  const ct = files['[Content_Types].xml'];
  if (ct) {
    try {
      const doc = new DOMParser().parseFromString(strFromU8(ct), 'text/xml');
      const overrides = doc.getElementsByTagName('Override');
      for (let i = 0; i < overrides.length; i++) {
        const type = overrides[i].getAttribute('ContentType') || '';
        if (type.indexOf('3dmodel+xml') !== -1) {
          let part = overrides[i].getAttribute('PartName') || '';
          if (part.startsWith('/')) part = part.slice(1);
          if (files[part]) return part;
        }
      }
    } catch {
      // fall through to the *.model heuristic
    }
  }
  for (const name of Object.keys(files)) {
    if (name.toLowerCase().endsWith('.model')) return name;
  }
  return null;
}

// 3MF serializes four rows of three entries for row vectors. Three.js
// applies column vectors, so transpose the linear part and last row.
function parseTransform(str) {
  if (str == null) return null;
  const n = str.trim().split(/[\s,]+/).map(Number);
  if (n.length !== 12 || !n.every(Number.isFinite)) throw Error('Invalid 3MF transform');
  const m = new THREE.Matrix4().set(
    n[0], n[3], n[6], n[9],
    n[1], n[4], n[7], n[10],
    n[2], n[5], n[8], n[11],
    0, 0, 0, 1
  );
  if (m.determinant() === 0) throw Error('Singular 3MF transform');
  return m;
}

// ---------------------------------------------------------------------------
// Color resolution
// ---------------------------------------------------------------------------
// Build the per-object color context: which colorgroup / basematerials it
// references (via its pid), plus a fallback color, and a resolver that maps a
// triangle's p1/p2/p3 (colorgroup) or pid1/pid2/pid3 (basematerials) indices
// to THREE.Color values for its three vertices.
function resolveColorContext(objData, colorGroups, baseMaterials) {
  let objColorGroup = null;
  let objBaseMats = null;
  if (objData.pid != null) {
    const pid = String(objData.pid);
    if (colorGroups.has(pid)) objColorGroup = colorGroups.get(pid);
    else if (baseMaterials.has(pid)) objBaseMats = baseMaterials.get(pid);
  }
  // Lenient fallback: a lone colorgroup / basematerials in the file is assumed
  // to belong to objects that don't name one explicitly.
  if (!objColorGroup && colorGroups.size === 1) objColorGroup = colorGroups.values().next().value;
  if (!objBaseMats && baseMaterials.size === 1) objBaseMats = baseMaterials.values().next().value;

  const fallback = objData.objectColor || new THREE.Color(0xcccccc);

  return {
    objColorGroup,
    objBaseMats,
    objectColor: objData.objectColor,
    vertexColorsFor(tri) {
      const out = [];
      const ps = [tri.p1, tri.p2 ?? tri.p1, tri.p3 ?? tri.p1];
      const pids = [tri.pid1, tri.pid2, tri.pid3];
      for (let i = 0; i < 3; i++) {
        let c = null;
        const p = ps[i] != null ? parseInt(ps[i], 10) : NaN;
        if (!isNaN(p)) c = objColorGroup?.[p] || objBaseMats?.[p]?.color;
        if (!c) {
          const pv = pids[i] != null ? parseInt(pids[i], 10) : NaN;
          if (!isNaN(pv) && objBaseMats && objBaseMats[pv - 1]) c = objBaseMats[pv - 1].color;
        }
        out.push(c || fallback);
      }
      return out;
    },
  };
}

// Does any object carry explicit color information?
function detectHasColors(objects) {
  for (const obj of objects.values()) {
    if (obj.objectColor) return true;
    for (const tri of obj.triangles) {
      if (
        tri.p1 != null || tri.p2 != null || tri.p3 != null ||
        tri.pid1 != null || tri.pid2 != null || tri.pid3 != null
      ) {
        return true;
      }
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Geometry building
// ---------------------------------------------------------------------------
function buildGeometry(objData, ctx, withColors) {
  const { vertices, triangles } = objData;
  const nTri = triangles.length;

  if (withColors) {
    // Non-indexed with per-vertex colors so every triangle can carry its own
    // color(s). Vertices are duplicated per triangle.
    const pos = new Float32Array(nTri * 9);
    const col = new Float32Array(nTri * 9);
    let w = 0;
    for (let t = 0; t < nTri; t++) {
      const tri = triangles[t];
      const a = vertices[tri.v1];
      const b = vertices[tri.v2];
      const c = vertices[tri.v3];
      if (!a || !b || !c) continue; // skip malformed triangle
      const o = w * 9;
      pos[o] = a.x; pos[o + 1] = a.y; pos[o + 2] = a.z;
      pos[o + 3] = b.x; pos[o + 4] = b.y; pos[o + 5] = b.z;
      pos[o + 6] = c.x; pos[o + 7] = c.y; pos[o + 8] = c.z;
      const cs = ctx.vertexColorsFor(tri);
      col[o] = cs[0].r; col[o + 1] = cs[0].g; col[o + 2] = cs[0].b;
      col[o + 3] = cs[1].r; col[o + 4] = cs[1].g; col[o + 5] = cs[1].b;
      col[o + 6] = cs[2].r; col[o + 7] = cs[2].g; col[o + 8] = cs[2].b;
      w++;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, w * 9), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col.subarray(0, w * 9), 3));
    geo.computeVertexNormals();
    return geo;
  }

  // Indexed, no colors: shared vertices (memory-efficient for big scans).
  const pos = new Float32Array(vertices.length * 3);
  for (let i = 0; i < vertices.length; i++) {
    pos[i * 3] = vertices[i].x;
    pos[i * 3 + 1] = vertices[i].y;
    pos[i * 3 + 2] = vertices[i].z;
  }
  const IndexArray = vertices.length > 65535 ? Uint32Array : Uint16Array;
  const idx = new IndexArray(nTri * 3);
  for (let t = 0; t < nTri; t++) {
    idx[t * 3] = triangles[t].v1;
    idx[t * 3 + 1] = triangles[t].v2;
    idx[t * 3 + 2] = triangles[t].v3;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------
// Returns { object: THREE.Group, hasColors: boolean }.
export function parseThreeMF(data, extracted) {
  const bytes = toUint8(data);

  let files;
  try {
    let size = 0;
    files = extracted ?? unzipSync(bytes,{filter:entry=>{
      if (!/\.model$/i.test(entry.name) && !['[Content_Types].xml','_rels/.rels'].includes(entry.name)) return false;
      size += entry.originalSize;
      if (size > 2**31) throw Error('Expanded archive exceeds 2 GiB');
      return true;
    }});
  } catch (e) {
    throw new Error(`3MF: not a valid ZIP container (${e.message})`);
  }

  const modelPath = findModelPath(files);
  if (!modelPath) throw new Error('3MF: no 3D model part found in container');

  const doc = new DOMParser().parseFromString(strFromU8(files[modelPath]), 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    throw new Error('3MF: model XML is malformed');
  }

  const modelEl = findDeep(doc.documentElement, 'model') || doc.documentElement;
  const unit = modelEl.getAttribute('unit') || 'millimeter';
  const factor = new Map(Object.entries({
    micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000,
  })).get(unit);
  if (!factor) throw new Error('Unsupported 3MF unit ' + unit);
  const resources = child(modelEl, 'resources');
  const build = child(modelEl, 'build');

  // colorgroup id -> [THREE.Color]; basematerials id -> [{color}].
  const colorGroups = new Map();
  const baseMaterials = new Map();
  if (resources) {
    for (const cg of children(resources, 'colorgroup')) {
      const id = cg.getAttribute('id');
      const cols = children(cg, 'color')
        .map((c) => parseColor(c.getAttribute('color')))
        .filter(Boolean);
      if (id != null) colorGroups.set(String(id), cols);
    }
    for (const bm of children(resources, 'basematerials')) {
      const id = bm.getAttribute('id');
      const bases = children(bm, 'base')
        .map((b) => ({ color: parseColor(b.getAttribute('displaycolor')) }))
        .filter((b) => b.color);
      if (id != null) baseMaterials.set(String(id), bases);
    }
  }

  // object id -> parsed mesh data.
  const objects = new Map();
  const assemblies = new Map();
  if (resources) {
    for (const obj of children(resources, 'object')) {
      const id = obj.getAttribute('id');
      if (!id || objects.has(id) || assemblies.has(id)) throw Error('Invalid 3MF object identifier');
      const components = child(obj, 'components');
      if (components) {
        assemblies.set(id, children(components, 'component').map(component => {
          if ([...component.attributes].some(attr => attr.localName === 'path')) {
            throw Error('External 3MF components require a single-model 3MF export');
          }
          return {
            objectid: component.getAttribute('objectid'),
            transform: parseTransform(component.getAttribute('transform')),
          };
        }));
        continue;
      }
      const meshEl = child(obj, 'mesh');
      if (!meshEl) continue;
      const vertsEl = child(meshEl, 'vertices');
      const trisEl = child(meshEl, 'triangles');
      if (!vertsEl || !trisEl) continue;

      const vertices = children(vertsEl, 'vertex').map(v => {
        const xyz = ['x','y','z'].map(key => Number(v.getAttribute(key) ?? NaN));
        if (!xyz.every(Number.isFinite)) throw Error('Invalid 3MF vertex');
        return { x: xyz[0], y: xyz[1], z: xyz[2] };
      });
      const triangles = children(trisEl, 'triangle').map((t) => ({
        v1: parseInt(t.getAttribute('v1'), 10),
        v2: parseInt(t.getAttribute('v2'), 10),
        v3: parseInt(t.getAttribute('v3'), 10),
        p1: t.getAttribute('p1'),
        p2: t.getAttribute('p2'),
        p3: t.getAttribute('p3'),
        pid1: t.getAttribute('pid1'),
        pid2: t.getAttribute('pid2'),
        pid3: t.getAttribute('pid3'),
      }));

      for (const {v1,v2,v3} of triangles) {
        if (![v1,v2,v3].every(i => Number.isInteger(i) && i >= 0 && i < vertices.length)) {
          throw Error('3MF triangle references a missing vertex');
        }
      }
      const colorEl = child(obj, 'color');
      const pid = obj.getAttribute('pid');
      const pindex = obj.getAttribute('pindex');
      const base = baseMaterials.get(pid)?.[pindex]?.color || colorGroups.get(pid)?.[pindex];
      const oid = id != null ? String(id) : null;
      if (oid != null) {
        objects.set(oid, {
          id: oid,
          type: obj.getAttribute('type') || 'model',
          pid: obj.getAttribute('pid'),
          name: obj.getAttribute('name') || '',
          vertices,
          triangles,
          objectColor: colorEl ? parseColor(colorEl.getAttribute('color')) : base,
        });
      }
    }
  }

  // Build items reference objects; fall back to all model-type objects.
  let items = [];
  if (build) {
    items = children(build, 'item')
      .map((it) => ({
        objectid: it.getAttribute('objectid'),
        transform: parseTransform(it.getAttribute('transform')),
      }))
      .filter((it) => it.objectid != null);
  }
  if (items.length === 0) {
    for (const obj of objects.values()) {
      if (obj.type === 'model') items.push({ objectid: obj.id, transform: null });
    }
  }

  const hasColors = detectHasColors(objects);

  const group = new THREE.Group();
  // One shared vertex-colors material for the whole model (colors live in the
  // geometry's color attribute; scene.environment still provides IBL).
  const vcMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    roughness: 0.55,
    metalness: 0.0,
  });

  const ancestors = new Set();
  function append(item, parent) {
    const matrix = item.transform ? parent.clone().multiply(item.transform) : parent;
    const parts = assemblies.get(item.objectid);
    if (parts) {
      if (!parts.length || ancestors.has(item.objectid) || ancestors.size >= 128) throw Error('Invalid 3MF assembly');
      ancestors.add(item.objectid);
      for (const part of parts) append(part, matrix);
      ancestors.delete(item.objectid);
      return;
    }
    const objData = objects.get(item.objectid);
    if (!objData?.triangles.length) throw Error('Missing 3MF mesh ' + item.objectid);

    const ctx = resolveColorContext(objData, colorGroups, baseMaterials);
    const geo = buildGeometry(objData, ctx, hasColors);
    geo.applyMatrix4(matrix);
    geo.scale(factor, factor, factor);

    const mesh = new THREE.Mesh(geo, hasColors ? vcMaterial : new THREE.MeshStandardMaterial());
    mesh.name = objData.name || `object_${item.objectid}`;
    if (hasColors) mesh.userData.origMaterial = vcMaterial;
    group.add(mesh);
  }

  for (const item of items) append(item, new THREE.Matrix4());

  if (group.children.length === 0) {
    vcMaterial.dispose();
    throw new Error('3MF: no renderable objects found');
  }

  return { object: group, hasColors };
}