// Destructive mesh operations wrapped in scene history snapshots:
// smooth, repair, and density changes on the selected object.
import { eachMesh, smoothMesh, repairMesh, edgeStats, triangleCount, vertexCount } from './meshops.js';

// Smooth all meshes of the selected object. Returns meshes touched.
export function smoothSelected(sceneManager, options = {}) {
  const obj = sceneManager.viewer.selected;
  if (!obj) throw new Error('Select an object first');
  let touched = 0;
  sceneManager.mutate(() => {
    eachMesh(obj, (mesh) => {
      const n = smoothMesh(mesh.geometry, options);
      if (n > 0) touched++;
    });
  });
  return touched;
}

// Repair all meshes of the selected object.
// Returns a report { welded, degenerate, unused, statsBefore, statsAfter }.
export function repairSelected(sceneManager, tolerance = 1e-4) {
  const obj = sceneManager.viewer.selected;
  if (!obj) throw new Error('Select an object first');
  const report = { welded: 0, degenerate: 0, unused: 0, statsBefore: null, statsAfter: null };
  sceneManager.mutate(() => {
    eachMesh(obj, (mesh) => {
      const r = repairMesh(mesh.geometry, tolerance);
      report.welded += r.welded;
      report.degenerate += r.degenerate;
      report.unused += r.unused;
      report.statsBefore = r.statsBefore;
      report.statsAfter = r.statsAfter;
    });
  });
  return report;
}

// Diagnostic report for the selected object (no mutation).
export function inspectSelected(sceneManager) {
  const obj = sceneManager.viewer.selected;
  if (!obj) return null;
  let tris = 0;
  let verts = 0;
  let boundary = 0;
  let nonManifold = 0;
  eachMesh(obj, (mesh) => {
    tris += triangleCount(mesh.geometry);
    verts += vertexCount(mesh.geometry);
    const s = edgeStats(mesh.geometry);
    boundary += s.boundary;
    nonManifold += s.nonManifold;
  });
  return { triangles: tris, vertices: verts, boundaryEdges: boundary, nonManifoldEdges: nonManifold };
}