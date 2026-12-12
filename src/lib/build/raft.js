// Raft & brim generation (feature: raft/brim).
// Builds real geometry under/around the selected object's footprint so the
// slicer has something to anchor to. All sizes are given in millimetres and
// converted with the scene's mm-per-unit scale.
import * as THREE from 'three';
import { footprintOf } from './printbed.js';

// Raft: a flat slab under the object, optionally with a margin around the
// footprint and a thin "release layer" gap (model lifted above the raft top
// is the caller's job — this module only builds the raft itself).
// options: { mmPerUnit, thicknessMm = 0.3, marginMm = 4, layers = 1 }
// Returns a world-space Mesh (box), or null when the object has no footprint.
export function buildRaft(object, options = {}) {
  const fp = footprintOf(object);
  if (!fp) return null;
  const mm = Math.max(0.01, options.mmPerUnit || 10);
  const thickness = (options.thicknessMm ?? 0.3) / mm;
  const margin = (options.marginMm ?? 4) / mm;
  const w = fp.width + margin * 2;
  const d = fp.depth + margin * 2;
  if (w <= 0 || d <= 0) return null;

  const geo = new THREE.BoxGeometry(w, thickness, d);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: 0x3a4356, roughness: 0.9, metalness: 0,
  }));
  mesh.name = 'Raft';
  mesh.userData.isRaft = true;
  // Sit directly under the object's lowest point, centred on its footprint.
  mesh.position.set(
    (fp.minX + fp.maxX) / 2,
    fp.minY - thickness / 2,
    (fp.minZ + fp.maxZ) / 2
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// Brim: a thin flat ring hugging the footprint outline (helps adhesion on
// tall thin parts without adding height under the model).
// options: { mmPerUnit, widthMm = 8, thicknessMm = 0.2 }
// Returns a world-space Mesh (hollow rectangular ring built from 4 boxes),
// or null when the object has no footprint.
export function buildBrim(object, options = {}) {
  const fp = footprintOf(object);
  if (!fp) return null;
  const mm = Math.max(0.01, options.mmPerUnit || 10);
  const width = (options.widthMm ?? 8) / mm;
  const thickness = (options.thicknessMm ?? 0.2) / mm;
  if (width <= 0) return null;

  const group = new THREE.Group();
  group.name = 'Brim';
  group.userData.isBrim = true;
  const mat = new THREE.MeshStandardMaterial({
    color: 0x3a4356, roughness: 0.9, metalness: 0,
  });

  const cx = (fp.minX + fp.maxX) / 2;
  const cz = (fp.minZ + fp.maxZ) / 2;
  const y = fp.minY - thickness / 2;

  // Four walls around the footprint, each `width` thick, extending outward.
  const parts = [
    { w: fp.width + width * 2, d: width, x: cx, z: fp.minZ - width / 2 }, // -Z side
    { w: fp.width + width * 2, d: width, x: cx, z: fp.maxZ + width / 2 }, // +Z side
    { w: width, d: fp.depth, x: fp.minX - width / 2, z: cz },             // -X side
    { w: width, d: fp.depth, x: fp.maxX + width / 2, z: cz },             // +X side
  ];
  for (const p of parts) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(p.w, thickness, p.d), mat);
    m.position.set(p.x, y, p.z);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  return group;
}

// Remove a previously generated raft/brim from the scene (dispose resources).
export function disposeRaftOrBrim(obj) {
  if (!obj) return;
  obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((m) => m.dispose());
    }
  });
}