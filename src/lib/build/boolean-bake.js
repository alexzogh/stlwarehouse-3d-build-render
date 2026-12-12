// Shared CSG baking helper: merge all meshes of an object into one
// world-space geometry. CSG only needs position + normal, so uv is stripped
// for merge compatibility.
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { eachMesh } from './meshops.js';

export function bakeWorldGeometry(object) {
  object.updateWorldMatrix(true, true);
  const parts = [];
  eachMesh(object, (mesh) => {
    const g = mesh.geometry.clone();
    g.applyMatrix4(mesh.matrixWorld);
    if (g.getAttribute('uv')) g.deleteAttribute('uv');
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    parts.push(g);
  });
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  return merged;
}