import { listModelsInFolder, readModelBytes, saveBatchOutput } from './tauri.js';
import { invoke } from '@tauri-apps/api/core';
import { desktopEngine } from './engine.js';
import { digest } from './revisions.js';
import { render360Video } from './export.js';

export const BatchActions = {
  SCREENSHOT: 'screenshot',
  VIDEO360: 'video360',
};

export const BatchActionLabels = {
  [BatchActions.SCREENSHOT]: 'Create an image',
  [BatchActions.VIDEO360]: 'Create a 360',
};

// Run the batch loop over every model in `folder`.
//
// options:
//   folder      - directory containing .stl/.obj/.glb/.3mf files
//   actions     - array of BatchActions to run on each model
//   viewer      - Viewer instance (loads each model in turn)
//   applyPreset - optional () => void applied after each model loads
//   videoOptions- options passed to render360Video (duration/fps/size)
//   onModelStart(model, index, total)
//   onModelProgress(model, index, total, phase, ratio)
//   onModelDone(model, index, total, outputs)
//   onModelError(model, index, total, error)
//   signal      - AbortSignal to cancel the batch
const historyKey = 'studio.batch.v1';
export async function batchHistory() {
  if (desktopEngine()) {
    const saved = await invoke('queue_load', {});
    if (saved.length >= 8) return saved;
    const ids = new Set(saved.map(job => job.output));
    const legacy = JSON.parse(localStorage.getItem(historyKey) || '[]');
    return [...saved, ...legacy.filter(job => !ids.has(job.output))].slice(0, 8);
  }
  return JSON.parse(localStorage.getItem(historyKey) || '[]');
}

export async function intact(proof, path, hashFile) {
  if (!proof?.outputs?.length) return false;
  try {
    if ((await hashFile(path)) !== proof.input) return false;
    for (const file of proof.outputs) if ((await hashFile(file.path)) !== file.hash) return false;
    return true;
  } catch {
    return false;
  }
}

export async function prepareBatch(folder, models, actions, mode, settings) {
  const history = await batchHistory();
  const key = JSON.stringify([folder, actions, settings]);
  const previous = history.find((job) => job.key === key);
  const id = (model) => JSON.stringify([model.name, model.size, model.modifiedMs]);
  if (mode !== 'new' && !previous) throw Error('No matching batch for this folder and preset');
  const job =
    mode === 'new'
      ? {
          key,
          folder,
          started: Date.now(),
          items: {},
          output: folder + '/Studio renders/' + crypto.randomUUID(),
        }
      : previous;
  job.proofs ??= {};
  if (mode === 'resume' && desktopEngine()) {
    for (const m of models) {
      if (
        job.items[id(m)] === 'done' &&
        !(await intact(job.proofs[id(m)], m.path, (path) => invoke('file_digest', { path })))
      ) {
        delete job.items[id(m)];
        delete job.proofs[id(m)];
      }
    }
  }
  const pending = models.filter((m) =>
    mode === 'retry' ? job.items[id(m)] === 'failed' : job.items[id(m)] !== 'done',
  );
  if (!pending.length) throw Error('No matching models to process');
  const recent = [job, ...history.filter((item) => item !== job)].slice(0, 8);
  const persist = () => localStorage.setItem(historyKey, JSON.stringify(recent));
  if (desktopEngine()) await invoke('queue_start', {job});
  else persist();
  return {
    models: pending,
    outputFolder: job.output,
    async record(model, status, proof) {
      if (desktopEngine()) {
        await invoke('queue_record', {id: job.output, model: id(model), status, proof: proof ?? null});
        return;
      }
      if (proof) job.proofs[id(model)] = proof;
      job.items[id(model)] = status;
      persist();
    },
  };
}

export async function runBatch(options) {
  const {
    folder,
    actions = [BatchActions.SCREENSHOT],
    viewer,
    applyPreset,
    videoOptions = {},
    onModelStart,
    onModelProgress,
    onModelDone,
    onModelError,
    signal,
  } = options;

  const models = options.models ?? (await listModelsInFolder(folder));
  const results = [];
  const outputFolder = options.outputFolder ?? folder + '/Studio renders/' + crypto.randomUUID();

  for (let i = 0; i < models.length; i++) {
    if (signal?.aborted) break;
    const model = models[i];
    if (desktopEngine() && options.reserveBytes > 0) {
      const available = await invoke('memory_available');
      if (available < options.reserveBytes + model.size)
        throw Error('Batch paused before ' + model.name + ' · ' + Math.floor(available / 1048576) +
          ' MiB RAM available. Free memory or lower the reserve, then choose Resume.');
    }
    onModelStart?.(model, i, models.length);

    const outputs = [];
    try {
      // 1. Load the model.
      onModelProgress?.(model, i, models.length, 'load', 0);
      if (model.size > options.maxBytes) throw Error('Input exceeds configured batch file limit');
      const bytes = await readModelBytes(model.path);
      if (bytes.byteLength > options.maxBytes) throw Error('Input exceeds configured batch file limit');
      const input = desktopEngine() ? await digest(bytes) : null;
      async function save(action, name, data) {
        const path = await saveBatchOutput(outputFolder, name, data);
        const hash = desktopEngine() ? await digest(data) : null;
        if (hash && hash !== (await invoke('file_digest', { path })))
          throw Error('Output verification failed');
        outputs.push({ action, path, hash });
      }
      await viewer.loadModel(bytes.buffer, model.name);
      await applyPreset?.();
      onModelProgress?.(model, i, models.length, 'load', 1);

      function frame(view, aspect = 1) {
        viewer.setViewPreset(view);
        const camera = viewer.camera,
          target = viewer.controls.target;
        const radius = viewer.modelBBox.min.distanceTo(viewer.modelBBox.max) / 2;
        const distance =
          (1.1 * radius) / Math.sin(Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.min(1, aspect)));
        camera.position.sub(target).setLength(distance).add(target);
        viewer.controls.update();
      }
      // 2. Run each action.
      for (const action of actions) {
        if (signal?.aborted) break;

        if (action === BatchActions.SCREENSHOT) {
          const shots = options.shots;
          for (const view of shots?.views || ['render']) {
            if (signal?.aborted) break;
            if (shots) frame(view, shots.size/(shots.height||shots.size));
            const blob = shots
              ? await viewer.captureFrameSized(shots.size, shots.height||shots.size)
              : await viewer.captureFrame();
            if (!blob) throw Error('Screenshot capture failed');
            const stem = model.name + '-' + (shots?.prefix || '') + view;
            await save(action, stem + '.png', new Uint8Array(await blob.arrayBuffer()));
            if (shots) {
              frame(view);
              const thumb = await viewer.captureFrameSized(256, 256);
              await save(action, stem + '-thumb.png', new Uint8Array(await thumb.arrayBuffer()));
            }
          }
          onModelProgress?.(model, i, models.length, action, 1);
        } else if (action === BatchActions.VIDEO360) {
          if (options.shots) frame('iso', videoOptions.width / videoOptions.height || 1);
          const mp4 = await render360Video(viewer, {
            ...videoOptions,
            onProgress: (ratio) => {
              if (signal?.aborted) throw Error('Cancelled');
              onModelProgress?.(model, i, models.length, action, ratio);
            },
          });
          const name = model.name + '-' + (options.shots?.prefix || '') + '360.mp4';
          await save(action, name, mp4);
        }
      }

      if (signal?.aborted) break;
      await options.record?.(model, 'done', { input, outputs });
      onModelDone?.(model, i, models.length, outputs);
      results.push({ model, ok: true, outputs });
    } catch (e) {
      if (signal?.aborted) break;
      await options.record?.(model, 'failed');
      onModelError?.(model, i, models.length, e);
      results.push({ model, ok: false, error: String(e?.message ?? e) });
    }
  }

  return results;
}
