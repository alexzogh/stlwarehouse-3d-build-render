import { descendants } from './dependencies.js';
import * as T from 'three';
import { zipSync, unzipSync } from 'fflate';
import { $, value } from './plates.js';
import { makeBoxGeometry, makeLidGeometry } from './build/parametric-box.js';
import { buildVariant } from './modifier-jobs.js';

export async function digest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('');
}
function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function openVersions() {
  const req = indexedDB.open('studio-checkpoints', 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('versions', { keyPath: 'id' });
    req.result.createObjectStore('blocks');
  };
  return request(req);
}

export function installRevisions(context, { section, action, selected }) {
  const { viewer, sceneManager, bedMmPerUnit, projectBytes, restoreProject, toRootLocal } = context;
  const panel = section(['build', 'texture', 'print'], 'Project checkpoints');
  panel.insertAdjacentHTML(
    'beforeend',
    `
    <label>Name<input id="revision-name" maxlength="80"></label>
    <label>Version A<select id="rev-a"></select></label>
    <label>Version B<select id="rev-b"></select></label>
    <pre style="white-space:pre-wrap;overflow-wrap:anywhere"></pre>`,
  );
  let db;
  const versions = async () => {
    db ??= await openVersions();
    const list = await request(db.transaction('versions').objectStore('versions').getAll());
    return list.sort((a, b) => b.time - a.time);
  };
  async function refresh() {
    const list = await versions();
    for (const id of ['rev-a', 'rev-b']) {
      $(id).replaceChildren(
        ...list.map((r) => new Option(r.name + ' · ' + new Date(r.time).toLocaleString(), r.id)),
      );
    }
    if (list.length > 1) $('rev-b').selectedIndex = 1;
  }
  panel.ontoggle = () => {
    if (panel.open) refresh().catch((e) => (panel.querySelector('pre').textContent = e.message));
  };
  action(panel, 'Save checkpoint', async () => {
    const name = $('revision-name').value.trim();
    if (!name) throw Error('Name this checkpoint');
    db ??= await openVersions();
    const used = new Set();
    const summary = viewer.getObjects().map((o) => {
      if (!o.userData.revisionId || used.has(o.userData.revisionId))
        o.userData.revisionId = crypto.randomUUID();
      used.add(o.userData.revisionId);
      const size = new T.Box3()
        .setFromObject(o, true)
        .getSize(new T.Vector3())
        .multiplyScalar(bedMmPerUnit());
      const colors = [];
      o.traverse((m) => {
        if (m.isMesh) colors.push(m.material?.color?.getHexString());
      });
      return {
        id: o.userData.revisionId,
        name: o.name,
        mm: size.toArray().map((n) => +n.toFixed(4)),
        transform: o.matrixWorld.toArray(),
        material: [o.userData.printMaterial, o.userData.matColor, colors],
        recipe: o.userData.recipe,
        box: o.userData.box,
      };
    });
    const files = unzipSync(await projectBytes());
    const entries = [];
    for (const [path, bytes] of Object.entries(files)) entries.push([path, await digest(bytes)]);
    const tx = db.transaction(['versions', 'blocks'], 'readwrite');
    const blocks = tx.objectStore('blocks');
    for (const [path, key] of entries) blocks.put(files[path], key);
    tx.objectStore('versions').add({ id: crypto.randomUUID(), time: Date.now(), name, summary, entries });
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    await refresh();
    return 'Checkpoint saved on this device';
  });
  async function get(id) {
    const version = (await versions()).find((r) => r.id === $(id).value);
    if (!version) throw Error('Choose a checkpoint');
    return version;
  }
  action(panel, 'Compare A to B', async () => {
    const a = await get('rev-a'),
      b = await get('rev-b');
    const changes = [];
    const index = (v) => new Map(v.summary.map((o, i) => [o.id ?? i, o]));
    const left = index(a),
      right = index(b);
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const x = left.get(id) || {},
        y = right.get(id) || {};
      for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
        if (k === 'id') continue;
        if (JSON.stringify(x[k]) !== JSON.stringify(y[k]))
          changes.push(
            (x.name || y.name) + ' · ' + k + ' ' + JSON.stringify(x[k]) + ' → ' + JSON.stringify(y[k]),
          );
      }
    }
    panel.querySelector('pre').textContent =
      changes.join('\n') || 'Matching dimensions, transforms, materials and recipes';
  });
  async function verifiedBytes(version) {
    const files = Object.create(null);
    for (const [path, key] of version.entries) {
      const block = await request(db.transaction('blocks').objectStore('blocks').get(key));
      if (!block || (await digest(block)) !== key) throw Error('Missing or damaged checkpoint data');
      files[path] = block;
    }
    return zipSync(files, { level: 0 });
  }
  action(panel, 'Export A as project', async () => {
    const version = await get('rev-a');
    if (await context.saveBytes(await verifiedBytes(version), 'checkpoint.swh'))
      return 'Verified checkpoint exported';
  });
  action(panel, 'Delete A', async () => {
    const version = await get('rev-a');
    if (!confirm('Permanently delete the local checkpoint “' + version.name + '”?')) return;
    // Read surviving references and free blocks in one write transaction. No
    // asynchronous crypto or file prompts while IndexedDB holds the lock.
    const tx = db.transaction(['versions', 'blocks'], 'readwrite');
    const versions = tx.objectStore('versions');
    const blocks = tx.objectStore('blocks');
    const candidates = new Set(version.entries.map(([,key]) => key));
    versions.delete(version.id);
    const cursor = versions.openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (row) {
        for (const [,key] of row.value.entries) candidates.delete(key);
        row.continue();
      } else {
        for (const key of candidates) blocks.delete(key);
      }
    };
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    await refresh();
    return 'Checkpoint removed · ' + candidates.size + ' unused blocks released';
  });
  action(panel, 'Restore A', async () => {
    const version = await get('rev-a');
    await restoreProject(await verifiedBytes(version), 'Restore checkpoint');
    return 'Restored ' + version.name;
  });

  const box = section(['build'], 'Box dimensions');
  box.insertAdjacentHTML(
    'beforeend',
    '<label>New width mm<input id="revision-width" type="number" min="0.001" step="any"></label>',
  );
  action(box, 'Resize box and lid', () => {
    const spec = selected().userData.box;
    if (!spec) throw Error('Select a parametric box or its lid');
    const width = value('revision-width') / bedMmPerUnit();
    const group = viewer.getObjects().filter((o) => o.userData.box?.id === spec.id);
    if (group.some((o) => o.userData.locked || !o.scale.equals(new T.Vector3(1, 1, 1))))
      throw Error('Unlock parts and reset scaling before changing width');
    const { depth, height, wall, clearance } = spec;
    const updates = group.map((o) => [
      o,
      o.userData.box.lid
        ? makeLidGeometry(width, depth, wall, clearance)
        : makeBoxGeometry(width, depth, height, wall),
    ]);
    sceneManager.mutate(() => {
      for (const [o, geo] of updates) {
        if (o.userData.box.lid) o.position.x += width - spec.width;
        o.geometry = geo;
        o.userData.box = { ...o.userData.box, width };
      }
    }, 'Resize box');
    return 'Wall and lid clearance preserved';
  });
  const link = section(['build'], 'Linked source');
  link.insertAdjacentHTML(
    'beforeend',
    '<input type="file" id="source-file" accept=".stl,.obj,.glb,.3mf"><div></div>',
  );
  let stage;
  action(link, 'Preview replacement', async () => {
    stage = null;
    const source = selected(),
      file = $('source-file').files[0];
    if (!file) throw Error('Choose a source file');
    const bytes = await file.arrayBuffer(),
      hash = await digest(bytes);
    const list = link.querySelector('div');
    list.replaceChildren();
    if (hash === source.userData.sourceHash) return 'Source unchanged';
    const { object } = await viewer.parseModelData(bytes, file.name);
    viewer.normalizeObject(object);
    const parent = new T.Group();
    parent.add(object);
    parent.scale.copy(source.scale);
    parent.quaternion.copy(source.quaternion);
    const center = new T.Box3().setFromObject(source, true).getCenter(new T.Vector3());
    parent.position.copy(viewer.model.worldToLocal(center));
    const deps = descendants(source, viewer.getObjects());
    const names = new Map([source,...deps].map(o=>[o.userData.sourceId,o.name]));
    const choices = deps.map((o) => {
      const label = document.createElement('label'),
        input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = true;
      label.append(input, names.get(o.userData.basedOn)+' → '+o.name);
      list.append(label);
      return { o, input };
    });
    stage = { source, parent, hash, file, choices };
    return (
      'New SHA-256 ' +
      hash.slice(0, 12) +
      ' · ' +
      deps.length +
      ' dependent variants. Previous versions remain hidden after update.'
    );
  });
  action(link, 'Update selected variants', async () => {
    if (!stage || stage.source !== selected() || stage.file !== $('source-file').files[0])
      throw Error('Preview the replacement first');
    const { parent, source, file, hash, choices } = stage;
    const updates = [];
    const basedOn = crypto.randomUUID();
    const imported = parent.children[0]?.userData;
    parent.userData = { sourceId: basedOn, sourceHash: hash,
      packageReport: imported?.packageReport, document3mf: imported?.document3mf };
    const root = new T.Group();
    root.matrixAutoUpdate = false;
    root.matrix.copy(viewer.model.matrixWorld);
    root.add(parent);
    root.updateMatrixWorld(true);
    const rebuilt = new Map([[source.userData.sourceId,parent]]);
    for (const { o, input } of choices) {
      if (!input.checked) continue;
      if (o.userData.locked || !viewer.getObjects().includes(o)) throw Error('Dependent variant unavailable');
      const recipe = structuredClone(o.userData.recipe);
      const base = rebuilt.get(o.userData.basedOn);
      if (!base) throw Error('Select the parent of '+o.name+' too');
      const mesh = await buildVariant(base, recipe, bedMmPerUnit());
      mesh.userData = { ...mesh.userData, basedOn:base.userData.sourceId, sourceId:crypto.randomUUID(), recipe };
      rebuilt.set(o.userData.sourceId,mesh);
      updates.push([o, mesh]);
    }
    sceneManager.mutate(() => {
      source.visible = false;
      viewer.addObject(parent, file.name, { normalize: false });
      parent.visible = !updates.length;
      for (const [o, mesh] of updates) {
        const visible = o.visible;
        o.visible = false;
        viewer.addObject(toRootLocal(mesh), o.name, { normalize: false });
        mesh.visible = visible || !updates.some(([child])=>child.userData.basedOn===o.userData.sourceId);
      }
    }, 'Update linked models');
    stage = null;
    return 'Regenerated ' + updates.length + ' variants';
  });
}
