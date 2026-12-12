// Interactive lithophane placement tool ("place the image on a chosen area
// of the model"). Shows a draggable rectangle gizmo on the
// selected model; the user moves it and scales it from the corner handles,
// and the model's surface deforms live to preview the lithophane relief
// inside that region. On confirm the deformed mesh is committed as a single
// undoable step; on cancel the original geometry is restored.
//
// Design notes:
// - The placement rectangle lives in WORLD space (the gizmo and the pointer
//   drag both work in world space), axis-aligned to the chosen planar
//   projection plane. Each mesh's vertices are projected to world space for
//   the region test + heightmap sampling, then displaced along their LOCAL
//   normals by an amplitude derived from that mesh's LOCAL bbox diagonal, so
//   the world-space relief depth is scale-invariant (matches the file-unit
//   independence of lithophaneOnSurface).
// - The gizmo group is added to viewer.scene (a sibling of the scene root),
//   never parented under the model, so scene snapshots (captureScene/eachMesh)
//   never capture it.
// - Live deformation is coalesced to one update per animation frame via a
//   dirty flag + requestAnimationFrame loop, so fast pointer moves don't
//   rebuild the mesh more often than the display refreshes.
import * as THREE from 'three';
import { sampleHeightmap } from '../texture/heightmap.js';
import { subdivideGeometry } from '../texture/subdivision.js';
import { averageEdgeLength, eachMesh } from './meshops.js';
import { lithophaneReliefHeightmap } from './lithophane.js';

// The interactive tool only supports the three planar projections (a flat
// rectangle gizmo has no meaningful cylindrical/spherical form).
export const PlacementModes = ['planar-xy', 'planar-xz', 'planar-yz'];

const CORNER_SIGNS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

export class LithoPlacementTool {
  constructor(viewer) {
    this.viewer = viewer;
    this.active = false;
    this.group = new THREE.Group();
    this.group.name = '__litho_placement';
    this.group.visible = false;
    viewer.scene.add(this.group);

    this.imageData = null;
    this.heightmap = null;
    this.invert = false;
    this.reliefFraction = 0.02;
    this.region = { mode: 'planar-xy', center: new THREE.Vector3(), halfU: 1, halfV: 1 };
    this.meshData = []; // [{ mesh, original, basePositions, baseNormals, localDiag }]

    this._raycaster = new THREE.Raycaster();
    this._drag = null;
    this._corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this._deformDirty = false;
    this._raf = null;
    this._minHalf = 0.01;
    this._handleRadius = 0.04;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._tick = this._tick.bind(this);
  }

  // ------------------------------------------------------------------
  // Lifecycle
  // ------------------------------------------------------------------

  // Begin placement on the selected object.
  // options: { mode, reliefFraction, invert, targetDivisions }
  start(imageData, options = {}) {
    if (this.active) this.cancel();
    const sel = this.viewer.selected;
    if (!sel) throw new Error('Select a model first');
    const mode = options.mode || 'planar-xy';
    if (!PlacementModes.includes(mode)) {
      throw new Error('Interactive placement needs a Front / Top / Side projection');
    }
    if (!imageData || !imageData.data) throw new Error('Load an image first');

    this.imageData = imageData;
    this.invert = !!options.invert;
    this.reliefFraction = options.reliefFraction ?? 0.02;
    this.heightmap = lithophaneReliefHeightmap(imageData, this.invert);
    this.region = { mode, center: new THREE.Vector3(), halfU: 1, halfV: 1 };

    // Subdivide each mesh once so fine image detail lands on vertices, and
    // snapshot the base buffers used to reset the live deformation.
    const targetDiv = options.targetDivisions ?? 150;
    this.meshData = [];
    eachMesh(sel, (mesh) => {
      const original = mesh.geometry;
      original.computeBoundingBox();
      const diag = original.boundingBox.getSize(new THREE.Vector3()).length() || 1;
      const targetEdge = diag / Math.max(16, targetDiv);
      // Always deform a CLONE, never the original: the original is the
      // pristine "before" state that cancel/undo must restore. If we worked on
      // the original directly (e.g. when it is already dense enough that no
      // subdivision runs), the live deformation would corrupt it in place and
      // cancel/undo could not recover the untouched mesh.
      let geo = original.clone();
      let edge = averageEdgeLength(geo);
      let iters = 0;
      while (edge > targetEdge && iters < 4) {
        const candidate = subdivideGeometry(geo, 1, 2_000_000);
        geo.dispose(); // dispose the clone / previous candidate (data already copied)
        geo = candidate;
        edge /= 2;
        iters++;
      }
      mesh.geometry = geo;
      geo.computeVertexNormals();
      geo.computeBoundingBox();
      const localDiag = geo.boundingBox.getSize(new THREE.Vector3()).length() || 1;
      this.meshData.push({
        mesh,
        original,
        basePositions: geo.getAttribute('position').array.slice(),
        baseNormals: geo.getAttribute('normal').array.slice(),
        localDiag,
      });
    });
    if (!this.meshData.length) throw new Error('The selected model has no meshes');

    this._initRegion();
    this._buildGizmo();
    this.group.visible = true;
    this.active = true;

    const el = this.viewer.renderer.domElement;
    el.addEventListener('pointerdown', this._onPointerDown);
    el.addEventListener('pointermove', this._onPointerMove);
    el.addEventListener('pointerup', this._onPointerUp);
    this._raf = requestAnimationFrame(this._tick);

    this._deformDirty = true;
    this._updateDeformation();
    this._updateGizmo();
  }

  // Tear down without committing (restores the original geometry).
  cancel() {
    if (!this.active) return;
    for (const md of this.meshData) {
      if (md.mesh.geometry !== md.original) md.mesh.geometry.dispose();
      md.mesh.geometry = md.original;
    }
    this._teardown();
  }

  // Commit: hand back the final (subdivided + deformed) geometries and
  // restore the originals on the meshes so the caller can wrap the swap in a
  // single undoable scene mutation (before = original, after = final).
  // Returns [{ mesh, geometry }].
  commit() {
    if (!this.active) return [];
    const finals = this.meshData.map((md) => ({ mesh: md.mesh, geometry: md.mesh.geometry }));
    for (const md of this.meshData) {
      md.mesh.geometry = md.original;
    }
    this._teardown();
    return finals;
  }

  _teardown() {
    this.active = false;
    this._drag = null;
    this._deformDirty = false;
    const el = this.viewer.renderer.domElement;
    el.removeEventListener('pointerdown', this._onPointerDown);
    el.removeEventListener('pointermove', this._onPointerMove);
    el.removeEventListener('pointerup', this._onPointerUp);
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
    this._destroyGizmo();
    this.group.visible = false;
    this.meshData = [];
    this.viewer.controls.enabled = true;
  }

  // Live control updates while the tool is active.
  setReliefFraction(fraction) {
    this.reliefFraction = fraction;
    this._deformDirty = true;
  }

  setInvert(invert) {
    if (invert === this.invert) return;
    this.invert = invert;
    if (this.imageData) this.heightmap = lithophaneReliefHeightmap(this.imageData, invert);
    this._deformDirty = true;
  }

  // ------------------------------------------------------------------
  // Region initialisation
  // ------------------------------------------------------------------

  _initRegion() {
    const bbox = new THREE.Box3().setFromObject(this.viewer.selected);
    const center = bbox.getCenter(new THREE.Vector3());
    const size = bbox.getSize(new THREE.Vector3());
    this.region.center.copy(center);
    const mode = this.region.mode;
    if (mode === 'planar-xy') { this.region.halfU = size.x / 2; this.region.halfV = size.y / 2; }
    else if (mode === 'planar-xz') { this.region.halfU = size.x / 2; this.region.halfV = size.z / 2; }
    else { this.region.halfU = size.z / 2; this.region.halfV = size.y / 2; }
    this._minHalf = Math.max(size.length() * 0.01, 1e-4);
    this._handleRadius = Math.max(size.length() * 0.02, 0.02);
  }

  // World-space unit axes of the projection plane for the current mode.
  _planeAxes() {
    const mode = this.region.mode;
    if (mode === 'planar-xy') return { u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0), n: new THREE.Vector3(0, 0, 1) };
    if (mode === 'planar-xz') return { u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, 1), n: new THREE.Vector3(0, 1, 0) };
    return { u: new THREE.Vector3(0, 0, 1), v: new THREE.Vector3(0, 1, 0), n: new THREE.Vector3(1, 0, 0) };
  }

  // In-plane (u, v) coordinates of a world point for the current mode.
  _planeCoords(p) {
    const mode = this.region.mode;
    if (mode === 'planar-xy') return { u: p.x, v: p.y };
    if (mode === 'planar-xz') return { u: p.x, v: p.z };
    return { u: p.z, v: p.y };
  }

  // Write in-plane (u, v) back into the region centre (normal coord kept).
  _setCenterUV(u, v) {
    const mode = this.region.mode;
    if (mode === 'planar-xy') { this.region.center.x = u; this.region.center.y = v; }
    else if (mode === 'planar-xz') { this.region.center.x = u; this.region.center.z = v; }
    else { this.region.center.z = u; this.region.center.y = v; }
  }

  // ------------------------------------------------------------------
  // Gizmo
  // ------------------------------------------------------------------

  _buildGizmo() {
    const frameGeo = new THREE.BufferGeometry();
    frameGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(5 * 3), 3));
    this.frame = new THREE.Line(frameGeo, new THREE.LineBasicMaterial({ color: 0x4f8dff, depthTest: false }));
    this.frame.renderOrder = 1000;
    this.group.add(this.frame);

    const fillGeo = new THREE.BufferGeometry();
    fillGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(4 * 3), 3));
    fillGeo.setIndex([0, 1, 2, 0, 2, 3]);
    this.fill = new THREE.Mesh(fillGeo, new THREE.MeshBasicMaterial({
      color: 0x4f8dff, transparent: true, opacity: 0.07, depthTest: false, side: THREE.DoubleSide,
    }));
    this.fill.renderOrder = 999;
    this.group.add(this.fill);

    this.handles = [];
    const handleGeo = new THREE.SphereGeometry(this._handleRadius, 14, 14);
    const handleMat = new THREE.MeshBasicMaterial({ color: 0xffc400, depthTest: false });
    for (let i = 0; i < 4; i++) {
      const h = new THREE.Mesh(handleGeo.clone(), handleMat);
      h.renderOrder = 1001;
      h.userData.handleIndex = i;
      this.handles.push(h);
      this.group.add(h);
    }
    handleGeo.dispose();
  }

  _destroyGizmo() {
    const dispose = (o) => { if (o) { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); } };
    dispose(this.frame);
    dispose(this.fill);
    (this.handles || []).forEach(dispose);
    this.group.clear();
    this.frame = null;
    this.fill = null;
    this.handles = [];
  }

  _updateGizmo() {
    if (!this.frame) return;
    const axes = this._planeAxes();
    const c = this.region.center;
    for (let k = 0; k < 4; k++) {
      const [su, sv] = CORNER_SIGNS[k];
      this._corners[k]
        .copy(c)
        .addScaledVector(axes.u, su * this.region.halfU)
        .addScaledVector(axes.v, sv * this.region.halfV);
    }
    const order = [0, 1, 2, 3, 0];
    const fp = this.frame.geometry.getAttribute('position');
    for (let k = 0; k < 5; k++) {
      const p = this._corners[order[k]];
      fp.setXYZ(k, p.x, p.y, p.z);
    }
    fp.needsUpdate = true;
    this.frame.geometry.computeBoundingSphere();

    const fp2 = this.fill.geometry.getAttribute('position');
    for (let k = 0; k < 4; k++) {
      const p = this._corners[k];
      fp2.setXYZ(k, p.x, p.y, p.z);
    }
    fp2.needsUpdate = true;
    this.fill.geometry.computeBoundingSphere();

    for (let k = 0; k < 4; k++) this.handles[k].position.copy(this._corners[k]);
  }

  // ------------------------------------------------------------------
  // Live deformation
  // ------------------------------------------------------------------

  _updateDeformation() {
    const { region, heightmap } = this;
    if (!heightmap) return;
    const axes = this._planeAxes();
    const cu = this._planeCoords(region.center).u;
    const cv = this._planeCoords(region.center).v;
    const halfU = Math.max(region.halfU, 1e-6);
    const halfV = Math.max(region.halfV, 1e-6);
    const worldPos = new THREE.Vector3();

    for (const md of this.meshData) {
      const geo = md.mesh.geometry;
      const pos = geo.getAttribute('position');
      if (!pos) continue;
      // Reset to the pristine subdivided surface, then displace the region.
      pos.array.set(md.basePositions);

      md.mesh.updateWorldMatrix(true, false);
      const m = md.mesh.matrixWorld;
      const amplitude = this.reliefFraction * md.localDiag;
      const base = md.baseNormals;

      for (let i = 0; i < pos.count; i++) {
        const i3 = i * 3;
        const x = pos.array[i3], y = pos.array[i3 + 1], z = pos.array[i3 + 2];
        worldPos.set(x, y, z).applyMatrix4(m);
        let pu, pv;
        if (region.mode === 'planar-xy') { pu = worldPos.x; pv = worldPos.y; }
        else if (region.mode === 'planar-xz') { pu = worldPos.x; pv = worldPos.z; }
        else { pu = worldPos.z; pv = worldPos.y; }
        const du = pu - cu, dv = pv - cv;
        if (du < -halfU || du > halfU || dv < -halfV || dv > halfV) continue;
        const nu = (du + halfU) / (2 * halfU);
        const nv = (dv + halfV) / (2 * halfV);
        const relief = sampleHeightmap(heightmap, nu, nv, false);
        const d = amplitude * relief;
        if (d === 0) continue;
        pos.array[i3] = x + base[i3] * d;
        pos.array[i3 + 1] = y + base[i3 + 1] * d;
        pos.array[i3 + 2] = z + base[i3 + 2] * d;
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingBox();
    }
  }

  // ------------------------------------------------------------------
  // Pointer interaction
  // ------------------------------------------------------------------

  _ndc(event) {
    const rect = this.viewer.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
  }

  // Intersect the current ray with the projection plane through the region
  // centre. Returns a world point or null.
  _raycastPlane() {
    const axes = this._planeAxes();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(axes.n, this.region.center);
    const target = new THREE.Vector3();
    return this._raycaster.ray.intersectPlane(plane, target) ? target : null;
  }

  _onPointerDown(event) {
    if (!this.active) return;
    if (event.target !== this.viewer.renderer.domElement) return;
    this._raycaster.setFromCamera(this._ndc(event), this.viewer.camera);

    // Corner handle → scale.
    const handleHits = this._raycaster.intersectObjects(this.handles, false);
    if (handleHits.length) {
      const idx = handleHits[0].object.userData.handleIndex;
      this._drag = { type: 'scale', index: idx, fixed: this._corners[(idx + 2) % 4].clone() };
      this.viewer.controls.enabled = false;
      this.viewer.renderer.domElement.setPointerCapture(event.pointerId);
      event.stopPropagation();
      return;
    }

    // Fill → move.
    const fillHits = this._raycaster.intersectObject(this.fill, false);
    if (fillHits.length) {
      const grab = this._planeCoords(this._projectOntoPlane(fillHits[0].point));
      const centre = this._planeCoords(this.region.center);
      this._drag = { type: 'move', offsetU: grab.u - centre.u, offsetV: grab.v - centre.v };
      this.viewer.controls.enabled = false;
      this.viewer.renderer.domElement.setPointerCapture(event.pointerId);
      event.stopPropagation();
      return;
    }
    // Otherwise let OrbitControls handle the gesture.
  }

  // Project a world point onto the projection plane (keeps the in-plane
  // coords, snaps the normal coord to the plane's position through centre).
  _projectOntoPlane(p) {
    const axes = this._planeAxes();
    const d = p.clone().sub(this.region.center).dot(axes.n);
    return p.clone().addScaledVector(axes.n, -d);
  }

  _onPointerMove(event) {
    if (!this.active || !this._drag) return;
    this._raycaster.setFromCamera(this._ndc(event), this.viewer.camera);

    if (this._drag.type === 'move') {
      // Follow the model surface when possible, else the projection plane.
      let target = null;
      const modelHits = this._raycaster.intersectObjects(this.viewer.getObjects(), true);
      if (modelHits.length) target = this._projectOntoPlane(modelHits[0].point);
      else target = this._raycastPlane();
      if (!target) return;
      const uv = this._planeCoords(target);
      this._setCenterUV(uv.u - this._drag.offsetU, uv.v - this._drag.offsetV);
    } else if (this._drag.type === 'scale') {
      const target = this._raycastPlane();
      if (!target) return;
      const hit = this._planeCoords(target);
      const fixed = this._planeCoords(this._drag.fixed);
      const cu = (fixed.u + hit.u) / 2;
      const cv = (fixed.v + hit.v) / 2;
      this.region.halfU = Math.max(Math.abs(hit.u - fixed.u) / 2, this._minHalf);
      this.region.halfV = Math.max(Math.abs(hit.v - fixed.v) / 2, this._minHalf);
      this._setCenterUV(cu, cv);
    }
    this._deformDirty = true;
  }

  _onPointerUp(event) {
    if (!this._drag) return;
    this._drag = null;
    this.viewer.controls.enabled = true;
    try { this.viewer.renderer.domElement.releasePointerCapture(event.pointerId); } catch (e) { /* already released */ }
  }

  _tick() {
    if (!this.active) return;
    if (this._deformDirty) {
      this._updateDeformation();
      this._deformDirty = false;
    }
    this._updateGizmo();
    this._raf = requestAnimationFrame(this._tick);
  }

  dispose() {
    this.cancel();
    this.viewer.scene.remove(this.group);
  }
}