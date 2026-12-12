// Print-bed visualization: a real-world printer bed drawn under the scene
// so parts can be checked for fit, placed on the bed, and measured for
// plate utilization.
//
// Coordinate conventions (same as nesting.js): the app is Y-up, the print bed
// is the XZ plane at y=0, and a part's footprint is its XZ bounding-box
// projection. The scene is unitless — models are normalized to ~2 units — so
// the bed panel carries a "scene scale": how many millimetres one scene unit
// represents (default 10 mm). Bed sizes are given in mm and converted to
// scene units for rendering and fit checks.
import * as THREE from 'three';

// Common FDM printer beds, width x depth in millimetres.
export const BED_PRESETS = [
  { id: 'ender3', label: 'Creality Ender 3 — 220 × 220 mm', w: 220, d: 220 },
  { id: 'prusa-mk4', label: 'Prusa MK4 — 250 × 210 mm', w: 250, d: 210 },
  { id: 'bambu-x1', label: 'Bambu Lab X1C — 256 × 256 mm', w: 256, d: 256 },
  { id: 'voron-24', label: 'Voron 2.4 — 300 × 300 mm', w: 300, d: 300 },
  { id: 'prusa-xl', label: 'Prusa XL — 360 × 360 mm', w: 360, d: 360 },
  { id: 'custom', label: 'Custom…', w: 200, d: 200 },
];

// Convert a bed size (mm) + scene scale (mm per unit) to scene units.
export function bedSizeInUnits(bedWmm, bedDmm, mmPerUnit) {
  const s = Math.max(mmPerUnit, 1e-6);
  return { w: bedWmm / s, d: bedDmm / s };
}

// World-space footprint of an object (XZ projection of its world bbox).
// Returns { minX, maxX, minZ, maxZ, width, depth, minY } in scene units.
export function footprintOf(object) {
  object.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(object);
  if (!isFinite(box.min.x)) return null; // empty object
  return {
    minX: box.min.x, maxX: box.max.x,
    minZ: box.min.z, maxZ: box.max.z,
    width: box.max.x - box.min.x,
    depth: box.max.z - box.min.z,
    minY: box.min.y,
  };
}

// Does the footprint fit inside a bed centred on the origin with the given
// half-extents (scene units)? Returns { fits, marginX, marginZ } where the
// margins are the smallest clearance to the bed edge (negative = overflow).
export function bedFit(footprint, halfW, halfD) {
  if (!footprint) return { fits: false, marginX: -Infinity, marginZ: -Infinity };
  const marginX = Math.min(halfW - Math.abs(footprint.maxX), Math.abs(footprint.minX) + halfW);
  const marginZ = Math.min(halfD - Math.abs(footprint.maxZ), Math.abs(footprint.minZ) + halfD);
  return { fits: marginX >= 0 && marginZ >= 0, marginX, marginZ };
}

// Move an object so it sits on the bed (min.y = 0 in world space), optionally
// centred on the bed origin in XZ. Works through the object's world matrix so
// it is correct even when the scene root is rotated. Returns the new position.
export function dropToBed(object, { center = false } = {}) {
  object.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(object);
  if (!isFinite(box.min.y)) return null;
  // Lift so the lowest point touches y=0 (world).
  object.position.y += (0 - box.min.y);
  if (center) {
    const c = box.getCenter(new THREE.Vector3());
    object.position.x -= c.x;
    object.position.z -= c.z;
  }
  object.updateWorldMatrix(true, true);
  return object.position.clone();
}

// Total footprint area covered by the objects (sum of XZ bbox areas — an
// upper bound on real coverage) vs the bed area. Returns { usedPct, bedArea }.
export function bedUtilization(objects, halfW, halfD) {
  let used = 0;
  for (const obj of objects) {
    const fp = footprintOf(obj);
    if (fp) used += fp.width * fp.depth;
  }
  const bedArea = (halfW * 2) * (halfD * 2);
  return { usedPct: bedArea > 0 ? (used / bedArea) * 100 : 0, bedArea };
}

// Build the bed visual as a THREE.Group (added to viewer.scene, NOT under the
// model root, so it is never picked, normalized, or BVH-built). A dark plate,
// a grid of lines spaced `gridUnits`, and a bright border. Sizes in scene
// units. Returns the group; caller positions/scales it.
export function buildBedGroup(halfW, halfD, { gridUnits = 1, color = 0x2a3140, gridColor = 0x3a4356, borderColor = 0x4f8dff } = {}) {
  const group = new THREE.Group();
  group.name = '__print_bed';

  // Plate: a thin box just under y=0 so parts appear to sit on it.
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(halfW * 2, 0.002, halfD * 2),
    new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0 })
  );
  plate.position.y = -0.001;
  plate.receiveShadow = true;
  group.add(plate);

  // Grid lines (single LineSegments for performance).
  const pts = [];
  const gx0 = -halfW, gx1 = halfW, gz0 = -halfD, gz1 = halfD;
  const step = Math.max(gridUnits, 1e-4);
  for (let x = Math.ceil(gx0 / step) * step; x <= gx1 + 1e-9; x += step) {
    pts.push(x, 0, gz0, x, 0, gz1);
  }
  for (let z = Math.ceil(gz0 / step) * step; z <= gz1 + 1e-9; z += step) {
    pts.push(gx0, 0, z, gx1, 0, z);
  }
  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const grid = new THREE.LineSegments(
    gridGeo,
    new THREE.LineBasicMaterial({ color: gridColor, transparent: true, opacity: 0.55 })
  );
  grid.position.y = 0.0005;
  group.add(grid);

  // Bright border around the bed edge.
  const borderPts = [
    gx0, 0.001, gz0, gx1, 0.001, gz0,
    gx1, 0.001, gz0, gx1, 0.001, gz1,
    gx1, 0.001, gz1, gx0, 0.001, gz1,
    gx0, 0.001, gz1, gx0, 0.001, gz0,
  ];
  const borderGeo = new THREE.BufferGeometry();
  borderGeo.setAttribute('position', new THREE.Float32BufferAttribute(borderPts, 3));
  const border = new THREE.LineSegments(
    borderGeo,
    new THREE.LineBasicMaterial({ color: borderColor })
  );
  group.add(border);

  // Origin cross (subtle).
  const originGeo = new THREE.BufferGeometry();
  originGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    -step, 0.0015, 0, step, 0.0015, 0,
    0, 0.0015, -step, 0, 0.0015, step,
  ], 3));
  const origin = new THREE.LineSegments(
    originGeo,
    new THREE.LineBasicMaterial({ color: 0xffc400, transparent: true, opacity: 0.7 })
  );
  group.add(origin);

  return group;
}

// Dispose every geometry/material in a bed group (called when the bed is
// rebuilt or hidden for good).
export function disposeBedGroup(group) {
  if (!group) return;
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => m.dispose());
    }
  });
}