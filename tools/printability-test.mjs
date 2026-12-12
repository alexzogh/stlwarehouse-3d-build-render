// Logic test for printbed.js + printability.js pure functions.
import * as THREE from 'three';
import { bedSizeInUnits, bedFit, footprintOf, bedUtilization, BED_PRESETS } from '../src/lib/build/printbed.js';
import { volumeAndCentroid, surfaceArea, analyzeObject, renderReport } from '../src/lib/build/printability.js';

// --- bed size conversion ---
{
  const { w, d } = bedSizeInUnits(220, 220, 10); // 220mm bed at 10mm/unit = 22 units
  if (Math.abs(w - 22) > 1e-9 || Math.abs(d - 22) > 1e-9) throw new Error('bedSizeInUnits wrong');
  console.log('bedSizeInUnits ok:', w, d);
}

// --- bedFit ---
{
  // Footprint 10x10 centered, bed half-extent 6 → fits with margin 1.
  const fp = { minX: -5, maxX: 5, minZ: -5, maxZ: 5, width: 10, depth: 10, minY: 0 };
  const r = bedFit(fp, 6, 6);
  if (!r.fits || Math.abs(r.marginX - 1) > 1e-9) throw new Error('bedFit fits case wrong');
  // Footprint 14 wide, bed half 6 → overflow.
  const fp2 = { minX: -7, maxX: 7, minZ: -7, maxZ: 7, width: 14, depth: 14, minY: 0 };
  const r2 = bedFit(fp2, 6, 6);
  if (r2.fits) throw new Error('bedFit overflow case wrong');
  console.log('bedFit ok');
}

// --- volumeAndCentroid on a unit box (volume 1, centroid at center) ---
{
  const box = new THREE.BoxGeometry(1, 1, 1); // centered at origin
  const { volume, centroid } = volumeAndCentroid(box);
  if (Math.abs(Math.abs(volume) - 1) > 1e-4) throw new Error(`box volume wrong: ${volume}`);
  if (!centroid || centroid.length() > 1e-4) throw new Error('box centroid not at origin');
  console.log('volumeAndCentroid ok: vol=', volume.toFixed(4));
}

// --- surfaceArea on a unit box (6 faces × 1 = 6) ---
{
  const box = new THREE.BoxGeometry(1, 1, 1);
  const area = surfaceArea(box);
  if (Math.abs(area - 6) > 1e-4) throw new Error(`box surface area wrong: ${area}`);
  console.log('surfaceArea ok:', area.toFixed(4));
}

// --- footprintOf on a mesh ---
{
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 3));
  mesh.position.set(5, 0.5, -2);
  mesh.updateWorldMatrix(true, true);
  const fp = footprintOf(mesh);
  if (Math.abs(fp.width - 2) > 1e-6 || Math.abs(fp.depth - 3) > 1e-6) throw new Error('footprintOf wrong');
  if (Math.abs(fp.minY - 0) > 1e-6) throw new Error('footprintOf minY wrong');
  console.log('footprintOf ok:', JSON.stringify({ w: fp.width, d: fp.depth, minY: fp.minY }));
}

// --- analyzeObject on a box in a fake scene root ---
{
  const root = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  mesh.name = 'Box';
  root.add(mesh);
  const report = analyzeObject(mesh, { mmPerUnit: 10, bedHalfW: 11, bedHalfD: 11, overhangDeg: 45 });
  console.log('analyzeObject:', JSON.stringify({
    dims: { w: +report.dims.w.toFixed(2), h: +report.dims.h.toFixed(2) },
    volCm3: +report.volCm3.toFixed(3),
    fits: report.fit?.fits,
    supportPct: +report.supportPct.toFixed(1),
    ok: report.ok,
    warnings: report.warnings.length,
  }));
  if (Math.abs(report.dims.w - 10) > 0.01) throw new Error('analyzeObject dims wrong (expect 10mm)');
  // 1x1x1 unit box at 10mm/unit = 1000 mm³ = 1 cm³.
  if (Math.abs(report.filamentM - 0.416) > 0.001) throw new Error('Expected 0.416 m for 1 cm³ of 1.75 mm filament');
  if (Math.abs(report.volCm3 - 1) > 0.01) throw new Error(`analyzeObject volume wrong (expect 1 cm³, got ${report.volCm3})`);
  if (!report.fit.fits) throw new Error('box should fit on 220mm bed');
  const md = renderReport(report, { mmPerUnit: 10 });
  if (!md.includes('Printability report')) throw new Error('renderReport missing title');
  console.log('renderReport ok,', md.split('\n').length, 'lines');
}

// --- BED_PRESETS sanity ---
{
  if (!BED_PRESETS.length) throw new Error('no bed presets');
  for (const p of BED_PRESETS) {
    if (!(p.w > 0 && p.d > 0)) throw new Error(`bad preset ${p.id}`);
  }
  console.log('BED_PRESETS ok:', BED_PRESETS.length, 'presets');
}

console.log('PRINTBED+PRINTABILITY OK');