import { desktopEngine, runEngine } from '../engine.js';
// Printability report: analyses the selected object (or every object) and
// produces a printable-or-not verdict with the numbers behind it — bed fit,
// overhang/support load, mesh health, stability, and rough material/time
// estimates. The report renders as Markdown and can be exported.
//
// Everything is computed from the world-space geometry at the current scene
// scale (mm per scene unit, shared with the print-bed panel), so the numbers
// match what the bed visualization shows.
import * as THREE from 'three';
import { faceStats } from './overhang.js';
import { bakeWorldGeometry } from './boolean-bake.js';
import { triangleCount, vertexCount, edgeStats, weldVertices } from './meshops.js';
import { footprintOf, bedFit } from './printbed.js';

// PLA density g/cm³ and a 1.75 mm filament cross-section (mm²).
const PLA_DENSITY = 1.24;
const FILAMENT_AREA_MM2 = Math.PI * Math.pow(1.75 / 2, 2); // ≈ 2.405 mm²
// Rough effective print rate: solid-equivalent cm³ per hour including infill,
// travel and perimeter overhead. Deliberately conservative and labelled an
// estimate — real time depends on the printer, slicer and settings.
const EFFECTIVE_CM3_PER_HOUR = 8;

// Signed volume (scene units³) and volume-weighted centroid of a geometry.
// Works for any closed-ish mesh; open meshes give an approximate volume.
export function volumeAndCentroid(geometry) {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count / 3 : pos.count / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), cross = new THREE.Vector3();
  const p = (i, out) => out.fromBufferAttribute(pos, index ? index.getX(i) : i);
  let vol = 0;
  const cx = { x: 0, y: 0, z: 0 };
  for (let f = 0; f < count; f++) {
    p(f * 3, a); p(f * 3 + 1, b); p(f * 3 + 2, c);
    // Signed tetrahedron volume with the origin.
    ab.subVectors(b, a); ac.subVectors(c, a);
    cross.crossVectors(ab, ac);
    const v = a.dot(cross) / 6;
    vol += v;
    cx.x += ((a.x + b.x + c.x) / 4) * v;
    cx.y += ((a.y + b.y + c.y) / 4) * v;
    cx.z += ((a.z + b.z + c.z) / 4) * v;
  }
  const centroid = vol !== 0
    ? new THREE.Vector3(cx.x / vol, cx.y / vol, cx.z / vol)
    : null;
  return { volume: vol, centroid };
}

// Surface area (scene units²) of a geometry.
export function surfaceArea(geometry) {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count / 3 : pos.count / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
  const p = (i, out) => out.fromBufferAttribute(pos, index ? index.getX(i) : i);
  let area = 0;
  for (let f = 0; f < count; f++) {
    p(f * 3, a); p(f * 3 + 1, b); p(f * 3 + 2, c);
    ab.subVectors(b, a); ac.subVectors(c, a);
    area += n.crossVectors(ab, ac).length() * 0.5;
  }
  return area;
}

// Analyse one object. options: { mmPerUnit, bedHalfW, bedHalfD, overhangDeg }.
// Returns a report object (all lengths in mm, volumes in cm³ unless noted).
export function analyzeObject(object, options = {}) {
  const overhangDeg = Math.min(89, Math.max(1, options.overhangDeg ?? 45));
  const sinT = Math.sin((overhangDeg * Math.PI) / 180);

  const worldGeo = bakeWorldGeometry(object);
  if (!worldGeo) throw new Error(`"${object.name || 'object'}" has no meshes`);
  worldGeo.computeBoundingBox();
  const box = worldGeo.boundingBox;
  // Overhang / support load: best-orientation support area as % of surface.
  const stats = faceStats(worldGeo);
  let supportPct = 0;
  let supportAreaU2 = 0;
  {
    const up = new THREE.Vector3(0, 1, 0);
    const n = new THREE.Vector3();
    // Same 3-orientation search as overhang.js supportArea, but we also want
    // the percentage, so compute the best sum directly.
    const flips = [
      new THREE.Matrix4(),
      new THREE.Matrix4().makeRotationX(Math.PI),
      new THREE.Matrix4().makeRotationY(Math.PI),
    ];
    let best = Infinity;
    for (let o = 0; o < 3; o++) {
      let sum = 0;
      for (let f = 0; f < stats.count; f++) {
        n.set(stats.normals[f * 3], stats.normals[f * 3 + 1], stats.normals[f * 3 + 2]);
        if (o > 0) n.applyMatrix4(flips[o]);
        if (n.dot(up) < -sinT) sum += stats.areas[f];
      }
      if (sum < best) best = sum;
    }
    supportAreaU2 = best;
    const total = stats.areas.reduce((s, v) => s + v, 0);
    supportPct = total > 0 ? (best / total) * 100 : 0;
  }

  // Mesh health.
  // STL triangle soup and material seams duplicate vertices even on closed solids.
  // Weld the disposable analysis copy before counting shared edges.
  const originalVerts = vertexCount(worldGeo);
  weldVertices(worldGeo, 1e-6);
  const edges = edgeStats(worldGeo);

  const { volume, centroid } = volumeAndCentroid(worldGeo);
  const metrics = {
    box, tris:triangleCount(worldGeo), verts:originalVerts,
    edges, volU3:volume, centroid, area:surfaceArea(worldGeo), supportPct, supportAreaU2,
  };
  worldGeo.dispose();
  return report(object, options, metrics);
}

export async function inspectObject(object, options = {}) {
  if (!desktopEngine()) return analyzeObject(object, options);
  const angle = Math.min(89, Math.max(1, options.overhangDeg ?? 45));
  const { bytes } = await runEngine('inspect', {objects:[object], angle});
  return nativeReport(object,options,JSON.parse(new TextDecoder().decode(bytes)));
}

export function nativeReport(object, options, result) {
  return report(object, options, {
    ...result,
    box: new THREE.Box3(new THREE.Vector3(...result.min),new THREE.Vector3(...result.max)),
    centroid: result.centerY == null ? null : { y:result.centerY },
    volU3:result.volume,
    supportAreaU2:result.support,
    supportPct:result.area ? result.support / result.area * 100 : 0,
  });
}

function report(object, options, metrics) {
  const mm = Math.max(options.mmPerUnit ?? 1, 1e-6);
  const overhangDeg = Math.min(89, Math.max(1, options.overhangDeg ?? 45));
  const { box, tris, verts, edges, volU3, centroid, area, supportPct, supportAreaU2 } = metrics;
  const size = box.getSize(new THREE.Vector3());

  // Dimensions in mm.
  const dims = { w: size.x * mm, d: size.z * mm, h: size.y * mm };

  // Volume / surface / mass.
  const volCm3 = Math.abs(volU3) * Math.pow(mm, 3) / 1000;
  const areaCm2 = area * Math.pow(mm, 2) / 100;
  const massG = volCm3 * PLA_DENSITY;
  const filamentM = volCm3 / FILAMENT_AREA_MM2; // cm³ to mm³ and mm to m cancel
  const hours = volCm3 / EFFECTIVE_CM3_PER_HOUR;

  // Bed fit (world-space footprint vs bed half-extents in scene units).
  const fp = footprintOf(object);
  let fit = null;
  if (fp && options.bedHalfW != null) {
    fit = bedFit(fp, options.bedHalfW, options.bedHalfD);
    fit.marginXmm = fit.marginX * mm;
    fit.marginZmm = fit.marginZ * mm;
  }

  // Stability: centre-of-mass height vs the smaller footprint half-dimension.
  // A part tips when its COM projection falls outside the support polygon;
  // using the footprint half-width as a conservative proxy.
  let stability = null;
  if (centroid && fp) {
    const comYmm = (centroid.y - box.min.y) * mm; // height above the part's base
    const halfMin = (Math.min(fp.width, fp.depth) / 2) * mm;
    const ratio = halfMin > 0 ? comYmm / halfMin : Infinity;
    stability = { comYmm, halfMin, ratio, tips: ratio > 1.5 };
  }


  // Verdict + warnings.
  const warnings = [];
  const issues = [];
  if (fit && !fit.fits) issues.push('Footprint does not fit on the print bed');
  if (edges.boundary > 0) warnings.push(`${edges.boundary.toLocaleString()} boundary edges — mesh is not watertight`);
  if (edges.nonManifold > 0) warnings.push(`${edges.nonManifold.toLocaleString()} non-manifold edges`);
  if (supportPct > 25) warnings.push(`${supportPct.toFixed(0)}% of the surface needs supports at ${overhangDeg}°`);
  else if (supportPct > 10) warnings.push(`${supportPct.toFixed(0)}% overhang area — moderate supports likely`);
  if (stability && stability.tips) warnings.push('Tall and narrow — centre of mass suggests it may tip over');
  if (dims.h > Math.max(dims.w, dims.d) * 3) warnings.push('Very tall relative to its footprint');

  return {
    name: object.userData?.sceneName || object.name || 'Object',
    dims, volCm3, areaCm2, massG, filamentM, hours,
    tris, verts, fit, supportPct, supportAreaCm2: supportAreaU2 * mm * mm / 100,
    edges, stability,
    warnings, issues,
    ok: issues.length === 0 && warnings.length === 0,
  };
}

// Render one report as Markdown.
export function renderReport(r, options = {}) {
  const mm = options.mmPerUnit ?? 1;
  const bed = options.bedLabel ? ` on a ${options.bedLabel}` : '';
  const lines = [];
  lines.push(`# Printability report — ${r.name}`);
  lines.push('');
  lines.push(`Analysed at 1 scene unit = ${mm} mm${bed}.`);
  lines.push('');
  lines.push(`**Verdict: ${r.ok ? 'OK to print' : r.issues.length ? 'NOT printable as-is' : 'Printable with cautions'}**`);
  lines.push('');
  if (r.issues.length) {
    lines.push('## Issues');
    for (const w of r.issues) lines.push(`- [BLOCKING] ${w}`);
    lines.push('');
  }
  if (r.warnings.length) {
    lines.push('## Warnings');
    for (const w of r.warnings) lines.push(`- [WARN] ${w}`);
    lines.push('');
  }
  lines.push('## Dimensions');
  lines.push(`- Bounding box: ${r.dims.w.toFixed(1)} × ${r.dims.d.toFixed(1)} × ${r.dims.h.toFixed(1)} mm (W × D × H)`);
  if (r.fit) {
    lines.push(`- Bed fit: ${r.fit.fits ? 'fits' : 'DOES NOT FIT'} (margins ${r.fit.marginXmm.toFixed(1)} mm X, ${r.fit.marginZmm.toFixed(1)} mm Z)`);
  }
  lines.push('');
  lines.push('## Material & time (estimates)');
  lines.push(`- Volume: ${r.volCm3.toFixed(2)} cm³ · surface ${r.areaCm2.toFixed(1)} cm²`);
  lines.push(`- Mass (PLA): ~${r.massG.toFixed(1)} g · filament: ~${r.filamentM.toFixed(2)} m of 1.75 mm`);
  lines.push(`- Print time: ~${r.hours < 1 ? `${Math.round(r.hours * 60)} min` : `${r.hours.toFixed(1)} h`} at ~${EFFECTIVE_CM3_PER_HOUR} cm³/h effective rate`);
  lines.push('');
  lines.push('## Print quality');
  lines.push(`- Support area: ${r.supportPct.toFixed(1)}% of surface (45° convention)`);
  lines.push(`- Mesh: ${r.tris.toLocaleString()} triangles, ${r.verts.toLocaleString()} vertices`);
  lines.push(`- Edges: ${r.edges.manifold.toLocaleString()} manifold, ${r.edges.boundary.toLocaleString()} boundary, ${r.edges.nonManifold.toLocaleString()} non-manifold`);
  if (r.stability) {
    lines.push(`- Stability: COM ${r.stability.comYmm.toFixed(1)} mm above base, footprint half-min ${r.stability.halfMin.toFixed(1)} mm (ratio ${r.stability.ratio.toFixed(2)})`);
  }
  lines.push('');
  lines.push('_Estimates are rough planning figures, not slicer-accurate. Thin-wall and detail resolution checks belong to your slicer._');
  return lines.join('\n');
}

// Render a multi-object summary (one line per object) as Markdown.
export function renderSummary(reports, options = {}) {
  const lines = [];
  lines.push('# Printability summary');
  lines.push('');
  lines.push(`| Object | Fits bed | Support % | Volume cm³ | Warnings |`);
  lines.push(`|---|---|---|---|---|`);
  for (const r of reports) {
    const fit = r.fit ? (r.fit.fits ? 'yes' : 'NO') : '—';
    lines.push(`| ${r.name} | ${fit} | ${r.supportPct.toFixed(1)}% | ${r.volCm3.toFixed(2)} | ${r.issues.length + r.warnings.length} |`);
  }
  lines.push('');
  const bad = reports.filter((r) => r.issues.length).length;
  lines.push(bad ? `**${bad} object(s) do not fit or have blocking issues.**` : 'All objects pass the blocking checks.');
  return lines.join('\n');
}