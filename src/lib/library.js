import * as THREE from 'three';
import { triangleCount } from './build/meshops.js';

function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('studio-library', 1);
    request.onupgradeneeded = () => {
      for (const name of ['cards', 'projects']) request.result.createObjectStore(name);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

export function installLibrary({ viewer, projectBytes, restoreProject, sceneManager, activateSection, bedMmPerUnit }, run) {
  const $ = id => document.getElementById(id);
  const search = $('library-search');
  const db = database();
  async function update(card, bytes) {
    const tx = (await db).transaction(['cards', 'projects'], 'readwrite');
    tx.objectStore('cards').put(card, card.id);
    if (bytes) tx.objectStore('projects').put(bytes, card.id);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    await list();
  }
  async function read(store, key) {
    const source = (await db).transaction(store).objectStore(store);
    const request = key ? source.get(key) : source.getAll();
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function list() {
    const cards = await read('cards');
    cards.sort((a,b) => Number(b.favorite) - Number(a.favorite) || b.time - a.time);
    const container = $('catalog-list');
    container.replaceChildren();
    for (const card of cards) {
      if (!(card.name + ' ' + card.tags).toLowerCase().includes(search.value.toLowerCase())) continue;
      const open = document.createElement('button');
      open.className = 'library-card';
      const image = new Image();
      image.src = card.image;
      image.alt = '';
      open.append(image, card.name, document.createElement('br'), card.info, document.createElement('br'), card.tags);
      open.onclick = () => run(async () => {
        const data = await read('projects', card.id);
        sceneManager.mutate(() => restoreProject(data), 'Open library scene');
        activateSection('build');
      });
      const star = document.createElement('button');
      star.className = 'btn';
      star.textContent = card.favorite ? 'Remove favorite' : 'Favorite';
      star.onclick = () => run(() => update({ ...card, favorite: !card.favorite }));
      container.append(open, star);
    }
    if (!container.childElementCount) container.textContent = cards.length ? 'No matching projects' : 'Save a scene to browse it here.';
  }
  $('catalog').onclick = () => run(async () => {
    if (!viewer.getObjects().length) throw Error('Open a model first');
    const bytes = projectBytes();
    const size = new THREE.Box3().setFromObject(viewer.model).getSize(new THREE.Vector3());
    let triangles = 0;
    viewer.model.traverse(m => { if (m.isMesh && !m.userData.isEdgeOverlay) triangles += triangleCount(m.geometry); });
    const info = size.toArray().map(n => (n * bedMmPerUnit()).toFixed(1)).join(' × ') + ' mm · ' + triangles + ' tris';
    const name = $('library-name').value.trim() || $('model-info').textContent;
    const frame = await createImageBitmap(await viewer.captureFrame());
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = Math.max(1, Math.round(320 * frame.height / frame.width));
    canvas.getContext('2d').drawImage(frame, 0, 0, canvas.width, canvas.height);
    frame.close();
    search.value = '';
    await update({ id: crypto.randomUUID(), name, tags: $('library-tags').value, favorite: false,
      image: canvas.toDataURL('image/webp'), info, time: Date.now() }, bytes);
    return 'Saved locally';
  });
  search.oninput = () => run(list);
  document.addEventListener('workspace', e => { if (e.detail === 'library') run(list); });
}
