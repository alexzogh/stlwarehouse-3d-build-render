// Hover preview for the viewport: shows exactly which surface the cursor is
// over, and where a click will land, before the user commits. Used by paint
// mode (feature: intelligent paint) so the user can see the target face and,
// for brush/eraser, the brush extent, before clicking.
//
// The overlay lives in the scene (not the model root), so it is never
// selected, exported, or hit by the pick raycasts — those only traverse
// viewer.getObjects() (model children). It is a pure visual aid: it never
// mutates geometry or material state.
import * as THREE from 'three';

// Shared scratch vectors (hover runs at most once per animation frame).
const _ta = new THREE.Vector3();
const _tb = new THREE.Vector3();
const _tc = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _diag = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);

export class HoverPreview {
  constructor(viewer) {
    this.viewer = viewer;
    this.raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();

    this.group = new THREE.Group();
    this.group.name = '__hover_preview';
    this.group.visible = false;
    viewer.scene.add(this.group);

    // Translucent highlight of the hovered triangle (the paint seed).
    this.faceMat = new THREE.MeshBasicMaterial({
      color: 0x4f8dff,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
      depthWrite: false,
      // Push the highlight toward the camera so it never z-fights the surface.
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.faceGeo = new THREE.BufferGeometry();
    this.faceGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    this.faceMesh = new THREE.Mesh(this.faceGeo, this.faceMat);
    this.faceMesh.renderOrder = 998;
    this.faceMesh.frustumCulled = false;
    this.group.add(this.faceMesh);

    // Cursor ring at the hit point, oriented to the surface normal. Scaled to
    // the brush radius for brush/eraser, or a small fixed cursor otherwise.
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0x4f8dff,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
      // Always draw the cursor on top so it stays crisp and is never clipped by
      // the surface it sits on (the raycast only ever hits the front face).
      depthTest: false,
    });
    this.ringGeo = new THREE.RingGeometry(0.7, 1.0, 48);
    this.ringMesh = new THREE.Mesh(this.ringGeo, this.ringMat);
    this.ringMesh.renderOrder = 999;
    this.ringMesh.frustumCulled = false;
    this.group.add(this.ringMesh);
  }

  // Model diagonal, used to scale the brush cursor and the highlight lift so
  // they stay proportional to the object under the cursor.
  _modelDiagonal() {
    const box = this.viewer.modelBBox;
    if (box && !box.isEmpty()) {
      const d = box.getSize(_diag).length();
      if (d > 0) return d;
    }
    return 1;
  }

  // Read the hovered triangle's three corners into world space.
  _triangleWorld(hit) {
    const geo = hit.object.geometry;
    const pos = geo.attributes.position;
    const idx = geo.index;
    const f = hit.face;
    const i0 = idx ? idx.getX(f.a) : f.a;
    const i1 = idx ? idx.getX(f.b) : f.b;
    const i2 = idx ? idx.getX(f.c) : f.c;
    _ta.fromBufferAttribute(pos, i0);
    _tb.fromBufferAttribute(pos, i1);
    _tc.fromBufferAttribute(pos, i2);
    hit.object.updateWorldMatrix(true, false);
    hit.object.localToWorld(_ta);
    hit.object.localToWorld(_tb);
    hit.object.localToWorld(_tc);
  }

  // Show the preview under (clientX, clientY).
  //   opts.enabled   — only draw while this is true (paint mode on).
  //   opts.colorHex  — cursor / highlight colour.
  //   opts.mode      — 'brush' | 'eraser' scale the ring to the brush radius.
  //   opts.radiusPct — brush radius as a percentage of the model diagonal.
  update(clientX, clientY, opts = {}) {
    const v = this.viewer;
    if (!opts.enabled || !v.model) { this.clear(); return; }

    const rect = v.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) { this.clear(); return; }
    this._ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this._ndc, v.camera);

    const hits = this.raycaster.intersectObjects(v.getObjects(), true);
    const hit = hits.find((h) => h.face && h.object.isMesh);
    if (!hit) { this.clear(); return; }

    // Skip locked / hidden objects (same rule as the paint click handler).
    let top = hit.object;
    while (top.parent && top.parent !== v.model) top = top.parent;
    if ((top.userData && top.userData.locked) || !top.visible) { this.clear(); return; }

    const color = opts.colorHex || '#4f8dff';
    this.faceMat.color.set(color);
    this.ringMat.color.set(color);

    this._triangleWorld(hit);

    // Face normal in world space, flipped toward the camera so the highlight
    // lifts toward the viewer and the ring faces the camera.
    _e1.subVectors(_tb, _ta);
    _e2.subVectors(_tc, _ta);
    _n.crossVectors(_e1, _e2).normalize();
    _toCam.copy(v.camera.position).sub(hit.point).normalize();
    if (_n.dot(_toCam) < 0) _n.negate();

    const diag = this._modelDiagonal();
    const lift = diag * 2e-4;

    // Write the highlighted triangle (lifted slightly along the normal).
    const arr = this.faceGeo.attributes.position.array;
    arr[0] = _ta.x + _n.x * lift; arr[1] = _ta.y + _n.y * lift; arr[2] = _ta.z + _n.z * lift;
    arr[3] = _tb.x + _n.x * lift; arr[4] = _tb.y + _n.y * lift; arr[5] = _tb.z + _n.z * lift;
    arr[6] = _tc.x + _n.x * lift; arr[7] = _tc.y + _n.y * lift; arr[8] = _tc.z + _n.z * lift;
    this.faceGeo.attributes.position.needsUpdate = true;

    // Cursor ring: brush extent for brush/eraser, a small cursor otherwise.
    let radius;
    if (opts.mode === 'brush' || opts.mode === 'eraser') {
      radius = ((opts.radiusPct != null ? opts.radiusPct : 8) / 100) * diag;
    } else {
      radius = diag * 0.03;
    }
    this.ringMesh.scale.setScalar(Math.max(radius, diag * 1e-3));
    this.ringMesh.position.copy(hit.point).addScaledVector(_n, lift * 2);
    this.ringMesh.quaternion.setFromUnitVectors(_zAxis, _n);

    this.group.visible = true;
  }

  clear() {
    this.group.visible = false;
  }

  dispose() {
    this.viewer.scene.remove(this.group);
    this.faceGeo.dispose();
    this.ringGeo.dispose();
    this.faceMat.dispose();
    this.ringMat.dispose();
  }
}