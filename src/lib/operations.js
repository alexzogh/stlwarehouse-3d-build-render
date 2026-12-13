import { seamReport } from './seams.js';
import {desktopEngine} from './engine.js';
import {nativeMeshes,surface} from './native-mesh.js';
import * as THREE from 'three';
import { planOrientation } from './build/auto-orient.js';
import { bakeWorldGeometry } from './build/boolean-bake.js';
import { applySteps } from './modifiers.js';
import { planBedFitCuts, performSequentialCut } from './build/intelligent-cut.js';

export function materialize(object) {
  const geometry = bakeWorldGeometry(object);
  if (!geometry) throw Error('Select one solid mesh with consistent attributes');
  return geometry;
}

export function evaluateStack(source, steps, mm) {
  const geometry = applySteps(materialize(source),steps,mm);
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
}

export function segment(source, profile, connector, order) {
  const plan = planBedFitCuts(source, profile);
  const axes = [...order].filter(axis => plan.overflow[axis]);
  if (!axes.length) throw Error('The model already fits the build volume');
  const count = axes.reduce((n, axis) => n * Math.ceil(plan.ratio[axis]), 1);
  if (count > 64) throw Error('More than 64 pieces required. Check units or select a larger bed.');
  if (desktopEngine()) {
    const mm=profile.mmPerUnit??1;
    const limits=[profile.bedW??220,profile.bedH??250,profile.bedD??220].map(v=>v/mm);
    return nativeMeshes('segment',[source],{limits,order,connector}).then(({parts})=>
      parts.map(p=>new THREE.Mesh(surface(p),new THREE.MeshStandardMaterial())));
  }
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
export async function cutAlternatives(source, profile, overhangDeg) {
  const { report } = await planOrientation(source, { overhangDeg });
  const down = new THREE.Vector3(0,-1,0);
  const geometry = materialize(source);
  const probe = new THREE.Mesh(geometry);
  const alternatives = [];
  for (const candidate of report.candidates.slice(0, 8)) {
    for (const yaw of [0,Math.PI/2]) {
      const rotation = new THREE.Quaternion().setFromUnitVectors(candidate.downNormal, down);
      rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(down, yaw));
      probe.quaternion.copy(rotation);
      const report=seamReport(geometry,rotation,profile);
      if(report.blocked)continue;
      const risk=candidate.overhangFrac;
      const score=Math.log2(report.parts)+report.seams*.15+candidate.score*2+
        Math.log1p(report.detail)*.05+report.seams/Math.max(1,report.area);
      alternatives.push({rotation,...report,risk,score});
    }
  }
  probe.material.dispose();
  geometry.dispose();
  if(!alternatives.length)throw Error('Every candidate crosses the protected region');
  function best(cost) {
    return alternatives.reduce((a,b) => cost(a) <= cost(b) ? a : b);
  }
  return {
    'Balanced': best(p => p.score),
    'Fewest parts': best(p => p.parts + p.risk),
    'Least overhang': best(p => p.risk + p.parts * 1e-6),
  };
}
