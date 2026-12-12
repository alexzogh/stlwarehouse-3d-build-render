// Cut connectors: dowel pins, magnet sinks and frame screws, with clearance and
// lead-in chamfer. Connectors are placed on the cut interface at points
// sampled inside the cross-section (raycast grid + greedy min-distance pick).
import * as THREE from 'three';
import { Brush, Evaluator, ADDITION, SUBTRACTION } from 'three-bvh-csg';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bakeWorldGeometry } from './boolean-bake.js';
import { makeBrush } from './csg-brush.js';

export const ConnectorTypes = {
  NONE: 'none',
  DOWEL: 'dowel',
  MAGNET: 'magnet',
  SCREW: 'screw',
};

function basisFromNormal(normal) {
  const n = normal.clone().normalize();
  const ref = Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const u = new THREE.Vector3().crossVectors(ref, n).normalize();
  const v = new THREE.Vector3().crossVectors(n, u).normalize();
  return { n, u, v };
}

// Points on the cut plane that lie inside the solid (two ray hits).
function interfacePoints(bakedMesh, point, normal, u, v, R, count, minDist) {
  const n = normal.clone().normalize();
  const ray = new THREE.Raycaster();
  ray.far = R * 8;
  const hits = [];
  const grid = 36;
  const start = new THREE.Vector3();
  const dir = n.clone();
  for (let gy = 0; gy <= grid; gy++) {
    for (let gx = 0; gx <= grid; gx++) {
      const uu = (gx / grid) * 2 * R - R;
      const vv = (gy / grid) * 2 * R - R;
      start.copy(point).addScaledVector(u, uu).addScaledVector(v, vv).addScaledVector(n, -R * 4);
      ray.set(start, dir);
      const res = ray.intersectObject(bakedMesh, false);
      if (res.length >= 2) hits.push(new THREE.Vector3().copy(point).addScaledVector(u, uu).addScaledVector(v, vv));
    }
  }
  // Greedy spread: sort by distance from centroid, pick with min separation.
  const centroid = new THREE.Vector3();
  for (const h of hits) centroid.add(h);
  if (hits.length) centroid.divideScalar(hits.length);
  hits.sort((a, b) => a.distanceToSquared(centroid) - b.distanceToSquared(centroid));
  const picked = [];
  for (const h of hits) {
    if (picked.length >= count) break;
    if (picked.every((p) => p.distanceToSquared(h) > minDist * minDist)) picked.push(h);
  }
  return picked;
}

function cylinderAlong(point, normal, radius, w0, w1, segs = 24) {
  const len = Math.max(w1 - w0, 1e-4);
  const geo = new THREE.CylinderGeometry(radius, radius, len, segs);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal.clone().normalize());
  geo.applyQuaternion(q);
  const mid = point.clone().addScaledVector(normal.clone().normalize(), (w0 + w1) / 2);
  geo.translate(mid.x, mid.y, mid.z);
  return geo;
}

function coneAlong(point, normal, r0, r1, w0, w1, segs = 24) {
  const len = Math.max(w1 - w0, 1e-4);
  const geo = new THREE.CylinderGeometry(r1, r0, len, segs); // r0 at w0, r1 at w1
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal.clone().normalize());
  geo.applyQuaternion(q);
  const mid = point.clone().addScaledVector(normal.clone().normalize(), (w0 + w1) / 2);
  geo.translate(mid.x, mid.y, mid.z);
  return geo;
}

// Apply connectors across the interface between partA (w < 0 side) and
// partB (w > 0 side). Returns { a, b } world-space meshes.
export function applyConnectors(partA, partB, plane, options = {}) {
  const type = options.type || ConnectorTypes.NONE;
  if (type === ConnectorTypes.NONE) return { a: partA, b: partB };

  const size = Math.max(options.size ?? 3, 0.5); // mm-ish scene units
  const clearance = Math.max(options.clearance ?? 0.15, 0);
  const chamfer = Math.max(options.chamfer ?? 0.4, 0);
  const count = Math.max(1, Math.min(24, options.count ?? 4));
  const depth = Math.max(options.depth ?? size * 1.5, size * 0.5);

  const baked = bakeWorldGeometry(partA);
  const bakedB = bakeWorldGeometry(partB);
  if (!baked || !bakedB) return { a: partA, b: partB };
  const probeA = new THREE.Mesh(baked);
  const { n, u, v } = basisFromNormal(plane.normal);
  baked.computeBoundingBox();
  const diag = baked.boundingBox.getSize(new THREE.Vector3()).length();
  const R = diag;

  // Sample interface points against part A's cross-section.
  const points = interfacePoints(probeA, plane.point, n, u, v, R, count, size * 2.5);
  if (!points.length) return { a: partA, b: partB };

  const evaluator = new Evaluator();
  evaluator.attributes = ['position', 'normal'];
  evaluator.useGroups = false;

  const addA = [];
  const subA = [];
  const subB = [];

  if (type === ConnectorTypes.DOWEL) {
    const r = size / 2;
    const L = depth;
    for (const p of points) {
      // Peg: half embedded in A, protruding into B; chamfered tip.
      addA.push(cylinderAlong(p, n, r, -L / 2, L / 2 - chamfer));
      addA.push(coneAlong(p, n, r, Math.max(r - chamfer, r * 0.4), L / 2 - chamfer, L / 2));
      // Socket in B with clearance + lead-in chamfer.
      subB.push(cylinderAlong(p, n, r + clearance, -L / 2, L / 2 + clearance));
      subB.push(coneAlong(p, n, r + clearance + chamfer, r + clearance, -chamfer, 0));
    }
  } else if (type === ConnectorTypes.MAGNET) {
    const r = (size + clearance) / 2;
    const d = Math.max(depth * 0.5, size * 0.4) + clearance;
    for (const p of points) {
      subA.push(cylinderAlong(p, n, r, -d, 0));
      subB.push(cylinderAlong(p, n, r, 0, d));
    }
  } else if (type === ConnectorTypes.SCREW) {
    const rc = (size + clearance) / 2;
    const rp = Math.max(size * 0.4, size - 1.2) / 2;
    for (const p of points) {
      // Clearance channel in A, pilot hole in B (self-tapping).
      subA.push(cylinderAlong(p, n, rc, -depth * 2, 0));
      subB.push(cylinderAlong(p, n, rp, 0, depth));
    }
  }

  const run = (mesh, ops, geoList) => {
    if (!geoList.length) return mesh;
    const merged = mergeGeometries(geoList, false);
    geoList.forEach((g) => g.dispose());
    const brush = makeBrush(merged);
    const r = evaluator.evaluate(makeBrush(mesh.geometry.clone()), brush, ops);
    mesh.geometry.dispose();
    mesh.geometry = r.geometry;
    return mesh;
  };

  const a = run(partA, addA.length ? ADDITION : SUBTRACTION, addA);
  const aFinal = subA.length ? run(a, SUBTRACTION, subA) : a;
  const b = subB.length ? run(partB, SUBTRACTION, subB) : partB;

  baked.dispose?.();
  bakedB.dispose?.();
  return { a: aFinal, b };
}