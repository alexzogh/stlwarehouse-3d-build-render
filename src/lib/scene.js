// Scene management: object list, cloning, deletion, and snapshot-based
// undo/redo. Snapshots capture transforms + geometry buffers of every
// top-level object; destroyed objects are kept alive inside the snapshot so
// undo can re-add them without losing materials (incl. GLB originals).
import * as THREE from 'three';
import { eachMesh } from './build/meshops.js';

let nextId = 1;

// ---------------------------------------------------------------------------
// History — bounded snapshot stack
// ---------------------------------------------------------------------------
export class History {
  constructor(limit = 25, maxBytes = 512 * 1024 * 1024) {
    this.maxBytes = maxBytes;
    this.limit = limit;
    // Stack entries: { state, label, time }. Labels feed the undo timeline UI
    // (feature: command palette + history timeline).
    this.undoStack = [];
    this.redoStack = [];
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  // Push a snapshot of the current scene state with an optional label.
  push(state, label = 'Edit') {
    this.undoStack.push({ state, label: label || 'Edit', time: Date.now() });
    // Count shared snapshot buffers once. Always retain the newest edit.
    const seen = new Set();
    let bytes = 0;
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      for (const obj of this.undoStack[i].state.objects || []) {
        for (const { geometry } of obj.meshes) {
          if (seen.has(geometry)) continue;
          seen.add(geometry);
          bytes += geometry.index?.array.byteLength || 0;
          for (const attr of Object.values(geometry.attributes)) bytes += attr.array.byteLength;
        }
      }
      if (bytes > this.maxBytes || this.undoStack.length - i > this.limit) {
        this.undoStack.splice(0, Math.min(i + 1, this.undoStack.length - 1));
        break;
      }
    }
    this.redoStack.length = 0;
  }

  // `redoState` / `undoState` is a snapshot of the scene we are leaving behind,
  // captured by the caller just before restoring. The opposite stack must hold
  // that state — not the state being restored — otherwise redo would re-apply
  // the same snapshot undo just restored (a no-op) instead of returning to the
  // post-mutation scene. Falls back to the old behavior when omitted.
  undo(redoState = null) {
    if (!this.undoStack.length) return null;
    const entry = this.undoStack.pop();
    this.redoStack.push({
      state: redoState !== null ? redoState : entry.state,
      label: entry.label,
      time: entry.time,
    });
    return entry.state;
  }

  redo(undoState = null) {
    if (!this.redoStack.length) return null;
    const entry = this.redoStack.pop();
    this.undoStack.push({
      state: undoState !== null ? undoState : entry.state,
      label: entry.label,
      time: entry.time,
    });
    return entry.state;
  }

  // Timeline rows for the UI (feature: history timeline): oldest first.
  // `index` is the position in the undo stack; jumping to row k means undoing
  // (length - 1 - k) times so the scene matches the state right after that
  // entry's mutation.
  timeline() {
    return this.undoStack.map((e, i) => ({
      index: i,
      label: e.label,
      time: e.time,
      count: this.undoStack.length,
    }));
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}

// ---------------------------------------------------------------------------
// Snapshot capture / restore
// ---------------------------------------------------------------------------

// Capture the full scene state (detached geometry clones + transforms).
// Geometry is cloned at capture time so later in-place mutations — or full
// geometry swaps by build tools (subdivision, decimation, emboss) — cannot
// corrupt the snapshot.
// One immutable copy per geometry revision, shared across transform-only edits.
// Compare the buffers as some geometry tools write arrays without bumping version.
const snapshots = new WeakMap();
function sameAttribute(a, b) {
  if (!a || !b) return a === b;
  if (a.isInterleavedBufferAttribute || a.itemSize !== b.itemSize ||
      a.normalized !== b.normalized || a.count !== b.count ||
      a.array.constructor !== b.array.constructor) return false;
  for (let i = 0; i < a.array.length; i++) {
    if (a.array[i] !== b.array[i]) return false;
  }
  return true;
}

function snapshotGeometry(g) {
  const copy = snapshots.get(g);
  const keys = Object.keys(g.attributes);
  if (copy && keys.length === Object.keys(copy.attributes).length &&
      keys.every(key => sameAttribute(g.attributes[key], copy.attributes[key])) &&
      sameAttribute(g.index, copy.index) &&
      JSON.stringify(g.groups) === JSON.stringify(copy.groups) &&
      JSON.stringify(g.drawRange) === JSON.stringify(copy.drawRange)) return copy;
  const next = g.clone();
  snapshots.set(g, next);
  return next;
}

export function captureScene(viewer) {
  const objects = [];
  for (const obj of viewer.getObjects()) {
    const meshes = [];
    eachMesh(obj, (mesh) => {
      const g = mesh.geometry;
      if (!g || !g.getAttribute('position')) return;
      meshes.push({ mesh, geometry: snapshotGeometry(g) });
    });
    objects.push({
      ref: obj,
      name: obj.name,
      pos: obj.position.toArray(),
      quat: obj.quaternion.toArray(),
      scale: obj.scale.toArray(),
      visible: obj.visible,
      // Per-object overrides (feature: scene tree). Captured so undo/redo and
      // color changes round-trip correctly.
      matColor: obj.userData ? obj.userData.matColor ?? null : null,
      regions: obj.userData?.regions,
      box: obj.userData?.box,
      printMaterial: obj.userData?.printMaterial,
      locked: !!(obj.userData && obj.userData.locked),
      meshes,
    });
  }
  // Scene-tree order (feature: scene tree reorder) — restored on undo/redo.
  return { objects, order: viewer.getObjects() };
}

// Restore a previously captured state. Objects missing from the scene are
// re-added; each mesh's geometry is swapped back to a fresh clone of the
// captured one (snapshots stay immutable).
export function restoreScene(viewer, state) {
  const root = viewer._ensureRoot();
  const present = new Set(viewer.getObjects());

  for (const snap of state.objects) {
    let obj = snap.ref;
    if (!obj.parent || obj.parent !== root) {
      // Object was deleted after the snapshot — re-attach it.
      root.add(obj);
      obj.visible = snap.visible;
    }
    obj.name = snap.name;
    obj.userData.sceneName = snap.name;
    obj.position.fromArray(snap.pos);
    obj.quaternion.fromArray(snap.quat);
    obj.scale.fromArray(snap.scale);
    obj.visible = snap.visible;
    // Restore per-object overrides (feature: scene tree).
    if (snap.matColor != null) obj.userData.matColor = snap.matColor;
    else delete obj.userData.matColor;
    obj.userData.locked = !!snap.locked;
    obj.userData.printMaterial = snap.printMaterial;
    obj.userData.regions = snap.regions;
    obj.userData.box = snap.box;

    for (const m of snap.meshes) {
      const current = m.mesh.geometry;
      if (current && snapshotGeometry(current) === m.geometry) continue;
      const restored = m.geometry.clone();
      if (current && current !== restored) current.dispose();
      m.mesh.geometry = restored;
      snapshots.set(restored, m.geometry);
      if (!restored.attributes.normal) restored.computeVertexNormals();
      restored.computeBoundingBox();
      restored.computeBoundingSphere();
    }
  }

  // Remove objects that were added after the snapshot.
  for (const obj of [...present]) {
    const known = state.objects.some((s) => s.ref === obj);
    if (!known) {
      viewer.removeObject(obj);
    }
  }

  // Restore scene-tree order (feature: scene tree reorder). root.add() on an
  // existing child moves it to the end, so re-adding in snapshot order yields
  // exactly the captured sequence.
  if (Array.isArray(state.order)) {
    for (const ref of state.order) {
      if (ref.parent === root) root.add(ref);
    }
  }

  viewer.modelBBox.setFromObject(root);
  viewer.applyMaterial();
  if (viewer.groundShadow) viewer.updateShadowRig();
  viewer.setSelected(null);
}

// ---------------------------------------------------------------------------
// SceneManager — thin controller over viewer + history
// ---------------------------------------------------------------------------
export class SceneManager {
  constructor(viewer) {
    this.viewer = viewer;
    this.history = new History();
    this.onChanged = null; // () => void — refresh object list UI
    this._bvhTimer = null;
  }

  // Geometry-changing operations swap or mutate mesh geometry, which invalidates
  // any cached BVH. Schedule a debounced rebuild so picking stays fast on large
  // models without rebuilding on every intermediate change. The debounce
  // coalesces rapid successive mutations into a single build.
  _scheduleBVHRebuild() {
    if (this._bvhTimer) clearTimeout(this._bvhTimer);
    this._bvhTimer = setTimeout(() => {
      this._bvhTimer = null;
      this.viewer.buildBVHs();
    }, 250);
  }

  // Run a mutation with an automatic undo snapshot. `label` names the step in
  // the undo timeline (feature: history timeline).
  mutate(fn, label = 'Edit') {
    const before = captureScene(this.viewer);
    fn();
    this.history.push(before, label);
    this.modelBBoxRefresh();
    this._scheduleBVHRebuild();
    if (this.onChanged) this.onChanged();
  }

  // Complete a manually started batch mutation: the caller pushed the snapshot
  // via history.push(captureScene(...)) and did the work itself (possibly
  // async, with progress yields). This mirrors mutate()'s tail so derived
  // state and listeners stay consistent. Used by batch build ops.
  finishBatch() {
    this.modelBBoxRefresh();
    this._scheduleBVHRebuild();
    if (this.onChanged) this.onChanged();
  }

  modelBBoxRefresh() {
    const root = this.viewer.model;
    if (root) this.viewer.modelBBox.setFromObject(root);
  }

  undo() {
    if (!this.history.canUndo) return false;
    // Capture the current (post-mutation) scene so redo can return to it.
    const currentState = captureScene(this.viewer);
    const state = this.history.undo(currentState);
    if (state) {
      restoreScene(this.viewer, state);
      this._scheduleBVHRebuild();
      if (this.onChanged) this.onChanged();
    }
    return !!state;
  }

  redo() {
    if (!this.history.canRedo) return false;
    const currentState = captureScene(this.viewer);
    const state = this.history.redo(currentState);
    if (state) {
      restoreScene(this.viewer, state);
      this._scheduleBVHRebuild();
      if (this.onChanged) this.onChanged();
    }
    return !!state;
  }

  // Undo down to (and including the state before) history entry `index`
  // (feature: history timeline). Returns the number of undo steps taken.
  jumpToHistory(index) {
    const len = this.history.undoStack.length;
    const target = Math.max(0, Math.min(len - 1, index));
    const steps = len - 1 - target;
    let done = 0;
    for (let i = 0; i < steps; i++) {
      if (!this.undo()) break;
      done++;
    }
    return done;
  }

  // Move a top-level object up/down in the scene tree (feature: reorder).
  // direction: -1 (up) or +1 (down). Returns true when the order changed.
  moveObject(obj, direction) {
    const root = this.viewer.model;
    if (!root || !obj) return false;
    const kids = root.children;
    const i = kids.indexOf(obj);
    const j = i + direction;
    if (i < 0 || j < 0 || j >= kids.length) return false;
    this.mutate(() => {
      // Remove the object at its current index, then re-insert at the target
      // index. (Removing at `j` first would delete the neighbor instead — the
      // object lives at `i`.)
      kids.splice(i, 1);
      kids.splice(j, 0, obj);
    }, 'Reorder');
    return true;
  }

  // Deep-clone a top-level object (geometry buffers duplicated).
  cloneObject(obj) {
    const clone = obj.clone(true);
    delete clone.userData.revisionId;
    delete clone.userData.sourceId;
    if (clone.userData.box) clone.userData.box.id = THREE.MathUtils.generateUUID();
    clone.traverse((child) => {
      if (child.isMesh) {
        child.geometry = child.geometry.clone();
        // Keep the same material instance (shared) — build tools replace it.
      }
    });
    return clone;
  }

  cloneSelected() {
    const sel = this.viewer.selected;
    if (!sel) return null;
    let copy = null;
    this.mutate(() => {
      copy = this.cloneObject(sel);
      copy.position.x += 0.3;
      copy.position.z += 0.3;
      this.viewer.addObject(copy, `${sel.name} copy`);
    }, 'Duplicate');
    return copy;
  }

  // Delete the selection. Multi-select aware: removes every selected object
  // in ONE undoable step (feature: multi-select).
  deleteSelected() {
    const list = this.viewer.getSelectedList();
    if (!list.length) return false;
    this.mutate(() => {
      for (const obj of list) this.viewer.removeObject(obj);
    }, 'Delete');
    return true;
  }

  // Duplicate every selected object (one undoable step). Returns the copies.
  duplicateSelected() {
    const list = this.viewer.getSelectedList();
    if (!list.length) return [];
    const copies = [];
    this.mutate(() => {
      for (const sel of list) {
        const copy = this.cloneObject(sel);
        copy.position.x += 0.3;
        copy.position.z += 0.3;
        copy.name = `${sel.name || 'Object'} copy`;
        copy.userData.sceneName = copy.name;
        this.viewer.addObject(copy, copy.name, { normalize: false, select: false });
        copies.push(copy);
      }
    }, 'Duplicate');
    return copies;
  }

  renameSelected(name) {
    const sel = this.viewer.selected;
    if (!sel || !name) return;
    this.mutate(() => {
      sel.name = name;
      sel.userData.sceneName = name;
    });
  }

  // List for UI: [{ id, name, object }]
  list() {
    return this.viewer.getObjects().map((obj, i) => ({
      id: i,
      name: obj.userData.sceneName || obj.name || `Object ${i + 1}`,
      object: obj,
    }));
  }
}