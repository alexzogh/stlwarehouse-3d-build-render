import * as THREE from 'three';

export function installInspector({ viewer, sceneManager, bedMmPerUnit }) {
  const $ = id => document.getElementById(id);
  const panel = document.createElement('aside');
  panel.id = 'properties';
  panel.hidden = true;
  panel.className = 'studio-tools';
  panel.innerHTML = `<strong>Selection</strong><output id="part-name"></output>
    <label>Width X (mm)<input id="size-x" type="number" step="any" min="0.001"></label>
    <label>Height Y (mm)<input id="size-y" type="number" step="any" min="0.001"></label>
    <label>Depth Z (mm)<input id="size-z" type="number" step="any" min="0.001"></label>
    <button class="btn" id="resize-part">Scale proportionally</button>
    <output id="part-stats"></output><button id="close-inspector" class="btn">Close properties</button>`;
  $('viewport-wrap').after(panel);
  const toggle = document.createElement('button');
  toggle.className = 'btn';
  toggle.id = 'inspect-part';
  toggle.textContent = 'Properties';
  $('dimensions').after(toggle);
  const fields = ['x','y','z'].map(axis => $('size-' + axis));
  let factor = 1;
  let size;
  function refresh() {
    const obj = viewer.selected;
    toggle.disabled = !obj;
    if (!obj) panel.hidden = true;
    if (panel.hidden) return;
    factor = 1;
    $('part-name').textContent = obj.userData.sceneName || obj.name || 'Selected mesh';
    size = new THREE.Box3().setFromObject(obj,true).getSize(new THREE.Vector3()).multiplyScalar(bedMmPerUnit()).toArray();
    let triangles = 0;
    obj.traverse(m => {
      if (m.isMesh && !m.userData.isEdgeOverlay) triangles += (m.geometry.index || m.geometry.attributes.position).count / 3;
    });
    $('part-stats').textContent = triangles.toLocaleString() + ' triangles';
    fields.forEach((field, i) => {
      field.value = size[i].toFixed(3);
      field.disabled = !size[i] || !!obj.userData.locked;
    });
    $('resize-part').disabled = !!obj.userData.locked;
  }
  fields.forEach((field, i) => {
    field.oninput = () => {
      factor = field.valueAsNumber / size[i];
      fields.forEach((other, j) => {
        if (j !== i) other.value = (size[j] * factor).toFixed(3);
      });
    };
  });
  $('resize-part').onclick = () => {
    const obj = viewer.selected;
    if (!obj || obj.userData.locked || !Number.isFinite(factor) || factor <= 0) return;
    const ratio = factor;
    sceneManager.mutate(() => obj.scale.multiplyScalar(ratio), 'Resize in mm');
    viewer.fitCamera();
  };
  toggle.onclick = () => { panel.hidden = !panel.hidden; refresh(); };
  $('close-inspector').onclick = () => { panel.hidden = true; };
  document.addEventListener('studio-selection', refresh);
  refresh();

  // Drag a field label to scrub its value. A normal click still focuses it.
  document.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.target.matches('label.field > span')) return;
    const label = event.target;
    const input = label.parentElement.querySelector('input[type="number"]:enabled');
    if (!input || !Number.isFinite(input.valueAsNumber)) return;
    const initial = input.valueAsNumber;
    const step = Number(input.step) || 1;
    const start = event.clientX;
    label.setPointerCapture(event.pointerId);
    function move(e) {
      const delta = Math.round((e.clientX - start) / 4);
      const value = initial + delta * step;
      input.value = Number(Math.max(Number(input.min || -Infinity),Math.min(Number(input.max || Infinity),value)).toFixed(6));
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    label.addEventListener('pointermove',move);
    label.addEventListener('lostpointercapture', () => {
      label.removeEventListener('pointermove',move);
      if (input.valueAsNumber !== initial) input.dispatchEvent(new Event('change',{bubbles:true}));
    }, { once:true });
  });
}
