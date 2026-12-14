import { seamReport } from './seams.js';
import * as THREE from 'three';
import { inspectObject } from './build/printability.js';
import { planBedFitCuts } from './build/intelligent-cut.js';
import { modifiers } from './modifiers.js';
import { buildVariant } from './modifier-jobs.js';
import { evaluateStack, segment, vectorArtwork, cutAlternatives, materialize } from './operations.js';
import { inspect, paintMask, filamentParts } from './inspection.js';
import { export3MF } from './threemf-export.js';

const $ = id => document.getElementById(id);
function number(id) {
  const field = $(id);
  if (!field.value || !field.checkValidity()) throw Error('Check ' + field.parentElement.textContent);
  return field.valueAsNumber;
}

export function installWorkflows(context, run, reveal) {
  const { viewer, sceneManager, bedMmPerUnit, icutBedSize, toRootLocal, saveBytes } = context;
  const tools = $('workflow');
  const sections = {};
  function section(workspaces, title, open = false) {
    const panel = document.createElement('details');
    panel.innerHTML = '<summary>' + title + '</summary>';
    panel.open = open;
    tools.append(panel);
    sections[title] = { panel, workspaces };
    return panel;
  }
  document.addEventListener('workspace', ({ detail }) => {
    tools.hidden = detail === 'library';
    for (const { panel, workspaces } of Object.values(sections)) panel.hidden = !workspaces.includes(detail);
  });
  function action(panel, label, fn) {
    const button = document.createElement('button');
    button.className = 'btn';
    button.textContent = label;
    button.onclick = () => run(async () => {
      button.disabled = true;
      try { return await fn(); }
      finally { button.disabled = false; }
    });
    panel.append(button);
    return button;
  }
  function selected() {
    const item = viewer.selected || viewer.getObjects().find(obj => obj.visible);
    if (!item) throw Error('Open or select a model first');
    if (item.userData.locked) throw Error('Unlock this model first');
    return item;
  }
  function variant(source, parts, label) {
    if (!parts.length || !viewer.getObjects().includes(source)) throw Error('Source unavailable');
    sceneManager.mutate(() => {
      source.visible = false;
      parts.forEach((part, i) => {
        toRootLocal(part);
        viewer.addObject(part, label + (parts.length > 1 ? ' ' + (i+1) : ''), { normalize: false, select: !i });
      });
      viewer.setSelected(parts[0]);
    }, label);
    viewer.fitCamera();
  }

  const stack = section(['build','texture'], 'Modifiers and recipes');
  stack.insertAdjacentHTML('beforeend', `
    <label><input id="chain-variant" type="checkbox"> Chain from selected result</label>
    <select id="modifier"  aria-label="Modifier">${Object.keys(modifiers).map(name => '<option>' + name + '</option>').join('')}</select>
    <label>Value<input type="number" id="amount" value="100" min="0.00001" step="any"></label>
    <div id="steps"></div>`);
  let steps = [];
  function draw() {
    $('steps').replaceChildren();
    steps.forEach((step, i) => {
      const row = document.createElement('div');
      const input = document.createElement('input');
      input.type = 'number';
      input.value = step.value;
      input.onchange = () => { step.value = input.valueAsNumber; };
      row.append(step.type, input);
      action(row, step.enabled ? 'Disable' : 'Enable', () => { step.enabled = !step.enabled; draw(); });
      action(row, 'Up', () => { if (i) steps.splice(i-1, 0, ...steps.splice(i,1)); draw(); });
      action(row, 'Copy', () => { steps.splice(i,0,{ ...step }); draw(); });
      action(row, 'Remove', () => { steps.splice(i,1); draw(); });
      $('steps').append(row);
    });
  }
  action(stack, 'Add step', () => {
    steps.push({ type: $('modifier').value, value: number('amount'), enabled: true });
    draw();
  });
  action(stack, 'Save recipe locally', () => {
    localStorage.setItem('studio.recipe', JSON.stringify(steps));
    return 'Saved ' + steps.length + ' steps';
  });
  action(stack, 'Load recipe', () => { steps = JSON.parse(localStorage.getItem('studio.recipe') || '[]'); draw(); });
  action(stack, 'Edit selected variant', () => {
    const obj = selected();
    if (!obj.userData.recipe) throw Error('Select a generated variant');
    $('chain-variant').checked = false;
    steps = structuredClone(obj.userData.recipe);
    draw();
  });
  action(stack, 'Create variant · keep original', async () => {
    if (!steps.length) throw Error('Add a modifier first');
    const obj = selected();
    const source = $('chain-variant').checked ? obj : viewer.getObjects().find(o => o.userData.sourceId === obj.userData.basedOn && obj.userData.basedOn) || obj;
    const recipe = structuredClone(steps);
    const result = await buildVariant(source, recipe, bedMmPerUnit());
    source.userData.sourceId ||= crypto.randomUUID();
    result.userData.sourceId = crypto.randomUUID();
    result.userData.basedOn = source.userData.sourceId;
    result.userData.recipe = recipe;
    variant(obj, [result], 'Variant');
    if (result.userData.reviewFaces) return result.userData.reviewFaces+' faces need paint review (magenta)';
    return 'Original hidden. Undo to compare or use the object list.';
  });
  const art = section(['texture','build'], 'SVG relief');
  art.insertAdjacentHTML('beforeend', `<input id="art-file" type="file" accept=".svg">
    <label>Width (mm)<input id="art-width" type="number" min="0.1" step="any" value="50"></label>
    <label>Depth (mm)<input id="art-depth" type="number" min="0.1" step="any" value="2"></label>`);
  action(art, 'Extrude artwork', async () => {
    const file = $('art-file').files[0];
    if (!file) throw Error('Choose a filled SVG');
    const obj = await vectorArtwork(file, number('art-width') / bedMmPerUnit(), number('art-depth') / bedMmPerUnit());
    sceneManager.mutate(() => viewer.addObject(obj, file.name, { fit: true }), 'SVG relief');
  });

  const prep = section(['print'], 'Print assistant', true);
  action(prep, 'Prepare for printing', async () => {
    const source = selected();
    viewer.setSelected(source);
    const profile = icutBedSize();
    const r = await inspectObject(source, { ...profile, overhangDeg: number('profile-angle') });
    const plan = planBedFitCuts(source, profile);
    const pieces = Object.values(plan.ratio).map(x => Math.max(1,Math.ceil(x)));
    return [source.name || 'Selected model', 'Bed ' + [profile.bedW,profile.bedH,profile.bedD].join(' × ') + ' mm (XYZ)',
      plan.fits ? 'Fits this build volume' : 'Split grid XYZ: ' + pieces.join(' × '),
      r.supportPct.toFixed(1) + '% estimated best overhang · ' + r.tris + ' triangles',
      (r.volCm3 * number('profile-density')).toFixed(1) + ' g solid · $' +
        (r.volCm3 * number('profile-density') * number('profile-cost') / 1000).toFixed(2),
      number('profile-wall') < 2 * number('profile-nozzle') ? 'Wall threshold below two nozzle widths' : 'Wall threshold allows two nozzle widths',
      Math.ceil(r.dims.h / number('profile-layer')) + ' layers at current height',
      ...r.warnings, ...r.issues, r.edges.boundary ? 'Repair before cutting' : 'Inspect wall thickness before export'].join('\n');
  }).classList.add('btn-primary');
  action(prep, 'Review orientation', () => reveal('btn-orient-suggest'));
  action(prep, 'Arrange on bed', () => reveal('btn-nest'));
  const profile = section(['print'], 'Printer and material');
  profile.insertAdjacentHTML('beforeend', `
    <label>Minimum wall (mm)<input id="profile-wall" type="number" value="1.2" min="0.01" step="any"></label>
    <label>Support angle (°)<input id="profile-angle" type="number" value="45" min="1" max="89"></label>
    <label>Clearance (mm)<input id="profile-clearance" type="number" value="0.2" min="0" step="any"></label>
    <label>Nozzle (mm)<input id="profile-nozzle" type="number" min="0.01" step="any" value="0.4"></label>
    <label>Layer (mm)<input id="profile-layer" type="number" min="0.01" step="any" value="0.2"></label>
    <label>Density (g/cm³)<input id="profile-density" type="number" min="0.01" step="any" value="1.24"></label>
    <label>Cost ($/kg)<input id="profile-cost" type="number" min="0" step="any" value="20"></label>
    <label>Measured cube (mm)<input id="profile-measured" type="number" min="1" step="any" value="20"></label>
    <label>Material<input id="profile-material"  value="PLA"></label>`);
  action(profile, 'Set build volume', () => reveal('bed-width'));
  action(profile, 'Save profile', () => {
    localStorage.setItem('studio.printer', JSON.stringify([...document.querySelectorAll('[id^="profile-"],#bed-preset,#bed-enabled,#bed-width,#bed-depth,#icut-bed-h,#icut-bed-w,#icut-bed-d')].map(el => [el.id, el.type === 'checkbox' ? el.checked : el.value])));
    return 'Printer profile stored locally';
  });
  action(profile, 'Load profile', () => {
    const saved = localStorage.getItem('studio.printer');
    if (!saved) throw Error('Save a printer profile first');
    for (const [id, value] of JSON.parse(saved)) {
      const el = $(id);
      if (el.type === 'checkbox') el.checked = value;
      else el.value = value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('input'));
    }
  });
  action(profile, 'Create 20 mm calibration cube', () => {
    const side = 20 / bedMmPerUnit();
    const cube = new THREE.Mesh(new THREE.BoxGeometry(side,side,side), new THREE.MeshStandardMaterial());
    cube.position.y = side/2;
    sceneManager.mutate(() => viewer.addObject(cube, 'Calibration cube', { normalize:false, fit:true }), 'Calibration cube');
  });
  action(profile,'Compensate selected copy', () => {
    const obj = selected();
    const scale = 20 / number('profile-measured');
    variant(obj,[evaluateStack(obj,[{type:'Resize (%)',value:scale*100,enabled:true}],bedMmPerUnit())],'Calibrated');
    return 'Scaled to ' + (scale*100).toFixed(3) + '% from measured cube';
  });
  const cuts = section(['print'], 'Multi-axis segmentation');
  cuts.insertAdjacentHTML('beforeend', `
    <label>Plan<select id="plan"><option>Current orientation</option><option>Balanced</option><option>Fewest parts</option><option>Least overhang</option></select></label>
    <label>Cut order<select id="order"><option>xyz</option><option>yxz</option><option>zxy</option></select></label>
    <label>Hardware<select id="hardware"><option value="none">Plain</option><option value="dowel">4 mm pin</option><option value="magnet">6 × 3 mm magnet</option><option value="screw">3 mm screw</option></select></label>`);
  const cutProfile=()=>({...icutBedSize(),pegAllowance:$('hardware').value==='dowel'?3:0});
  action(cuts, 'Compare plans', async () => {
    const plans = await cutAlternatives(selected(), cutProfile(), number('profile-angle'));
    return Object.entries(plans).map(([name,p]) => name + ': ' + p.parts + ' grid cells, ' +
      p.seams + ' planes, '+p.detail+' crossed faces, ≈ '+p.area.toFixed(1)+' mm² joint area, ' + (100*p.risk).toFixed(1) + '% overhang before cutting').join('\n');
  });
  action(cuts, 'Split to fit · keep original', async () => {
    const obj = selected();
    const type = $('hardware').value;
    const mm = bedMmPerUnit();
    const connector = { type, size: ({ dowel:4, magnet:6, screw:3 }[type] || 1) / mm,
      depth: 6 / mm, clearance: number('profile-clearance') / mm };
    const bed = icutBedSize();
    let target = obj;
    if ($('plan').value !== 'Current orientation') {
      const choice = (await cutAlternatives(obj, cutProfile(), number('profile-angle')))[$('plan').value];
      target = new THREE.Mesh(materialize(obj).applyQuaternion(choice.rotation), new THREE.MeshStandardMaterial());
      if (choice.parts === 1) {
        variant(obj,[target],'Oriented');
        return 'Fits after rotation without a cut';
      }
    }
    const check=materialize(target);
    const blocked=seamReport(check,new THREE.Quaternion(),cutProfile()).blocked;
    check.dispose();
    if(blocked)throw Error('Seam crosses a protected face');
    const parts = await segment(target, bed, connector, $('order').value);
    variant(obj, parts, 'Segment');
    return parts.length + ' pieces. Check seams, connector clearance and fit before printing.';
  });
  const repair = section(['build','print'], 'Repair center');
  for (const [label,type,value] of [['Conservative','Weld (mm)',0.0001],['Balanced','Repair (mm)',0.001],['Rebuild','Rebuild (cells)',64],['Drained shell','Drained shell (mm)',2]]) {
    action(repair,label + ' · new copy', async () => {
      const obj = selected();
      const result = await buildVariant(obj,[{type,value,enabled:true}],bedMmPerUnit());
      variant(obj,[result],label);
      const report = await inspectObject(result,{mmPerUnit:bedMmPerUnit()});
      const edges = report.edges;
      const volumeChange = report.volCm3 - (await inspectObject(obj,{mmPerUnit:bedMmPerUnit()})).volCm3;
      return 'Volume change ' + volumeChange.toFixed(2) + ' cm³ · ' + edges.boundary + ' open edges · ' + edges.nonManifold + ' non-manifold';
    });
  }
  action(repair,'Inspect cross section', () => reveal('clip-enabled'));
  const checks = section(['print','build'], 'Thickness and comparison');
  let active;
  async function analyze(compare) {
    if (active) throw Error('Wait for the current inspection or cancel it');
    const obj = selected();
    const other = compare && [...viewer.selectedSet].find(o => o !== obj);
    if (compare && !other) throw Error('Select two models to compare their surfaces');
    active = new AbortController();
    try {
      const result = await inspect(obj, other, number('profile-wall'), bedMmPerUnit(),
        p => { $('studio-message').textContent = 'Sampling ' + Math.round(100 * p) + '%'; }, active.signal);
      variant(obj,[result.mesh],compare ? 'Surface deviation' : 'Wall samples');
      return result.report;
    } finally { active = null; }
  }
  action(checks,'Map wall thickness', () => analyze(false));
  action(checks,'Compare to second selection', () => analyze(true));
  action(checks,'Cancel analysis', () => active?.abort());
  const mask = section(['texture','print'], 'Surface mask and filament slots');
  mask.insertAdjacentHTML('beforeend', `
    <label>Angle from +Y (°)<input id="mask-angle" type="number" value="45" min="0" max="180"></label>
    <label>Paint<input type="color" id="mask-color" value="#e13939"></label>
    <input aria-label="Filament colors" id="slots" value="#ffffff #e13939 #212121 #2176de">`);
  action(mask,'Paint matching faces on copy', () => {
    const obj = selected();
    variant(obj,[paintMask(obj,number('mask-angle'),$('mask-color').value)],'Masked');
  });
  action(mask,'Export palette 3MF', async () => {
    const palette = $('slots').value.trim().split(/\s+/);
    if (palette.length > 16 || palette.some(s => !/^#[0-9a-f]{6}$/i.test(s))) throw Error('Enter up to 16 space-separated hex colors');
    const parts = filamentParts(selected(), palette.map(c => new THREE.Color(c)));
    const data = await export3MF(parts,{ mmPerUnit: bedMmPerUnit() });
    if (await saveBytes(data.bytes,'palette.3mf')) return parts.length + ' color groups. Import together and assign filaments in your slicer.';
  });
  return { section, action, selected, variant };
}
