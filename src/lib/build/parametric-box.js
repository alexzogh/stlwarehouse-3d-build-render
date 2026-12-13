// Parametric printable-object generators: creates common printables — an
// open-top storage box + matching lip lid, and a cylindrical cap — the
// "warehouse" core of building parts without importing a model.
//
// Geometry (all CSG via three-bvh-csg, same brush fix as hollow/boolean):
//   Box: outer solid box minus an inner cavity box. The cavity is inset by the
//     wall thickness on all four sides, sits one wall-thickness above the bottom
//     (the floor), and extends past the top so the top is open. Result: a
//     watertight open-top container with uniform walls and floor.
//   Lid: a flat plate (box footprint) unioned with a raised rim ("lip"). The lip
//     is a rectangular frame whose outer section is the box opening minus a fit
//     clearance, so the lid drops into the box and stays on. The lip is built
//     slightly taller than the plate overlap to avoid coplanar CSG faces.
//   Cap: an outer cylinder minus an inner cylinder that is open at the bottom and
//     stops short of the top, leaving a closed top (top thickness) and a side
//     wall — a cup/cap shape that fits over a cylindrical neck or acts as a knob.
//
// Placement: the box sits on the bed (min.y = 0) at the origin; the lid is placed
// beside it (offset in +X) so both are printable together. Both are added as
// separate objects in ONE undoable step.
//
// Limitations: sharp corners (no fillet) in v1; the lip is a simple friction fit
// (set Clearance for your printer). Dimensions are scene units.
import * as THREE from 'three';
import { ADDITION, SUBTRACTION, Evaluator } from 'three-bvh-csg';
import { makeBrush } from './csg-brush.js';
import { triangleCount } from './meshops.js';

// CSG: operate two geometries, return the result (inputs are disposed).
function csgOperate(geoA, geoB, op) {
  const evaluator = new Evaluator();
  evaluator.attributes = ['position', 'normal'];
  evaluator.useGroups = false;
  const brushA = makeBrush(geoA);
  const brushB = makeBrush(geoB);
  let out;
  try {
    out = evaluator.evaluate(brushA, brushB, op);
  } finally {
    brushA.geometry.dispose?.();
    brushB.geometry.dispose?.();
  }
  const pos = out.geometry.getAttribute('position');
  if (!pos || pos.count === 0) {
    out.geometry.dispose();
    return null;
  }
  return out.geometry;
}

// A box of size W×H×D with its BASE at y=0, centred on x/z.
function boxAt(W, H, D) {
  const g = new THREE.BoxGeometry(W, H, D);
  g.translate(0, H / 2, 0);
  return g;
}

// A cylinder of radius R and height H with its BASE at y=0, centred on x/z.
function cylinderAt(R, H, segments = 48) {
  const g = new THREE.CylinderGeometry(R, R, H, segments);
  g.translate(0, H / 2, 0);
  return g;
}

function validate(W, D, H, t, clearance) {
  if (!(W > 0 && D > 0 && H > 0)) throw new Error('Box dimensions must be positive');
  if (!(t > 0)) throw new Error('Wall thickness must be positive');
  if (t >= Math.min(W, D) / 2) throw new Error('Wall thickness too large for the box footprint');
  if (t >= H) throw new Error('Wall thickness must be less than the box height');
  if (!(clearance >= 0)) throw new Error('Lid clearance must be >= 0');
}

// Open-top hollow box. W×D outer footprint, H height, t wall + floor thickness.
// Returns a world-space geometry with its base at y=0, centred on x/z.
export function makeBoxGeometry(W, D, H, t) {
  validate(W, D, H, t, 0);
  const outer = boxAt(W, H, D);
  // Inner cavity: inset t per side, floor at y=t, top extended past y=H so the
  // top opens up. Height H means the cavity top lands at t+H (> H) — a clean pierce.
  const inner = boxAt(W - 2 * t, H, D - 2 * t);
  inner.translate(0, t, 0);
  const box = csgOperate(outer, inner, SUBTRACTION);
  if (!box) throw new Error('Box CSG produced an empty result');
  return box;
}

// Lip lid that fits the box opening. W×D = box footprint, t = wall thickness,
// clearance = total (diametral) fit gap. Returns a geometry with its base at
// y=0, centred on x/z (plate at the bottom, lip raised — printable orientation).
export function makeLidGeometry(W, D, t, clearance) {
  validate(W, D, t * 4, t, clearance); // reuse positivity checks on a dummy height
  const lidT = t;                 // plate thickness = wall thickness
  const lipH = t * 1.5;           // lip height
  const lipT = t * 0.8;           // lip rim wall thickness
  const overlap = Math.min(0.02, lidT / 4); // lip/plate overlap for a robust union

  const lipOuterW = W - 2 * t - clearance;
  const lipOuterD = D - 2 * t - clearance;
  if (lipOuterW <= 2 * lipT || lipOuterD <= 2 * lipT) {
    throw new Error('Box too small for the wall thickness / clearance (lip would be invalid)');
  }

  // Plate: full footprint, base at y=0.
  const plate = boxAt(W, lidT, D);

  // Lip rim: outer box minus a taller inner box (pierce top+bottom -> no coplanar
  // faces), sitting on the plate with a slight overlap for a clean union.
  const lipOuterH = lipH + overlap;
  const lipOuter = boxAt(lipOuterW, lipOuterH, lipOuterD);
  lipOuter.translate(0, lidT - overlap, 0);
  const lipInnerH = lipOuterH * 1.2;
  const lipOuterCY = (lidT - overlap) + lipOuterH / 2;
  const lipInner = boxAt(lipOuterW - 2 * lipT, lipInnerH, lipOuterD - 2 * lipT);
  lipInner.translate(0, lipOuterCY - lipInnerH / 2, 0);
  const lip = csgOperate(lipOuter, lipInner, SUBTRACTION);
  if (!lip) throw new Error('Lid lip CSG produced an empty result');

  const lid = csgOperate(plate, lip, ADDITION);
  if (!lid) throw new Error('Lid CSG produced an empty result');
  return lid;
}

// Create the parametric box (+ optional lid) as one undoable step. options:
// { width, depth, height, wallThickness, clearance, lid }. Returns
// { boxTriangles, lidTriangles, width, depth, height }.
export function createParametricBox(sceneManager, options = {}) {
  const viewer = sceneManager.viewer;
  const W = options.width ?? 2;
  const D = options.depth ?? 2;
  const H = options.height ?? 1.2;
  const t = options.wallThickness ?? 0.12;
  const clearance = options.clearance ?? 0.06;
  const wantLid = options.lid !== false;

  const boxGeo = makeBoxGeometry(W, D, H, t);
  const lidGeo = wantLid ? makeLidGeometry(W, D, t, clearance) : null;

  const boxMat = new THREE.MeshStandardMaterial({ color: 0xb8c4d8 });
  const boxMesh = new THREE.Mesh(boxGeo, boxMat);
  boxMesh.castShadow = true;
  boxMesh.receiveShadow = true;

  const lidMesh = lidGeo
    ? new THREE.Mesh(lidGeo, new THREE.MeshStandardMaterial({ color: 0x9fb4d8 }))
    : null;
  const spec = { id: THREE.MathUtils.generateUUID(), width: W, depth: D, height: H, wall: t, clearance };
  boxMesh.userData.box = spec;
  if (lidMesh) {
    lidMesh.userData.box = {...spec, lid:true};
    lidMesh.castShadow = true;
    lidMesh.receiveShadow = true;
    // Place the lid beside the box (gap in +X), both on the bed.
    lidMesh.position.set(W + 0.3, 0, 0);
  }

  const boxTris = triangleCount(boxGeo);
  const lidTris = lidGeo ? triangleCount(lidGeo) : 0;

  sceneManager.mutate(() => {
    viewer.addObject(boxMesh, 'Box', { normalize: false, select: true });
    if (lidMesh) viewer.addObject(lidMesh, 'Lid', { normalize: false, select: false });
  });

  return { boxTriangles: boxTris, lidTriangles: lidTris, width: W, depth: D, height: H };
}

function validateCap(diameter, height, wall, topThickness) {
  if (!(diameter > 0)) throw new Error('Cap diameter must be positive');
  if (!(height > 0)) throw new Error('Cap height must be positive');
  if (!(wall > 0)) throw new Error('Cap wall thickness must be positive');
  if (!(topThickness > 0)) throw new Error('Cap top thickness must be positive');
  if (wall >= diameter / 2) throw new Error('Cap wall thickness too large for the diameter');
  if (topThickness >= height) throw new Error('Cap top thickness must be less than the height');
}

// Cylindrical cap (cup shape): closed top, open bottom, uniform side wall.
// diameter = outer diameter, height = outer height, wall = side-wall thickness,
// topThickness = closed-top thickness. Returns a world-space geometry with its
// base at y=0, centred on x/z.
export function makeCapGeometry(diameter, height, wall, topThickness) {
  validateCap(diameter, height, wall, topThickness);
  const R = diameter / 2;
  const segments = 48;
  const outer = cylinderAt(R, height, segments);

  // Inner cavity: radius R - wall, spanning y ∈ [-pad, height - topThickness].
  // The pad extends the cavity below the base so the bottom pierces cleanly and
  // the subtraction leaves an open bottom with no coplanar faces.
  const pad = Math.min(0.02, height / 8);
  const Ri = R - wall;
  const cavityTop = height - topThickness;
  const innerH = cavityTop + pad;
  const inner = new THREE.CylinderGeometry(Ri, Ri, innerH, segments);
  // Centre the inner cylinder so its bottom is at -pad and top at cavityTop.
  inner.translate(0, (cavityTop - pad) / 2, 0);

  const cap = csgOperate(outer, inner, SUBTRACTION);
  if (!cap) throw new Error('Cap CSG produced an empty result');
  return cap;
}

// Create the parametric cap as one undoable step. options:
// { diameter, height, wallThickness, topThickness }. Returns
// { triangles, diameter, height }.
export function createParametricCap(sceneManager, options = {}) {
  const viewer = sceneManager.viewer;
  const diameter = options.diameter ?? 1.2;
  const height = options.height ?? 0.8;
  const wall = options.wallThickness ?? 0.12;
  const topThickness = options.topThickness ?? 0.12;

  const capGeo = makeCapGeometry(diameter, height, wall, topThickness);
  const mesh = new THREE.Mesh(capGeo, new THREE.MeshStandardMaterial({ color: 0xb8c4d8 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const triangles = triangleCount(capGeo);

  sceneManager.mutate(() => {
    viewer.addObject(mesh, 'Cap', { normalize: false, select: true });
  });

  return { triangles, diameter, height };
}