export function calibration(history, source) {
  const ratios = history.filter(h=>h.source===source).map(h=>h.elapsed/h.seconds)
    .filter(n=>Number.isFinite(n) && n>0).sort((a,b)=>a-b);
  const n = ratios.length;
  return {count:n, factor:n ? (ratios[(n-1)>>1]+ratios[n>>1])/2 : 1};
}

import * as T from 'three';
import { eachMesh } from './build/meshops.js';
import { $, value, profile, margin } from './plates.js';

// Text-only inspector. Never forward commands to a device.
export function accuracy(history) {
  const valid = history.filter(
    (h) => Number.isFinite(h.cost) && Number.isFinite(h.actual) && h.cost > 0 && h.actual > 0,
  );
  if (!valid.length) return null;
  const errors = valid.map((h) => h.cost - h.actual);
  const mean = (f) => errors.reduce((total, e, i) => total + f(e, i), 0) / errors.length;
  return {
    count: valid.length,
    bias: mean((e) => e),
    mae: mean(Math.abs),
    mape: 100 * mean((e, i) => Math.abs(e) / valid[i].actual),
  };
}
export function parseMoves(text, bed) {
  const layers = new Map(),
    pos = { X: 0, Y: 0, Z: 0, E: 0 },
    offset = { ...pos };
  let relative = false,
    extruder = false,
    feed = 0,
    time = 0,
    reported = 0,
    filament = 0,
    support = 0,
    outside = 0,
    unsupported = 0,
    isSupport = false,
    count = 0;
  for (const line of text.split(/\r?\n/)) {
    const [code, ...notes] = line.toUpperCase().split(';');
    const comment = notes[0]?.trim() || '';
    for (const note of notes) {
      const match = note.trim().match(/^(TIME|ESTIMATED PRINTING TIME(?: \(NORMAL MODE\))?|TOTAL ESTIMATED TIME|MODEL PRINTING TIME)\s*[:=]\s*(.+)$/);
      if (!match || (reported && match[1]==='MODEL PRINTING TIME')) continue;
      const duration = match[2];
      if (match[1]==='TIME' && /^\d+(\.\d+)?$/.test(duration)) reported = +duration;
      else if (/^(?:\d+\s*[DHMS]\s*)+$/.test(duration))
        reported = Array.from(duration.matchAll(/(\d+)\s*([DHMS])/g)).reduce((n,[,v,u])=>n+v*({D:86400,H:3600,M:60,S:1})[u],0);
    }
    if (comment.startsWith('TYPE:')) isSupport = comment.includes('SUPPORT');
    const [cmd, ...words] = code.match(/[A-Z][-+]?(?:\d+\.?\d*|\.\d+)/g) || [];
    if (!cmd) continue;
    if (['G90', 'G91'].includes(cmd)) {
      relative = extruder = cmd === 'G91';
      continue;
    }
    if (['M82', 'M83'].includes(cmd)) {
      extruder = cmd === 'M83';
      continue;
    }
    if (cmd === 'G20') throw Error('Convert inch toolpaths to millimeters first');
    if (!['G0', 'G00', 'G01', 'G1', 'G92'].includes(cmd)) {
      if (['G2', 'G3', 'G02', 'G03', 'G28'].includes(cmd)) unsupported++;
      continue;
    }
    const prev = { ...pos };
    for (const word of words) {
      const key = word[0],
        n = Number(word.slice(1));
      if (key === 'F') feed = n;
      if (!(key in pos)) continue;
      if (cmd === 'G92') offset[key] = pos[key] - n;
      else pos[key] = n + ((key === 'E' ? extruder : relative) ? prev[key] : offset[key]);
    }
    if (cmd === 'G92') continue;
    const { X, Y, Z, E } = pos;
    const length = Math.hypot(X - prev.X, Y - prev.Y, Z - prev.Z);
    if (!length) continue;
    if (++count > 1500000) throw Error('Toolpath exceeds 1.5 million moves');
    if (feed > 0) time += (length * 60) / feed;
    const amount = Math.max(0, E - prev.E);
    filament += amount;
    if (isSupport) support += amount;
    const x = bed.center ? bed.bedW / 2 : 0,
      y = bed.center ? bed.bedD / 2 : 0;
    const lineXY = [prev.X + x, prev.Y + y, X + x, Y + y];
    const bad =
      Z < 0 ||
      Z > bed.bedH ||
      margin(
        {
          x: Math.min(prev.X, X) + x,
          z: Math.min(prev.Y, Y) + y,
          w: Math.abs(X - prev.X),
          d: Math.abs(Y - prev.Y),
        },
        bed,
      ) < 0;
    if (bad) outside++;
    const height = +Z.toFixed(4);
    if (!layers.has(height)) layers.set(height, []);
    layers
      .get(height)
      .push([...lineXY, bad ? '#ff5544' : amount ? (isSupport ? '#feca62' : '#52dac8') : '#697b91']);
  }
  if (!layers.size) throw Error('No linear moves found');
  return {
    layers: [...layers].sort(([a], [b]) => a - b),
    outside,
    unsupported,
    filament,
    support,
    seconds: reported || time, feedSeconds: time, timeSource: reported ? 'slicer' : 'feed rate',
  };
}

export function installSlices(context, { section, action }) {
  const panel = section(['print'], 'Slice inspector and quote');
  panel.insertAdjacentHTML(
    'beforeend',
    `
    <input type="file" accept=".gcode,.gco,.gc" id="slice-file">
    <label>Height<input type="range" id="slice-height" min="0" value="0"></label>
    <canvas width="300" height="240" style="width:100%" hidden></canvas>
    <output style="display:block;white-space:pre-wrap"></output>
    <label>Printer<input id="profile-machine" value="Default"></label>
    <label>Filament mm<input type="number" id="profile-dia" min="0.1" step="any" value="1.75"></label>
    <label>Machine $/h<input type="number" id="profile-rate" min="0" step="any" value="2"></label>
    <label>Waste %<input type="number" id="profile-waste" min="0" step="any" value="5"></label>
    <label>Actual minutes (optional)<input type="number" id="slice-minutes" min="0.01" step="any"></label>
    <label>Actual cost $<input type="number" id="slice-actual" min="0.01" step="any"></label>`,
  );
  const range = $('slice-height'),
    canvas = panel.querySelector('canvas');
  let data, source;
  action(panel, 'Inspect G-code', async () => {
    data = null;
    range.oninput = null;
    canvas.hidden = true;
    panel.querySelector('output').textContent = '';
    source = $('slice-file').files[0];
    if (!source || source.size > 64000000) throw Error('Choose a text G-code file up to 64 MB');
    const bed = profile(context);
    // Plate canvas Z increases downwards, toolpath Y increases upwards.
    if (bed.zone) bed.zone.z = bed.bedD - bed.zone.z - bed.zone.d;
    data = parseMoves(await source.text(), bed);
    range.max = data.layers.length - 1;
    range.value = 0;
    range.oninput = () => {
      const [z, moves] = data.layers[range.value];
      const ctx = canvas.getContext('2d');
      canvas.hidden = false;
      ctx.resetTransform();
      ctx.clearRect(0, 0, 300, 240);
      const s = Math.min(280 / bed.bedW, 220 / bed.bedD);
      ctx.translate(10, 230);
      ctx.scale(s, -s);
      ctx.lineWidth = 1 / s;
      ctx.strokeStyle = '#94a3b8';
      ctx.strokeRect(0, 0, bed.bedW, bed.bedD);
      for (const [x, y, u, v, color] of moves) {
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(u, v);
        ctx.stroke();
      }
      panel.querySelector('output').textContent =
        'Z ' +
        z +
        ' mm · ' +
        moves.length +
        ' moves\n' +
        data.outside +
        ' unsafe moves (red) · ' +
        data.unsupported +
        ' skipped arcs or homing commands. Linear preview only. Amber indicates support.';
    };
    range.oninput();
  });
  action(panel, 'Compare layer to selection', () => {
    if (!data || source !== $('slice-file').files[0]) throw Error('Inspect the toolpath first');
    const obj = context.viewer.selected;
    if (!obj) throw Error('Select the model in its sliced position');
    const [height, moves] = data.layers[range.value];
    const { bedW, bedD, mmPerUnit: mm } = profile(context);
    const layer = height - value('profile-layer') / 2;
    const canvasScale = Math.min(280 / bedW, 220 / bedD);
    range.oninput();
    const ctx = canvas.getContext('2d');
    const tolerance = value('profile-nozzle');
    const lines = moves
      .filter((m) => m[4] === '#52dac8')
      .map(([x, y, a, b]) => new T.Line3(new T.Vector3(x, y), new T.Vector3(a, b)));
    if (!lines.length) throw Error('Choose a layer containing model extrusion');
    const target = new T.Vector3(),
      point = new T.Vector3();
    let samples = 0,
      missing = 0;
    obj.updateWorldMatrix(true, true);
    eachMesh(obj, (mesh) => {
      const {
        index,
        attributes: { position: p },
      } = mesh.geometry;
      const tri = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
      for (let i = 0; i < (index || p).count; i += 3) {
        for (let k = 0; k < 3; k++)
          tri[k]
            .fromBufferAttribute(p, index ? index.getX(i + k) : i + k)
            .applyMatrix4(mesh.matrixWorld)
            .multiplyScalar(mm);
        for (let j = 0; j < 3; j++) {
          const a = tri[j],
            b = tri[(j + 1) % 3];
          if (a.y > layer === b.y > layer) continue;
          const t = (layer - a.y) / (b.y - a.y);
          point.set(bedW / 2 + a.x + t * (b.x - a.x), bedD / 2 - a.z - t * (b.z - a.z), 0);
          if (++samples * lines.length > 10000000) throw Error('Too many contour samples for this layer');
          if (
            lines.some((line) => line.closestPointToPoint(point, true, target).distanceTo(point) <= tolerance)
          )
            continue;
          missing++;
          ctx.fillStyle = '#ff63ee';
          ctx.beginPath();
          ctx.arc(point.x, point.y, 3 / canvasScale, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });
    return samples
      ? missing +
          ' of ' +
          samples +
          ' contour samples lack nearby extrusion (pink). Check thin details and slicer alignment.'
      : 'No selected geometry crosses this layer';
  });
  function quote(record) {
    if (!data || source !== $('slice-file').files[0]) throw Error('Inspect the toolpath first');
    const grams = (Math.PI * (value('profile-dia') / 2) ** 2 * value('profile-density')) / 1000;
    const key = 'studio.actuals.' + $('profile-machine').value;
    const history = JSON.parse(localStorage.getItem(key) || '[]');
    const {factor,count} = calibration(history,data.timeSource);
    const seconds = data.seconds * factor;
    const cost =
      (seconds / 3600) * value('profile-rate') +
      (data.filament * grams * (1 + value('profile-waste') / 100) * value('profile-cost')) / 1000;
    if (!cost) throw Error('Check printer rate and extrusion');
    if (record) {
      const elapsed = $('slice-minutes').value ? 60*value('slice-minutes') : null;
      history.push({ elapsed, seconds:data.seconds, source:data.timeSource, file: source.name, cost, actual: value('slice-actual') });
      localStorage.setItem(key, JSON.stringify(history.slice(-100)));
    }
    const ratios = history.map((h) => h.actual / h.cost);
    return (
      data.timeSource+' × '+factor.toFixed(3)+' ('+count+' timing samples) · '+(seconds / 3600).toFixed(2) +
      ' h · ' +
      (data.filament * grams).toFixed(1) +
      ' g including ' +
      (data.support * grams).toFixed(1) +
      ' g support · estimated $' +
      cost.toFixed(2) +
      (ratios.length
        ? ' · observed range $' +
          (Math.min(...ratios) * cost).toFixed(2) +
          '–$' +
          (Math.max(...ratios) * cost).toFixed(2) +
          ' across ' +
          ratios.length +
          ' jobs'
        : ' · no actuals for this printer')
    );
  }
  action(panel, 'Estimate job', () => quote(false));
  action(panel, 'Record actual cost', () => quote(true));
  action(panel, 'Check quote accuracy', () => {
    const metrics = accuracy(
      JSON.parse(localStorage.getItem('studio.actuals.' + $('profile-machine').value) || '[]'),
    );
    if (!metrics) return 'No measured jobs for this printer';
    return (
      metrics.count +
      ' jobs · mean absolute error $' +
      metrics.mae.toFixed(2) +
      ' (' +
      metrics.mape.toFixed(1) +
      '%) · average estimate minus actual $' +
      metrics.bias.toFixed(2)
    );
  });
}
