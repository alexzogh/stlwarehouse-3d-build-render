// CSG client (feature: drive the CSG worker from the main thread).
//
// Spawns csg-worker.js on demand, multiplexes requests by id, and supports
// cancellation (terminate + respawn) so a long boolean/hollow can be aborted
// from the progress overlay. Input geometries are TRANSFERRED to the worker
// (their buffers are detached on this side), so callers must pass exclusively
// owned buffers — in practice the freshly-baked world-space geometry from
// bakeWorldGeometry, which is disposed after the operation anyway.
import CsgWorker from './csg-worker.js?worker';

import * as THREE from 'three';
import { desktopEngine } from '../engine.js';
import { nativeMeshes } from '../native-mesh.js';

let worker = null;
let nextId = 1;
const pending = new Map(); // id -> { resolve, reject }

function spawn() {
  if (worker) return worker;
  worker = new CsgWorker();
  worker.onmessage = (event) => {
    const { id, ok, positions, indices, error } = event.data || {};
    const entry = pending.get(id);
    if (!entry) return; // cancelled / stale
    pending.delete(id);
    if (ok) entry.resolve({ positions, indices });
    else entry.reject(new Error(error || 'CSG worker failed'));
  };
  worker.onerror = (event) => {
    const message = (event && event.message) || 'CSG worker error';
    for (const [, entry] of pending) entry.reject(new Error(message));
    pending.clear();
    worker = null;
  };
  return worker;
}

// Terminate the worker and reject everything in flight. The next runCsg call
// respawns a fresh worker. Safe to call when idle.
export function cancelCsg() {
  if (worker) {
    worker.terminate();
    worker = null;
  }
  for (const [, entry] of pending) entry.reject(new Error('cancelled'));
  pending.clear();
}

// Collect the transferable buffers from a payload's { a, b } geometry slots.
function collectTransfer(payload) {
  const list = [];
  for (const key of ['a', 'b']) {
    const g = payload[key];
    if (!g) continue;
    if (g.positions && g.positions.buffer) list.push(g.positions.buffer);
    if (g.indices && g.indices.buffer) list.push(g.indices.buffer);
  }
  return list;
}

// Run one CSG operation. payload is merged into the worker message and must
// include the geometry slot(s) `a` (and `b` for boolean) as { positions,
// indices } typed arrays. Returns a Promise<{ positions, indices }>.
export function runCsg(op, payload) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    if (desktopEngine()) {
      const {a,b,operation,...params}=payload;
      const objects = [a,b].filter(Boolean).map(part=>{
        const g=new THREE.BufferGeometry();
        g.setAttribute('position',new THREE.BufferAttribute(part.positions,3));
        if(part.indices) g.setIndex(new THREE.BufferAttribute(part.indices,1));
        return new THREE.Mesh(g);
      });
      nativeMeshes(operation||op,objects,params).then(({parts})=>{
        if (pending.delete(id)) resolve(parts[0]);
      }, error=>{ if(pending.delete(id)) reject(error); });
      return;
    }
    const w = spawn();
    const message = { id, op, ...payload };
    try {
      w.postMessage(message, collectTransfer(payload));
    } catch (e) {
      pending.delete(id);
      reject(e);
    }
  });
}