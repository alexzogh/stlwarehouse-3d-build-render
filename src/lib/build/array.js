// Array / duplicate (feature: array).
// Generates linear and radial patterns of copies of an object. The original is
// never modified; the module returns fresh clones the caller adds to the scene.
import * as THREE from 'three';

// Deep-clone a top-level object (geometry buffers duplicated, material shared).
function cloneObject(obj) {
  const clone = obj.clone(true);
  clone.traverse((child) => {
    if (child.isMesh && child.geometry) child.geometry = child.geometry.clone();
  });
  return clone;
}

// Linear array: `count` copies (including a copy at the origin slot) spaced by
// a step vector. The original object stays where it is; copies 2..count are
// offset by (i-1) * step so slot 1 coincides with the original's position.
// step: { x, y, z } in world units. Returns the new objects (not added).
export function linearArray(obj, { count = 3, step = { x: 0, y: 0, z: 0 } } = {}) {
  const n = Math.max(2, Math.min(200, Math.round(count)));
  const out = [];
  for (let i = 1; i < n; i++) {
    const copy = cloneObject(obj);
    copy.name = `${obj.name || 'Object'} ${i + 1}`;
    copy.userData.sceneName = copy.name;
    copy.position.x += step.x * i;
    copy.position.y += step.y * i;
    copy.position.z += step.z * i;
    out.push(copy);
  }
  return out;
}

// Radial array: `count` copies arranged in a ring around `axis` ('x' | 'y' |
// 'z') through the world origin. Each copy keeps the object's own orientation
// relative to the ring (rotated with it). The ring radius defaults to the
// object's current distance from the axis; `radius` overrides it (0 = keep).
// angleDeg is the FULL sweep (360 = closed ring, even spacing; anything else =
// open arc with the first slot at the object's current angle).
// Returns the new objects (not added).
export function radialArray(obj, { count = 6, angleDeg = 360, radius = null, axis = 'y' } = {}) {
  const n = Math.max(2, Math.min(200, Math.round(count)));
  const total = THREE.MathUtils.degToRad(angleDeg);
  const closed = Math.abs(Math.abs(angleDeg) - 360) < 1e-6;
  const stepAngle = closed ? total / n : (n > 1 ? total / (n - 1) : 0);

  const ax = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
  obj.updateMatrixWorld(true);

  // Object center projected onto the plane perpendicular to the axis.
  const center = new THREE.Box3().setFromObject(obj).getCenter(new THREE.Vector3());
  const axial = ax.clone().multiplyScalar(center.dot(ax));
  const perp = center.clone().sub(axial);

  // Ring radius + base direction.
  let ringRadius = perp.length();
  let baseDir;
  if (ringRadius < 1e-6) {
    // Object sits ON the axis: pick a perpendicular direction (first world axis
    // that is not the rotation axis) so the ring still has a sane layout.
    baseDir = new THREE.Vector3(
      Math.abs(ax.x) < 0.5 ? 1 : 0,
      Math.abs(ax.y) < 0.5 ? 1 : 0,
      Math.abs(ax.z) < 0.5 ? 1 : 0
    );
    baseDir.sub(ax.clone().multiplyScalar(baseDir.dot(ax))).normalize();
    ringRadius = radius != null && radius !== 0 ? Math.abs(radius) : 1;
  } else {
    baseDir = perp.clone().normalize();
    if (radius != null && radius !== 0) ringRadius = Math.abs(radius);
  }

  const out = [];
  const q = new THREE.Quaternion();
  const rotated = new THREE.Vector3();
  // Slot 0 coincides with the original object's position, so skip it (i starts
  // at 1) — consistent with linearArray/stackArray. Original + (n-1) copies =
  // n evenly spaced objects around the ring/arc.
  for (let i = 1; i < n; i++) {
    const copy = cloneObject(obj);
    copy.name = `${obj.name || 'Object'} r${i + 1}`;
    copy.userData.sceneName = copy.name;
    copy.updateMatrixWorld(true);

    q.setFromAxisAngle(ax, stepAngle * i);
    rotated.copy(baseDir).multiplyScalar(ringRadius).add(axial).applyQuaternion(q);
    // Move the copy so its center lands on the rotated ring position.
    const copyCenter = new THREE.Box3().setFromObject(copy).getCenter(new THREE.Vector3());
    copy.position.add(rotated.clone().sub(copyCenter));
    copy.quaternion.premultiply(q);
    out.push(copy);
  }
  return out;
}

// Stack array: vertical convenience wrapper (linear along +Y).
export function stackArray(obj, { count = 3, gap = 0 } = {}) {
  // Gap is measured between bbox tops; caller supplies object height via bbox.
  const box = new THREE.Box3().setFromObject(obj);
  const height = box.max.y - box.min.y;
  return linearArray(obj, { count, step: { x: 0, y: height + gap, z: 0 } });
}