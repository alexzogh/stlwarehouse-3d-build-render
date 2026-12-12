// Align & distribute (feature: align/distribute).
// Pure scene math: moves object positions so their world-space bounding boxes
// line up. Works on any list of top-level objects (multi-select aware).
import * as THREE from 'three';

// World-space bounding box of a top-level object.
export function objectWorldBox(obj) {
  const box = new THREE.Box3().setFromObject(obj);
  return box;
}

const AXIS_INDEX = { x: 0, y: 1, z: 2 };

// Align a set of objects along one axis.
// axis: 'x' | 'y' | 'z'; mode: 'min' | 'max' | 'center'.
// reference: 'selection' (bbox of the whole selection) or 'world'
//   (origin plane: min -> 0, max -> 0, center -> 0).
// Returns the number of objects moved.
export function alignObjects(objects, axis, mode, reference = 'selection') {
  if (objects.length < 2 && reference === 'selection') return 0;
  const i = AXIS_INDEX[axis];
  if (i === undefined) throw new Error(`Unknown axis: ${axis}`);

  let target;
  if (reference === 'world') {
    target = 0;
  } else {
    const union = new THREE.Box3();
    for (const obj of objects) union.union(objectWorldBox(obj));
    if (union.isEmpty()) return 0;
    target = mode === 'min' ? union.min.getComponent(i)
      : mode === 'max' ? union.max.getComponent(i)
        : (union.min.getComponent(i) + union.max.getComponent(i)) / 2;
  }

  let moved = 0;
  for (const obj of objects) {
    const box = objectWorldBox(obj);
    if (box.isEmpty()) continue;
    const current = mode === 'min' ? box.min.getComponent(i)
      : mode === 'max' ? box.max.getComponent(i)
        : (box.min.getComponent(i) + box.max.getComponent(i)) / 2;
    const delta = target - current;
    if (Math.abs(delta) < 1e-9) continue;
    obj.position.setComponent(i, obj.position.getComponent(i) + delta);
    moved++;
  }
  return moved;
}

// Distribute objects evenly along one axis: equal GAPS between consecutive
// bounding boxes (the classic "distribute spacing" behaviour). The first and
// last objects stay put; the middle ones slide so every gap matches.
// axis: 'x' | 'y' | 'z'. Returns the number of objects moved.
export function distributeObjects(objects, axis) {
  if (objects.length < 3) return 0;
  const i = AXIS_INDEX[axis];
  if (i === undefined) throw new Error(`Unknown axis: ${axis}`);

  // Sort by bbox min along the axis; remember the original order.
  const entries = objects.map((obj) => {
    const box = objectWorldBox(obj);
    return { obj, min: box.min.getComponent(i), max: box.max.getComponent(i) };
  });
  entries.sort((a, b) => a.min - b.min);

  const totalSpan = entries[entries.length - 1].max - entries[0].min;
  const totalSize = entries.reduce((s, e) => s + (e.max - e.min), 0);
  const gapCount = entries.length - 1;
  const gap = (totalSpan - totalSize) / gapCount;
  if (!Number.isFinite(gap)) return 0;

  let cursor = entries[0].min;
  let moved = 0;
  for (let k = 0; k < entries.length; k++) {
    const e = entries[k];
    const size = e.max - e.min;
    const desiredMin = cursor;
    const currentMin = e.min;
    const delta = desiredMin - currentMin;
    if (Math.abs(delta) > 1e-9) {
      e.obj.position.setComponent(i, e.obj.position.getComponent(i) + delta);
      moved++;
    }
    cursor = desiredMin + size + gap;
  }
  return moved;
}

// Center a set of objects on the world origin (XZ plane center + Y unchanged
// unless axis given): convenience used by the align panel's "center all" row.
export function centerObjects(objects, axes = ['x', 'z']) {
  let moved = 0;
  for (const axis of axes) moved += alignObjects(objects, axis, 'center', 'world');
  return moved;
}