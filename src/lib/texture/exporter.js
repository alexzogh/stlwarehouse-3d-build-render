import { desktopEngine, runEngine } from '../engine.js';
import { Matrix4 } from 'three';

// Binary STL export.
// Writes a standard 84-byte-header binary STL from a mesh, optionally
// applying a world matrix.

// Build a binary STL Uint8Array from a geometry + matrix.
export function geometryToBinarySTL(geometry, matrix = null) {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  if (!pos) throw new Error('geometry has no position');

  const triCount = index ? index.count / 3 : pos.count / 3;
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // 80-byte header.
  const header = 'STLWarehouse Studio binary STL';
  for (let i = 0; i < 79 && i < header.length; i++) {
    bytes[i] = header.charCodeAt(i);
  }
  view.setUint32(80, triCount, true);

  let offset = 84;

  const ax = matrix ? matrix.elements[0] : 1, ay = matrix ? matrix.elements[1] : 0, az = matrix ? matrix.elements[2] : 0;
  const bx = matrix ? matrix.elements[4] : 0, by = matrix ? matrix.elements[5] : 1, bz = matrix ? matrix.elements[6] : 0;
  const cx = matrix ? matrix.elements[8] : 0, cy = matrix ? matrix.elements[9] : 0, cz = matrix ? matrix.elements[10] : 1;
  const tx = matrix ? matrix.elements[12] : 0, ty = matrix ? matrix.elements[13] : 0, tz = matrix ? matrix.elements[14] : 0;

  const transform = (x, y, z, out) => {
    out[0] = ax * x + bx * y + cx * z + tx;
    out[1] = ay * x + by * y + cy * z + ty;
    out[2] = az * x + bz * y + cz * z + tz;
  };

  const mirrored = matrix && matrix.determinant() < 0;
  const p0 = [0, 0, 0], p1 = [0, 0, 0], p2 = [0, 0, 0];
  for (let t = 0; t < triCount; t++) {
    const ia = index ? index.getX(t * 3) : t * 3;
    const b = t*3 + (mirrored ? 2 : 1);
    const c = t*3 + (mirrored ? 1 : 2);
    const ib = index ? index.getX(b) : b;
    const ic = index ? index.getX(c) : c;

    transform(pos.getX(ia), pos.getY(ia), pos.getZ(ia), p0);
    transform(pos.getX(ib), pos.getY(ib), pos.getZ(ib), p1);
    transform(pos.getX(ic), pos.getY(ic), pos.getZ(ic), p2);

    // Face normal (recomputed from the transformed triangle for accuracy).
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1];
    let ny = e1[2] * e2[0] - e1[0] * e2[2];
    let nz = e1[0] * e2[1] - e1[1] * e2[0];
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    view.setFloat32(offset, nx, true); view.setFloat32(offset + 4, ny, true); view.setFloat32(offset + 8, nz, true);
    view.setFloat32(offset + 12, p0[0], true); view.setFloat32(offset + 16, p0[1], true); view.setFloat32(offset + 20, p0[2], true);
    view.setFloat32(offset + 24, p1[0], true); view.setFloat32(offset + 28, p1[1], true); view.setFloat32(offset + 32, p1[2], true);
    view.setFloat32(offset + 36, p2[0], true); view.setFloat32(offset + 40, p2[1], true); view.setFloat32(offset + 44, p2[2], true);
    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }

  return bytes;
}

// Export a whole object (all meshes merged, world transforms applied).
export function objectToBinarySTL(object, mmPerUnit = 1) {
  const units = new Matrix4().makeScale(mmPerUnit, mmPerUnit, mmPerUnit);
  object.updateWorldMatrix(true, true);
  const parts = [];
  object.traverseVisible((o) => {
    if (o.isMesh && !o.userData.isEdgeOverlay && o.geometry && o.geometry.getAttribute('position')) {
      parts.push({ geometry: o.geometry, matrix: units.clone().multiply(o.matrixWorld) });
    }
  });
  if (!parts.length) throw new Error('object has no meshes');

  if (parts.length === 1) {
    return geometryToBinarySTL(parts[0].geometry, parts[0].matrix);
  }

  // Merge multiple meshes into one STL by concatenating triangles.
  let total = 0;
  for (const p of parts) {
    const g = p.geometry;
    const index = g.getIndex();
    total += index ? index.count / 3 : g.getAttribute('position').count / 3;
  }
  const buffer = new ArrayBuffer(84 + total * 50);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const header = 'STLWarehouse Studio binary STL';
  for (let i = 0; i < 79 && i < header.length; i++) bytes[i] = header.charCodeAt(i);
  view.setUint32(80, total, true);

  let offset = 84;
  for (const { geometry, matrix } of parts) {
    const sub = geometryToBinarySTL(geometry, matrix);
    // Skip the 84-byte header of the sub-STL.
    bytes.set(sub.subarray(84), offset);
    offset += sub.length - 84;
  }
  return bytes;
}
export async function exportSTL(object, mmPerUnit = 1) {
  if (!desktopEngine()) {
    const bytes = objectToBinarySTL(object, mmPerUnit);
    verifySTL(bytes, object, mmPerUnit);
    return bytes;
  }
  return (await runEngine('stl', { objects:[object], scale:mmPerUnit })).bytes;
}

export function verifySTL(bytes, object, mm) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let count = 0;
  object.updateWorldMatrix(true, true);
  object.traverseVisible(mesh => {
    if (!mesh.isMesh || mesh.userData.isEdgeOverlay) return;
    const { index, attributes: {position} } = mesh.geometry;
    if (!position) return;
    const matrix = new Matrix4().makeScale(mm,mm,mm).multiply(mesh.matrixWorld);
    const order = matrix.determinant() < 0 ? [0,2,1] : [0,1,2];
    for (let i=0; i<(index || position).count; i+=3) {
      let offset = 96 + 50 * count++;
      for (const k of order) {
        const id = index ? index.getX(i+k) : i+k;
        const m = matrix.elements;
        for (let axis=0; axis<3; axis++,offset+=4) {
          const v = m[axis]*position.getX(id) + m[4+axis]*position.getY(id)
            + m[8+axis]*position.getZ(id) + m[12+axis];
          if (!Number.isFinite(Math.fround(v)) || Math.fround(v) !== view.getFloat32(offset,true))
            throw Error('STL geometry changed during export');
        }
      }
    }
  });
  if (view.getUint32(80,true) !== count || bytes.length !== 84+50*count)
    throw Error('STL triangle count changed during export');
}
