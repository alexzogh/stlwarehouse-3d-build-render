import * as T from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { eachMesh } from './build/meshops.js';

export function flat(source) {
  const meshes = [];
  eachMesh(source, (o) => meshes.push(o));
  if (meshes.length !== 1) throw Error('Choose a single mesh for face tools');
  const m = meshes[0];
  m.updateWorldMatrix(true, false);
  const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
  return g.applyMatrix4(m.matrixWorld);
}
export function triangle(p, i, t = new T.Triangle()) {
  t.a.fromBufferAttribute(p, 3 * i);
  t.b.fromBufferAttribute(p, 3 * i + 1);
  t.c.fromBufferAttribute(p, 3 * i + 2);
  return t;
}
export function transfer(source, target, tolerance, color) {
  const base = flat(source),
    bvh = new MeshBVH(base, { indirect: true });
  const g = flat(target),
    p = g.attributes.position;
  const uv = base.attributes.uv,
    paint = base.attributes.color;
  const colors = new T.BufferAttribute(new Float32Array(p.count * 3), 3);
  const tex = uv ? new T.BufferAttribute(new Float32Array(p.count * 2), 2) : null;
  let review = 0;
  const t = new T.Triangle(),
    s = new T.Triangle(),
    v = new T.Vector3(),
    n = new T.Vector3(),
    m = new T.Vector3(),
    bary = new T.Vector3();
  for (let i = 0; i < p.count / 3; i++) {
    triangle(p, i, t);
    const hit = bvh.closestPointToPoint(t.getMidpoint(v));
    triangle(base.attributes.position, hit.faceIndex, s);
    const fresh = hit.distance > tolerance || t.getNormal(n).dot(s.getNormal(m)) < 0.92;
    if (fresh) review++;
    for (let j = 3 * i; j < 3 * i + 3; j++) {
      const closest = fresh ? null : bvh.closestPointToPoint(v.fromBufferAttribute(p, j));
      if (!closest || closest.distance > tolerance) {
        colors.setXYZ(j, color.r, color.g, color.b);
        continue;
      }
      // Prefer the centroid's face at shared edges to keep UV seams sharp.
      const onFace = s.closestPointToPoint(v, bary).distanceTo(v) <= tolerance;
      const face = onFace ? hit.faceIndex : closest.faceIndex;
      const src = onFace ? s : triangle(base.attributes.position, face);
      src.getBarycoord(onFace ? v : closest.point, bary);
      const start = face * 3;
      const blend = (attr, k) =>
        attr.getComponent(start, k) * bary.x +
        attr.getComponent(start + 1, k) * bary.y +
        attr.getComponent(start + 2, k) * bary.z;
      if (tex) tex.setXY(j, blend(uv, 0), blend(uv, 1));
      if (paint) colors.setXYZ(j, blend(paint, 0), blend(paint, 1));
      else colors.setXYZ(j, 1, 1, 1);
    }
  }
  if (tex) g.setAttribute('uv', tex);
  g.setAttribute('color', colors);
  base.dispose();
  return { mesh: new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: true })), review };
}

