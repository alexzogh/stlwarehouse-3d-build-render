// Metric thread generator + fit calculator: ISO 60° metric threads built as
// helical sweeps, plus a planning-grade fit/tolerance table.
//
// Geometry method: the ISO basic profile is a 60° triangle of height
// H = (√3/2)·P, truncated H/8 at the crest and H/4 at the root. The tooth
// cross-section (a trapezoid in the radius–axis plane) is swept along a
// helix of lead = P (single start), one ring per angular step, stitched into
// quads, with the two open ends capped by a fan to the profile centroid.
// External threads sit on a core cylinder at the minor radius; internal
// threads are ridges pointing inward from a tube wall.
//
// Units: generators work in millimetres and take a `scale` (scene units per
// mm) so the result lands directly in scene space. The axis is +Y (the app's
// up axis), centred on the origin.
//
// The fit calculator is a planning approximation (basic ISO dimensions plus
// a fit-class offset), not a gauge-grade tolerance stack — labelled as such
// in the UI.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ISO 261 preferred coarse pitches (mm) for M3…M24.
export const METRIC_COARSE = [
  { d: 3, p: 0.5 }, { d: 4, p: 0.7 }, { d: 5, p: 0.8 }, { d: 6, p: 1 },
  { d: 8, p: 1.25 }, { d: 10, p: 1.5 }, { d: 12, p: 1.75 }, { d: 14, p: 2 },
  { d: 16, p: 2 }, { d: 20, p: 2.5 }, { d: 24, p: 3 },
];

// Fit classes: offset (mm) applied to the internal thread's pitch diameter.
// "normal" mirrors typical 6H/6g behaviour (internal at basic size, external
// slightly under). Planning figures, not gauge tolerances.
export const FIT_CLASSES = [
  { id: 'tight', label: 'Tight (close fit)', offset: -0.05 },
  { id: 'normal', label: 'Normal (6H/6g-like)', offset: 0 },
  { id: 'loose', label: 'Loose (free fit)', offset: 0.15 },
];

// Basic ISO metric thread dimensions (mm) for nominal d and pitch P.
export function threadBasicDims(d, P) {
  const H = (Math.sqrt(3) / 2) * P; // fundamental triangle height
  return {
    H,
    majorExt: d,              // external major diameter
    pitch: d - 0.6495 * P,    // pitch diameter (basic, both members)
    minorExt: d - 1.2268 * P, // external minor diameter (root)
    minorInt: d - 1.0825 * P, // internal minor diameter (crest)
    majorInt: d,              // internal major diameter (root)
  };
}

// Fit calculator output: basic dims + the chosen fit class applied to the
// internal thread, and the resulting pitch/radial clearance.
export function threadFitInfo(d, P, fitClassId = 'normal') {
  const basic = threadBasicDims(d, P);
  const cls = FIT_CLASSES.find((c) => c.id === fitClassId) || FIT_CLASSES[1];
  const intPitch = basic.pitch + cls.offset;
  return {
    basic,
    fitClass: cls,
    internal: {
      major: basic.majorInt + cls.offset,
      pitch: intPitch,
      minor: basic.minorInt + cls.offset,
    },
    external: { major: basic.majorExt, pitch: basic.pitch, minor: basic.minorExt },
    pitchClearance: intPitch - basic.pitch,
    radialClearance: (intPitch - basic.pitch) / 2,
  };
}

// Angular steps per revolution: enough facets for a smooth flank, capped for
// very large diameters.
function stepsPerTurn(dMm, pitchMm) {
  return Math.min(48, Math.max(16, Math.round((Math.PI * dMm) / (pitchMm / 5))));
}

// Helical sweep of a closed profile. profile: [[r, z], ...] in mm (z is the
// axial offset within one pitch, roughly −P/2 … +P/2; the pitch is recovered
// from the profile's z extent). The sweep advances `turns` pitches along +Y
// and is centred on the origin. Returns a BufferGeometry in scene units
// (mm × scale).
function helixSweep(profile, { turns, spt, scale }) {
  const positions = [];
  const indices = [];
  const nProf = profile.length;
  const totalSteps = Math.max(2, Math.round(turns * spt));

  let zMin = Infinity, zMax = -Infinity;
  for (const [, z] of profile) { if (z < zMin) zMin = z; if (z > zMax) zMax = z; }
  const P = zMax - zMin || 1;
  const zMid = (zMin + zMax) / 2;
  // Total axial travel in mm; centre the sweep on y=0 so the ridge lines up
  // with a core cylinder / tube that is also centred on the origin.
  const totalTravel = turns * P;

  for (let i = 0; i <= totalSteps; i++) {
    const t = i / totalSteps;
    const theta = t * turns * Math.PI * 2;
    const cos = Math.cos(theta), sin = Math.sin(theta);
    const yAdv = (t * totalTravel - totalTravel / 2 - zMid) * scale;
    for (const [r, z] of profile) {
      const rr = r * scale;
      positions.push(rr * cos, yAdv + z * scale, rr * sin);
    }
  }

  // Stitch consecutive rings into quads (two triangles per profile edge).
  for (let i = 0; i < totalSteps; i++) {
    for (let j = 0; j < nProf; j++) {
      const j2 = (j + 1) % nProf;
      const a = i * nProf + j;
      const b = i * nProf + j2;
      const c = (i + 1) * nProf + j2;
      const d = (i + 1) * nProf + j;
      indices.push(a, b, c, a, c, d);
    }
  }

  // Cap both ends: fan to the ring centroid (closes the ridge; the caps are
  // small and usually hidden against the core/wall). ringIdx is 0 or
  // totalSteps; ringBase is the first vertex index of that ring.
  const yAtRing = (ringIdx) =>
    ((ringIdx / totalSteps) * totalTravel - totalTravel / 2 - zMid) * scale;
  const capRing = (ringIdx, ringBase, theta) => {
    const cos = Math.cos(theta);
    const yAdv = yAtRing(ringIdx);
    let cx = 0, cy = 0;
    for (const [r, z] of profile) {
      cx += r * scale * cos;
      cy += yAdv + z * scale;
    }
    cx /= nProf; cy /= nProf;
    const cIdx = positions.length / 3;
    positions.push(cx, cy, 0);
    for (let j = 0; j < nProf; j++) {
      const j2 = (j + 1) % nProf;
      indices.push(cIdx, ringBase + j2, ringBase + j);
    }
  };
  capRing(0, 0, 0);
  capRing(totalSteps, totalSteps * nProf, turns * Math.PI * 2);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// External thread tooth profile (mm): crest at rCrest (flat P/8), root at
// rRoot (width 3P/4). z centred on 0.
function externalProfile(rRoot, rCrest, P) {
  const wCrest = P / 8;
  const wRoot = (3 * P) / 4;
  return [
    [rRoot, -wRoot / 2],
    [rCrest, -wCrest / 2],
    [rCrest, wCrest / 2],
    [rRoot, wRoot / 2],
  ];
}

// Internal thread tooth profile: crest points inward at rCrest (flat P/4),
// root at the hole wall rRoot.
function internalProfile(rCrest, rRoot, P) {
  const wCrest = P / 4;
  const wRoot = (3 * P) / 4;
  return [
    [rRoot, -wRoot / 2],
    [rCrest, -wCrest / 2],
    [rCrest, wCrest / 2],
    [rRoot, wRoot / 2],
  ];
}

// Merge geometries (position/normal only), disposing the inputs.
function mergeClean(parts) {
  const cleaned = parts.map((g) => {
    const c = g.clone();
    if (!c.getAttribute('normal')) c.computeVertexNormals();
    if (c.getAttribute('uv')) c.deleteAttribute('uv');
    if (c.getAttribute('color')) c.deleteAttribute('color');
    return c;
  });
  const merged = mergeGeometries(cleaned, false);
  cleaned.forEach((g) => g.dispose());
  return merged;
}

// Simple tube (hollow cylinder) along Y: outer radius R, inner radius r,
// length L, centred. Two cylinder walls + annular end caps.
function tubeGeometry(R, r, L, radialSeg) {
  const parts = [];
  const outer = new THREE.CylinderGeometry(R, R, L, radialSeg, 1, true);
  const inner = new THREE.CylinderGeometry(r, r, L, radialSeg, 1, true);
  // Flip the inner cylinder's winding so it faces the hole.
  const idx = inner.getIndex();
  if (idx) {
    const a = idx.array;
    for (let i = 0; i < a.length; i += 3) {
      const t = a[i]; a[i] = a[i + 2]; a[i + 2] = t;
    }
    idx.needsUpdate = true;
  }
  parts.push(outer, inner);

  // Annular caps at both ends (ring of quads between r and R).
  for (const y of [L / 2, -L / 2]) {
    const flip = y > 0;
    for (let s = 0; s < radialSeg; s++) {
      const t0 = (s / radialSeg) * Math.PI * 2;
      const t1 = ((s + 1) / radialSeg) * Math.PI * 2;
      const c0 = Math.cos(t0), s0 = Math.sin(t0);
      const c1 = Math.cos(t1), s1 = Math.sin(t1);
      const pos = [
        r * c0, y, r * s0, R * c0, y, R * s0,
        R * c1, y, R * s1, r * c1, y, r * s1,
      ];
      const ind = flip ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(ind);
      parts.push(g);
    }
  }

  const merged = mergeClean(parts);
  parts.forEach((g) => g.dispose());
  return merged;
}

// Build an external (bolt) thread: core cylinder + helical ridge, merged.
// options: { dMm, pitchMm, lengthMm, scale, clearance } — clearance (mm)
// shrinks the crest radius so the bolt has room to turn.
export function boltThreadGeometry(options = {}) {
  const d = options.dMm ?? 8;
  const P = options.pitchMm ?? 1.25;
  const L = options.lengthMm ?? 20;
  const scale = options.scale ?? 0.1; // scene units per mm
  const clearance = options.clearance ?? 0;

  const basic = threadBasicDims(d, P);
  const rCrestMm = basic.majorExt / 2 - clearance;
  const rRootMm = basic.minorExt / 2;
  const turns = L / P;
  const spt = stepsPerTurn(d, P);

  const ridge = helixSweep(externalProfile(rRootMm, rCrestMm, P), { turns, spt, scale });
  const core = new THREE.CylinderGeometry(
    rRootMm * scale, rRootMm * scale, L * scale, Math.max(16, Math.round(spt / 2)), 1, false
  );

  const merged = mergeClean([core, ridge]);
  core.dispose();
  ridge.dispose();
  return merged;
}

// Build an internal (nut/hole) thread: tube wall + inward helical ridge.
// options: { dMm, pitchMm, lengthMm, wallMm, scale, fitClass }
export function nutThreadGeometry(options = {}) {
  const d = options.dMm ?? 8;
  const P = options.pitchMm ?? 1.25;
  const L = options.lengthMm ?? 10;
  const wall = options.wallMm ?? 3;
  const scale = options.scale ?? 0.1;

  const info = threadFitInfo(d, P, options.fitClass || 'normal');
  const rHoleMm = info.internal.minor / 2;          // ridge crest (innermost)
  const rWallMm = info.internal.major / 2 + wall;   // tube outer radius
  const turns = L / P;
  const spt = stepsPerTurn(d, P);

  const ridge = helixSweep(internalProfile(rHoleMm, info.internal.major / 2, P), { turns, spt, scale });
  const tube = tubeGeometry(rWallMm * scale, rHoleMm * scale, L * scale, Math.max(24, spt));

  const merged = mergeClean([tube, ridge]);
  tube.dispose();
  ridge.dispose();
  return merged;
}