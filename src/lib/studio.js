import { installEngineering } from './engineering.js';
import { installRegions } from './regions.js';
import { installCompatibility } from './compatibility.js';
import { installRevisions } from './revisions.js';
import { installSlices } from './slices.js';
import { installPlates } from './plates.js';
import * as THREE from 'three';
import { installLibrary } from './library.js';
import './studio.css';
import { installInspector } from './inspector.js';
import { installPublishing } from './publish.js';
import { installWorkflows } from './workflows.js';

export function installStudio(context) {
  const { viewer, activateSection, bedMmPerUnit } = context;
  const $ = id => document.getElementById(id);
  const message = $('studio-message');
  async function run(action) {
    message.textContent = '';
    try {
      const result = await action();
      if (typeof result === 'string') message.textContent = result;
    } catch (error) {
      message.textContent = error.message ?? String(error);
    } finally {
      if (message.textContent) message.scrollIntoView({ block: 'nearest' });
    }
  }
  function reveal(id) {
    const target = $(id);
    const group = target.closest('[data-group]')?.dataset.group;
    activateSection(group === 'print' ? 'print' : target.closest('#section-texture') ? 'texture' : 'build');
    if (group) document.querySelector('[data-subtab="' + group + '"]').click();
    const panel = target.closest('details');
    if (panel) panel.open = true;
    target.scrollIntoView({ block: 'center' });
    target.focus({ preventScroll: true });
  }
  const journeys = [
    ['Open a model', 'STL, OBJ, 3MF or GLB', 'folder-open', () => $('btn-open-file').click()],
    ['Fix a model', 'Inspect and repair geometry', 'wrench', () => reveal('btn-auto-repair')],
    ['Prepare for printing', 'Check fit, supports and cuts', 'scissors', () => activateSection('print')],
    ['Add surface detail', 'Paint, texture and emboss', 'layers', () => activateSection('texture')],
    ['Create product images', 'Light and photograph a model', 'sun', () => activateSection('render')],
    ['Create something new', 'Shapes and generators', 'box', () => reveal('btn-add-primitive')],
  ];
  for (const [name, hint, icon, action] of journeys) {
    const button = document.createElement('button');
    button.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-' + icon + '"/></svg><strong>' + name + '</strong><small>' + hint + '</small>';
    button.onclick = action;
    $('journeys').append(button);
  }
  function describe() {
    const object = viewer.selected || viewer.model;
    const empty = !viewer.getObjects().length;
    $('welcome').hidden = !empty;
    const size = empty ? [] : new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3()).toArray();
    $('dimensions').textContent = empty ? '' : (viewer.selected ? 'Selection ' : 'Scene ') +
      size.map(v => (v * bedMmPerUnit()).toFixed(2)).join(' × ') + ' mm';
    $('dimensions').title = $('gpu-info').textContent;
  }
  document.addEventListener('studio-selection', describe);
  $('bed-mm-per-unit').addEventListener('input', describe);
  $('toggle-tools').onclick = () => document.body.classList.toggle('tools-closed');
  const grip = $('resize-tools');
  const resize = width => document.documentElement.style.setProperty('--sidebar-w', Math.min(innerWidth * .6, Math.max(270, width)) + 'px');
  grip.onpointerdown = e => grip.setPointerCapture(e.pointerId);
  grip.onpointermove = e => { if (grip.hasPointerCapture(e.pointerId)) resize(e.clientX); };
  grip.onkeydown = e => {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) resize($('sidebar').offsetWidth + (e.key === 'ArrowLeft' ? -12 : 12));
  };
  new ResizeObserver(() => viewer._onResize()).observe($('canvas-container'));
  const tools = installWorkflows(context, run, reveal);
  installPublishing(context, tools);
  installPlates(context, tools);
  installSlices(context, tools);
  installRevisions(context, tools);
  installCompatibility(context, tools);
  installRegions(context, tools);
  installEngineering(context, tools);
  installInspector(context);
  installLibrary(context, run);
  describe();
}
