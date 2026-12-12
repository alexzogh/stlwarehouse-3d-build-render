import * as THREE from 'three';
import { zip, strToU8 } from 'fflate';
import { invoke } from '@tauri-apps/api/core';
import { build3MF } from './threemf-export.js';
import { objectToBinarySTL } from './texture/exporter.js';
import { uint8ArrayToBase64 } from './tauri.js';
import { computeExplodeOffsets } from './build/explode.js';
import { render360Video } from './export.js';
import { Viewer } from './viewer.js';

const $ = id => document.getElementById(id);
const templates = {
  'White seamless': ['STUDIO','#ffffff'],
  'Dark studio': ['FANCY','#12151e'],
  'Workshop': ['WORKSHOP','#6e5945'],
  'Marketplace': ['DAYLIGHT','#edeff1'],
  'Blueprint': ['STUDIO','#173a62'],
};

function copyModel(object) {
  const group = new THREE.Group();
  object.updateWorldMatrix(true,true);
  object.traverseVisible(mesh => {
    if (!mesh.isMesh || mesh.userData.isEdgeOverlay) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const copies = materials.map(m => {
      const mat = m.clone();
      mat.envMap = null;
      mat.clippingPlanes = null;
      return mat;
    });
    const copy = new THREE.Mesh(mesh.geometry.clone().applyMatrix4(mesh.matrixWorld),
      Array.isArray(mesh.material) ? copies : copies[0]);
    group.add(copy);
  });
  return group;
}

async function withStudio(viewer, objects, fn) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-4000px;width:1200px;height:1200px';
  document.body.append(host);
  let stage;
  try {
    stage = new Viewer(host);
    stage.init();
    stage.renderer.setPixelRatio(1);
    stage.renderer.setAnimationLoop(null);
    stage.scene.background = viewer.scene.background?.isColor ? viewer.scene.background.clone() : new THREE.Color('#e7e8eb');
    stage.scene.add(new THREE.HemisphereLight(0xffffff, 0xb6bdcf, 1.5));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3,5,4);
    stage.scene.add(key);
    for (const obj of objects) stage.addObject(copyModel(obj), obj.name, { select:false, normalize:false });
    stage.fitCamera();
    stage.setViewPreset('iso');
    return await fn(stage);
  } finally {
    stage?.dispose();
    host.remove();
  }
}

async function pathTrace(stage, samples, signal) {
  const { WebGLPathTracer } = await import('three-gpu-pathtracer');
  const tracer = new WebGLPathTracer(stage.renderer);
  try {
    tracer.renderDelay = 0;
    tracer.minSamples = 1;
    tracer.fadeDuration = 0;
    tracer.tiles.set(3,3);
    stage.scene.environment = null;
    stage.renderer.setSize(1200,1200,false);
    tracer.setScene(stage.scene,stage.camera);
    while (tracer.samples < samples) {
      if (signal.aborted) throw Error('Render cancelled');
      await new Promise(requestAnimationFrame);
      tracer.renderSample();
      $('studio-message').textContent = 'Tracing ' + Math.floor(tracer.samples) + ' / ' + samples;
    }
    const png = await new Promise(resolve => stage.renderer.domElement.toBlob(resolve));
    if (!png) throw Error('PNG capture failed');
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    // 0.0.23 dispose dereferences a removed render quad. The tracing
    // renderer owns a dedicated WebGL context, including all its targets.
    stage.renderer.forceContextLoss();
  }
}

async function photo(stage, view) {
  stage.setViewPreset(view);
  const blob = await stage.captureFrameSized(1600,1600);
  return new Uint8Array(await blob.arrayBuffer());
}

function compress(files) {
  return new Promise((resolve,reject) => zip(files, { level: 4 }, (error,bytes) => error ? reject(error) : resolve(bytes)));
}

async function packageScene(stage, objects, mm, video, signal) {
  const files = { 'print/assembly.3mf': build3MF(objects,{mmPerUnit:mm}).bytes };
  const parts = stage.getObjects();
  const metadata = parts.map((part,i) => {
    const size = new THREE.Box3().setFromObject(part).getSize(new THREE.Vector3()).multiplyScalar(mm);
    part.scale.setScalar(mm);
    files['print/part-' + (i+1) + '.stl'] = new Uint8Array(objectToBinarySTL(part));
    part.scale.setScalar(1);
    return { part:i+1, name:part.name, dimensionsMm:size.toArray().map(v => +v.toFixed(3)) };
  });
  const material = $('profile-material').value;
  files['metadata.json'] = strToU8(JSON.stringify({material,parts:metadata},null,2));
  files['LICENSE.txt'] = strToU8($('license-text').value);
  files['Assembly.txt'] = strToU8(['Material: ' + material, $('assembly-notes').value,
    ...metadata.map(p => p.part + '. ' + p.name + ' — ' + p.dimensionsMm.join(' × ') + ' mm')].join('\n'));
  for (const view of ['front','right','back','iso']) {
    if (signal.aborted) throw Error('Publishing cancelled');
    $('studio-message').textContent = 'Photographing ' + view;
    files['images/' + view + '.png'] = await photo(stage,view);
  }
  if (video) files['images/turntable.mp4'] = await render360Video(stage,{
    duration:4, fps:24, width:960, height:960,
    onProgress(p) {
      if (signal.aborted) throw Error('Publishing cancelled');
      $('studio-message').textContent = 'Turntable ' + Math.round(p*100) + '%';
    },
  });
  for (const [part, offset] of computeExplodeOffsets(parts,0.55)) part.position.add(offset);
  stage.modelBBox.setFromObject(stage.model);
  files['images/assembly.png'] = await photo(stage,'iso');
  if (signal.aborted) throw Error('Publishing cancelled');
  return compress(files);
}

export function installPublishing({ viewer, saveBytes, bedMmPerUnit, refreshAll, inTauri }, { section, action }) {
  function visible() {
    const objects = viewer.getObjects().filter(o => o.visible);
    if (!objects.length) throw Error('Open a visible model first');
    return objects;
  }
  const render = section(['render'],'Product photography',true);
  render.insertAdjacentHTML('beforeend', `<select id="photo-look" aria-label="Photo lighting">${Object.keys(templates).map(t => '<option>' + t + '</option>').join('')}</select>`);
  action(render,'Apply lighting and backdrop',async () => {
    const [light,bg] = templates[$('photo-look').value];
    $('lighting-preset').value = light;
    $('background-type').value = 'FLAT';
    $('bg-flat-color').value = bg;
    await refreshAll();
    if (viewer.model) viewer.setViewPreset('iso');
  });
  render.insertAdjacentHTML('beforeend','<label>Samples<input id="samples" type="number" min="1" max="512" value="32"></label>');
  let task;
  async function generate(publish) {
    if (task) throw Error('Another output is running');
    if (publish && !$('license-text').value.trim()) throw Error('Enter license terms for this package');
    if (!$('samples').checkValidity() || !$('samples').value) throw Error('Choose 1–512 samples');
    const objects = visible();
    task = new AbortController();
    try {
      const bytes = await withStudio(viewer, objects, stage => publish
        ? packageScene(stage,objects,bedMmPerUnit(),$('include-video').checked,task.signal)
        : pathTrace(stage,Number($('samples').value),task.signal));
      if (task.signal.aborted) return 'Cancelled';
      const saved = await saveBytes(bytes,publish ? 'studio-v1.zip' : 'studio.png');
      return saved ? 'Saved ' + saved : 'Cancelled';
    } finally { task = null; }
  }
  action(render,'Path trace ISO view to PNG',() => generate(false));
  const publish = section(['render'],'Publish visible parts');
  publish.insertAdjacentHTML('beforeend',`<textarea id="assembly-notes" placeholder="Printing and assembly instructions"></textarea>
    <textarea id="license-text" placeholder="License terms"></textarea>
    <label>Include video<input type="checkbox" id="include-video"></label>`);
  action(publish,'Create listing ZIP',() => generate(true));
  for (const panel of [render,publish]) action(panel,'Cancel output',() => task?.abort());
  const handoff = section(['print'],'Slicer handoff');
  handoff.insertAdjacentHTML('beforeend','<select id="slicer" aria-label="Slicer"><option>OrcaSlicer</option><option>Bambu Studio</option><option>PrusaSlicer</option><option>Cura</option></select>');
  $('slicer').value = localStorage.getItem('studio.slicer') || 'OrcaSlicer';
  $('slicer').onchange = () => localStorage.setItem('studio.slicer',$('slicer').value);
  action(handoff,inTauri ? 'Open visible parts in slicer' : 'Download for slicer',async () => {
    const bytes = build3MF(visible(),{mmPerUnit:bedMmPerUnit()}).bytes;
    if (!inTauri) return saveBytes(bytes,'handoff.3mf');
    return invoke('open_in_slicer',{slicer:$('slicer').value,dataBase64:uint8ArrayToBase64(bytes)});
  });
}
