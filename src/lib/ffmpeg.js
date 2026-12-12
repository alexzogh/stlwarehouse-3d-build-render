// ffmpeg.wasm 0.12 single-thread loader (main-thread, no SharedArrayBuffer/COEP).
// Core files are served from /ffmpeg/ffmpeg-core.js and /ffmpeg/ffmpeg-core.wasm.

const CORE_BASE = '/ffmpeg/';

let ffmpegInstance = null;
let loadingPromise = null;
let onProgress = null;
let totalFrames = 0;
let debug = false;

export function setProgressCallback(cb) {
  onProgress = cb ?? null;
}

export function setFrameContext({ total = 0, debug: d = false } = {}) {
  totalFrames = total;
  debug = d;
}

function reportProgress(ratio) {
  const clamped = Math.max(0, Math.min(1, ratio));
  onProgress?.(clamped);
}

function handleLog(message) {
  if (totalFrames > 0) {
    const m = message.match(/frame=\s*(\d+)/);
    if (m) {
      const frame = Number.parseInt(m[1], 10);
      reportProgress(frame / totalFrames);
    }
  }
  if (debug) console.log('[ffmpeg]', message);
}

async function loadCore() {
  const coreURL = `${CORE_BASE}ffmpeg-core.js`;
  const wasmURL = `${CORE_BASE}ffmpeg-core.wasm`;
  const { default: createFFmpegCore } = await import(/* @vite-ignore */ coreURL);
  // The core's internal locateFile() parses mainScriptUrlOrBlob as
  // "URL#base64(JSON{wasmURL,workerURL})" and atob()s the fragment.
  // Passing a bare URL makes it atob() the whole URL and throw, so
  // encode the asset URLs in the fragment the core expects.
  const meta = btoa(JSON.stringify({ wasmURL, workerURL: wasmURL }));
  const ffmpeg = await createFFmpegCore({
    locateFile: (path) =>
      path.endsWith('.wasm') ? wasmURL : `${CORE_BASE}${path}`,
    mainScriptUrlOrBlob: `${coreURL}#${meta}`,
  });
  ffmpeg.setLogger?.(({ message }) => handleLog(message));
  ffmpeg.setProgress?.((p) => reportProgress(p?.progress ?? 0));
  return ffmpeg;
}

export async function loadFFmpeg() {
  if (ffmpegInstance) return ffmpegInstance;
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    ffmpegInstance = await loadCore();
    return ffmpegInstance;
  })();
  try { return await loadingPromise; } finally { loadingPromise = null; }
}

export function isLoaded() {
  return ffmpegInstance !== null;
}

export function writeFile(path, data) {
  if (!ffmpegInstance) throw new Error('FFmpeg not loaded');
  return ffmpegInstance.FS.writeFile(path, data);
}

export function readFile(path) {
  if (!ffmpegInstance) throw new Error('FFmpeg not loaded');
  return ffmpegInstance.FS.readFile(path, { encoding: 'binary' });
}

export function unlink(path) {
  if (!ffmpegInstance) throw new Error('FFmpeg not loaded');
  try {
    ffmpegInstance.FS.unlink(path);
  } catch (e) {
    // ignore missing files
  }
}

export function run(args) {
  if (!ffmpegInstance) return Promise.reject(new Error('FFmpeg not loaded'));
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        ffmpegInstance.reset?.();
        ffmpegInstance.exec(...args);
        resolve(ffmpegInstance.ret);
      } catch (error) {
        console.error('[ffmpeg] exec error', error);
        reject(error);
      }
    }, 0);
  });
}