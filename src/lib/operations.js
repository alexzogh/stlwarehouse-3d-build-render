import * as THREE from 'three';
import { suggestOrientation } from './build/auto-orient.js';
import { bakeWorldGeometry } from './build/boolean-bake.js';
import { hollowGeometry } from './build/hollow.js';
import { autoRepairGeometry } from './build/repair-pipeline.js';
import { voxelRemesh } from './build/voxel-remesh.js';
import { smoothMesh, weldVertices } from './build/meshops.js';
import { planBedFitCuts, performSequentialCut } from './build/intelligent-cut.js';

export function materialize(object) {
  const geometry = bakeWorldGeometry(object);
  if (!geometry) throw Error('Select one solid mesh with consistent attributes');
  return geometry;
}

export const modifiers = {
  'Resize (%)': (g, value) => {
    const scale = value / 100;
    return g.scale(scale, scale, scale);
  },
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

export function evaluateStack(source, steps, mm) {
  let geometry = materialize(source);
  for (const step of steps) {
    if (!step.enabled) continue;
    if (!Object.hasOwn(modifiers, step.type) || !Number.isFinite(step.value) || step.value <= 0) {
      throw Error('Choose a modifier and enter a positive value');
    }
    const next = modifiers[step.type](geometry, step.value, mm);
    if (next !== geometry) geometry.dispose();
    geometry = next;
  }
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
}

export function segment(source, profile, connector, order) {
  const plan = planBedFitCuts(source, profile);
  const axes = [...order].filter(axis => plan.overflow[axis]);
  if (!axes.length) throw Error('The model already fits the build volume');
  const count = axes.reduce((n, axis) => n * Math.ceil(plan.ratio[axis]), 1);
  if (count > 64) throw Error('More than 64 pieces required. Check units or select a larger bed.');
  let parts = [source];
  for (const axis of axes) {
    parts = parts.flatMap(part => {
      const { planes } = planBedFitCuts(part, { ...profile, axis });
      return planes.length ? performSequentialCut(part, planes, { connector }).parts : [part];
    });
  }
  return parts;
}

export async function vectorArtwork(file, width, depth) {
  const { SVGLoader } = await import('three/examples/jsm/loaders/SVGLoader.js');
  const svg = new SVGLoader().parse(await file.text());
  const shapes = svg.paths.flatMap(path => path.userData.style.fill === 'none' ? [] : SVGLoader.createShapes(path));
  if (!shapes.length) throw Error('Use an SVG with closed, filled paths');
  const g = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false });
  g.computeBoundingBox();
  const scale = width / g.boundingBox.getSize(new THREE.Vector3()).x;
  if (!Number.isFinite(scale)) throw Error('Artwork has zero width');
  g.scale(scale, scale, 1).rotateX(Math.PI).center();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial());
}

// Rank orientations using the actual build envelope. Counts assume rectangular
// grid cuts. A sparse or concave mesh can occupy fewer cells.
export function cutAlternatives(source, profile, overhangDeg) {
  const { report } = suggestOrientation(source, { overhangDeg });
  const down = new THREE.Vector3(0,-1,0);
  const geometry = materialize(source);
  const probe = new THREE.Mesh(geometry);
  const alternatives = [];
  for (const candidate of report.candidates.slice(0, 8)) {
    for (const yaw of [0,Math.PI/2]) {
      const rotation = new THREE.Quaternion().setFromUnitVectors(candidate.downNormal, down);
      rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(down, yaw));
      probe.quaternion.copy(rotation);
      const plan = planBedFitCuts(probe, profile);
      const [x,y,z] = Object.values(plan.ratio).map(r => Math.max(1, Math.ceil(r - 1e-9)));
      const parts = x*y*z;
      const seams = x+y+z-3;
      const risk = candidate.overhangFrac;
      const score = Math.log2(parts) + seams * 0.15 + candidate.score * 2;
      alternatives.push({rotation,parts,seams,risk,score});
    }
  }
  probe.material.dispose();
  geometry.dispose();
  function best(cost) {
    return alternatives.reduce((a,b) => cost(a) <= cost(b) ? a : b);
  }
  return {
    'Balanced': best(p => p.score),
    'Fewest parts': best(p => p.parts + p.risk),
    'Least overhang': best(p => p.risk + p.parts * 1e-6),
  };
}
