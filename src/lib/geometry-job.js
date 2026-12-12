import * as THREE from 'three';

// Buffers passed to the worker must belong to a scratch geometry.
export function packGeometry(geometry) {
  const attributes = {};
  for (const [name, attr] of Object.entries(geometry.attributes)) {
    if (attr.count !== geometry.attributes.position.count) continue;
    const array = attr.isInterleavedBufferAttribute ? attr.clone().array : attr.array;
    attributes[name] = { array, size:attr.itemSize, normalized:attr.normalized };
  }
  return { attributes, index: geometry.index?.array };
}

export function transferList(data) {
  const buffers = new Set(Object.values(data.attributes).map(attr => attr.array.buffer));
  if (data.index) buffers.add(data.index.buffer);
  return [...buffers];
}

export function unpackGeometry(data) {
  const geometry = new THREE.BufferGeometry();
  for (const [name,attr] of Object.entries(data.attributes)) {
    geometry.setAttribute(name, new THREE.BufferAttribute(attr.array,attr.size,attr.normalized));
  }
  if (data.index) geometry.setIndex(new THREE.BufferAttribute(data.index,1));
  return geometry;
}
