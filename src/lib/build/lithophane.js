import { weldVertices } from './meshops.js';
// Lithophane generator: turns an image into a backlit plate whose thickness
// follows the image luminance (dark pixels = thick = opaque when lit).
// Options: min/max thickness, X/Y curvature, border frame, invert, keychain
// hole.
import * as THREE from 'three';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeBrush } from './csg-brush.js';
import { applyDisplacement } from '../texture/displacement.js';
import { subdivideGeometry } from '../texture/subdivision.js';
import { sampleHeightmap } from '../texture/heightmap.js';
import { averageEdgeLength, repairMesh } from './meshops.js';

export function lithophaneFromImage(imageData, options = {}) {
  // Accept a real ImageData (width/height — what canvas.getImageData returns)
  // as well as a plain { w, h, data } object. Reading only w/h silently broke
  // the app path because ImageData has no w/h properties.
  const w = imageData.width ?? imageData.w;
  const h = imageData.height ?? imageData.h;
  const data = imageData.data;
  if (!w || !h || !data) throw new Error('Empty image');

  const widthMm = options.widthMm ?? 60;
  const heightMm = options.heightMm ?? (widthMm * h) / w;
  const minT = Math.max(options.minThickness ?? 0.4, 0.05);
  const maxT = Math.max(options.maxThickness ?? 2.5, minT + 0.05);
  const curvX = options.curvatureX ?? 0;
  const curvY = options.curvatureY ?? 0;
  const border = Math.max(options.borderMm ?? 0, 0);
  const borderT = Math.max(options.borderThickness ?? maxT * 1.05, maxT);
  const invert = !!options.invert;
  const res = Math.min(options.resolution ?? 128, 256);

  // Luminance sampling grid with bilinear interpolation.
  const NX = Math.min(res, Math.max(16, Math.round(res * (widthMm / heightMm))));
  const NY = Math.min(res, Math.max(16, Math.round(res * (heightMm / widthMm))));
  const lum = (x, y) => {
    const fx = Math.min(Math.max(x * (w - 1), 0), w - 1);
    const fy = Math.min(Math.max(y * (h - 1), 0), h - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
    const tx = fx - x0, ty = fy - y0;
    const px = (xx, yy) => {
      const i = (yy * w + xx) * 4;
      return (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
    };
    const top = px(x0, y0) * (1 - tx) + px(x1, y0) * tx;
    const bot = px(x0, y1) * (1 - tx) + px(x1, y1) * tx;
    return top * (1 - ty) + bot * ty;
  };

  // Thickness field: dark image → thick plate (blocks light).
  const thick = new Float32Array(NX * NY);
  const inset = border > 0 ? border / widthMm : 0; // normalized image inset
  const insetV = border > 0 ? border / heightMm : 0;
  for (let gy = 0; gy < NY; gy++) {
    for (let gx = 0; gx < NX; gx++) {
      const u = gx / (NX - 1);
      const v = gy / (NY - 1);
      let t;
      const inImage = u >= inset && u <= 1 - inset && v >= insetV && v <= 1 - insetV;
      if (!inImage) {
        t = borderT;
      } else {
        let l = lum((u - inset) / (1 - 2 * inset), (v - insetV) / (1 - 2 * insetV));
        if (invert) l = 1 - l;
        t = maxT - l * (maxT - minT);
      }
      thick[gy * NX + gx] = t;
    }
  }

  // Curvature: gentle cylindrical bend added to both surfaces.
  const curve = (u, v) =>
    curvX * (1 - (2 * u - 1) * (2 * u - 1)) / 2 + curvY * (1 - (2 * v - 1) * (2 * v - 1)) / 2;

  // Build watertight solid: front = back + thickness, back = curvature shell.
  const positions = [];
  const idxFront = (gx, gy) => gy * NX + gx;
  const idxBack = (gx, gy) => NX * NY + gy * NX + gx;
  const X = (u) => (u - 0.5) * widthMm;
  const Y = (v) => (v - 0.5) * heightMm;
  for (let gy = 0; gy < NY; gy++) {
    for (let gx = 0; gx < NX; gx++) {
      const u = gx / (NX - 1), v = gy / (NY - 1);
      const t = thick[gy * NX + gx];
      const c = curve(u, v);
      positions.push(X(u), Y(v), c + t);
    }
  }
  for (let gy = 0; gy < NY; gy++) {
    for (let gx = 0; gx < NX; gx++) {
      const u = gx / (NX - 1), v = gy / (NY - 1);
      positions.push(X(u), Y(v), curve(u, v));
    }
  }

  const indices = [];
  for (let gy = 0; gy < NY - 1; gy++) {
    for (let gx = 0; gx < NX - 1; gx++) {
      const a = idxFront(gx, gy), b = idxFront(gx + 1, gy);
      const c = idxFront(gx + 1, gy + 1), d = idxFront(gx, gy + 1);
      indices.push(a, b, c, a, c, d);
      const a2 = idxBack(gx, gy), b2 = idxBack(gx + 1, gy);
      const c2 = idxBack(gx + 1, gy + 1), d2 = idxBack(gx, gy + 1);
      indices.push(a2, c2, b2, a2, d2, c2);
    }
  }
  const wall = (t0, t1, b0, b1) => indices.push(t0, b0, b1, t0, b1, t1);
  for (let gx = 0; gx < NX - 1; gx++) {
    wall(idxFront(gx, 0), idxFront(gx + 1, 0), idxBack(gx, 0), idxBack(gx + 1, 0));
    wall(idxFront(gx + 1, NY - 1), idxFront(gx, NY - 1), idxBack(gx + 1, NY - 1), idxBack(gx, NY - 1));
  }
  for (let gy = 0; gy < NY - 1; gy++) {
    wall(idxFront(0, gy + 1), idxFront(0, gy), idxBack(0, gy + 1), idxBack(0, gy));
    wall(idxFront(NX - 1, gy), idxFront(NX - 1, gy + 1), idxBack(NX - 1, gy + 1), idxBack(NX - 1, gy));
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  let mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xf3ede2, roughness: 0.6 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  // Keychain hole: cylinder through the plate near a corner.
  if (options.keychainHole) {
    const hr = Math.max(options.keychainHoleRadius ?? 2, 0.8);
    const cyl = new THREE.CylinderGeometry(hr, hr, maxT * 4 + Math.abs(curvX) + Math.abs(curvY) + 4, 24);
    cyl.rotateX(Math.PI / 2);
    cyl.translate(X(0.12), Y(0.12), 0);
    const evaluator = new Evaluator();
    evaluator.attributes = ['position', 'normal'];
    evaluator.useGroups = false;
    const r = evaluator.evaluate(makeBrush(mesh.geometry.clone()), makeBrush(cyl), SUBTRACTION);
    mesh.geometry.dispose();
    // CSG output is non-indexed; weld duplicate vertices so the plate stays a
    // compact indexed solid consistent with the indexed base plate. Only
    // matching position+normal vertices merge, so sharp hole edges are kept.
    const welded = mergeVertices(r.geometry, 1e-4);
    r.geometry.dispose();
    mesh.geometry = welded;
  }

  return mesh;
}

// Build the relief heightmap used by all surface-lithophane features:
// 1 = raised, 0 = flush. Lithophane convention is dark = thick = raised, so
// relief = 1 - luminance; `invert` flips it (light = raised). Shared by the
// whole-model projection and the interactive placement tool so both behave
// identically.
export function lithophaneReliefHeightmap(imageData, invert = false) {
  const w = imageData.width ?? imageData.w;
  const h = imageData.height ?? imageData.h;
  const data = imageData.data;
  if (!w || !h || !data) throw new Error('Empty image');
  const relief = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const j = i * 4;
    const lum = (data[j] * 0.299 + data[j + 1] * 0.587 + data[j + 2] * 0.114) / 255;
    relief[i] = invert ? lum : 1 - lum;
  }
  return { width: w, height: h, data: relief };
}

// Project a lithophane's relief onto the surface of an existing model
// ("lithophane on a surface"). Image luminance drives outward
// displacement of the mesh: by default dark pixels raise the surface — the
// same convention as the plate (dark = thick = opaque when backlit) — and
// `invert` flips it. Relief depth is expressed as a fraction of the model's
// bounding-box diagonal, so the result looks correct regardless of the
// model's file units (geometry local coords are NOT normalized on load).
// options: { reliefFraction = 0.02, mode = 'planar-xy', invert = false,
//            subdivide = true, targetDivisions = 200, scale = 1, offset = [0, 0] }
export function lithophaneOnSurface(geometry, imageData, options = {}) {
  const heightmap = lithophaneReliefHeightmap(imageData, !!options.invert);

  let geo = geometry.clone();
  // Weld the triangle soup into a watertight mesh with shared, smooth normals
  // before displacing. Imported STL/OBJ are unshared per-triangle vertices;
  // displacing them tears the surface into jagged scars (same fix as the
  // texture engine). Welding first makes the relief continuous.
  // With subdivision off preserve vertex order, colors, UVs and seams.
  // Average coincident normals on a temporary welded copy to prevent cracks.
  if (options.subdivide === false) {
    const welded = geo.clone();
    weldVertices(welded);
    const normals = new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3);
    for (let i = 0; i < welded.index.count; i++) {
      normals.copyAt(geo.index ? geo.index.getX(i) : i, welded.attributes.normal, welded.index.getX(i));
    }
    geo.setAttribute('normal', normals);
    welded.dispose();
  } else repairMesh(geo);
  geo.computeBoundingBox();
  const diag = geo.boundingBox.getSize(new THREE.Vector3()).length() || 1;

  // Raise density so fine image detail lands on vertices. The subdivision
  // target is scale-invariant: a fixed number of divisions across the model.
  if (options.subdivide !== false) {
    const target = diag / Math.max(16, options.targetDivisions ?? 200);
    let edge = averageEdgeLength(geo);
    let iters = 0;
    while (edge > target && iters < 4) {
      const candidate = subdivideGeometry(geo, 1, 2_000_000);
      geo.dispose();
      geo = candidate;
      edge /= 2;
      iters++;
    }
  }

  // Relief depth as a fraction of the bbox diagonal (subdivision does not
  // change the bbox, so the pre-subdivision diagonal is still valid).
  const amplitude = (options.reliefFraction ?? 0.02) * diag;

  applyDisplacement(geo, [
    {
      heightmap,
      mode: options.mode || 'planar-xy',
      scale: options.scale ?? 1,
      offset: options.offset ?? [0, 0],
    },
  ], {
    amplitude,
    symmetric: false,
    wrap: false,
  });

  return geo;
}

// Convenience: apply a surface lithophane onto a live mesh in place.
export function lithophaneOnSurfaceMesh(mesh, imageData, options = {}) {
  const newGeo = lithophaneOnSurface(mesh.geometry, imageData, options);
  mesh.geometry.dispose();
  mesh.geometry = newGeo;
  return mesh;
}