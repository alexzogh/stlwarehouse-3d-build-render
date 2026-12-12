// Emboss / deboss: project a heightmap (text or image) onto a mesh by
// displacing vertices along their normals. Reuses the Texture section's
// displacement + subdivision pipeline.
import { applyDisplacement } from '../texture/displacement.js';
import { subdivideGeometry } from '../texture/subdivision.js';
import { imageDataToHeightmap } from '../texture/heightmap.js';
import { averageEdgeLength } from './meshops.js';

// Projection axes for the emboss direction.
export const EmbossAxes = [
  { id: 'top', label: 'From top (XZ)', mode: 'planar-xz' },
  { id: 'front', label: 'From front (XY)', mode: 'planar-xy' },
  { id: 'side', label: 'From side (YZ)', mode: 'planar-yz' },
];

// Emboss (depth > 0) or deboss (depth < 0) imageData onto a mesh.
// Returns a NEW geometry; the caller swaps it in.
// options: { depth = 0.05, axis = 'top', subdivide = true, targetEdge = 0.02,
//            scale = 1, offset = [0, 0] }
export function embossGeometry(geometry, imageData, options = {}) {
  const depth = options.depth ?? 0.05;
  const axisSpec = EmbossAxes.find((a) => a.id === (options.axis || 'top')) || EmbossAxes[0];
  const scale = options.scale ?? 1;
  const offset = options.offset ?? [0, 0];

  let geo = geometry.clone();

  // Raise density so fine detail lands on vertices.
  if (options.subdivide !== false) {
    const target = options.targetEdge ?? 0.02;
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

  const heightmap = imageDataToHeightmap(imageData);
  applyDisplacement(geo, [
    { heightmap, mode: axisSpec.mode, scale, offset },
  ], {
    amplitude: depth,
    symmetric: false,
    wrap: false,
  });

  return geo;
}

// Convenience: emboss onto a live mesh in place (for preview/apply flows).
export function embossMesh(mesh, imageData, options = {}) {
  const newGeo = embossGeometry(mesh.geometry, imageData, options);
  mesh.geometry.dispose();
  mesh.geometry = newGeo;
  return mesh;
}