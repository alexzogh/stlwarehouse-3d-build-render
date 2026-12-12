import {
  listModelsInFolder,
  readModelFile,
  base64ToUint8Array,
  saveBatchOutput,
  uint8ArrayToBase64,
} from './tauri.js';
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

  const models = await listModelsInFolder(folder);
  const results = [];
  const outputFolder = folder + '/Studio renders/' + crypto.randomUUID();

  for (let i = 0; i < models.length; i++) {
    if (signal?.aborted) break;
    const model = models[i];
    onModelStart?.(model, i, models.length);

    const outputs = [];
    try {
      // 1. Load the model.
      onModelProgress?.(model, i, models.length, 'load', 0);
      const b64 = await readModelFile(model.path);
      const bytes = base64ToUint8Array(b64);
      await viewer.loadModel(bytes.buffer, model.name);
      await applyPreset?.();
      onModelProgress?.(model, i, models.length, 'load', 1);

      // 2. Run each action.
      for (const action of actions) {
        if (signal?.aborted) break;

        if (action === BatchActions.SCREENSHOT) {
          const blob = await viewer.captureFrame();
          if (!blob) throw new Error('Screenshot capture failed');
          const buf = new Uint8Array(await blob.arrayBuffer());
          const name = `${model.name}-render.png`;
          const path = await saveBatchOutput(outputFolder, name, uint8ArrayToBase64(buf));
          outputs.push({ action, path });
          onModelProgress?.(model, i, models.length, action, 1);
        } else if (action === BatchActions.VIDEO360) {
          const mp4 = await render360Video(viewer, {
            ...videoOptions,
            onProgress: (ratio) =>
              onModelProgress?.(model, i, models.length, action, ratio),
          });
          const name = `${model.name}-360.mp4`;
          const path = await saveBatchOutput(outputFolder, name, uint8ArrayToBase64(mp4));
          outputs.push({ action, path });
        }
      }

      if (signal?.aborted) break;
      onModelDone?.(model, i, models.length, outputs);
      results.push({ model, ok: true, outputs });
    } catch (e) {
      onModelError?.(model, i, models.length, e);
      results.push({ model, ok: false, error: String(e?.message ?? e) });
    }
  }

  return results;
}