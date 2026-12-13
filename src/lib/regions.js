import * as T from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { $, value } from './plates.js';
import { digest } from './revisions.js';
import { eachMesh } from './build/meshops.js';

export function flat(source) {
  const meshes = [];
  eachMesh(source, (o) => meshes.push(o));
  if (meshes.length !== 1) throw Error('Choose a single mesh for face tools');
  const m = meshes[0];
  m.updateWorldMatrix(true, false);
  const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
  return g.applyMatrix4(m.matrixWorld);
}
function triangle(p, i, t = new T.Triangle()) {
  t.a.fromBufferAttribute(p, 3 * i);
  t.b.fromBufferAttribute(p, 3 * i + 1);
  t.c.fromBufferAttribute(p, 3 * i + 2);
  return t;
}
// Transfer positions only. A dedicated worker owns the edge hash tables,
// which are reclaimed at the end of each inspection.
async function faceAnalysis(o, kind, angle, seed = -1) {
  const meshes = [];
  eachMesh(o, (m) => meshes.push(m));
  if (meshes.length !== 1) throw Error('Choose a single mesh for face tools');
  const mesh = meshes[0],
    src = mesh.geometry,
    p = src.attributes.position;
  const count = (src.index || p).count;
  if (count > 12000000) throw Error('Use a single mesh with up to four million triangles');
  mesh.updateWorldMatrix(true, false);
  const matrix = mesh.matrixWorld.clone();
  const xyz = new Float32Array(count * 3),
    v = new T.Vector3();
  for (let i = 0; i < count; i++)
    v.fromBufferAttribute(p, src.index ? src.index.getX(i) : i)
      .applyMatrix4(matrix)
      .toArray(xyz, 3 * i);
  const worker = new Worker(new URL('./face-worker.js', import.meta.url), { type: 'module' });
  try {
    const { ids, keys } = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data));
      worker.onerror = (e) => reject(Error(e.message));
      worker.postMessage({ xyz, kind, angle, seed }, [xyz.buffer]);
    });
    mesh.updateWorldMatrix(true, false);
    if (mesh.geometry !== src || !matrix.equals(mesh.matrixWorld))
      throw Error('Model changed during inspection');
    const positions = new Float32Array(ids.length * 9);
    for (let i = 0; i < ids.length; i++)
      for (let j = 0; j < 3; j++) {
        const k = ids[i] * 3 + j;
        v.fromBufferAttribute(p, src.index ? src.index.getX(k) : k)
          .applyMatrix4(matrix)
          .toArray(positions, 9 * i + 3 * j);
      }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
    return { ids, keys, geometry };
  } finally {
    worker.terminate();
  }
}

export function transfer(source, target, tolerance, color) {
  const base = flat(source),
    bvh = new MeshBVH(base, { indirect: true });
  const g = flat(target),
    p = g.attributes.position;
  const uv = base.attributes.uv,
    paint = base.attributes.color;
  const colors = new T.BufferAttribute(new Float32Array(p.count * 3), 3);
  const tex = uv ? new T.BufferAttribute(new Float32Array(p.count * 2), 2) : null;
  let review = 0;
  const t = new T.Triangle(),
    s = new T.Triangle(),
    v = new T.Vector3(),
    n = new T.Vector3(),
    m = new T.Vector3(),
    bary = new T.Vector3();
  for (let i = 0; i < p.count / 3; i++) {
    triangle(p, i, t);
    const hit = bvh.closestPointToPoint(t.getMidpoint(v));
    triangle(base.attributes.position, hit.faceIndex, s);
    const fresh = hit.distance > tolerance || t.getNormal(n).dot(s.getNormal(m)) < 0.92;
    if (fresh) review++;
    for (let j = 3 * i; j < 3 * i + 3; j++) {
      const closest = fresh ? null : bvh.closestPointToPoint(v.fromBufferAttribute(p, j));
      if (!closest || closest.distance > tolerance) {
        colors.setXYZ(j, color.r, color.g, color.b);
        continue;
      }
      // Prefer the centroid's face at shared edges to keep UV seams sharp.
      const onFace = s.closestPointToPoint(v, bary).distanceTo(v) <= tolerance;
      const face = onFace ? hit.faceIndex : closest.faceIndex;
      const src = onFace ? s : triangle(base.attributes.position, face);
      src.getBarycoord(onFace ? v : closest.point, bary);
      const start = face * 3;
      const blend = (attr, k) =>
        attr.getComponent(start, k) * bary.x +
        attr.getComponent(start + 1, k) * bary.y +
        attr.getComponent(start + 2, k) * bary.z;
      if (tex) tex.setXY(j, blend(uv, 0), blend(uv, 1));
      if (paint) colors.setXYZ(j, blend(paint, 0), blend(paint, 1));
      else colors.setXYZ(j, 1, 1, 1);
    }
  }
  if (tex) g.setAttribute('uv', tex);
  g.setAttribute('color', colors);
  base.dispose();
  return { mesh: new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: true })), review };
}

function subset(g, faces) {
  const p = g.attributes.position,
    xyz = new Float32Array((faces.size ?? faces.length) * 9);
  let offset = 0;
  for (const i of faces) {
    xyz.set(p.array.subarray(i * 9, i * 9 + 9), offset);
    offset += 9;
  }
  const out = new T.BufferGeometry();
  out.setAttribute('position', new T.BufferAttribute(xyz, 3));
  return out;
}
export function installRegions(context, { section, action, selected, variant }) {
  const { viewer, sceneManager, bedMmPerUnit } = context;
  const panel = section(['print', 'build', 'texture'], 'Face diagnostics and regions');
  panel.insertAdjacentHTML(
    'beforeend',
    `
    <label>Issue<select id="face-kind"><option>Open</option><option>Nonmanifold</option><option>Degenerate</option><option>Overhang</option></select></label>
    <label>Region<input id="face-name" value="Detail" maxlength="64"></label>
    <label>Click faces<select id="region-brush"><option value="">Off</option><option>Seed</option><option>Include</option><option>Exclude</option></select></label>
    <label>Seed face (1-based)<input type="number" id="face-seed" min="1" value="1"></label>
    <label>Grow across Â°<input type="number" id="face-angle" min="0" max="180" value="35"></label>
    <label>Paint / new faces<input id="face-color" type="color" value="#ff713e"></label>`,
  );
  let overlay, prior;
  function clear() {
    if (!overlay) return;
    overlay.removeFromParent();
    overlay.geometry.dispose();
    overlay.material.dispose();
    overlay = null;
  }
  document.addEventListener('studio-selection', clear);
  function highlight(g, faces, frame = true) {
    clear();
    if (faces && !faces.size) return;
    const geo = faces ? subset(g, faces) : g;
    if (!geo.attributes.position.count) return;
    overlay = new T.Mesh(
      geo,
      new T.MeshBasicMaterial({
        side: T.DoubleSide,
        color: 0xff5e36,
        transparent: true,
        opacity: 0.78,
        depthTest: false,
        depthWrite: false,
      }),
    );
    overlay.renderOrder = 999;
    viewer.scene.add(overlay);
    if (!frame) return;
    geo.computeBoundingSphere();
    const { center, radius } = geo.boundingSphere;
    const dir = viewer.camera.position.clone().sub(viewer.controls.target).normalize();
    viewer.controls.target.copy(center);
    viewer.camera.position.copy(center).addScaledVector(dir, Math.max(radius * 3, viewer.camera.near * 4));
    viewer.controls.update();
  }
  action(panel, 'Locate issue', async () => {
    const o = selected(),
      kind = $('face-kind').value;
    const { ids, keys, geometry } = await faceAnalysis(o, kind, value('profile-angle'));
    if (selected() !== o) throw Error('Selection changed during inspection');
    highlight(geometry, null);
    let report = ids.length + ' affected faces';
    if (prior?.kind === kind) {
      let same = 0;
      const previous = new Set(prior.keys);
      for (const key of keys) if (previous.delete(key)) same++;
      report +=
        ' · ' +
        (prior.keys.length - same) +
        ' resolved · ' +
        same +
        ' remaining · ' +
        (keys.length - same) +
        ' new';
    }
    prior = { kind, keys };
    if (ids.length) $('face-seed').value = ids[0] + 1;
    return report;
  });
  action(panel, 'Clear highlights', clear);
  function key() {
    return 'region:' + $('face-name').value.trim();
  }
  async function stamp(o) {
    let g;
    eachMesh(o, (m) => (g = m.geometry));
    return (
      (await digest(g.attributes.position.array)) +
      (g.index ? await digest(new Uint32Array(g.index.array)) : '')
    );
  }
  action(panel, 'Save connected region', async () => {
    const o = selected(),
      name = key();
    const { ids, geometry } = await faceAnalysis(o, 'Region', value('face-angle'), value('face-seed') - 1);
    const record = { hash: await stamp(o), ids: Array.from(ids) };
    if (selected() !== o) throw Error('Selection changed during inspection');
    sceneManager.mutate(() => {
      o.userData.regions = { ...o.userData.regions, [name]: record };
    }, 'Save region');
    highlight(geometry, null);
    return ids.length + ' faces stored. Use 180° to grow across the shell.';
  });
  async function region(o) {
    const record = o.userData.regions?.[key()];
    if (!record) throw Error('Save this region first');
    if (record.hash !== (await stamp(o))) throw Error('Stale region. Reselect faces on the changed mesh.');
    return new Set(record.ids);
  }
  let painting = Promise.resolve();
  $('region-brush').addEventListener('paint-face', ({ detail }) => {
    const mode = $('region-brush').value;
    $('face-seed').value = detail + 1;
    if (mode === 'Seed') return;
    const name = key(),
      o = viewer.selected;
    painting = painting
      .then(async () => {
        if (selected() !== o) return;
        const g = flat(o),
          hash = await stamp(o);
        const previous = o.userData.regions?.[name];
        if (previous && previous.hash !== hash) throw Error('Region is stale. Save a new region first.');
        const ids = new Set(previous?.ids || []);
        const excluded = new Set(previous?.excluded || []);
        if (mode === 'Include') {
          ids.add(detail);
          excluded.delete(detail);
        } else {
          ids.delete(detail);
          excluded.add(detail);
        }
        const record = { hash, ids: [...ids], excluded: [...excluded] };
        sceneManager.mutate(() => {
          o.userData.regions = { ...o.userData.regions, [name]: record };
        }, 'Paint ' + mode);
        highlight(g, ids, false);
        $('studio-message').textContent = ids.size + ' required faces Â· ' + excluded.size + ' forbidden';
      })
      .catch((e) => ($('studio-message').textContent = e.message));
  });
  action(panel, 'Show region', async () => {
    const o = selected();
    highlight(flat(o), await region(o));
  });
  action(panel, 'Measure region walls', async () => {
    const o = selected(),
      g = flat(o),
      faces = await region(o),
      mm = bedMmPerUnit();
    const bvh = new MeshBVH(g, { indirect: true }),
      ray = new T.Ray(),
      t = new T.Triangle();
    let min = Infinity,
      unresolved = 0;
    const thin = new Set(),
      threshold = value('profile-wall');
    for (const id of faces) {
      triangle(g.attributes.position, id, t);
      t.getMidpoint(ray.origin);
      t.getNormal(ray.direction).negate();
      const hit = bvh.raycastFirst(ray, T.DoubleSide, 1e-5 / mm);
      if (!hit) {
        unresolved++;
        continue;
      }
      const thickness = hit.distance * mm;
      min = Math.min(min, thickness);
      if (thickness < threshold) thin.add(id);
    }
    highlight(g, thin);
    return (
      thin.size +
      ' thin Â· ' +
      unresolved +
      ' unresolved Â· minimum ' +
      (isFinite(min) ? min.toFixed(3) + ' mm' : 'unknown')
    );
  });
  panel.insertAdjacentHTML(
    'beforeend',
    '<label>Relief mm<input id="region-relief" type="number" value="0.25" step="any" min="0.001" max="10"></label>',
  );
  action(panel, 'Texture region', async () => {
    const o = selected(),
      g = flat(o),
      ids = await region(o),
      mm = bedMmPerUnit();
    const p = g.attributes.position,
      offset = value('region-relief') / mm;
    // Split each selected triangle at its centroid. The perimeter stays
    // fixed so neighbouring triangles still share the same boundary.
    const points = [],
      t = new T.Triangle(),
      v = new T.Vector3(),
      n = new T.Vector3();
    for (let i = 0; i < p.count / 3; i++) {
      triangle(p, i, t);
      const { a, b, c } = t;
      const emit = (q) => points.push(q.x, q.y, q.z);
      if (ids.has(i)) {
        t.getMidpoint(v).addScaledVector(t.getNormal(n), offset);
        for (const q of [a, b, v, b, c, v, c, a, v]) emit(q);
      } else {
        emit(a);
        emit(b);
        emit(c);
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
    geo.computeVertexNormals();
    variant(o, [new T.Mesh(geo, new T.MeshStandardMaterial())], 'Faceted relief');
    return 'Added relief to ' + ids.size + ' faces. Original retained.';
  });
  action(panel, 'Protect region from cuts', async () => {
    const o = selected(),
      g = flat(o),
      ids = await region(o);
    const mask = new T.BufferAttribute(new Uint8Array(g.attributes.position.count), 1);
    for (const i of ids) mask.array.fill(1, i * 3, i * 3 + 3);
    g.setAttribute('keepOut', mask);
    variant(
      o,
      [new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: !!g.attributes.color }))],
      'Protected model',
    );
    return ids.size + ' faces protected in segmentation plans';
  });
  action(panel, 'Paint region', async () => {
    const o = selected(),
      g = flat(o),
      ids = await region(o),
      color = new T.Color($('face-color').value);
    const attr =
      g.attributes.color ||
      new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3);
    for (const i of ids) for (let j = 3 * i; j < 3 * i + 3; j++) attr.setXYZ(j, color.r, color.g, color.b);
    g.setAttribute('color', attr);
    variant(o, [new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: true }))], 'Region paint');
  });
  action(panel, 'Transfer surface to active model', () => {
    const target = selected(),
      [source, ...rest] = [...viewer.selectedSet].filter((o) => o !== target);
    if (!source || rest.length) throw Error('Select the original, then Ctrl-select the edited model');
    const { mesh, review } = transfer(
      source,
      target,
      0.01 / bedMmPerUnit(),
      new T.Color($('face-color').value),
    );
    variant(target, [mesh], 'Transferred surface');
    return review + ' new or ambiguous faces marked with the chosen color';
  });
  action(panel, 'Generate supports for region', async () => {
    const o = selected(),
      g = flat(o),
      ids = await region(o),
      mm = bedMmPerUnit();
    const excluded = o.userData.regions[key()].excluded || [];
    const forbidden = excluded.length ? new MeshBVH(subset(g, excluded)) : null;
    const bvh = new MeshBVH(g, { indirect: true }),
      pillars = [],
      ray = new T.Ray(),
      contact = new Set();
    const t = new T.Triangle(),
      v = new T.Vector3(),
      n = new T.Vector3();
    for (const i of ids) {
      triangle(g.attributes.position, i, t);
      if (t.getNormal(n).y >= 0 || t.getMidpoint(v).y <= 0) continue;
      if (forbidden?.closestPointToPoint(v).distance <= 0.3 / mm) continue;
      ray.origin.copy(v);
      ray.origin.y -= 0.001 / mm;
      ray.direction.set(0, -1, 0);
      if (bvh.raycastFirst(ray, T.DoubleSide, 0, v.y)) continue;
      if (pillars.some((p) => Math.hypot(p.x - v.x, p.z - v.z) * mm < 2)) continue;
      pillars.push(v.clone());
      contact.add(i);
      if (pillars.length >= 200) break;
    }
    if (!pillars.length) throw Error('No clear paths to the bed on downward faces');
    const group = new T.Group();
    for (const p of pillars) {
      const mesh = new T.Mesh(
        new T.CylinderGeometry(0.3 / mm, 0.8 / mm, p.y, 10),
        new T.MeshStandardMaterial(),
      );
      mesh.position.set(p.x, p.y / 2, p.z);
      group.add(mesh);
    }
    group.applyMatrix4(viewer.model.matrixWorld.clone().invert());
    sceneManager.mutate(
      () => viewer.addObject(group, 'Region supports', { normalize: false, select: false }),
      'Generate supports',
    );
    highlight(g, contact);
    return pillars.length + ' plate contacts. Inspect pillar clearances before slicing.';
  });
}
