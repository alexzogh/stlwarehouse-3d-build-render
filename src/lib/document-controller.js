import { compressProject, loadProjectIntoViewer, readProject } from './project.js';
import {
  pickProjectFile, readModelBytes, saveAutosave, loadAutosave, hasAutosave,
} from './tauri.js';

const $ = id => document.getElementById(id);

export function installDocumentController({
  viewer, sceneManager, inTauri, setStatus, saveBytes, baseName,
  bedMmPerUnit, refreshBed, refreshAll, refreshObjectList,
}) {
  let projectDirty = false;
  let revision = 0;
  function markEdited() {
    revision++;
    projectDirty = true;
  }

  function projectFields() {
    return [...document.querySelectorAll('input[id],select[id]')].filter(el =>
      /^(bed-|raft-mm|icut-bed|texture-|custom-|ao-|ground-shadow|lighting-|envmap-|material-mode|pbr-|bg-|background-type|exposure|tone-mapping|profile-)/.test(el.id)
      && el.type !== 'file');
  }
  function projectBytes() {
    const settings = Object.fromEntries(projectFields().map(el =>
      [el.id, el.type === 'checkbox' ? el.checked : el.value]));
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    const image = viewer.renderer.domElement;
    canvas.height = Math.max(1,Math.round(256 * image.height / (image.width || 1)));
    viewer._render();
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return compressProject(viewer, { mmPerUnit: bedMmPerUnit(), settings, thumbnail: canvas.toDataURL('image/webp') });
  }
  async function restoreProject(bytes, label) {
    const parsed = await readProject(bytes);
    if (!label && (viewer.getObjects().length || revision)) return;
    const apply = () => loadProjectIntoViewer(viewer, bytes, { parsed, restore(meta) {
      for (const el of projectFields()) {
        const value = meta.settings?.[el.id];
        if (value == null) continue;
        if (el.type === 'checkbox') el.checked = value;
        else el.value = value;
      }
      $('bed-mm-per-unit').value = meta.mmPerUnit ?? 10;
      $('raft-mm-per-unit').value = $('thread-scale').value = meta.mmPerUnit ?? 10;
      refreshBed();
      refreshAll().catch(console.error);
    } });
    return label ? sceneManager.mutate(apply,label) : apply();
  }
  document.addEventListener('change', event => {
    if (projectFields().includes(event.target)) markEdited();
  });

  $('btn-project-save').addEventListener('click', async () => {
    const button = $('btn-project-save');
    button.disabled = true;
    try {
      if (!sceneManager.list().length) return setStatus($('project-status'), 'Scene is empty', true);
      setStatus($('project-status'), 'Saving…');
      const savedRevision = revision;
      const bytes = await projectBytes();
      const saved = await saveBytes(bytes, 'project.swh');
      if (saved && revision === savedRevision) projectDirty = false;
      setStatus($('project-status'), saved ? `Saved: ${saved}` : 'Cancelled');
    } catch (e) {
      setStatus($('project-status'), 'Save failed: ' + e.message, true);
    } finally { button.disabled = false; }
  });

  async function openProjectPath(path) {
    setStatus($('project-status'), 'Opening…');
    const bytes = await readModelBytes(path);
    await restoreProject(bytes, 'Open project');
    projectDirty = false;
    setStatus($('project-status'), `Opened: ${baseName(path)} (${sceneManager.list().length} objects)`);
  }

  $('btn-project-open').addEventListener('click', async () => {
    try {
      if (!inTauri) {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.swh';
        input.onchange = async () => {
          const file = input.files[0];
          if (!file) return;
          try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            await restoreProject(bytes, 'Open project');
            projectDirty = false;
            setStatus($('project-status'), 'Opened ' + file.name);
          } catch (error) { setStatus($('project-status'), error.message, true); }
        };
        input.click();
        return;
      }
      const path = await pickProjectFile();
      if (!path) return;
      await openProjectPath(path);
    } catch (e) {
      setStatus($('project-status'), `Open failed: ${e.message}`, true);
    }
  });

  const AUTOSAVE_INTERVAL_MS = 2 * 60 * 1000;

  function startAutosave() {
    let saving = false;
    setInterval(async () => {
      if (saving || !inTauri || !$('autosave-enabled').checked || !projectDirty) return;
      if (!sceneManager.list().length) return;
      saving = true;
      try {
        const savedRevision = revision;
        const bytes = await projectBytes();
        await saveAutosave(bytes);
        if (revision === savedRevision) projectDirty = false;
        setStatus($('project-status'), 'Autosaved');
      } catch (error) {
        setStatus($('project-status'), 'Autosave failed: ' + error.message, true);
      } finally { saving = false; }
    }, AUTOSAVE_INTERVAL_MS);
  }

  async function restoreAutosaveIfNeeded() {
    if (!inTauri) return;
    try {
      if (!(await hasAutosave())) return;
      for (const previous of [false, true]) {
        try {
          const bytes = await loadAutosave(previous);
          if (viewer.getObjects().length || revision) return;
          const n = await restoreProject(bytes);
          if (!n) return;
          refreshObjectList();
          const source = previous ? 'previous recovery copy' : 'autosave';
          setStatus($('project-status'), 'Restored ' + source + ' (' + n + ' objects)');
          return;
        } catch (error) {
          if (previous) throw error;
        }
      }
    } catch (error) {
      setStatus($('project-status'), 'Recovery failed: ' + error.message, true);
    }
  }
  return { markEdited, projectBytes, restoreProject, openProjectPath, startAutosave, restoreAutosaveIfNeeded };
}
