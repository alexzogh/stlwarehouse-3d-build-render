import { firstContact } from './sweep.js';
import * as T from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { $, value, translateWorld } from './plates.js';
import { materialize } from './operations.js';
import { volumeAndCentroid } from './build/printability.js';
import { booleanObjects } from './build/boolean.js';
import { desktopEngine } from './engine.js';
import { nativeMeshes, surface } from './native-mesh.js';

// Classify voxel centers by ray parity. Empty cells connected to the padded
// boundary have an escape path. Six neighbours avoid corner-only connections.
export function cavities(g, resolution = 64) {
  g.computeBoundingBox();
  const box = g.boundingBox,
    size = box.getSize(new T.Vector3());
  const step = Math.max(...size.toArray()) / resolution;
  if (!(step > 0)) throw Error('Empty geometry');
  const [w, h, d] = size.toArray().map((n) => Math.ceil(n / step) + 2);
  const cells = new Uint8Array(w * h * d);
  const bvh = new MeshBVH(g, { indirect: true }),
    ray = new T.Ray();
  const point = (x, y, z) => new T.Vector3(x - 0.5, y - 0.5, z - 0.5).multiplyScalar(step).add(box.min);
  ray.direction.set(0, 1, 0);
  for (let z = 1; z < d - 1; z++)
    for (let x = 1; x < w - 1; x++) {
      ray.origin.copy(point(x, 0, z));
      ray.origin.x += step * 0.0001;
      const hits = bvh
        .raycast(ray, T.DoubleSide)
        .map((r) => r.distance)
        .sort((a, b) => a - b)
        .filter((t, i, arr) => !i || t - arr[i - 1] > step * 1e-7);
      if (hits.length % 2) throw Error('Open or ambiguous surface. Repair before checking cavities.');
      let i = 0;
      for (let y = 1; y < h - 1; y++) {
        while (i < hits.length && hits[i] < step * y) i++;
        cells[x + w * (y + h * z)] = i % 2;
      }
    }
  const voids = [];
  function flood(start) {
    const queue = [start];
    cells[start] = 2;
    let low, high;
    function visit(id) {
      if (!cells[id]) {
        cells[id] = 2;
        queue.push(id);
      }
    }
    for (let k = 0; k < queue.length; k++) {
      const id = queue[k],
        x = id % w,
        y = Math.floor(id / w) % h,
        z = Math.floor(id / (w * h));
      if (!low || y < low[1]) low = [x, y, z];
      if (!high || y > high[1]) high = [x, y, z];
      if (x) visit(id - 1);
      if (x < w - 1) visit(id + 1);
      if (y) visit(id - w);
      if (y < h - 1) visit(id + w);
      if (z) visit(id - w * h);
      if (z < d - 1) visit(id + w * h);
    }
    return { volume: queue.length * step ** 3, low: point(...low), high: point(...high) };
  }
  flood(0);
  for (let i = 0; i < cells.length; i++) if (!cells[i]) voids.push(flood(i));
  return { step, voids };
}

export function fitCoupon(diameter, gap, mm) {
  const positions = [],
    indices = [],
    segments = 64;
  // Reuse the first vertex pair at the seam. Sampling the endpoint twice
  // leaves a floating-point gap that some slicers treat as an open edge.
  const quad = (a, b, c, d) => indices.push(a, b, c, a, c, d);
  for (let i = 0; i < segments; i++) {
    const theta = (i * 2 * Math.PI) / segments;
    for (const r of [6, diameter / 2 + gap]) {
      for (const y of [0, 4]) positions.push((r * Math.cos(theta)) / mm, y / mm, (r * Math.sin(theta)) / mm);
    }
    const a = 4 * i,
      b = 4 * ((i + 1) % segments);
    quad(a, a + 1, b + 1, b);
    quad(a + 2, b + 2, b + 3, a + 3);
    quad(a + 1, a + 3, b + 3, b + 1);
    quad(a, b, b + 2, a + 2);
  }
  const socket = new T.BufferGeometry();
  socket.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  socket.setIndex(indices);
  socket.computeVertexNormals();
  const pin = new T.CylinderGeometry(diameter / 2 / mm, diameter / 2 / mm, 6 / mm, segments);
  const p = pin.attributes.position;
  for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) < 1e-12 / mm) p.setX(i, 0);
  pin.translate(0, 3 / mm, 12 / mm);
  return [socket, pin];
}

export function installEngineering(context, { section, action, selected }) {
  const { viewer, sceneManager, bedMmPerUnit, toRootLocal } = context;
  const prep = section(['print'], 'Fit calibration and cavities');
  prep.insertAdjacentHTML(
    'beforeend',
    `
    <label>Joint<select id="fit-kind"><option value="4">4 mm pin</option><option value="6">6 mm magnet</option></select></label>
    <label>Print direction<select id="fit-dir"><option>Vertical</option><option>Horizontal</option></select></label>
    <label>Radial gap mm<select id="fit-gap"><option>0.10</option><option>0.15</option><option>0.20</option><option>0.25</option><option>0.30</option></select></label>`,
  );
  action(prep, 'Generate five fit pairs', () => {
    const mm = bedMmPerUnit(),
      pairs = [];
    viewer._ensureRoot().updateMatrixWorld(true);
    for (const [i, opt] of [...$('fit-gap').options].entries()) {
      const geos = fitCoupon(value('fit-kind'), +opt.value, mm);
      geos.forEach((geo, j) => {
        if ($('fit-dir').value === 'Horizontal') {
          geo.rotateX(Math.PI / 2);
          geo.computeBoundingBox();
          geo.translate(0, -geo.boundingBox.min.y, (j * 12) / mm);
        }
        geo.translate(((i - 2) * 15) / mm, 0, 0);
        pairs.push([
          toRootLocal(new T.Mesh(geo, new T.MeshStandardMaterial())),
          (j ? 'Pin ' : 'Socket ') + opt.value + ' mm',
        ]);
      });
    }
    sceneManager.mutate(
      () =>
        pairs.forEach(([mesh, name], i) => viewer.addObject(mesh, name, { normalize: false, select: !i })),
      'Fit coupons',
    );
    viewer.fitCamera();
    return 'Left to right: 0.10 to 0.30 mm in 0.05 mm steps';
  });
  const key = () =>
    'studio.fit.' +
    JSON.stringify(['profile-machine', 'profile-material', 'fit-dir', 'fit-kind'].map((id) => $(id).value));
  for (const save of [true, false])
    action(prep, save ? 'Save and apply fit' : 'Recall fit', () => {
      if (save) localStorage.setItem(key(), $('fit-gap').value);
      const gap = localStorage.getItem(key());
      if (!gap) throw Error('No measured fit for this combination');
      $('fit-gap').value = $('profile-clearance').value = gap;
      $('hardware').value = value('fit-kind') === 6 ? 'magnet' : 'dowel';
      return gap + ' mm applied to segmentation';
    });
  action(prep, 'Check for trapped volume', () => {
    const mm = bedMmPerUnit(),
      { step, voids } = cavities(materialize(selected()));
    const site = (p) =>
      p
        .multiplyScalar(mm)
        .toArray()
        .map((n) => n.toFixed(1))
        .join(', ');
    return (
      voids.length +
      ' sealed regions at ' +
      (step * mm).toFixed(2) +
      ' mm resolution. Smaller openings can be missed.\n' +
      voids
        .slice(0, 12)
        .map(
          (v, i) =>
            '#' +
            (i + 1) +
            ' ≈ ' +
            ((v.volume * mm ** 3) / 1000).toFixed(2) +
            ' cm³ · drain near ' +
            site(v.low) +
            ' · vent near ' +
            site(v.high) +
            ' mm',
        )
        .join('\n')
    );
  });

  const mate = section(['build'], 'Assembly and interference');
  mate.insertAdjacentHTML(
    'beforeend',
    `
    <label>Axis<select id="mate-axis"><option>y</option><option>x</option><option>z</option></select></label>
    <label>Sweep °<input id="mate-angle" type="number" min="-360" max="360" value="90"></label>
    <label>Pivot XYZ mm<input id="mate-pivot" value="0 0 0"></label>`,
  );
  function pair() {
    const a = selected(),
      [b, ...others] = [...viewer.selectedSet].filter((o) => o !== a);
    if (!b || others.length) throw Error('Select the reference and Ctrl-select the moving part');
    return { a, b, axis: $('mate-axis').value };
  }
  for (const plane of [true, false])
    action(mate, plane ? 'Mate bounding planes' : 'Align center axes', () => {
      const { a, b, axis } = pair();
      const A = new T.Box3().setFromObject(a, true),
        B = new T.Box3().setFromObject(b, true);
      const delta = plane ? new T.Vector3() : B.getCenter(new T.Vector3()).sub(A.getCenter(new T.Vector3()));
      delta[axis] = plane ? B.max[axis] - A.min[axis] : 0;
      sceneManager.mutate(() => translateWorld(a, delta), 'Align parts');
    });
  const collisions = new T.Group();
  const red = new T.MeshBasicMaterial({
    color: 0xff4355,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.8,
  });
  function clearCollisions() {
    collisions.removeFromParent();
    for (const part of collisions.children) part.geometry.dispose();
    collisions.clear();
  }
  document.addEventListener('studio-selection', clearCollisions);
  action(mate, 'Clear collision preview', clearCollisions);
  action(mate, 'Measure hinge sweep', async () => {
    clearCollisions();
    let worst = 0;
    const { a, b, axis } = pair(),
      mm = bedMmPerUnit(),
      angle = value('mate-angle');
    const xyz = $('mate-pivot').value.trim().split(/[ ,]+/).map(Number);
    if (xyz.length !== 3 || !xyz.every(Number.isFinite)) throw Error('Enter three pivot coordinates');
    const pivot = new T.Vector3(...xyz).divideScalar(mm),
      dir = new T.Vector3();
    dir[axis] = 1;
    const base = materialize(a),
      fixed = new T.Box3().setFromObject(b, true);
    const results = [],
      steps = Math.ceil(Math.abs(angle) / 10);
    const samples = Array.from({ length: steps + 1 }, (_, i) => (steps ? (i * angle) / steps : 0));
    if (steps) {
      const reference = materialize(b);
      const hit = await firstContact(base, reference, pivot, dir, angle, 0.01 / mm);
      reference.dispose();
      if (hit.state === 'clear') results.push('No surface crossing within 0.01 mm tolerance');
      else {
        results.push('First ' + hit.state + ' · ' + hit.from.toFixed(4) + '° to ' + hit.to.toFixed(4) + '°');
        samples.push((hit.from + hit.to) / 2, hit.to);
      }
    }
    for (const deg of samples) {
      const probe = new T.Mesh(base);
      probe.quaternion.setFromAxisAngle(dir, (deg * Math.PI) / 180);
      probe.position.copy(pivot).sub(pivot.clone().applyQuaternion(probe.quaternion));
      let volume = 0;
      if (fixed.intersectsBox(new T.Box3().setFromObject(probe, true))) {
        try {
          const geos = desktopEngine()
            ? (await nativeMeshes('intersect', [probe, b], {})).parts.map(surface)
            : [booleanObjects(probe, b, 'intersect').geometry];
          for (const geo of geos) volume += Math.abs(volumeAndCentroid(geo).volume) * mm ** 3;
          if (volume > worst) {
            worst = volume;
            clearCollisions();
            for (const geo of geos) {
              const mark = new T.Mesh(geo, red);
              mark.renderOrder = 998;
              collisions.add(mark);
            }
          } else for (const geo of geos) geo.dispose();
        } catch (e) {
          if (!/empty result|no overlap|no solid remains after operation/i.test(String(e))) throw e;
        }
      }
      results.push(deg.toFixed(1) + '° · ' + volume.toFixed(3) + ' mm³');
    }
    base.dispose();
    if (worst && viewer.selected === a) viewer.scene.add(collisions);
    return 'Continuous surface check · largest sampled overlap in red\n' + results.join('\n');
  });
}
