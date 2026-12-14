import * as THREE from 'three';
import { hollowGeometry } from './build/hollow.js';
import { autoRepairGeometry } from './build/repair-pipeline.js';
import { voxelRemesh } from './build/voxel-remesh.js';
import { smoothMesh, weldVertices } from './build/meshops.js';

export const modifiers = {
  'Resize (%)': (g, value) => {
    const scale = value / 100;
    return g.scale(scale, scale, scale);
  },
  ...Object.fromEntries(['x','y','z'].map(axis => ['Lock '+axis.toUpperCase()+' (mm)', (g,value,mm) => {
    g.computeBoundingBox();
    const center = g.boundingBox.getCenter(new THREE.Vector3());
    const size = g.boundingBox.getSize(new THREE.Vector3())[axis];
    if (!(size>0)) throw Error('Cannot constrain a flat axis');
    const factors = new THREE.Vector3(1,1,1);
    factors[axis] = value / (mm * size);
    return g.translate(-center.x,-center.y,-center.z).scale(...factors.toArray()).translate(...center.toArray());
  }])),
  'Smooth (passes)': (g, value) => {
    if (!g.index) weldVertices(g, 1e-6);
    smoothMesh(g, { iterations: Math.min(30, Math.ceil(value)) });
    return g;
  },
  'Hollow (mm)': (g, value, mm) => hollowGeometry(g, { thickness: value / mm }),
  'Drained shell (mm)': (g, value, mm) => hollowGeometry(g, {
    thickness: value / mm, drains: true, drainRadius: 1.5 / mm, drainCount: 2,
  }),
  'Ridges (mm)': (g, value, mm) => ripple(g, value / mm, false),
  'Crosshatch (mm)': (g, value, mm) => ripple(g, value / mm, true),
  'Weld (mm)': (g, value, mm) => {
    autoRepairGeometry(g, { tolerance: value / mm, fill: false });
    return g;
  },
  'Repair (mm)': (g, value, mm) => {
    autoRepairGeometry(g, { tolerance: value / mm });
    return g;
  },
  'Rebuild (cells)': (g, value) => voxelRemesh(g, { resolution: value }),
};

function ripple(g, amplitude, cross) {
  const { position, normal } = g.attributes;
  g.computeBoundingBox();
  const period = g.boundingBox.getSize(new THREE.Vector3()).length() / 20 || 1;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i);
    const wave = Math.sin(v.y * 2 * Math.PI / period);
    const depth = amplitude * wave * (cross ? Math.cos((v.x + v.z) * 2 * Math.PI / period) : 1);
    v.addScaledVector(n.fromBufferAttribute(normal, i), depth);
    position.setXYZ(i, v.x, v.y, v.z);
  }
  position.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

export function applySteps(geometry, steps, mm, progress = () => {}) {
  for (const [index,step] of steps.entries()) {
    if (!step.enabled) continue;
    if (!Object.hasOwn(modifiers, step.type) || !Number.isFinite(step.value) || step.value <= 0) {
      throw Error('Choose a modifier and enter a positive value');
    }
    const next = modifiers[step.type](geometry, step.value, mm);
    if (next !== geometry) geometry.dispose();
    geometry = next;
    progress((index+1)/steps.length);
  }
  return geometry;
}
