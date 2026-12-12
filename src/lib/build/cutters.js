// Cut tools: planar, grid, radial, regional, conic, wormhole, flexi (wavy)
// and puzzle
// (jigsaw) cuts. All cuts operate on the baked world-space geometry and
// return world-space meshes; callers convert to root-local with toRootLocal().
import * as THREE from 'three';
import { Brush, Evaluator, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bakeWorldGeometry } from './boolean-bake.js';
import { makeBrush } from './csg-brush.js';

export const CutTypes = {
  PLANAR: 'planar',
  GRID: 'grid',
  RADIAL: 'radial',
  REGIONAL: 'regional',
  CONIC: 'conic',
  WORMHOLE: 'wormhole',
  FLEXI: 'flexi',
  PUZZLE: 'puzzle',
};

function makeEvaluator() {
  const e = new Evaluator();
  e.attributes = ['position', 'normal'];
  e.useGroups = false;
  return e;
}

function basisFromNormal(normal) {
  const n = normal.clone().normalize();
  const ref = Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const u = new THREE.Vector3().crossVectors(ref, n).normalize();
  const v = new THREE.Vector3().crossVectors(n, u).normalize();
  return { n, u, v };
}

function orientTo(geometry, normal) {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal.clone().normalize());
  geometry.applyQuaternion(q);
  return geometry;
}

function halfSpaceBrush(point, normal, size) {
  const box = new THREE.BoxGeometry(size, size, size);
  box.translate(0, size / 2, 0);
  orientTo(box, normal);
  box.translate(point.x, point.y, point.z);
  return box;
}

function slabBrush(point, normal, t0, t1, size) {
  const { n } = basisFromNormal(normal);
  const box = new THREE.BoxGeometry(size, Math.max(t1 - t0, 1e-4), size);
  box.translate(0, (t0 + t1) / 2, 0); // slab spans t0..t1 along +Y
  orientTo(box, n);
  box.translate(point.x, point.y, point.z);
  return box;
}

function wedgeBrush(center, axis, a0, a1, radius, length) {
  // Pie-slice prism around `axis` (x/y/z) spanning angles a0..a1 in the
  // plane perpendicular to the axis.
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    shape.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
  }
  shape.lineTo(0, 0);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false });
  geo.translate(0, 0, -length / 2);
  // Extrude runs along +Z; map Z to the chosen axis.
  if (axis === 'x') geo.rotateY(Math.PI / 2);
  else if (axis === 'y') geo.rotateX(-Math.PI / 2);
  geo.translate(center.x, center.y, center.z);
  return geo;
}

function wavySlab(point, normal, u, v, fn, R, capH) {
  // Closed solid occupying {w > fn(u,v)} in the plane's local frame.
  const n = normal.clone().normalize();
  const N = 48;
  const positions = [];
  const idxTop = (gx, gy) => gy * N + gx;
  const idxBot = (gx, gy) => N * N + gy * N + gx;
  const world = (uu, vv, w) => {
    const p = point.clone()
      .addScaledVector(u, uu)
      .addScaledVector(v, vv)
      .addScaledVector(n, w);
    positions.push(p.x, p.y, p.z);
  };
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      const uu = (gx / (N - 1)) * 2 * R - R;
      const vv = (gy / (N - 1)) * 2 * R - R;
      world(uu, vv, capH); // top cap (flat, high)
    }
  }
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      const uu = (gx / (N - 1)) * 2 * R - R;
      const vv = (gy / (N - 1)) * 2 * R - R;
      world(uu, vv, fn(uu, vv)); // wavy bottom cap
    }
  }
  const indices = [];
  for (let gy = 0; gy < N - 1; gy++) {
    for (let gx = 0; gx < N - 1; gx++) {
      const a = idxTop(gx, gy), b = idxTop(gx + 1, gy);
      const c = idxTop(gx + 1, gy + 1), d = idxTop(gx, gy + 1);
      indices.push(a, b, c, a, c, d);
      const a2 = idxBot(gx, gy), b2 = idxBot(gx + 1, gy);
      const c2 = idxBot(gx + 1, gy + 1), d2 = idxBot(gx, gy + 1);
      indices.push(a2, c2, b2, a2, d2, c2);
    }
  }
  const wall = (t0, t1, b0, b1) => indices.push(t0, b0, b1, t0, b1, t1);
  for (let gx = 0; gx < N - 1; gx++) {
    wall(idxTop(gx, 0), idxTop(gx + 1, 0), idxBot(gx, 0), idxBot(gx + 1, 0));
    wall(idxTop(gx + 1, N - 1), idxTop(gx, N - 1), idxBot(gx + 1, N - 1), idxBot(gx, N - 1));
  }
  for (let gy = 0; gy < N - 1; gy++) {
    wall(idxTop(0, gy + 1), idxTop(0, gy), idxBot(0, gy + 1), idxBot(0, gy));
    wall(idxTop(N - 1, gy), idxTop(N - 1, gy + 1), idxBot(N - 1, gy + 1), idxBot(N - 1, gy));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Puzzle (jigsaw) profile: alternating tabs with a narrowed waist.
function puzzleProfile(theta) {
  const s = Math.sin(theta);
  const plateau = Math.max(-1, Math.min(1, s * 2.5));
  return plateau * (0.75 + 0.25 * s * s);
}

// Plane parameters (planar / grid / flexi / puzzle share this).
export function planeFromParams(params) {
  const axis = params.axis || 'y';
  const n = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
  const angle = ((params.angleDeg || 0) * Math.PI) / 180;
  if (angle) n.applyAxisAngle(new THREE.Vector3(1, 0, 0), angle);
  return n.normalize();
}

// Main entry. Returns { parts: [Mesh], planes: [{point, normal}], wavy: bool }.
export function performCut(object, params) {
  const baked = bakeWorldGeometry(object);
  if (!baked) throw new Error('Cut needs an object with meshes');
  baked.computeBoundingBox();
  const bbox = baked.boundingBox;
  const center = bbox.getCenter(new THREE.Vector3());
  const diag = bbox.getSize(new THREE.Vector3()).length();
  const size = Math.max(diag * 4, 10);
  const evaluator = makeEvaluator();
  const mat = object.material;

  const toMesh = (geo) => {
    const pos = geo.getAttribute('position');
    if (!pos || pos.count === 0) { geo.dispose(); return null; }
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };
  const intersect = (brushGeo) => {
    const r = evaluator.evaluate(makeBrush(baked.clone()), makeBrush(brushGeo), INTERSECTION);
    return r.geometry;
  };
  const subtract = (brushGeo) => {
    const r = evaluator.evaluate(makeBrush(baked.clone()), makeBrush(brushGeo), SUBTRACTION);
    return r.geometry;
  };

  const type = params.type || CutTypes.PLANAR;
  const parts = [];
  const planes = [];
  let wavy = false;

  if (type === CutTypes.PLANAR) {
    // An explicit world-space plane (e.g. from the recommended-cut search)
    // overrides axis/angle/offset.
    let normal, point;
    if (params.plane) {
      normal = params.plane.normal.clone().normalize();
      point = params.plane.point.clone();
    } else {
      normal = planeFromParams(params);
      point = center.clone().addScaledVector(normal, (params.offset ?? 0) * diag * 0.5);
    }
    planes.push({ point, normal });
    parts.push(toMesh(intersect(halfSpaceBrush(point, normal, size))));
    parts.push(toMesh(subtract(halfSpaceBrush(point, normal, size))));
  } else if (type === CutTypes.GRID) {
    const count = Math.max(2, Math.min(12, params.count || 3));
    const normal = planeFromParams(params);
    const { n } = basisFromNormal(normal);
    let lo = Infinity, hi = -Infinity;
    const pos = baked.getAttribute('position');
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).sub(center);
      const d = v.dot(n);
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    const span = hi - lo;
    const stagger = params.stagger ? span / count / 2 : 0;
    for (let i = 0; i < count; i++) {
      const t0 = lo + (span * i) / count + (i % 2 ? stagger * 0.25 : 0);
      const t1 = lo + (span * (i + 1)) / count + ((i + 1) % 2 ? stagger * 0.25 : 0);
      const point = center.clone().addScaledVector(n, (t0 + t1) / 2);
      if (i > 0) planes.push({ point: center.clone().addScaledVector(n, t0), normal: n.clone() });
      parts.push(toMesh(intersect(slabBrush(center, n, t0, t1, size))));
    }
  } else if (type === CutTypes.RADIAL) {
    const sectors = Math.max(2, Math.min(12, params.sectors || 4));
    const axis = params.axis || 'y';
    const radius = diag;
    const length = diag * 2;
    for (let i = 0; i < sectors; i++) {
      const a0 = (i * 2 * Math.PI) / sectors;
      const a1 = ((i + 1) * 2 * Math.PI) / sectors;
      parts.push(toMesh(intersect(wedgeBrush(center, axis, a0, a1, radius, length))));
    }
  } else if (type === CutTypes.REGIONAL) {
    const sx = (params.boxX ?? 0.5) * diag;
    const sy = (params.boxY ?? 0.5) * diag;
    const sz = (params.boxZ ?? 0.5) * diag;
    const box = new THREE.BoxGeometry(sx, sy, sz);
    const off = new THREE.Vector3(params.offX ?? 0, params.offY ?? 0, params.offZ ?? 0);
    box.translate(center.x + off.x, center.y + off.y, center.z + off.z);
    parts.push(toMesh(intersect(box)));
    parts.push(toMesh(subtract(box)));
  } else if (type === CutTypes.CONIC) {
    const radius = (params.radius ?? 0.5) * diag;
    const height = (params.height ?? 1) * diag;
    const axis = params.axis || 'y';
    const cone = new THREE.ConeGeometry(radius, height, 48);
    orientTo(cone, axis === 'x' ? new THREE.Vector3(1, 0, 0) : axis === 'z' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0));
    cone.translate(center.x, center.y, center.z);
    parts.push(toMesh(intersect(cone)));
    parts.push(toMesh(subtract(cone)));
  } else if (type === CutTypes.WORMHOLE) {
    const radius = (params.holeRadius ?? 0.15) * diag;
    const axis = params.axis || 'y';
    const cyl = new THREE.CylinderGeometry(radius, radius, diag * 3, 32);
    orientTo(cyl, axis === 'x' ? new THREE.Vector3(1, 0, 0) : axis === 'z' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0));
    const off = new THREE.Vector3(
      params.holeOffX ?? params.offX ?? 0,
      params.holeOffY ?? params.offY ?? 0,
      params.holeOffZ ?? params.offZ ?? 0
    );
    cyl.translate(center.x + off.x, center.y + off.y, center.z + off.z);
    parts.push(toMesh(subtract(cyl)));
  } else {
    // FLEXI / PUZZLE: wavy cut surface.
    wavy = true;
    const normal = planeFromParams(params);
    const { u, v } = basisFromNormal(normal);
    const point = center.clone();
    const amp = (params.waveAmp ?? 0.12) * diag;
    const lambda = diag / (params.waveCount ?? 4);
    const theta = (t) => (2 * Math.PI * t) / lambda;
    const fn = type === CutTypes.PUZZLE
      ? (uu, vv) => amp * puzzleProfile(theta(vv))
      : (uu, vv) => amp * Math.sin(theta(vv));
    const R = diag;
    const slab = wavySlab(point, normal, u, v, fn, R, R * 2);
    planes.push({ point, normal });
    parts.push(toMesh(subtract(slab)));
    parts.push(toMesh(intersect(slab)));
  }

  baked.dispose?.();
  const clean = parts.filter(Boolean);
  if (!clean.length) throw new Error('Cut produced no geometry');
  return { parts: clean, planes, wavy };
}