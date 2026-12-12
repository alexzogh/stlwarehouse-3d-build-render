// Exploded view (feature: exploded view).
// Non-destructive: objects slide outward from the scene centroid along the
// vector from centroid to their own center. The caller stores the original
// positions and applies/restores offsets as the slider moves.
import * as THREE from 'three';
import { objectWorldBox } from './align.js';

// Compute explode offsets for a set of objects.
// factor: 0 = assembled, 1 = one object-diagonal of separation per object.
// Returns Map<object, THREE.Vector3> (offset to ADD to the current position).
export function computeExplodeOffsets(objects, factor = 1) {
  const offsets = new Map();
  if (!objects.length || factor === 0) return offsets;

  // Scene centroid (average of object centers) and a reference scale.
  const centers = objects.map((o) => objectWorldBox(o).getCenter(new THREE.Vector3()));
  const centroid = new THREE.Vector3();
  for (const c of centers) centroid.add(c);
  centroid.divideScalar(centers.length || 1);

  let refScale = 0;
  for (const o of objects) {
    const s = objectWorldBox(o).getSize(new THREE.Vector3());
    refScale = Math.max(refScale, s.x, s.y, s.z);
  }
  if (refScale <= 0) return offsets;

  for (let i = 0; i < objects.length; i++) {
    const dir = centers[i].clone().sub(centroid);
    const dist = dir.length();
    if (dist < 1e-6) {
      // Object sits at the centroid: push it up so it never stays buried.
      dir.set(0, 1, 0);
    } else {
      dir.divideScalar(dist);
    }
    // Spread proportional to rank so overlapping centers still separate.
    const spread = refScale * (0.6 + 0.4 * (i / Math.max(1, objects.length - 1)));
    offsets.set(objects[i], dir.multiplyScalar(spread * factor));
  }
  return offsets;
}

// Apply offsets to objects (positions are ADDED, not set).
export function applyExplode(objects, offsets) {
  for (const obj of objects) {
    const off = offsets.get(obj);
    if (off) obj.position.add(off);
  }
}

// Restore positions captured before applyExplode.
export function restoreExplode(objects, originalPositions) {
  for (const obj of objects) {
    const p = originalPositions.get(obj);
    if (p) obj.position.copy(p);
  }
}