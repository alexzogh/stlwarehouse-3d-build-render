// Projection modes: map 3D positions to heightmap UVs.

export const ProjectionModes = [
  { id: 'planar-xy', label: 'Planar XY (front)' },
  { id: 'planar-xz', label: 'Planar XZ (top)' },
  { id: 'planar-yz', label: 'Planar YZ (side)' },
  { id: 'triplanar', label: 'Triplanar (blend)' },
  { id: 'cylindrical', label: 'Cylindrical' },
  { id: 'spherical', label: 'Spherical' },
  { id: 'stamp', label: 'Stamp (top-down box)' },
];

// Compute per-vertex UVs for one projection mode.
// Returns { uvs: Float32Array (2 per vertex), triplanar: bool }.
// geometry: BufferGeometry; bbox: Box3 in the geometry's local space.
// scale: texture repeat factor; offset: [ou, ov] shift.
export function computeProjections(geometry, bbox, mode, scale = 1, offset = [0, 0]) {
  const pos = geometry.getAttribute('position');
  const n = pos.count;
  if (mode === 'triplanar') {
    // Triplanar is sampled per-vertex inside displacement.js; no UVs needed.
    return { uvs: new Float32Array(n * 2), triplanar: true };
  }
  return { uvs: computeUVs(pos, bbox, mode, scale, offset), triplanar: false };
}

function computeUVs(pos, bbox, mode, scale, offset) {
  const n = pos.count;
  const uvs = new Float32Array(n * 2);
  const min = bbox.min, max = bbox.max;
  const sx = Math.max(max.x - min.x, 1e-9);
  const sy = Math.max(max.y - min.y, 1e-9);
  const sz = Math.max(max.z - min.z, 1e-9);
  const cx = (min.x + max.x) / 2;
  const cz = (min.z + max.z) / 2;

  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    let u = 0, v = 0;
    switch (mode) {
      case 'planar-xy':
        u = (x - min.x) / sx;
        v = (y - min.y) / sy;
        break;
      case 'planar-xz':
        u = (x - min.x) / sx;
        v = (z - min.z) / sz;
        break;
      case 'planar-yz':
        u = (z - min.z) / sz;
        v = (y - min.y) / sy;
        break;
      case 'cylindrical':
        u = Math.atan2(z - cz, x - cx) / (Math.PI * 2) + 0.5;
        v = (y - min.y) / sy;
        break;
      case 'spherical': {
        const dx = x - cx, dy = y - cy, dz = z - cz;
        const r = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        u = Math.atan2(dz, dx) / (Math.PI * 2) + 0.5;
        v = Math.acos(Math.min(1, Math.max(-1, dy / r))) / Math.PI;
        break;
      }
      case 'stamp':
        // Top-down stamp: project onto XZ, centered on the bbox.
        u = (x - cx) / sx + 0.5;
        v = (z - cz) / sz + 0.5;
        break;
      default:
        u = (x - min.x) / sx;
        v = (y - min.y) / sy;
    }
    uvs[i * 2] = u * scale + offset[0];
    uvs[i * 2 + 1] = v * scale + offset[1];
  }
  return uvs;
}