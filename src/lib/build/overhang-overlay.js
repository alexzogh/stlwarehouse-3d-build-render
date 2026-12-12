// Overhang heatmap overlay (feature: overhang heatmap).
// Colors a geometry's vertices by overhang severity so problem areas glow red
// in the viewport. Severity is the face normal's downward tilt beyond the
// support-angle threshold, averaged onto vertices. Pure logic: returns a NEW
// geometry carrying a 'color' attribute; the caller supplies a
// vertexColors material.
import * as THREE from 'three';
import { faceStats } from './overhang.js';

// Severity ramp: 0 (safe) -> green, 0.5 -> amber, 1 (critical) -> red.
const RAMP = [
  { t: 0.0, c: [0.18, 0.78, 0.45] }, // #2ec873-ish green
  { t: 0.5, c: [0.95, 0.77, 0.11] }, // amber
  { t: 1.0, c: [0.91, 0.27, 0.21] }, // red
];

function rampColor(s) {
  const t = Math.max(0, Math.min(1, s));
  for (let i = 0; i < RAMP.length - 1; i++) {
    const a = RAMP[i], b = RAMP[i + 1];
    if (t <= b.t) {
      const f = (t - a.t) / (b.t - a.t || 1);
      return [
        a.c[0] + (b.c[0] - a.c[0]) * f,
        a.c[1] + (b.c[1] - a.c[1]) * f,
        a.c[2] + (b.c[2] - a.c[2]) * f,
      ];
    }
  }
  return RAMP[RAMP.length - 1].c;
}

// Per-face overhang severity in [0, 1].
// n.y is the normal's up-component (+Y = up). A face is an overhang when its
// normal points down steeper than `overhangDeg` from vertical... slicer
// convention: threshold measured from the build plate normal, so a face at
// exactly `overhangDeg` from horizontal-down starts to need support.
export function faceSeverity(stats, overhangDeg = 45) {
  const sinT = Math.sin(THREE.MathUtils.degToRad(overhangDeg));
  const sev = new Float32Array(stats.count);
  for (let f = 0; f < stats.count; f++) {
    const ny = stats.normals[f * 3 + 1];
    // -ny: downward tilt. Beyond sinT -> severity ramps 0..1 over the rest.
    const down = -ny;
    if (down <= sinT) { sev[f] = 0; continue; }
    sev[f] = Math.min(1, (down - sinT) / Math.max(1e-6, 1 - sinT));
  }
  return sev;
}

// Build a colored CLONE of the geometry with per-vertex overhang severity.
// options: { overhangDeg = 45 }
// Returns a new BufferGeometry (position + color attributes).
export function buildOverhangColoredGeometry(geometry, options = {}) {
  const stats = faceStats(geometry);
  const sev = faceSeverity(stats, options.overhangDeg ?? 45);

  // Average face severity onto vertices (area-weighted).
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const vSum = new Float32Array(pos.count);
  const vW = new Float32Array(pos.count);
  const p = (vi) => vi;
  for (let f = 0; f < stats.count; f++) {
    const i0 = index ? index.getX(f * 3) : f * 3;
    const i1 = index ? index.getX(f * 3 + 1) : f * 3 + 1;
    const i2 = index ? index.getX(f * 3 + 2) : f * 3 + 2;
    void p;
    const w = stats.areas[f];
    vSum[i0] += sev[f] * w; vW[i0] += w;
    vSum[i1] += sev[f] * w; vW[i1] += w;
    vSum[i2] += sev[f] * w; vW[i2] += w;
  }

  const colors = new Float32Array(pos.count * 3);
  for (let v = 0; v < pos.count; v++) {
    const s = vW[v] > 0 ? vSum[v] / vW[v] : 0;
    const [r, g, b] = rampColor(s);
    colors[v * 3] = r; colors[v * 3 + 1] = g; colors[v * 3 + 2] = b;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', pos.clone());
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (index) out.setIndex(index.clone());
  return out;
}

// Material for the overlay (vertex colors, double-sided so cut interiors show).
export function makeOverhangMaterial() {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.6,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
}