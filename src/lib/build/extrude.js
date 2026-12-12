// Extrusion tools:
//  1. extrudeFace — pick a triangle face and extrude it along its normal as
//     a prism solid (additive; combine with boolean subtract for pockets).
//  2. heightmapToSolid — turn an image into a watertight relief solid
//     ("extrude from image").
import * as THREE from 'three';

// Extract the triangle at faceIndex from a mesh (world space) and build a
// prism extruded along the face normal by `distance`.
// Returns a new world-space Mesh, or null when the face is invalid.
export function extrudeFace(mesh, faceIndex, distance) {
  const geo = mesh.geometry;
  const index = geo.getIndex();
  const pos = geo.getAttribute('position');
  if (!pos) return null;

  let a, b, c;
  if (index) {
    a = index.getX(faceIndex * 3);
    b = index.getX(faceIndex * 3 + 1);
    c = index.getX(faceIndex * 3 + 2);
  } else {
    a = faceIndex * 3; b = faceIndex * 3 + 1; c = faceIndex * 3 + 2;
  }
  if (a >= pos.count || b >= pos.count || c >= pos.count) return null;

  mesh.updateWorldMatrix(true, false);
  const m = mesh.matrixWorld;
  const va = new THREE.Vector3().fromBufferAttribute(pos, a).applyMatrix4(m);
  const vb = new THREE.Vector3().fromBufferAttribute(pos, b).applyMatrix4(m);
  const vc = new THREE.Vector3().fromBufferAttribute(pos, c).applyMatrix4(m);

  // Face normal (world space).
  const ab = vb.clone().sub(va);
  const ac = vc.clone().sub(va);
  const n = new THREE.Vector3().crossVectors(ab, ac).normalize();
  if (n.lengthSq() < 1e-12) return null;

  const off = n.clone().multiplyScalar(distance);
  const va2 = va.clone().add(off);
  const vb2 = vb.clone().add(off);
  const vc2 = vc.clone().add(off);

  // Prism: original triangle (bottom), extruded triangle (top), 3 side quads.
  const verts = [
    va, vb, vc,        // 0,1,2 bottom
    va2, vb2, vc2,     // 3,4,5 top
  ];
  const positions = [];
  const normals = [];
  const pushTri = (p0, p1, p2) => {
    const e1 = p1.clone().sub(p0);
    const e2 = p2.clone().sub(p0);
    const fn = new THREE.Vector3().crossVectors(e1, e2).normalize();
    for (const p of [p0, p1, p2]) {
      positions.push(p.x, p.y, p.z);
      normals.push(fn.x, fn.y, fn.z);
    }
  };
  // Bottom (original winding).
  pushTri(va, vb, vc);
  // Top (reversed winding).
  pushTri(vc2, vb2, va2);
  // Sides: (v[i], v[i+1], v[i+1]+off, v[i]+off) — order for outward normals.
  const sides = [[0, 1], [1, 2], [2, 0]];
  for (const [i, j] of sides) {
    pushTri(verts[i], verts[j], verts[j + 3]);
    pushTri(verts[i], verts[j + 3], verts[i + 3]);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  const mat = (mesh.material && !Array.isArray(mesh.material))
    ? mesh.material
    : new THREE.MeshStandardMaterial({ color: 0xb8c4d8 });
  const prism = new THREE.Mesh(geometry, mat);
  prism.castShadow = true;
  prism.receiveShadow = true;
  return prism;
}

// Turn an ImageData into a watertight relief solid.
// Luminance drives height; the bottom stays flat at z=0.
// options: { heightScale = 0.5, resolution = 256 (max grid edge), invert = false }
export function heightmapToSolid(imageData, options = {}) {
  const { w, h, data } = imageData;
  if (!w || !h) throw new Error('Empty image');
  const heightScale = options.heightScale ?? 0.5;
  const invert = !!options.invert;
  const res = Math.min(options.resolution ?? 256, 512);

  // Sample grid with bilinear interpolation.
  const N = Math.min(res, Math.max(w, h));
  const heights = new Float32Array(N * N);
  const lum = (x, y) => {
    // Bilinear sample of the image luminance at normalized coords.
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
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      let v = lum(gx / (N - 1), gy / (N - 1));
      if (invert) v = 1 - v;
      heights[gy * N + gx] = v * heightScale;
    }
  }

  // World layout: grid spans [-1, 1] in x/y, height in +z.
  const positions = [];
  const normals = [];
  const idxTop = (gx, gy) => gy * N + gx;
  const idxBot = (gx, gy) => N * N + gy * N + gx;
  const toWorld = (gx, gy) => [(gx / (N - 1)) * 2 - 1, (gy / (N - 1)) * 2 - 1];

  // Top surface vertices.
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      const [x, y] = toWorld(gx, gy);
      positions.push(x, y, heights[idxTop(gx, gy)]);
      normals.push(0, 0, 1);
    }
  }
  // Bottom surface vertices (flat, z=0).
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      const [x, y] = toWorld(gx, gy);
      positions.push(x, y, 0);
      normals.push(0, 0, -1);
    }
  }

  const indices = [];
  // Top grid (winding up).
  for (let gy = 0; gy < N - 1; gy++) {
    for (let gx = 0; gx < N - 1; gx++) {
      const a = idxTop(gx, gy), b = idxTop(gx + 1, gy);
      const c = idxTop(gx + 1, gy + 1), d = idxTop(gx, gy + 1);
      indices.push(a, b, c, a, c, d);
    }
  }
  // Bottom grid (winding down).
  for (let gy = 0; gy < N - 1; gy++) {
    for (let gx = 0; gx < N - 1; gx++) {
      const a = idxBot(gx, gy), b = idxBot(gx + 1, gy);
      const c = idxBot(gx + 1, gy + 1), d = idxBot(gx, gy + 1);
      indices.push(a, c, b, a, d, c);
    }
  }
  // Side walls around the boundary.
  const wall = (t0, t1, b0, b1) => {
    indices.push(t0, b0, b1, t0, b1, t1);
  };
  for (let gx = 0; gx < N - 1; gx++) {
    wall(idxTop(gx, 0), idxTop(gx + 1, 0), idxBot(gx, 0), idxBot(gx + 1, 0)); // y=0 edge
    wall(idxTop(gx + 1, N - 1), idxTop(gx, N - 1), idxBot(gx + 1, N - 1), idxBot(gx, N - 1)); // y=1 edge
  }
  for (let gy = 0; gy < N - 1; gy++) {
    wall(idxTop(0, gy + 1), idxTop(0, gy), idxBot(0, gy + 1), idxBot(0, gy)); // x=0 edge
    wall(idxTop(N - 1, gy), idxTop(N - 1, gy + 1), idxBot(N - 1, gy), idxBot(N - 1, gy + 1)); // x=1 edge
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xd8cbb8 }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}