import {installBackup,reconcile} from './library-backup.js';
import { unzipSync } from 'fflate';
import { desktopEngine, runEngine } from './engine.js';
import { invoke } from '@tauri-apps/api/core';
import * as THREE from 'three';
import { Viewer } from './viewer.js';
import { listModelsInFolder, readModelBytes, pickFolder } from './tauri.js';
import { inspectObject } from './build/printability.js';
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

export function installLibrary(
  {
    viewer,
    projectBytes,
    saveBytes,
    restoreProject,
    sceneManager,
    activateSection,
    bedMmPerUnit,
    inTauri,
    loadModelFromPath,
  },
  run,
) {
  const $ = (id) => document.getElementById(id);
  const search = $('library-search');
  const db = database();
  async function update(card, bytes, refresh = true) {
    const tx = (await db).transaction(['cards', 'projects'], 'readwrite');
    tx.objectStore('cards').put(card, card.id);
    if (bytes) tx.objectStore('projects').put(bytes, card.id);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    if (refresh) await list();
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
    cards.sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.time - a.time);
    const container = $('catalog-list');
    container.replaceChildren();
    for (const card of cards) {
      if (!(card.name + ' ' + card.tags).toLowerCase().includes(search.value.toLowerCase())) continue;
      const open = document.createElement('button');
      open.className = 'library-card';
      const image = new Image();
      image.src = card.image;
      image.alt = '';
      open.append(
        image,
        card.name,
        document.createElement('br'),
        card.info,
        document.createElement('br'),
        card.tags,
      );
      open.onclick = () =>
        run(async () => {
          if (card.path) {
            await loadModelFromPath(card.path);
            activateSection('build');
            return;
          }
          if(card.hash)throw Error('Reconnect the external folder by SHA-256 first');
          const data = await read('projects', card.id);
          await restoreProject(data, 'Open library scene');
          activateSection('build');
        });
      const star = document.createElement('button');
      star.className = 'btn';
      star.textContent = card.favorite ? 'Remove favorite' : 'Favorite';
      star.onclick = () => run(() => update({ ...card, favorite: !card.favorite }));
      container.append(open, star);
    }
    if (!container.childElementCount)
      container.textContent = cards.length ? 'No matching projects' : 'Save a scene to browse it here.';
  }
  let refreshQueries=()=>{};
  installBackup({search,db,read,saveBytes,run,list,refreshQueries:()=>refreshQueries(),
    choose:desktopEngine()?pickFolder:null,models:listModelsInFolder,digest:path=>invoke('file_digest',{path})});
  $('catalog').onclick = () =>
    run(async () => {
      if (!viewer.getObjects().length) throw Error('Open a model first');
      const bytes = await projectBytes();
      const size = new THREE.Box3().setFromObject(viewer.model).getSize(new THREE.Vector3());
      let triangles = 0;
      viewer.model.traverse((m) => {
        if (m.isMesh && !m.userData.isEdgeOverlay) triangles += triangleCount(m.geometry);
      });
      const info =
        size
          .toArray()
          .map((n) => (n * bedMmPerUnit()).toFixed(1))
          .join(' × ') +
        ' mm · ' +
        triangles +
        ' tris';
      const name = $('library-name').value.trim() || $('model-info').textContent;
      const frame = await createImageBitmap(await viewer.captureFrame());
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = Math.max(1, Math.round((320 * frame.height) / frame.width));
      canvas.getContext('2d').drawImage(frame, 0, 0, canvas.width, canvas.height);
      frame.close();
      search.value = '';
      await update(
        {
          id: crypto.randomUUID(),
          name,
          tags: $('library-tags').value,
          favorite: false,
          image: canvas.toDataURL('image/webp'),
          info,
          time: Date.now(),
        },
        bytes,
      );
      return 'Saved locally';
    });
  const archive = document.createElement('input');
  archive.type = 'file';
  archive.accept = '.zip,.3mf';
  archive.hidden = true;
  const inspect = document.createElement('button');
  inspect.className = 'btn';
  inspect.textContent = 'Inspect archive';
  inspect.onclick = () => archive.click();
  const entries = document.createElement('pre');
  entries.style.cssText = 'max-height:180px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere';
  search.before(inspect, archive, entries);
  archive.onchange = () =>
    run(async () => {
      const file = archive.files[0];
      if (!file || file.size > 256 * 1048576) throw Error('Choose an archive under 256 MiB');
      const names = [];
      unzipSync(new Uint8Array(await file.arrayBuffer()), {
        filter: (entry) => {
          if (names.length < 500 && !entry.name.endsWith('/'))
            names.push(entry.name + ' · ' + entry.originalSize + ' bytes');
          return false;
        },
      });
      entries.textContent = names.join('\n') + (names.length === 500 ? '\nFirst 500 entries' : '');
    });
  const refreshCards=list;
  const refreshCard=update;
  if (inTauri) {
    if (desktopEngine()) {
      const browser = document.createElement('details');
      browser.className = 'studio-tools';
      browser.innerHTML = `<summary>Large library browser</summary>
       <button class="btn">Add folder and subfolders</button>
       <select aria-label="Indexed folder"><option value="">All saved folders</option></select>
       <button class="btn" disabled>Refresh folder</button>
       <button class="btn" disabled>Forget folder</button>
       <small>Local snapshots include file paths. Refresh after changing files. Offline files remain searchable.</small>
       <input type="search" placeholder="Filter model paths" aria-label="Filter model paths">
       <select aria-label="Model format" data-format>
        <option value="">All formats</option><option value="stl">STL</option>
        <option value="zip">ZIP</option><option value="3mf">3MF</option><option value="obj">OBJ</option><option value="glb">GLB</option>
       </select>
       <label>Minimum MiB<input type="number" min="0" step="any" data-min></label>
       <label>Maximum MiB<input type="number" min="0" step="any" data-max></label>
       <select aria-label="Saved library searches" data-searches></select>
       <button class="btn">Save search</button><button class="btn" disabled>Remove search</button>
       <output></output><div></div>
       <button class="btn" disabled>Previous</button><button class="btn" disabled>Next</button>`;
      search.before(browser);
      const [scanTree, refresh, forget, saveSearch, removeSearch, prev, next] = browser.querySelectorAll('button');
      const roots = browser.querySelector('select'),
        field = browser.querySelector('input'),
        status = browser.querySelector('output'),
        list = browser.querySelector('div');
      const format = browser.querySelector('[data-format]');
      const minimum = browser.querySelector('[data-min]');
      const maximum = browser.querySelector('[data-max]');
      const searches = browser.querySelector('[data-searches]');
      const searchKey = 'studio.library.queries.v1';
      const saved = () => JSON.parse(localStorage.getItem(searchKey) || '[]');
      const renderSearches = (selected = '') => {
        searches.replaceChildren(new Option('Saved searches · all locations', ''));
        for (const entry of saved()) searches.add(new Option(entry.name, entry.name));
        searches.value = selected;
        removeSearch.disabled = !searches.value;
      };
      refreshQueries=renderSearches;
      renderSearches();
      saveSearch.onclick = () => run(async () => {
        const name = prompt('Name this search. It can be used in any indexed folder.')?.trim();
        if (!name) return;
        const entries = saved();
        if (entries.some(e => e.name === name) && !confirm('Replace the saved search “' + name + '”?')) return;
        const entry = { name, query: field.value, format: format.value, min: minimum.value, max: maximum.value };
        localStorage.setItem(searchKey, JSON.stringify([...entries.filter(e => e.name !== name), entry]));
        renderSearches(name);
      });
      removeSearch.onclick = () => run(async () => {
        localStorage.setItem(searchKey, JSON.stringify(saved().filter(e => e.name !== searches.value)));
        renderSearches();
      });
      searches.onchange = () => {
        const entry = saved().find(e => e.name === searches.value);
        field.value = entry?.query ?? '';
        format.value = entry?.format ?? '';
        minimum.value = entry?.min ?? '';
        maximum.value = entry?.max ?? '';
        removeSearch.disabled = !entry;
        offset = 0;
        run(showPage);
      };
      const watch = document.createElement('button'), preview = document.createElement('button');
      watch.className = preview.className = 'btn';
      watch.textContent = 'Watch selected folder';
      preview.textContent = 'Index ZIPs and build previews on page';
      browser.append(watch,preview);
      const resetSimilar=document.createElement('button');
      resetSimilar.className='btn';
      resetSimilar.textContent='Clear shape filter';
      resetSimilar.hidden=true;
      browser.append(resetSimilar);
      let similarTo=null;
      resetSimilar.onclick=()=>{
        similarTo=null;
        resetSimilar.hidden=true;
        offset=0;
        run(showPage);
      };
      async function reconnectMoved(folder) {
        const cards=(await read('cards')).filter(c=>c.folder===folder && c.hash);
        if(!cards.length)return;
        const files=await listModelsInFolder(folder);
        const paths=new Set(files.map(m=>m.path));
        const missing=cards.filter(c=>!paths.has(c.path));
        if(!missing.length)return;
        const moved=await reconcile(missing,files,path=>invoke('file_digest',{path}));
        for (const card of moved)await refreshCard(card,null,false);
        if(moved.length)await refreshCards();
      }
      let activeRoot, polling, visible=[];
      watch.onclick=()=>run(async()=>{
        if (activeRoot) {
          await invoke('catalog_watch',{action:'stop',folder:activeRoot});
          activeRoot=null;
          clearInterval(polling);
          watch.textContent='Watch selected folder';
          return;
        }
        if(!roots.value) throw Error('Select an indexed folder first');
        await invoke('catalog_watch',{action:'start',folder:roots.value});
        activeRoot=roots.value;
        watch.textContent='Stop watching '+activeRoot;
        let busy=false, retry=false;
        polling=setInterval(async()=>{
          if(busy || scanTree.disabled || !activeRoot) return;
          busy=true;
          const folder=activeRoot;
          try {
            if(retry || await invoke('catalog_watch',{action:'poll',folder})){
              await invoke('catalog_scan',{folder});
              await reconnectMoved(folder);
              if(browser.open) await showPage();
              retry=false;
            }
          } catch(e) {
            retry=true;
            status.textContent='Snapshot retained · '+String(e);
          } finally {busy=false}
        },5000);
      });
      preview.onclick=()=>run(async()=>{
        const request=requestId;
        preview.disabled=true;
        let failed=0;
        try {
          for (const row of visible) {
            if(request!==requestId || !browser.open)break;
            if(row.image || !/\.(stl|3mf|zip)$/i.test(row.path))continue;
            status.textContent='Indexing '+row.path.split(/[\\/]/).at(-1);
            try {await invoke(/\.zip$/i.test(row.path)?'archive_models':'catalog_preview',{path:row.path})}
            catch {failed++}
          }
          if(request===requestId) {
            await showPage();
            if(failed)status.textContent+=' · '+failed+' previews or archives skipped';
          }
        } finally {preview.disabled=false}
      });
      async function browseZip(path,button) {
        if(button.nextElementSibling?.dataset.members){button.nextElementSibling.remove();return}
        const rows=await invoke('archive_models',{path});
        const host=document.createElement('div');
        host.dataset.members='true';
        const filter=document.createElement('input'), items=document.createElement('div');
        filter.placeholder=rows.length+' models · filter archive';
        host.append(filter,items);
        filter.oninput=()=>{
          items.replaceChildren();
          for(const {name,index} of rows.filter(r=>r.name.toLowerCase().includes(filter.value.toLowerCase())).slice(0,100)){
            const open=document.createElement('button');
            open.className='btn';
            open.textContent=name;
            open.onclick=()=>run(async()=>{
              const bytes=await invoke('archive_open',{path,index,name});
              const {object}=await viewer.parseModelData(new Uint8Array(bytes).buffer,name);
              sceneManager.mutate(()=>viewer.addObject(object,name,{select:true}),'Import archive model');
              viewer.fitCamera();
              activateSection('build');
            });
            items.append(open);
          }
        };
        filter.oninput();
        button.after(host);
        return 'Showing up to 100 matches. Filter to narrow results.';
      }
      let offset = 0,
        requestId = 0,
        timeout;
      async function showPage(folder = roots.value) {
        const n = ++requestId;
        const filters = {
          similarTo, format: format.value, minBytes: Math.ceil(Number(minimum.value) * 1048576),
          maxBytes: maximum.value === '' ? null : Math.floor(Number(maximum.value) * 1048576),
        };
        if (!minimum.checkValidity() || !maximum.checkValidity() ||
            (filters.maxBytes !== null && filters.minBytes > filters.maxBytes)) {
          status.textContent = 'Choose a nonnegative range with the maximum at least the minimum.';
          prev.disabled = next.disabled = true;
          list.replaceChildren();
          return;
        }
        const result = await invoke('catalog_page', { query: field.value, offset, root: folder || null, filters });
        if (n !== requestId) return;
        roots.replaceChildren(new Option('All saved folders', ''));
        for (const row of result.roots) {
          roots.add(new Option(row.path + ' · ' + new Date(row.time * 1000).toLocaleString(), row.path));
        }
        roots.value = folder;
        refresh.disabled = forget.disabled = !roots.value;
        status.textContent =
          result.total + ' matching of ' + result.indexed + ' files · ' + result.skipped + ' read errors';
        prev.disabled = !offset;
        next.disabled = offset + result.rows.length >= result.total;
        list.replaceChildren();
        visible=result.rows;
        for (const row of result.rows) {
          const button = document.createElement('button');
          button.className = 'library-card';
          button.title = row.path;
          button.textContent =
            row.path.split(/[\\\\/]/).at(-1) + ' · ' + (row.size / 1048576).toFixed(2) + ' MiB';
          if(row.image){
            const img=new Image();
            img.src='data:image/png;base64,'+row.image;
            img.alt='';
            button.prepend(img);
            if(row.similar>1)button.append(' · '+row.similar+' similar shapes (including this one)');
          }
          button.onclick = () =>
            run(async () => {
              if(/\.zip$/i.test(row.path))return browseZip(row.path,button);
              await loadModelFromPath(row.path);
              activateSection('build');
            });
          list.append(button);
          if(row.similar>1 && !similarTo){
            const related=document.createElement('button');
            related.className='btn';
            related.textContent='Compare similar shapes';
            related.onclick=()=>{
              similarTo=row.path;
              resetSimilar.hidden=false;
              field.value=format.value=minimum.value=maximum.value=searches.value='';
              offset=0;
              run(()=>showPage(''));
            };
            list.append(related);
          }
        }
      }
      async function update(folder, remove = false) {
        if (!folder) return;
        ++requestId;
        clearTimeout(timeout);
        scanTree.disabled = refresh.disabled = forget.disabled = roots.disabled = field.disabled =
          format.disabled = minimum.disabled = maximum.disabled = searches.disabled = prev.disabled = next.disabled = true;
        status.textContent = remove ? 'Removing index…' : 'Indexing model paths locally…';
        try {
          if(remove && activeRoot===folder) watch.click();
          await invoke(remove ? 'catalog_forget' : 'catalog_scan', { folder });
          if(!remove)await reconnectMoved(folder);
          offset = 0;
          await showPage(remove ? '' : folder);
        } catch (error) {
          await showPage();
          status.textContent = String(error) + ' · ' + status.textContent;
        } finally {
          scanTree.disabled = roots.disabled = field.disabled = false;
          format.disabled = minimum.disabled = maximum.disabled = searches.disabled = false;
          refresh.disabled = forget.disabled = !roots.value;
        }
      }
      scanTree.onclick = () => run(async () => update(await pickFolder()));
      refresh.onclick = () => run(() => update(roots.value));
      forget.onclick = () => {
        if (confirm('Forget this local index? Files will stay on disk.\n' + roots.value))
          run(() => update(roots.value, true));
      };
      roots.onchange = () => { offset = 0; run(showPage); };
      browser.ontoggle = () => {
        if (browser.open && !scanTree.disabled) run(showPage);
      };
      format.onchange = minimum.oninput = maximum.oninput = field.oninput = () => {
        searches.value = '';
        removeSearch.disabled = true;
        clearTimeout(timeout);
        offset = 0;
        timeout = setTimeout(() => run(showPage), 200);
      };
      prev.onclick = () => {
        offset = Math.max(0, offset - 60);
        run(showPage);
      };
      next.onclick = () => {
        offset += 60;
        run(showPage);
      };
    }
    const scan = document.createElement('button');
    scan.className = 'btn';
    scan.textContent = 'Index a model folder';
    search.before(scan);
    let scanning = false;
    let watched, timer;
    const monitor = document.createElement('button');
    monitor.className = 'btn';
    monitor.textContent = 'Watch last indexed folder';
    search.before(monitor);
    monitor.onclick = () =>
      run(async () => {
        if (timer) {
          clearInterval(timer);
          timer = null;
          monitor.textContent = 'Watch last indexed folder';
          return 'Folder watch stopped';
        }
        if (!watched) throw Error('Index a folder first');
        timer = setInterval(() => {
          if (!scanning) scanFolder(watched);
        }, 60000);
        monitor.textContent = 'Stop watching folder';
        return 'Checking this folder every minute while Studio is open';
      });
    scan.onclick = () => scanFolder();
    function scanFolder(refreshFolder) {
      if (scanning) {
        scanning = false;
        scan.disabled = true;
        return;
      }
      run(async () => {
        const folder = refreshFolder || (await pickFolder());
        if (!folder || scanning) return;
        watched = folder;
        const models = await listModelsInFolder(folder);
        const cards = await read('cards');
        const candidates = cards.filter((c) => c.volCm3 > 0 && c.areaCm2 > 0);
        const shapes = new Map(cards.filter((c) => c.fingerprint).map((c) => [c.fingerprint, c]));
        let matches = 0;
        const hashes = new Set(cards.map((c) => c.hash));
        const existing = new Map(cards.map((c) => [c.path, c]));
        const paths = new Set(models.map((m) => m.path));
        const missing = new Map(
          cards.filter((c) => c.folder === folder && !paths.has(c.path)).map((c) => [c.hash, c]),
        );
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:-2000px;width:320px;height:240px';
        document.body.append(host);
        let stage;
        let duplicates = 0,
          failed = 0,
          indexed = 0;
        try {
          scanning = true;
          scan.textContent = 'Cancel indexing';
          stage = new Viewer(host);
          stage.init();
          stage.renderer.setAnimationLoop(null);
          stage.renderer.setPixelRatio(1);
          stage.scene.add(new THREE.HemisphereLight(0xffffff, 0x777799, 2));
          const light = new THREE.DirectionalLight(0xffffff, 2);
          light.position.set(4, 6, 3);
          stage.scene.add(light);
          stage.importScale = viewer.importScale;
          for (const model of models) {
            if (!scanning) break;
            $('studio-message').textContent = 'Indexing ' + model.name;
            try {
              const old = existing.get(model.path);
              if (refreshFolder && old && old.size === model.size && old.modifiedMs === model.modifiedMs) {
                indexed++;
                continue;
              }
              const record = desktopEngine()
                ? new Uint8Array(await invoke('index_model', { path: model.path }))
                : null;
              const bytes = record ? record.subarray(32) : await readModelBytes(model.path);
              const digest = record ? record.subarray(0, 32) : await crypto.subtle.digest('SHA-256', bytes);
              const hash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join(
                '',
              );
              if (old?.hash === hash && old.fingerprint && old.folder && old.areaCm2) {
                if (old.modifiedMs !== model.modifiedMs)
                  await update({ ...old, ...model, folder }, null, false);
                indexed++;
                continue;
              }
              if (!old && missing.has(hash)) {
                const prior = missing.get(hash);
                await update({ ...prior, ...model, folder, time: Date.now() }, null, false);
                missing.delete(hash);
                indexed++;
                continue;
              }
              if (hashes.has(hash) && !old) {
                duplicates++;
                continue;
              }
              await stage.loadModel(record ? bytes.slice().buffer : bytes.buffer, model.name);
              const fingerprint = record
                ? new TextDecoder().decode((await runEngine('fingerprint', { objects: [stage.model] })).bytes)
                : null;
              const similar = shapes.get(fingerprint);
              const match = similar && similar.path !== model.path;
              if (match) matches++;
              if (fingerprint && !similar) shapes.set(fingerprint, model);
              const report = await inspectObject(stage.model);
              const { volCm3, areaCm2 } = report;
              const near =
                !match &&
                candidates.find(
                  (c) =>
                    c.path !== model.path &&
                    Math.abs(c.volCm3 - volCm3) < 0.01 * volCm3 &&
                    Math.abs(c.areaCm2 - areaCm2) < 0.02 * areaCm2,
                );
              if (near) matches++;
              candidates.push({ ...model, volCm3, areaCm2 });
              const image = await createImageBitmap(await stage.captureFrameSized(320, 240));
              const canvas = document.createElement('canvas');
              canvas.width = 320;
              canvas.height = 240;
              canvas.getContext('2d').drawImage(image, 0, 0);
              image.close();
              const dimensions = Object.values(report.dims)
                .map((v) => v.toFixed(1))
                .join(' × ');
              const info =
                dimensions +
                ' mm · ' +
                report.tris +
                ' tris · ' +
                report.edges.boundary +
                ' open edges' +
                (match
                  ? ' · Same fingerprint as ' + similar.name
                  : near
                    ? ' · Similar area and volume to ' + near.name + ' · review separately'
                    : '');
              await update(
                {
                  id: old?.id || crypto.randomUUID(),
                  name: model.name,
                  path: model.path,
                  volCm3,
                  areaCm2,
                  folder,
                  size: model.size,
                  modifiedMs: model.modifiedMs,
                  hash,
                  fingerprint,
                  tags: old?.tags ?? $('library-tags').value,
                  favorite: old?.favorite || false,
                  time: Date.now(),
                  info,
                  image: canvas.toDataURL('image/webp'),
                },
                null,
                false,
              );
              hashes.add(hash);
              indexed++;
            } catch (error) {
              failed++;
              if (error.name === 'QuotaExceededError') throw error;
            }
          }
          return (
            indexed +
            ' indexed · ' +
            duplicates +
            ' duplicates · ' +
            matches +
            ' possible shape matches · ' +
            failed +
            ' failed'
          );
        } finally {
          stage?.dispose();
          host.remove();
          scanning = false;
          scan.disabled = false;
          scan.textContent = 'Index a model folder';
          await list();
        }
      });
    }
  }
  search.oninput = () => run(list);
  document.addEventListener('workspace', (e) => {
    if (e.detail === 'library') run(list);
  });
}
