// Interactive measure tool: click points on the model to measure distances
// and angles.
import * as THREE from 'three';

export const MeasureModes = [
  { id: null, label: 'Off' },
  { id: 'distance', label: 'Distance (2 points)' },
  { id: 'angle', label: 'Angle (3 points)' },
];

export class MeasureTool {
  constructor(viewer) {
    this.viewer = viewer;
    this.mode = null;
    this.points = []; // THREE.Vector3 in world space
    this.group = new THREE.Group();
    this.group.name = '__measure';
    viewer.scene.add(this.group);
    this.labelEls = [];
    this._raf = null;
    this._onPointerDown = this._onPointerDown.bind(this);
    this._tick = this._tick.bind(this);
  }

  setMode(mode) {
    this.mode = mode;
    this.clear();
    if (mode) {
      this.viewer.renderer.domElement.addEventListener('pointerdown', this._onPointerDown);
      this._raf = requestAnimationFrame(this._tick);
    } else {
      this.viewer.renderer.domElement.removeEventListener('pointerdown', this._onPointerDown);
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = null;
    }
  }

  clear() {
    // Remove all children (lines, points, labels).
    while (this.group.children.length) {
      const c = this.group.children[0];
      this.group.remove(c);
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    }
    this.labelEls.forEach((el) => el.remove());
    this.labelEls = [];
    this.points = [];
  }

  _onPointerDown(event) {
    if (!this.mode) return;
    // Ignore clicks that start on UI.
    if (event.target !== this.viewer.renderer.domElement) return;

    const rect = this.viewer.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.viewer.camera);
    const hits = raycaster.intersectObjects(this.viewer.getObjects(), true);
    if (!hits.length) return;

    this.points.push(hits[0].point.clone());
    this._draw();
  }

  _draw() {
    // Clear previous drawing, keep points.
    while (this.group.children.length) {
      const c = this.group.children[0];
      this.group.remove(c);
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    }
    this.labelEls.forEach((el) => el.remove());
    this.labelEls = [];

    // Point markers.
    const ptGeo = new THREE.SphereGeometry(0.02, 12, 12);
    const ptMat = new THREE.MeshBasicMaterial({ color: 0xff4444, depthTest: false });
    for (const p of this.points) {
      const m = new THREE.Mesh(ptGeo.clone(), ptMat);
      m.position.copy(p);
      m.renderOrder = 999;
      this.group.add(m);
    }
    ptGeo.dispose();
    ptMat.dispose();

    const container = this.viewer.container;

    const addLabel = (text, worldPos) => {
      const el = document.createElement('div');
      el.className = 'measure-label';
      el.textContent = text;
      container.appendChild(el);
      this.labelEls.push({ el, pos: worldPos.clone() });
    };

    if (this.mode === 'distance' && this.points.length >= 2) {
      const [a, b] = this.points;
      this._addLine(a, b, 0x00ff88);
      const dist = a.distanceTo(b);
      addLabel(dist.toFixed(3), a.clone().add(b).multiplyScalar(0.5));
    }

    if (this.mode === 'angle' && this.points.length >= 3) {
      const [a, b, c] = this.points;
      this._addLine(a, b, 0x00ff88);
      this._addLine(b, c, 0x00ff88);
      const v1 = a.clone().sub(b);
      const v2 = c.clone().sub(b);
      const angle = THREE.MathUtils.radToDeg(v1.angleTo(v2));
      addLabel(`${angle.toFixed(1)}°`, b.clone());
    }
  }

  _addLine(a, b, color) {
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const mat = new THREE.LineBasicMaterial({ color, depthTest: false });
    const line = new THREE.Line(geo, mat);
    line.renderOrder = 999;
    this.group.add(line);
  }

  _tick() {
    if (!this.mode) return;
    // Reproject labels to screen space.
    const rect = this.viewer.renderer.domElement.getBoundingClientRect();
    const containerRect = this.viewer.container.getBoundingClientRect();
    for (const { el, pos } of this.labelEls) {
      const p = pos.clone().project(this.viewer.camera);
      const x = (p.x * 0.5 + 0.5) * rect.width + (rect.left - containerRect.left);
      const y = (-p.y * 0.5 + 0.5) * rect.height + (rect.top - containerRect.top);
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.display = p.z < 1 ? 'block' : 'none';
    }
    this._raf = requestAnimationFrame(this._tick);
  }

  dispose() {
    this.setMode(null);
    this.viewer.scene.remove(this.group);
  }
}