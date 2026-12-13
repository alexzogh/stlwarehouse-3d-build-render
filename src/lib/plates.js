import { footprint, orient, rectangles, separated } from './footprint.js';
import * as T from 'three';
import { zipSync, strToU8 } from 'fflate';
import { export3MF } from './threemf-export.js';

export function margin({ x, z, w, d }, { bedW: W, bedD: D, round, zone }) {
  if (zone && x < zone.x + zone.w && x + w > zone.x && z < zone.z + zone.d && z + d > zone.z)
    return -Infinity;
  if (!round) return Math.min(x, z, W - x - w, D - z - d);
  return (
    Math.min(W, D) / 2 - Math.hypot(Math.abs(x + w / 2 - W / 2) + w / 2, Math.abs(z + d / 2 - D / 2) + d / 2)
  );
}

export function pack(items, bed, gap, locks = []) {
  const placed = [];
  function fits(p) {
    return (
      rectangles(p).every((r) => margin(r, bed) >= -1e-6) &&
      placed.every((q) => p.plate !== q.plate || (p.material === q.material && separated(p, q, gap)))
    );
  }
  const remaining = new Map(items.map((i) => [i.id, i]));
  for (const { id, x, z, plate, turns = 0 } of locks) {
    if (!remaining.has(id)) throw Error('Locked layout conflicts with inventory');
    const p = { ...orient(remaining.get(id), turns), x, z, plate };
    if (!remaining.delete(id) || !fits(p)) throw Error('Locked layout conflicts with inventory or bed');
    placed.push(p);
  }
  for (const item of [...remaining.values()].sort((a, b) => b.w * b.d - a.w * a.d)) {
    let next;
    const limit = 1 + Math.max(0, ...placed.map((q) => q.plate));
    for (let plate = 1; plate <= limit && !next; plate++) {
      const neighbours = placed.filter((q) => q.plate === plate);
      if (neighbours.some((q) => q.material !== item.material)) continue;
      if (bed.zone) neighbours.push(bed.zone);
      const edges = neighbours.flatMap(rectangles);
      for (const turns of item.shape ? [0, 1, 2, 3] : [0]) {
        const pose = orient(item, turns);
        const xs = new Set([
          0,
          ...edges.map((q) => q.x + q.w + gap),
          (bed.bedW - pose.w) / 2,
          bed.bedW - pose.w,
        ]);
        const zs = new Set([
          0,
          ...edges.map((q) => q.z + q.d + gap),
          (bed.bedD - pose.d) / 2,
          bed.bedD - pose.d,
        ]);
        for (const z of zs) {
          if (z < 0 || z + pose.d > bed.bedD + 1e-6) continue;
          for (const x of xs) {
            if (x < 0 || x + pose.w > bed.bedW + 1e-6) continue;
            const p = { ...pose, x, z, plate };
            if (fits(p)) {
              next = p;
              break;
            }
          }
          if (next) break;
        }
        if (next) break;
      }
    }
    if (!next) throw Error('No safe placement for ' + item.id);
    placed.push(next);
  }
  return placed;
}

export const $ = (id) => document.getElementById(id);
export function value(id) {
  const el = $(id);
  if (!el.value.trim() || !el.checkValidity() || !Number.isFinite(+el.value))
    throw Error('Check ' + el.parentElement.textContent);
  return +el.value;
}
export function profile(context) {
  const bed = context.icutBedSize();
  bed.round = $('profile-bed-shape').value === 'Round';
  bed.center = $('profile-origin').value === 'Center';
  const input = $('profile-zone').value.trim();
  if (input) {
    const a = input.split(/[ ,]+/).map(Number);
    if (a.length !== 4 || !a.every(Number.isFinite) || a[2] <= 0 || a[3] <= 0)
      throw Error('Use X Y width depth in mm');
    bed.zone = {
      x: a[0] + (bed.center ? bed.bedW / 2 : 0),
      z: (bed.center ? bed.bedD / 2 : bed.bedD) - a[1] - a[3],
      w: a[2],
      d: a[3],
    };
  }
  return bed;
}
export function translateWorld(obj, delta) {
  const inv = obj.parent.matrixWorld.clone().invert();
  obj.position.add(delta.clone().applyMatrix4(inv).sub(new T.Vector3().applyMatrix4(inv)));
}
export function installPlates(context, { section, action, selected }) {
  const { viewer, sceneManager, saveBytes } = context;
  const panel = section(['print'], 'Plate layout');
  panel.insertAdjacentHTML(
    'beforeend',
    `
    <label>Bed<select id="profile-bed-shape"><option>Rectangle</option><option>Round</option></select></label>
    <label>Origin<select id="profile-origin"><option>Corner</option><option>Center</option></select></label>
    <label>Excluded mm<input id="profile-zone" placeholder="X Y width depth"></label>
    <canvas id="plate-map" width="320" height="240" style="width:100%" hidden></canvas>
    <pre style="white-space:pre-wrap"></pre>`,
  );
  function inventory() {
    const bed = profile(context),
      mm = bed.mmPerUnit;
    const group = viewer.selectedSet.size ? [...viewer.selectedSet] : [selected()];
    const items = group.map((o) => {
      const b = new T.Box3().setFromObject(o, true);
      if (b.isEmpty()) throw Error('Empty model');
      const size = b.getSize(new T.Vector3()).multiplyScalar(mm);
      return {
        o,
        id: o.uuid,
        shape: $('plate-contour').checked ? footprint(o, b, mm) : null,
        name: o.name,
        w: size.x,
        d: size.z,
        h: size.y,
        x: b.min.x * mm + bed.bedW / 2,
        z: b.min.z * mm + bed.bedD / 2,
        y: b.min.y * mm,
        material: o.userData.printMaterial || $('profile-material').value,
      };
    });
    return { items, bed, mm };
  }
  function draw(items, bed) {
    const canvas = $('plate-map'),
      ctx = canvas.getContext('2d');
    canvas.hidden = false;
    const { bedW: w, bedD: d } = bed;
    const scale = Math.min(300 / w, 220 / d);
    ctx.resetTransform();
    ctx.clearRect(0, 0, 320, 240);
    ctx.translate(160, 120);
    ctx.scale(scale, scale);
    ctx.translate(-w / 2, -d / 2);
    ctx.fillStyle = '#526072';
    ctx.beginPath();
    if (bed.round) ctx.arc(w / 2, d / 2, Math.min(w, d) / 2, 0, 2 * Math.PI);
    else ctx.rect(0, 0, w, d);
    ctx.fill();
    const rect = (p, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(p.x, p.z, p.w, p.d);
    };
    if (bed.zone) rect(bed.zone, '#ff5964');
    const lines = items.map((p) => {
      const m = Math.min(...rectangles(p).map((r) => margin(r, bed)));
      const ok = m >= -1e-6 && Math.abs(p.y) < 0.01 && p.y + p.h <= bed.bedH + 0.001;
      for (const r of rectangles(p)) rect(r, ok ? '#46dcc4aa' : '#ffac50aa');
      return (
        p.name +
        ' · ' +
        (m === -Infinity ? 'excluded' : m.toFixed(2) + ' mm margin') +
        ' · ' +
        (Math.abs(p.y) < 0.01 ? 'contact' : p.y.toFixed(2) + ' mm from bed') +
        (p.y + p.h > bed.bedH ? ' · too tall' : '')
      );
    });
    ctx.fillStyle = 'white';
    ctx.beginPath();
    ctx.arc(bed.center ? w / 2 : 0, bed.center ? d / 2 : d, 4 / scale, 0, 2 * Math.PI);
    ctx.fill();
    panel.querySelector('pre').textContent = lines.join('\n');
  }
  action(panel, 'Check selection', () => {
    const { items, bed } = inventory();
    draw(items, bed);
  });
  for (const mode of ['Center', 'Drop'])
    action(panel, mode + ' assembly', () => {
      const { items, mm } = inventory();
      const b = new T.Box3();
      for (const { o } of items) {
        if (o.userData.locked) throw Error('Unlock all selected parts');
        b.expandByObject(o, true);
      }
      const delta = b.getCenter(new T.Vector3()).negate();
      if (mode === 'Drop') delta.set(0, -b.min.y, 0);
      else delta.y = 0;
      sceneManager.mutate(() => items.forEach(({ o }) => translateWorld(o, delta)), mode + ' assembly');
      const next = inventory();
      draw(next.items, next.bed);
      return 'Moved ' + (delta.length() * mm).toFixed(2) + ' mm';
    });
  panel.insertAdjacentHTML(
    'beforeend',
    `
    <label>Contour and quarter turns<input type="checkbox" id="plate-contour"></label>
    <label>Copies per part<input id="plate-qty" type="number" min="1" max="100" value="1"></label>
    <label>Gap (mm)<input id="plate-gap" type="number" min="0" step="any" value="3"></label>
    <label>Plate<select id="plate-page"></select></label>
    <label>Lock plates<input id="plate-lock" placeholder="1, 2"></label>`,
  );
  action(panel, 'Assign current material', () => {
    const { items } = inventory();
    if (items.some((i) => i.o.userData.locked)) throw Error('Unlock all selected parts');
    sceneManager.mutate(
      () => items.forEach((i) => (i.o.userData.printMaterial = $('profile-material').value)),
      'Assign material',
    );
  });
  let plan = [],
    signature;
  function request() {
    const { items, bed, mm } = inventory();
    if (items.some((p) => p.h > bed.bedH + 1e-6)) throw Error('Part exceeds bed height');
    const qty = value('plate-qty'),
      gap = value('plate-gap');
    if (items.length * qty > 200) throw Error('Limit the plan to 200 pieces');
    const copies = items.flatMap((p) =>
      Array.from({ length: qty }, (_, i) => ({ ...p, id: p.id + '-' + i, fromX: p.x, fromZ: p.z })),
    );
    return { copies, bed, mm, gap, key: JSON.stringify([bed, gap, copies.map(({ o, ...p }) => p)]) };
  }
  const page = $('plate-page');
  action(panel, 'Pack selection', () => {
    const { copies, bed, gap, key } = request();
    const locks = $('plate-lock').value.split(/[ ,]+/).map(Number).filter(Boolean);
    if (locks.some((n) => !plan.some((p) => p.plate === n))) throw Error('Check locked plate numbers');
    plan = pack(
      copies,
      bed,
      gap,
      plan.filter((p) => locks.includes(p.plate)),
    );
    signature = key;
    page.replaceChildren(
      ...[...new Set(plan.map((p) => p.plate))]
        .sort((a, b) => a - b)
        .map((n) => new Option(n + ' · ' + plan.find((p) => p.plate === n).material, n)),
    );
    page.onchange = () =>
      draw(
        plan.filter((p) => p.plate === +page.value).map((p) => ({ ...p, y: 0 })),
        bed,
      );
    page.onchange();
    return copies.length + ' pieces on ' + page.length + ' plates';
  });
  action(panel, 'Export plates ZIP', async () => {
    const { copies, bed, mm, key } = request();
    if (signature !== key || copies.length !== plan.length)
      throw Error('Repack after changing the selection or profile');
    const files = {},
      manifest = [];
    for (const option of page.options) {
      const group = plan.filter((p) => p.plate === +option.value);
      const objects = group.map((p) => {
        const clone = new T.Group();
        const part = p.o.clone();
        part.matrixAutoUpdate = false;
        part.matrix.copy(p.o.matrixWorld);
        clone.add(part);
        clone.rotation.y = (p.turns * Math.PI) / 2;
        clone.updateMatrixWorld(true);
        const min = new T.Box3().setFromObject(clone, true).min;
        clone.position
          .set(p.x - (bed.center ? bed.bedW / 2 : 0), 0, p.z - (bed.center ? bed.bedD / 2 : 0))
          .divideScalar(mm)
          .sub(min);
        // Plate packages use slicer XY with Z up. Keep the editor Y-up.
        const upright = new T.Group();
        upright.matrixAutoUpdate = false;
        upright.matrix.set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
        upright.add(clone);
        const root = new T.Group();
        root.add(upright);
        if (!bed.center) root.position.y = bed.bedD / mm;
        return root;
      });
      const output = await export3MF(objects, { mmPerUnit: mm });
      if (output.objectCount !== objects.length) throw Error('Plate inventory mismatch');
      const file = 'plate-' + option.value.padStart(3, '0') + '.3mf';
      files[file] = output.bytes;
      manifest.push(
        ...group.map(({ name, id, material, turns }) => ({
          file,
          name,
          id,
          material,
          rotationDegrees: turns * 90,
        })),
      );
    }
    if (new Set(manifest.map((p) => p.id)).size !== copies.length) throw Error('Missing plate items');
    files['inventory.json'] = strToU8(JSON.stringify(manifest, null, 2));
    if (await saveBytes(zipSync(files, { level: 0 }), 'plates.zip'))
      return manifest.length + ' pieces exported';
  });
}
