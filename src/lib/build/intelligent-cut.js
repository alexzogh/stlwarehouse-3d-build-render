// Intelligent Cut (Print Prep): two automated cut strategies that reuse the
// existing cut/connector kernel.
//
//   1. Minimize supports — search the cut plane that minimizes the total support
//      area of the two printed parts (delegated to analyzeRecommendedCut), then
//      cut with optional connectors.
//   2. Fit to bed — plan parallel cut planes so every slab fits inside the
//      printer's build volume, then split sequentially with connectors at each
//      interface.
//
// Bed convention (same as printbed.js / nesting.js): the app is Y-up, the bed is
// the XZ plane at y=0, so X = bed width, Z = bed depth and Y = build height.
// All planes are expressed in WORLD space (performCut bakes world geometry).
import * as THREE from 'three';
import { performCut, CutTypes } from './cutters.js';
import { applyConnectors } from './connectors.js';

const AXIS_VEC = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

// Plan parallel cut planes so the object fits the build volume.
//
// options:
//   bedW, bedD, bedH — build volume in millimetres (width X, depth Z, height Y)
//   mmPerUnit        — scene scale (mm per scene unit)
//   axis             — 'auto' | 'x' | 'y' | 'z' (default 'auto' = worst overflow)
//
// Returns a plan object (see below). When a single axis overflows (the common
// "too tall for the printer" case) the plan slices it into equal slabs. When
// several axes overflow, the worst axis is sliced and `remainingOverflow` lists
// the axes that still do not fit (the caller should warn / suggest re-orienting).
export function planBedFitCuts(object, options = {}) {
  object.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(object);
  if (!isFinite(box.min.x) || !isFinite(box.min.y) || !isFinite(box.min.z)) {
    throw new Error('Fit-to-bed needs an object with geometry');
  }
  const mm = Math.max(options.mmPerUnit ?? 10, 1e-6);
  const limit = {
    x: Math.max(options.bedW ?? 220, 1) / mm,
    y: Math.max(options.bedH ?? 250, 1) / mm,
    z: Math.max(options.bedD ?? 220, 1) / mm,
  };
  const extent = {
    x: box.max.x - box.min.x,
    y: box.max.y - box.min.y,
    z: box.max.z - box.min.z,
  };
  const ratio = {
    x: extent.x / limit.x,
    y: extent.y / limit.y,
    z: extent.z / limit.z,
  };
  const overflow = { x: ratio.x > 1, y: ratio.y > 1, z: ratio.z > 1 };

  // Choose the axis to cut along.
  let axis = options.axis && options.axis !== 'auto' ? options.axis : null;
  if (!axis) {
    let best = 1; // only axes that actually overflow (> 1)
    for (const a of ['x', 'y', 'z']) {
      if (ratio[a] > best) { best = ratio[a]; axis = a; }
    }
  }

  const base = { extent, limit, ratio, overflow };
  if (!axis) {
    // Nothing overflows: the object already fits.
    return { fits: true, axis: null, planes: [], slices: 0, ...base, remainingOverflow: [] };
  }
  if (ratio[axis] <= 1) {
    // The explicitly chosen axis already fits.
    return {
      fits: true, axis, planes: [], slices: 0, ...base,
      remainingOverflow: ['x', 'y', 'z'].filter((a) => overflow[a]),
      note: 'chosen axis already fits',
    };
  }

  // Slice the overflowing axis into equal slabs that each fit the limit.
  const n = Math.max(2, Math.ceil(ratio[axis] - 1e-9));
  const lo = axis === 'x' ? box.min.x : axis === 'y' ? box.min.y : box.min.z;
  const h = extent[axis] / n;
  const normal = AXIS_VEC[axis].clone();
  const center = box.getCenter(new THREE.Vector3());
  const planes = [];
  for (let i = 1; i < n; i++) {
    const t = lo + i * h;
    const point = center.clone();
    if (axis === 'x') point.x = t;
    else if (axis === 'y') point.y = t;
    else point.z = t;
    planes.push({ point, normal: normal.clone() });
  }
  const remainingOverflow = ['x', 'y', 'z'].filter((a) => a !== axis && overflow[a]);
  return { fits: false, axis, planes, slices: n, ...base, remainingOverflow };
}

// Single planar cut with optional connectors. Mirrors the Cut panel's planar
// path: parts[0] is the +normal side, parts[1] the -normal side; connectors put
// pegs in partA (-normal) and sockets in partB (+normal). Returns world-space
// meshes in the order [+normal, -normal] (matching runCut's finalParts order).
export function performPlanarCut(object, plane, connectorOpts = null) {
  const { parts, planes } = performCut(object, { type: CutTypes.PLANAR, plane });
  let finalParts = parts.filter(Boolean);
  if (connectorOpts && connectorOpts.type && connectorOpts.type !== 'none'
    && parts.length === 2 && planes.length) {
    const res = applyConnectors(parts[1], parts[0], planes[0], connectorOpts);
    finalParts = [res.b, res.a].filter(Boolean);
  }
  if (!finalParts.length) throw new Error('Cut produced no geometry');
  return { parts: finalParts };
}

// Sequential multi-plane cut (bed-fit). `planes` must be parallel and ordered
// along their common normal. Each plane splits the remaining solid into a
// near slab (-normal, emitted) and a far remainder (+normal, kept for the next
// cut); connectors are applied at every interface. Returns world-space meshes
// ordered from the -normal end to the +normal end.
export function performSequentialCut(object, planes, options = {}) {
  if (!planes || !planes.length) throw new Error('No cut planes to apply');
  const connector = options.connector || { type: 'none' };
  const material = options.material;
  let current = object;
  const slabs = [];
  let interfaces = 0;

  for (const plane of planes) {
    const cut = performCut(current, { type: CutTypes.PLANAR, plane });
    const parts = cut.parts;
    if (parts.length < 2) throw new Error('Cut produced fewer than two parts');
    let near = parts[1]; // -normal side: the slab being sliced off
    let far = parts[0];  // +normal side: the remainder
    if (connector.type && connector.type !== 'none') {
      // partA = -normal side (near), partB = +normal side (far): pegs in near,
      // sockets in far — same convention as the Cut panel's runCut.
      const res = applyConnectors(near, far, cut.planes[0], connector);
      near = res.a;
      far = res.b;
      interfaces++;
    }
    if (material) { near.material = material; far.material = material; }
    slabs.push(near);
    current = far;
  }
  if (material) current.material = material;
  slabs.push(current);
  return { parts: slabs, interfaces };
}