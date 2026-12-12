import {invoke} from '@tauri-apps/api/core';
import {desktopEngine} from './engine.js';
import * as THREE from 'three';
import { saveOutputFile } from './tauri.js';
import * as ffmpeg from './ffmpeg.js';

// Base name of the currently loaded model (without extension).
export function modelBaseName(filename) {
  if (!filename) return 'model';
  return String(filename).replace(/\.[a-z0-9]+$/i, '');
}

// Capture a single PNG screenshot and save it via the native save dialog.
// scale > 1 supersamples the capture for higher resolution output.
export async function takeScreenshot(viewer, filename, scale = 1) {
  const blob = await viewer.captureFrame(scale);
  if (!blob) throw new Error('Screenshot capture failed');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const name = `${modelBaseName(filename)}-render.png`;
  return saveOutputFile(name, bytes);
}

export const VideoDefaults = {
  duration: 10, // seconds
  fps: 30,
  maxDuration: 60,
};

// Render a 360-degree turntable and return the encoded MP4 as a Uint8Array.
// options: { duration, fps, width, height, onProgress(ratio 0..1) }
let encoding = false;
export async function render360Video(viewer, options = {}) {
  if (encoding) throw Error('A video export is already running');
  encoding = true;
  try { return await encodeVideo(viewer, options); }
  finally {
    ffmpeg.setProgressCallback(null);
    encoding = false;
  }
}

async function encodeVideo(viewer, options) {
  const duration = Math.min(options.duration ?? VideoDefaults.duration, VideoDefaults.maxDuration);
  const fps = options.fps ?? VideoDefaults.fps;
  const totalFrames = Math.max(1, Math.round(duration * fps));

  const size = viewer.renderer.getSize(new THREE.Vector2());
  const width = options.width ?? size.x;
  const height = options.height ?? size.y;

  const onProgress = options.onProgress ?? (() => {});

  ffmpeg.setFrameContext({ total: totalFrames });
  ffmpeg.setProgressCallback((ratio) => onProgress(ratio));
  const native=desktopEngine() && await invoke('video_begin',{fps});
  let finished=false;
  if (!native) await ffmpeg.loadFFmpeg();

  const model = viewer.model;
  const startAngle = model?.rotation.y ?? 0;
  const frameName = (i) => `frame_${String(i).padStart(5, '0')}.png`;

  try {
    // 1. Capture frames (first half of progress).
    for (let i = 0; i < totalFrames; i++) {
      if (model) model.rotation.y = startAngle + (i / totalFrames) * Math.PI * 2;
      const blob = await viewer.captureFrameSized(width, height);
      if (!blob) throw new Error(`Frame ${i} capture failed`);
      const data = new Uint8Array(await blob.arrayBuffer());
      if(native) await invoke('video_frame',data);
      else ffmpeg.writeFile(frameName(i), data);
      onProgress(((i + 1) / totalFrames) * 0.5);
    }
    // Restore orientation.
    if (model) model.rotation.y = startAngle;

    if(native) {
      const data=new Uint8Array(await invoke('video_end',{cancel:false}));
      finished=true;
      onProgress(1);
      return data;
    }
    // 2. Encode with ffmpeg (second half of progress comes from ffmpeg itself).
    const ret = await ffmpeg.run([
      '-framerate', String(fps),
      '-i', 'frame_%05d.png',
      '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2',
      '-crf', '0',
      '-preset', 'medium',
      'out.mp4',
    ]);
    if (ret !== 0) throw new Error(`ffmpeg exited with code ${ret}`);

    // 3. Read result.
    return ffmpeg.readFile('out.mp4');
  } finally {
    if (model) model.rotation.y = startAngle;
    if (native) {
      if (!finished) await invoke('video_end',{cancel:true}).catch(()=>{});
    } else {
      for (let i = 0; i < totalFrames; i++) ffmpeg.unlink(frameName(i));
      ffmpeg.unlink('out.mp4');
    }
    ffmpeg.setProgressCallback(null);
  }
}

// Render a 360 video and save it via the native save dialog.
export async function create360Video(viewer, filename, options = {}) {
  const mp4 = await render360Video(viewer, options);

  const name = `${modelBaseName(filename)}-360.mp4`;
  return saveOutputFile(name, mp4);
}