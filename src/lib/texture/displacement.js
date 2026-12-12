// Displacement engine: push mesh vertices along their normals by heightmap
// values. Supports up to 4 stacked layers, each with its own projection
// mode, scale and offset.
import * as THREE from 'three';
import { computeProjections } from './mapping.js';
import { sampleHeightmap } from './heightmap.js';

// Apply displacement to a geometry in place.
// layers: [{ heightmap, mode, scale = 1, offset = [0, 0] }]  (max 4)
// options: { amplitude = 0.1, symmetric = false, wrap = true }
// Returns the number of displaced vertices.
export function applyDisplacement(geometry, layers, options = {}) {
  const pos = geometry.getAttribute('position');
  if (!pos || !layers || !layers.length) return 0;
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const nor = geometry.getAttribute('normal');

  const amplitude = options.amplitude ?? 0.1;
  const symmetric = !!options.symmetric;
  const wrap = options.wrap !== false;

  geometry.computeBoundingBox();
  const bbox = geometry.boundingBox;

  // Precompute per-layer UVs (non-triplanar modes).
  const prepared = layers.slice(0, 4).map((layer) => {
    const { uvs, triplanar } = computeProjections(
      geometry, bbox, layer.mode || 'planar-xy',
      layer.scale ?? 1, layer.offset ?? [0, 0]
    );
    return { ...layer, uvs, triplanar };
  });

  const min = bbox.min, max = bbox.max;
  const sx = Math.max(max.x - min.x, 1e-9);
  const sy = Math.max(max.y - min.y, 1e-9);
  const sz = Math.max(max.z - min.z, 1e-9);

  const disp = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
    let d = 0;

    for (const layer of prepared) {
      const hm = layer.heightmap;
      if (!hm) continue;
      let h;
      if (layer.triplanar) {
        // Blend the three axis projections by |normal| weights.
        const wx = Math.abs(nx), wy = Math.abs(ny), wz = Math.abs(nz);
        const wsum = wx + wy + wz || 1;
        const hXY = sampleHeightmap(hm, (x - min.x) / sx, (y - min.y) / sy, wrap);
        const hXZ = sampleHeightmap(hm, (x - min.x) / sx, (z - min.z) / sz, wrap);
        const hYZ = sampleHeightmap(hm, (z - min.z) / sz, (y - min.y) / sy, wrap);
        h = (hXY * wz + hXZ * wy + hYZ * wx) / wsum;
      } else {
        h = sampleHeightmap(hm, layer.uvs[i * 2], layer.uvs[i * 2 + 1], wrap);
      }
      d += amplitude * (symmetric ? h - 0.5 : h);
    }
    disp[i] = d;
  }

  // Apply along normals.
  for (let i = 0; i < pos.count; i++) {
    const d = disp[i];
    if (d === 0) continue;
    pos.setXYZ(
      i,
      pos.getX(i) + nor.getX(i) * d,
      pos.getY(i) + nor.getY(i) * d,
      pos.getZ(i) + nor.getZ(i) * d
    );
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return pos.count;
}