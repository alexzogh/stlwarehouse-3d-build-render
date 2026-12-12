import * as THREE from 'three';
import { volumeAndCentroid } from './build/printability.js';

function difference(geometry, positions, mm) {
  const current = new THREE.BufferGeometry();
  current.setAttribute('position', new THREE.BufferAttribute(positions,3));
  const size = g => {
    g.computeBoundingBox();
    return g.boundingBox.getSize(new THREE.Vector3());
  };
  const delta = size(current).sub(size(geometry)).multiplyScalar(mm);
  const volume = g => Math.abs(volumeAndCentroid(g).volume) * mm ** 3 / 1000;
  return 'Change from reference: ' + delta.toArray().map(n => n.toFixed(2)).join(' × ') +
    ' mm (XYZ), ' + (volume(current) - volume(geometry)).toFixed(3) + ' cm³, ' +
    (current.attributes.position.count - geometry.attributes.position.count)/3 + ' triangles. ';
}
import { MeshBVH } from 'three-mesh-bvh';

self.onmessage = ({ data: { positions, reference, wall, mm } }) => {
  try {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(reference || positions, 3));
    const tree = new MeshBVH(geometry, { indirect: true });
    const colors = new Float32Array(positions.length);
    const triangle = new THREE.Triangle();
    const ray = new THREE.Ray();
    const color = new THREE.Color();
    let min = Infinity, max = 0, unknown = 0, thin = 0;
    for (let i = 0; i < positions.length; i += 9) {
      if (i % 90000 === 0) self.postMessage({ progress: i / positions.length });
      triangle.a.fromArray(positions, i);
      triangle.b.fromArray(positions, i + 3);
      triangle.c.fromArray(positions, i + 6);
      triangle.getMidpoint(ray.origin);
      triangle.getNormal(ray.direction).negate();
      const distance = reference ? tree.closestPointToPoint(ray.origin)?.distance
        : tree.raycastFirst(ray, THREE.DoubleSide, 0.00001 / mm)?.distance;
      if (distance == null) {
        unknown++;
        color.set('#888888');
      } else {
        const value = distance * mm;
        min = Math.min(min, value);
        max = Math.max(max, value);
        if (value < wall) thin++;
        if (reference) color.set(value < 0.01 ? '#41b980' : value < wall ? '#edaa30' : '#e44545');
        else color.set(value < wall ? '#ed3030' : value < wall * 1.2 ? '#ffa600' : value > wall * 4 ? '#338aff' : '#32be7a');
      }
      for (let k = 0; k < 9; k += 3) color.toArray(colors, i + k);
    }
    if (!Number.isFinite(min)) throw Error('No opposing faces found. Check normals or repair the mesh.');
    const changes = reference ? difference(geometry,positions,mm) : '';
    self.postMessage({ colors, min, max, unknown, thin, changes }, [colors.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
