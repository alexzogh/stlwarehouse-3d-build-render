import { desktopEngine } from './lib/engine.js';
import { editMeshes, prepareMesh, reindex } from './lib/native-mesh.js';
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { Viewer } from './lib/viewer.js';
import { HoverPreview } from './lib/hover-preview.js';
import { MaterialManager, MaterialModes, PBRPresets, listMaterialPresets } from './lib/materials.js';
import { LightingManager, LIGHTING_PRESETS } from './lib/lighting.js';
import { BackgroundManager, BackgroundTypes } from './lib/background.js';
import { takeScreenshot, create360Video, render360Video } from './lib/export.js';
import { digest } from './lib/revisions.js';
import { partition, runBatch, prepareBatch, batchHistory } from './lib/batch.js';
import { SceneManager, captureScene, restoreScene } from './lib/scene.js';
import { PrimitiveTypes, makePrimitive } from './lib/build/primitives.js';
import { booleanObjects, CSG } from './lib/build/boolean.js';
import { booleanObjectsAsync, hollowSelectedAsync } from './lib/build/csg-async.js';
import { cancelCsg } from './lib/build/csg-client.js';
import { splitObject, SplitSides } from './lib/build/split.js';
import { CutTypes, performCut } from './lib/build/cutters.js';
import { applyConnectors } from './lib/build/connectors.js';
import { analyzeRecommendedCut } from './lib/build/recommended-cut.js';
import { planBedFitCuts, performPlanarCut, performSequentialCut } from './lib/build/intelligent-cut.js';
import { PAINT_MODES, paintFace, clearPaint, hasPaint } from './lib/build/paint.js';
import { lithophaneFromImage, lithophaneOnSurfaceMesh } from './lib/build/lithophane.js';
import { LithoPlacementTool } from './lib/build/litho-placement.js';
import { extrudeFace, heightmapToSolid } from './lib/build/extrude.js';
import { makeTextMesh, textToImageData } from './lib/build/text.js';
import { embossMesh } from './lib/build/emboss.js';
import { MeasureTool } from './lib/build/measure.js';
import { smoothSelected, repairSelected, inspectSelected } from './lib/build/modify.js';
import { hollowSelected } from './lib/build/hollow.js';
import { nestObjects, SORT_VARIANTS } from './lib/build/nesting.js';
import { generateSupports } from './lib/build/supports.js';
import { inflateSelected } from './lib/build/inflate.js';
import { densifySelected } from './lib/build/densify.js';
import {
  createParametricBox, makeBoxGeometry, makeLidGeometry,
  createParametricCap, makeCapGeometry,
} from './lib/build/parametric-box.js';
import {
  BED_PRESETS, bedSizeInUnits, footprintOf, bedFit, dropToBed,
  bedUtilization, buildBedGroup, disposeBedGroup,
} from './lib/build/printbed.js';
import { analyzeObject, inspectObject, renderReport, renderSummary } from './lib/build/printability.js';
import {
  METRIC_COARSE, FIT_CLASSES, threadFitInfo, boltThreadGeometry, nutThreadGeometry,
} from './lib/build/threads.js';
import {
  simplifyGeometry, compactGeometry, reorderGeometry, optimizeGeometry,
} from './lib/build/meshkernel.js';
import { exportReview } from './lib/compatibility.js';
import { export3MF, build3MF } from './lib/threemf-export.js';
import { installDocumentController } from './lib/document-controller.js';
import { serializeProject, loadProjectIntoViewer } from './lib/project.js';
// Feature batch 2: pure-logic modules (wired further down). Aliases resolve
// the two name collisions with extrude.js (heightmapToSolid) and threads.js
// (FIT_CLASSES).
import { alignObjects, distributeObjects, centerObjects } from './lib/build/align.js';
import { mirrorObject, makeMirroredCopy } from './lib/build/mirror.js';
import { linearArray, radialArray, stackArray } from './lib/build/array.js';
import { computeExplodeOffsets, applyExplode, restoreExplode } from './lib/build/explode.js';
import {
  generateHeightmap, heightmapToSolid as heightmapToSolidGen, HEIGHTMAP_TYPES,
} from './lib/build/heightmap.js';
import {
  FIT_CLASSES as FIT_CLASSES_GEN, computeFit, fitStack,
} from './lib/build/fits.js';
import { objectToOBJ, objectToPLY, exportedTriangleCount } from './lib/build/exporters.js';
import { buildRaft, buildBrim, disposeRaftOrBrim } from './lib/build/raft.js';
import { voxelRemesh } from './lib/build/voxel-remesh.js';
import { autoRepairGeometry } from './lib/build/repair-pipeline.js';
import { suggestOrientation, planOrientation } from './lib/build/auto-orient.js';
import { buildOverhangColoredGeometry, makeOverhangMaterial } from './lib/build/overhang-overlay.js';
import { cappedSectionMesh } from './lib/build/section-cap.js';
import { bakeWorldGeometry } from './lib/build/boolean-bake.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { eachMesh, averageEdgeLength, triangleCount, repairMesh } from './lib/build/meshops.js';
import { PatternList, renderPattern } from './lib/texture/patterns.js';
import { ProjectionModes } from './lib/texture/mapping.js';
import { canvasToHeightmap, imageDataToHeightmap } from './lib/texture/heightmap.js';
import { applyDisplacement } from './lib/texture/displacement.js';
import { subdivideGeometry } from './lib/texture/subdivision.js';
import { decimateGeometry } from './lib/texture/decimation.js';
import { exportSTL, objectToBinarySTL } from './lib/texture/exporter.js';
import {
  showProgress, setProgress, hideProgress, initProgressOverlay,
} from './lib/progress.js';
import './lib/help.js';
import {
  getCliArgs, takeOpenProjects, confirmProjectReplace, logFromFrontend, saveDiag, openUrl,
  listPresets, loadPreset, savePreset, deletePreset,
  listModelsInFolder, readModelFile, readModelBytes,
  pickFolder, pickModelFile, pickImageFile, saveOutputFile,
} from './lib/tauri.js';

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Core objects
// ---------------------------------------------------------------------------
const viewer = new Viewer($('canvas-container'));
$('import-units').onchange = () => { viewer.importScale = Number($('import-units').value); };
const materials = new MaterialManager();
const lighting = new LightingManager(viewer.renderer, viewer.scene);
const background = new BackgroundManager(viewer.scene);
const sceneManager = new SceneManager(viewer);

// Transform gizmo (three r169 API: constructor takes the camera; the helper
// object must be added to the scene separately).
const transformControls = new TransformControls(viewer.camera, viewer.renderer.domElement);
transformControls.setSize(0.8);
viewer.scene.add(transformControls.getHelper());
let gizmoMode = 'translate';
let beforeTransform;
transformControls.addEventListener('dragging-changed', (e) => {
  if (e.value) beforeTransform = captureScene(viewer);
  else if (beforeTransform) {
    sceneManager.history.push(beforeTransform, 'Transform');
    beforeTransform = null;
    sceneManager.finishBatch();
  }
  viewer.controls.enabled = !e.value;
});
transformControls.addEventListener('objectChange', () => {
  syncTransformInputs();
});

const measureTool = new MeasureTool(viewer);
const lithoPlacement = new LithoPlacementTool(viewer);
// Hover preview: shows the face / brush extent under the cursor before a click
// (feature: intelligent paint). Lives in the scene, so it is never picked or
// exported. Driven by the pointer handlers below.
const hoverPreview = new HoverPreview(viewer);

let currentModelName = null;
let batchFolder = null;
let batchAbort = null;

// User-loaded environment / background image (path + cached data-url).
let customEnvPath = null;
let customEnvDataUrl = null;
let bgImagePath = null;
let bgImageDataUrl = null;

// Texture section state.
let textureSource = null; // { canvas, heightmap } | null
let textureBaseState = null; // snapshot before the first preview (for cancel)

const MIME_BY_EXT = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', hdr: 'image/vnd.radiance',
};

// Read a file from disk and return it as a data-url (for texture loaders).
async function fileToDataUrl(path) {
  const b64 = await readModelFile(path);
  const ext = String(path).split('.').pop().toLowerCase();
  const mime = MIME_BY_EXT[ext] || 'application/octet-stream';
  return `data:${mime};base64,${b64}`;
}

function baseName(path) {
  return String(path).split(/[\\/]/).pop();
}

viewer.init();

// Material provider wrapper (feature: per-object material). Objects carrying
// userData.matColor (set from the scene tree's color swatch) get a plain
// standard material in that color, cached per color; everything else falls
// through to the global material manager. The viewer re-applies clipping
// planes after the provider runs, so overrides stay clipped correctly.
const baseMaterialProvider = materials.getProvider();
const perObjectMatCache = new Map(); // color hex -> MeshStandardMaterial
let paintedMaterial = null; // shared vertexColors material (feature: intelligent paint)
function findTopLevelAncestor(mesh) {
  let top = mesh;
  while (top.parent && top.parent !== viewer.model) top = top.parent;
  return top;
}
viewer.setMaterialProvider((mesh, bounds, meshIndex, meshCount) => {
  // Painted meshes carry a per-face `color` attribute. The PBR gradient provider
  // overrides diffuseColor via onBeforeCompile and would hide vertex colors, so
  // painted meshes get a plain vertexColors material (white base, multiplied by
  // the vertex colors). Checked first so painting wins over the matColor swatch.
  if (mesh.geometry && mesh.geometry.attributes.color) {
    if (!paintedMaterial) {
      paintedMaterial = new THREE.MeshStandardMaterial({
        vertexColors: true, color: 0xffffff, roughness: 0.55, metalness: 0.05,
      });
    }
    return paintedMaterial;
  }
  const top = findTopLevelAncestor(mesh);
  const color = top.userData && top.userData.matColor;
  if (color) {
    let m = perObjectMatCache.get(color);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color: new THREE.Color(color), roughness: 0.55, metalness: 0.05,
      });
      perObjectMatCache.set(color, m);
    }
    return m;
  }
  return baseMaterialProvider(mesh, bounds, meshIndex, meshCount);
});

// ---------------------------------------------------------------------------
// Small UI helpers
// ---------------------------------------------------------------------------
function setStatus(el, msg, isError = false) {
  el.textContent = msg;
  el.classList.toggle('error', isError);
}

function show(el, visible) {
  el.classList.toggle('hidden', !visible);
}

// Report the actual WebGL renderer (hardware GPU vs software fallback) into the
// status bar and the Rust log. A software renderer (SwiftShader/llvmpipe) is
// the single biggest cause of "the whole app is slow" on large models, because
// every triangle is then rasterized on the CPU. Surfacing it makes the cause
// obvious instead of guesswork.
function reportRendererInfo() {
  const info = viewer.getRendererInfo();
  const el = $('gpu-info');
  if (el) {
    el.textContent = info.software
      ? `WebGL: SOFTWARE (${info.renderer})`
      : `WebGL: GPU (${info.renderer})`;
    el.title = `Vendor: ${info.vendor}\nRenderer: ${info.renderer}\nWebGL2: ${info.webgl2}`;
    el.classList.toggle('gpu-software', info.software);
  }
  const line = `WebGL renderer: ${info.renderer} | vendor=${info.vendor} | software=${info.software} | webgl2=${info.webgl2}`;
  logFromFrontend(line);
  // Also persist to the diag file (release builds have no console).
  saveDiag(line);
  return info;
}

// Convert a world-space mesh (boolean/split/extrude results) into root-local
// space so it lands correctly as a child of the scene root.
function toRootLocal(mesh) {
  const inv = new THREE.Matrix4().copy(viewer.model.matrixWorld).invert();
  mesh.geometry.applyMatrix4(inv);
  mesh.position.set(0, 0, 0);
  mesh.quaternion.identity();
  mesh.scale.set(1, 1, 1);
  return mesh;
}

// ---------------------------------------------------------------------------
// Section tabs
// ---------------------------------------------------------------------------
function activateSection(name) {
  for (const btn of document.querySelectorAll('#section-tabs .tab')) {
    const on = btn.dataset.section === name;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', String(on));
  }
  document.body.dataset.workspace = name;
  show($('section-library'), name === 'library');
  show($('section-build'), name === 'build' || name === 'print');
  if (name === 'print') document.querySelector('[data-subtab="print"]').click();
  if (name === 'build' && document.querySelector('[data-subtab="print"].active')) {
    document.querySelector('[data-subtab="shape"]').click();
  }
  document.body.classList.remove('tools-closed');
  $('sidebar').scrollTop = 0;
  document.dispatchEvent(new CustomEvent('workspace', { detail: name }));
  show($('section-render'), name === 'render');
  show($('section-texture'), name === 'texture');
}

for (const btn of document.querySelectorAll('#section-tabs .tab')) {
  btn.addEventListener('click', () => activateSection(btn.dataset.section));
}

// ---------------------------------------------------------------------------
// Preset state (capture / apply) — format compatible with the original app
// ---------------------------------------------------------------------------
function capturePresetState(name) {
  return {
    name,
    version: 1,
    material: {
      mode: $('material-mode').value,
      pbrPreset: $('pbr-preset').value,
      customLowColor: $('custom-low-color').value,
      customMediumColor: $('custom-medium-color').value,
      customHighColor: $('custom-high-color').value,
      customRoughness: parseFloat($('custom-roughness').value),
      customMetalness: parseFloat($('custom-metalness').value),
    },
    lighting: {
      presetName: $('lighting-preset').value,
      envmapIntensity: parseFloat($('envmap-intensity').value),
      lightingOrientation: parseFloat($('lighting-orientation').value),
      toneMapping: $('tone-mapping').value,
      exposure: parseFloat($('exposure').value),
      ao: $('ao-enabled').checked,
      aoRadius: parseFloat($('ao-radius').value),
      aoStrength: parseFloat($('ao-strength').value),
      groundShadow: $('ground-shadow').checked,
      customEnvPath,
    },
    background: {
      type: $('background-type').value,
      flatColor: $('bg-flat-color').value,
      borderColor: $('bg-border-color').value,
      centerColor: $('bg-center-color').value,
      fit: $('bg-fit').value,
      imagePath: bgImagePath,
    },
  };
}

async function applyPresetState(state) {
  if (!state) return;
  const m = state.material || {};
  const l = state.lighting || {};
  const b = state.background || {};

  // Material
  if (m.mode) $('material-mode').value = m.mode;
  if (m.pbrPreset) $('pbr-preset').value = m.pbrPreset;
  if (m.customLowColor) $('custom-low-color').value = m.customLowColor;
  if (m.customMediumColor) $('custom-medium-color').value = m.customMediumColor;
  if (m.customHighColor) $('custom-high-color').value = m.customHighColor;
  if (m.customRoughness !== undefined) $('custom-roughness').value = m.customRoughness;
  if (m.customMetalness !== undefined) $('custom-metalness').value = m.customMetalness;

  // Lighting
  if (l.presetName) $('lighting-preset').value = l.presetName;
  if (l.envmapIntensity !== undefined) $('envmap-intensity').value = l.envmapIntensity;
  if (l.lightingOrientation !== undefined) $('lighting-orientation').value = l.lightingOrientation;
  if (l.toneMapping) $('tone-mapping').value = l.toneMapping;
  if (l.exposure !== undefined) $('exposure').value = l.exposure;
  if (l.ao !== undefined) $('ao-enabled').checked = !!l.ao;
  if (l.aoRadius !== undefined) $('ao-radius').value = l.aoRadius;
  if (l.aoStrength !== undefined) $('ao-strength').value = l.aoStrength;
  if (l.groundShadow !== undefined) $('ground-shadow').checked = !!l.groundShadow;
  if (l.customEnvPath !== undefined) {
    customEnvPath = l.customEnvPath;
    customEnvDataUrl = null; // reload from disk on refresh
  }

  // Background
  if (b.type) $('background-type').value = b.type;
  if (b.flatColor) $('bg-flat-color').value = b.flatColor;
  if (b.borderColor) $('bg-border-color').value = b.borderColor;
  if (b.centerColor) $('bg-center-color').value = b.centerColor;
  if (b.fit) $('bg-fit').value = b.fit;
  if (b.imagePath !== undefined) {
    bgImagePath = b.imagePath;
    bgImageDataUrl = null; // reload from disk on refresh
  }

  await refreshAll();
}

// Re-apply every manager from the current UI state.
async function refreshAll() {
  await applyAppearance(viewer, materials, lighting, background);
}

async function applyAppearance(viewer, materials, lighting, background) {
  // Material
  materials.setMode($('material-mode').value);
  materials.setPreset($('pbr-preset').value);
  materials.setCustom({
    low: $('custom-low-color').value,
    medium: $('custom-medium-color').value,
    high: $('custom-high-color').value,
    roughness: parseFloat($('custom-roughness').value),
    metalness: parseFloat($('custom-metalness').value),
  });

  // Render quality: tone mapping, exposure, AO, shadows.
  viewer.setToneMapping($('tone-mapping').value);
  viewer.setExposure(parseFloat($('exposure').value));
  viewer.setAO($('ao-enabled').checked);
  viewer.setAORadius(parseFloat($('ao-radius').value));
  viewer.setAOStrength(parseFloat($('ao-strength').value));
  viewer.setGroundShadow($('ground-shadow').checked);

  // Lighting (async: loads HDR)
  const intensity = parseFloat($('envmap-intensity').value);
  const orientationDeg = parseFloat($('lighting-orientation').value);
  lighting.setIntensity(intensity);
  lighting.setOrientation((orientationDeg * Math.PI) / 180);
  const envMap = await lighting.setPreset($('lighting-preset').value);
  // A user-loaded custom environment overrides the bundled preset.
  let finalEnv = envMap;
  if (customEnvPath) {
    if (!customEnvDataUrl) {
      try {
        customEnvDataUrl = await fileToDataUrl(customEnvPath);
      } catch (e) {
        setStatus($('lighting-status'), `Custom env missing: ${e.message}`, true);
      }
    }
    if (customEnvDataUrl) finalEnv = await lighting.setCustomEnv(customEnvDataUrl);
  }
  materials.setEnv(finalEnv, intensity);

  // Background
  const bgType = $('background-type').value;
  if (bgType === BackgroundTypes.IMAGE && !bgImageDataUrl && bgImagePath) {
    try {
      bgImageDataUrl = await fileToDataUrl(bgImagePath);
      $('bg-image-info').textContent = baseName(bgImagePath);
    } catch (e) {
      $('bg-image-info').textContent = `Image missing: ${e.message}`;
    }
  }
  background.setFit($('bg-fit').value);
  background.setType(bgType);
  background.setColors({
    flatColor: $('bg-flat-color').value,
    borderColor: $('bg-border-color').value,
    centerColor: $('bg-center-color').value,
  });
  if (bgType === BackgroundTypes.IMAGE && bgImageDataUrl) {
    await background.setImage(bgImageDataUrl);
  }

  viewer.applyMaterial();
}

// ---------------------------------------------------------------------------
// Model loading
// ---------------------------------------------------------------------------
// GLB/glTF files ship their own materials and textures, and 3MF files carry
// authored colors: show them as authored by default instead of overwriting
// with a PBR preset.
function applySourceMaterialDefault(filename) {
  if (!/\.(glb|gltf|3mf)$/i.test(filename || '')) return;
  materials.setMode(MaterialModes.ORIGINAL);
  $('material-mode').value = MaterialModes.ORIGINAL;
  show($('pbr-preset-field'), false);
}

async function loadModelFromPath(path) {
  setStatus($('model-info'), 'Loading…');
  try {
    const bytes = await readModelBytes(path);
    const name = path.split(/[\\/]/).pop();
    if (name.toLowerCase().endsWith('.swh')) {
      await restoreProject(bytes,'Open project');
      sceneManager.history.clear();
      $('model-info').textContent=name;
      return;
    }
    const sourceHash=await digest(bytes);
    const {object}=await viewer.loadModel(bytes.buffer, name);
    object.userData.sourceHash=sourceHash;
    sceneManager.history.clear();
    for (const id of ['bed-mm-per-unit','thread-scale','raft-mm-per-unit']) $(id).value = '1';
    refreshBed();
    markEdited();
    currentModelName = name;
    $('model-info').textContent = name;
    applySourceMaterialDefault(name);
    viewer.applyMaterial();
    refreshObjectList();
    addRecentFile(path); // feature: recent files
  } catch (e) {
    setStatus($('model-info'), `Failed: ${e.message}`, true);
    logFromFrontend(`load failed: ${e}`);
  }
}

async function loadModelFromFile(file) {
  try {
    const buf = await file.arrayBuffer();
    const sourceHash=await digest(buf);
    const {object}=await viewer.loadModel(buf, file.name);
    object.userData.sourceHash=sourceHash;
    sceneManager.history.clear();
    for (const id of ['bed-mm-per-unit','thread-scale','raft-mm-per-unit']) $(id).value = '1';
    refreshBed();
    markEdited();
    currentModelName = file.name;
    $('model-info').textContent = file.name;
    applySourceMaterialDefault(file.name);
    viewer.applyMaterial();
    refreshObjectList();
    // Tauri desktop drops expose a real path on the File object; the browser
    // does not, so this is a no-op there.
    if (file.path) addRecentFile(file.path);
  } catch (e) {
    setStatus($('model-info'), `Failed: ${e.message}`, true);
  }
}

// Parse a file and ADD it to the scene as a new object (Build mode).
async function addModelToScene(file) {
  try {
    const buf = await file.arrayBuffer();
    const sourceHash=await digest(buf);
    const { object } = await viewer.parseModelData(buf, file.name);
    object.userData.sourceHash=sourceHash;
    object.scale.multiplyScalar(1 / bedMmPerUnit());
    sceneManager.mutate(() => {
      viewer.addObject(object, file.name, { normalize: true, fit: true });
    });
    applySourceMaterialDefault(file.name);
    viewer.applyMaterial();
    setStatus($('model-info'), `Added: ${file.name}`);
    if (file.path) addRecentFile(file.path); // feature: recent files
  } catch (e) {
    setStatus($('model-info'), `Add failed: ${e.message}`, true);
  }
}

// ---------------------------------------------------------------------------
// Wire: model panel
// ---------------------------------------------------------------------------
$('btn-open-file').addEventListener('click', async () => {
  if (!inTauri) return chooseModel(loadModelFromFile);
  const path = await pickModelFile();
  if (path) await loadModelFromPath(path);
});

function chooseModel(load) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.stl,.obj,.glb,.3mf';
  input.onchange = () => { if (input.files[0]) load(input.files[0]); };
  input.click();
}

$('btn-add-file').addEventListener('click', async () => {
  if (!inTauri) return chooseModel(addModelToScene);
  const path = await pickModelFile();
  if (!path) return;
  try {
    const bytes = await readModelBytes(path);
    await addModelToScene({ name: baseName(path), arrayBuffer: async () => bytes.buffer });
    addRecentFile(path); // feature: recent files
  } catch (e) {
    setStatus($('model-info'), `Add failed: ${e.message}`, true);
  }
});

$('btn-open-folder').addEventListener('click', async () => {
  const folder = await pickFolder();
  if (!folder) return;
  batchFolder = folder;
  $('batch-folder-info').textContent = folder;
  const models = await listModelsInFolder(folder);
  if (models.length === 0) {
    setStatus($('batch-status'), 'No models found in folder', true);
    return;
  }
  activateSection('render');
  const panel = $('btn-batch-run').closest('details');
  panel.open = true;
  panel.scrollIntoView();
  setStatus($('batch-status'), models.length + ' models ready');
});

$('auto-rotate').addEventListener('change', (e) => {
  viewer.setAutoRotate(e.target.checked, 1.0, 'y');
});

// Drag & drop
const dropOverlay = $('drop-overlay');
const viewport = $('viewport');
viewport.addEventListener('dragover', (e) => {
  e.preventDefault();
  show(dropOverlay, true);
});
viewport.addEventListener('dragleave', (e) => {
  e.preventDefault();
  show(dropOverlay, false);
});
viewport.addEventListener('drop', (e) => {
  e.preventDefault();
  show(dropOverlay, false);
  const file = e.dataTransfer?.files?.[0];
  if (file) loadModelFromFile(file);
});

// ---------------------------------------------------------------------------
// Wire: click-to-select + face extrude picking
// ---------------------------------------------------------------------------
let pointerDownPos = null;
viewer.renderer.domElement.addEventListener('pointerdown', (e) => {
  pointerDownPos = { x: e.clientX, y: e.clientY };
});
viewer.renderer.domElement.addEventListener('pointerup', (e) => {
  if (!pointerDownPos) return;
  const dx = e.clientX - pointerDownPos.x;
  const dy = e.clientY - pointerDownPos.y;
  pointerDownPos = null;
  if (Math.hypot(dx, dy) > 5) return; // was a drag
  if (transformControls.dragging) return;
  if (transformControls.axis) return; // clicked the gizmo

  const rect = viewer.renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, viewer.camera);

  if ($('region-brush')?.value && viewer.selected && !$('region-brush').closest('details').hidden && $('region-brush').closest('details').open) {
    const hit=raycaster.intersectObject(viewer.selected,true).find(h=>h.face && h.object.isMesh);
    if(hit)$('region-brush').dispatchEvent(new CustomEvent('paint-face',{detail:hit.faceIndex}));
    return;
  }

  // Face-extrude mode: pick a triangle on the selected object.
  if ($('extrude-face-mode').checked && viewer.selected) {
    const hits = raycaster.intersectObject(viewer.selected, true);
    const hit = hits.find((h) => h.face && h.object.isMesh);
    if (!hit) return;
    const distance = parseFloat($('extrude-distance').value) || 0.3;
    try {
      const prism = extrudeFace(hit.object, hit.faceIndex, distance);
      if (!prism) throw new Error('Could not extrude that face');
      sceneManager.mutate(() => {
        toRootLocal(prism);
        viewer.addObject(prism, 'Extrusion', { normalize: false });
      });
      setStatus($('modify-status'), `Extruded face by ${distance}`);
    } catch (err) {
      setStatus($('modify-status'), `Extrude failed: ${err.message}`, true);
    }
    return;
  }

  // Paint mode (feature: intelligent paint): viewport clicks paint the
  // intelligently determined region under the cursor instead of selecting.
  if ($('paint-enabled').checked) {
    const hits = raycaster.intersectObjects(viewer.getObjects().filter(obj => obj.visible), true);
    const hit = hits.find((h) => h.face && h.object.isMesh);
    if (!hit) return;
    // Skip locked / hidden objects (same rule as selection picking).
    let top = hit.object;
    while (top.parent && top.parent !== viewer.model) top = top.parent;
    if (top.userData && top.userData.locked) return;
    if (!top.visible) return;
    try {
      const mode = $('paint-mode').value;
      const colorHex = $('paint-color').value;
      const options = {
        // angleThreshold is in degrees (paint.js converts); UI default 30.
        angleThreshold: parseFloat($('paint-angle').value) || 30,
        snap: $('paint-snap').checked,
        radiusPct: parseFloat($('paint-radius').value) || 8,
        hitPoint: hit.point, // world space; brush/eraser convert to local
      };
      sceneManager.mutate(() => {
        paintFace(hit.object, hit.faceIndex, mode, colorHex, options);
      });
      // Re-run the material provider so the painted mesh picks up the
      // vertexColors material (the PBR gradient would hide vertex colors).
      viewer.applyMaterial();
      setStatus($('paint-status'), `Painted a ${mode} region`);
    } catch (err) {
      setStatus($('paint-status'), `Paint failed: ${err.message}`, true);
    }
    return;
  }

  // Normal selection picking.
  if (measureTool.mode) return; // measure tool handles its own clicks
  const hits = raycaster.intersectObjects(viewer.getObjects().filter(obj => obj.visible), true);
  if (!hits.length) {
    // Ctrl+click on empty space keeps the selection (standard multi-select).
    if (!(e.ctrlKey || e.metaKey)) viewer.setSelected(null);
    return;
  }
  // Walk up to the top-level scene object, skipping hidden and locked objects
  // (feature: scene tree). A locked object cannot be picked in the viewport;
  // it stays selectable from the scene tree row so it can be unlocked.
  for (const hit of hits) {
    let obj = hit.object;
    while (obj.parent && obj.parent !== viewer.model) obj = obj.parent;
    if (obj.userData && obj.userData.locked) continue;
    if (!obj.visible) continue;
    // Ctrl+click adds/removes from the selection (feature: multi-select).
    if (e.ctrlKey || e.metaKey) viewer.toggleSelect(obj);
    else viewer.setSelected(obj);
    return;
  }
  if (!(e.ctrlKey || e.metaKey)) viewer.setSelected(null);
});

// ---------------------------------------------------------------------------
// Wire: hover preview (feature: intelligent paint) — show the face and brush
// extent under the cursor before a click, so the user can see exactly where
// paint will land. The raycast is coalesced to one per animation frame; the
// preview is hidden while dragging/orbiting and when paint mode is off.
// ---------------------------------------------------------------------------
let hoverPending = null;
let hoverRaf = 0;
let hoverPointerDown = false;
viewer.renderer.domElement.addEventListener('pointerdown', () => {
  hoverPointerDown = true;
  hoverPreview.clear();
});
window.addEventListener('pointerup', () => {
  hoverPointerDown = false;
});
viewer.renderer.domElement.addEventListener('pointermove', (e) => {
  if (!$('paint-enabled').checked || hoverPointerDown) {
    hoverPending = null;
    hoverPreview.clear();
    return;
  }
  hoverPending = { x: e.clientX, y: e.clientY };
  if (!hoverRaf) {
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      if (!hoverPending || hoverPointerDown) return;
      const { x, y } = hoverPending;
      hoverPending = null;
      hoverPreview.update(x, y, {
        enabled: $('paint-enabled').checked,
        colorHex: $('paint-color').value,
        mode: $('paint-mode').value,
        radiusPct: parseFloat($('paint-radius').value) || 8,
      });
    });
  }
});
viewer.renderer.domElement.addEventListener('pointerleave', () => {
  hoverPending = null;
  hoverPreview.clear();
});
// Hide the preview immediately when paint mode is toggled off.
$('paint-enabled').addEventListener('change', () => {
  if (!$('paint-enabled').checked) hoverPreview.clear();
});

// ---------------------------------------------------------------------------
// Wire: Build — object list
// ---------------------------------------------------------------------------
// Scene tree (feature: scene tree). Each row: name + per-object color swatch,
// visibility (eye) and lock toggles. Clicking the row selects; the action
// buttons stop propagation so they never change the selection.
function refreshObjectList() {
  document.dispatchEvent(new Event('studio-selection'));
  const list = $('object-list');
  list.innerHTML = '';
  // Search filter (feature: object search): case-insensitive substring match.
  const query = ($('object-search').value || '').trim().toLowerCase();
  const items = sceneManager.list().filter((item) => !query || item.name.toLowerCase().includes(query));
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = query ? 'No objects match the search' : 'No objects in scene';
    list.appendChild(empty);
  }
  for (const item of items) {
    const obj = item.object;
    const el = document.createElement('div');
    el.className = 'object-item'
      + (obj === viewer.selected ? ' selected' : '')
      + (obj !== viewer.selected && viewer.selectedSet.has(obj) ? ' multi-selected' : '')
      + (obj.userData.locked ? ' locked' : '');
    const dot = document.createElement('span');
    dot.className = 'dot';
    const label = document.createElement('span');
    label.textContent = item.name;
    el.appendChild(dot);
    el.appendChild(label);

    // Per-object actions: color override, visibility, lock.
    const actions = document.createElement('span');
    actions.className = 'obj-actions';

    const color = document.createElement('input');
    color.type = 'color';
    color.className = 'obj-color';
    color.title = 'Object color (overrides the material mode for this object)';
    color.value = /^#[0-9a-f]{6}$/i.test(obj.userData.matColor || '')
      ? obj.userData.matColor : '#8899aa';
    color.addEventListener('click', (e) => e.stopPropagation());
    // Undo support: snapshot the scene BEFORE the drag starts (pointerdown),
    // then commit that pre-change snapshot on release (change). The incremental
    // `input` events only repaint; the history entry is the pre-drag state, so
    // undo restores the previous color. (matColor rides along in snapshots —
    // see captureScene/restoreScene in scene.js.)
    let preColorSnapshot = null;
    color.addEventListener('pointerdown', () => {
      preColorSnapshot = captureScene(viewer);
    });
    color.addEventListener('input', () => {
      obj.userData.matColor = color.value;
      viewer.applyMaterial();
    });
    color.addEventListener('change', () => {
      if (preColorSnapshot) {
        sceneManager.history.push(preColorSnapshot);
        preColorSnapshot = null;
        refreshHistoryStatus();
      }
      markEdited(); // feature: autosave
    });

    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'obj-btn' + (obj.visible ? '' : ' off');
    eye.title = obj.visible ? 'Hide object' : 'Show object';
    eye.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-eye" /></svg>';
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      obj.visible = !obj.visible;
      refreshObjectList();
    });

    const lock = document.createElement('button');
    lock.type = 'button';
    lock.className = 'obj-btn' + (obj.userData.locked ? ' off' : '');
    lock.title = obj.userData.locked ? 'Unlock object' : 'Lock object (blocks viewport picking)';
    lock.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-ban" /></svg>';
    lock.addEventListener('click', (e) => {
      e.stopPropagation();
      obj.userData.locked = !obj.userData.locked;
      // Locking the selected object drops the selection (and the gizmo).
      if (obj.userData.locked && viewer.selected === obj) viewer.setSelected(null);
      refreshObjectList();
    });

    actions.appendChild(color);
    actions.appendChild(eye);
    actions.appendChild(lock);
    el.appendChild(actions);
    // Ctrl+click toggles membership in the multi-selection (feature: multi-select).
    el.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey) viewer.toggleSelect(obj);
      else viewer.setSelected(obj);
    });
    list.appendChild(el);
  }
  refreshBooleanOptions();
  refreshHistoryStatus();
}

// Object search (feature: object search): re-render on every keystroke.
$('object-search').addEventListener('input', () => refreshObjectList());

// Scene-tree reorder (feature: reorder): move the selected object up/down.
$('btn-move-up').addEventListener('click', () => {
  if (!viewer.selected) return setStatus($('modify-status'), 'Select an object first', true);
  if (!sceneManager.moveObject(viewer.selected, -1)) {
    setStatus($('modify-status'), 'Already at the top');
  }
});
$('btn-move-down').addEventListener('click', () => {
  if (!viewer.selected) return setStatus($('modify-status'), 'Select an object first', true);
  if (!sceneManager.moveObject(viewer.selected, 1)) {
    setStatus($('modify-status'), 'Already at the bottom');
  }
});

function refreshBooleanOptions() {
  const sel = $('boolean-with');
  const current = sel.value;
  sel.innerHTML = '';
  for (const item of sceneManager.list()) {
    if (item.object === viewer.selected) continue;
    const opt = document.createElement('option');
    opt.value = String(item.id);
    opt.textContent = item.name;
    sel.appendChild(opt);
  }
  if (current && Array.from(sel.options).some((o) => o.value === current)) {
    sel.value = current;
  }
}

function refreshHistoryStatus() {
  const parts = [];
  parts.push(sceneManager.history.canUndo ? 'Undo available' : 'Nothing to undo');
  parts.push(sceneManager.history.canRedo ? 'Redo available' : '');
  setStatus($('history-status'), parts.filter(Boolean).join(' · '));
}

sceneManager.onChanged = () => {
  refreshObjectList();
  syncTransformInputs();
  markEdited(); // feature: autosave — any scene change dirties the project
  // Keep the cross-section cut aligned with the (possibly new) model bbox.
  if ($('clip-enabled').checked) updateClip();
  // Keep the bed's utilization readout current.
  if (bedGroup) refreshBed();
};

viewer.onSelectionChanged = () => {
  refreshObjectList();
  syncTransformInputs();
  refreshDensityInfo();
  const obj = viewer.selected;
  if (obj && gizmoMode !== 'off') transformControls.attach(obj);
  else transformControls.detach();
};

$('btn-clone').addEventListener('click', () => {
  if (!viewer.selected) return setStatus($('modify-status'), 'Select an object first', true);
  sceneManager.cloneSelected();
});

$('btn-delete').addEventListener('click', () => {
  if (!viewer.selected) return setStatus($('modify-status'), 'Select an object first', true);
  sceneManager.deleteSelected();
});

$('rename-input').addEventListener('change', () => {
  const name = $('rename-input').value.trim();
  if (name && viewer.selected) sceneManager.renameSelected(name);
});

// ---------------------------------------------------------------------------
// Build sidebar sub-tabs (feature: build sidebar tabs)
// ---------------------------------------------------------------------------
// The original flat panel list is regrouped at boot: existing panels are moved
// into the sub-tab groups by matching their <h2> title; brand-new panels are
// written directly into their group in index.html. Moving DOM nodes keeps all
// already-attached listeners alive.
const SUBTAB_PANELS = {
  shape: ['Objects', 'Add shape', 'Transform', 'Measure'],
  edit: ['Boolean', 'Split', 'Cut', 'Modify', 'Text', 'Extrude', 'Lithophane', 'Inflate / Deflate', 'Densify'],
  generators: ['Parametric box', 'Parametric cap'],
  print: ['Hollow', 'Nest / Layout', 'Supports'],
};

function initBuildSubtabs() {
  const section = $('section-build');
  const groups = {};
  for (const el of section.querySelectorAll(':scope > .subtab-group')) {
    groups[el.dataset.group] = el;
  }

  // Map <h2> title -> panel element for the flat panels still direct children.
  const panelByTitle = new Map();
  for (const panel of section.querySelectorAll(':scope > details.panel')) {
    const h2 = panel.querySelector('h2');
    if (h2) panelByTitle.set(h2.textContent.trim(), panel);
  }

  let moved = 0;
  const expected = Object.values(SUBTAB_PANELS).flat();
  for (const [group, titles] of Object.entries(SUBTAB_PANELS)) {
    const gEl = groups[group];
    if (!gEl) continue;
    // Insert moved panels ahead of the group's built-in panels, in listed order.
    const anchor = gEl.firstChild;
    for (const title of titles) {
      const panel = panelByTitle.get(title);
      if (panel) {
        gEl.insertBefore(panel, anchor);
        moved++;
      } else {
        console.warn(`Sub-tab grouping: no panel titled "${title}" found`);
      }
    }
  }
  if (moved !== expected.length) {
    console.warn(`Sub-tab grouping: moved ${moved}/${expected.length} panels`);
  }

  // Tab clicks switch the visible group.
  const bar = $('build-subtabs');
  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('.subtab');
    if (!btn) return;
    const name = btn.dataset.subtab;
    for (const b of bar.querySelectorAll('.subtab')) {
      const active = b === btn;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    for (const [group, el] of Object.entries(groups)) {
      el.classList.toggle('hidden', group !== name);
    }
  });
}

// ---------------------------------------------------------------------------
// Wire: cross-section clipping (feature: clipping slider)
// ---------------------------------------------------------------------------
let clipAxis = 'x';

function updateClip() {
  const statusEl = $('clip-status');
  if (!$('clip-enabled').checked) {
    viewer.setClipPlanes([]);
    setStatus(statusEl, 'Clipping off');
    return;
  }
  if (!sceneManager.list().length) {
    setStatus(statusEl, 'Add an object first', true);
    return;
  }
  const frac = parseFloat($('clip-position').value);
  const axis = $('clip-axis').value;
  const planes = viewer.getClipPlanes();
  if (planes.length === 1 && axis === clipAxis) {
    // Same axis: mutate the plane constant in place — no shader recompile.
    planes[0].constant = viewer.makeClipPlane(axis, frac).constant;
  } else {
    clipAxis = axis;
    viewer.setClipPlanes([viewer.makeClipPlane(axis, frac)]);
  }
  setStatus(statusEl, `Clipping ${axis.toUpperCase()} at ${(frac * 100).toFixed(0)}% of the model`);
}

$('clip-enabled').addEventListener('change', updateClip);
$('clip-axis').addEventListener('change', updateClip);
$('clip-position').addEventListener('input', updateClip);

// ---------------------------------------------------------------------------
// Wire: recent files (feature: recent files)
// ---------------------------------------------------------------------------
const RECENT_KEY = 'swh.recentFiles';
const RECENT_MAX = 12;
let recentFiles = [];
try {
  const raw = localStorage.getItem(RECENT_KEY);
  if (raw) recentFiles = JSON.parse(raw);
  if (!Array.isArray(recentFiles)) recentFiles = [];
} catch { /* private mode / corrupt entry — start fresh */ }

function saveRecentFiles() {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(recentFiles)); } catch { /* ignore */ }
}

function addRecentFile(path) {
  if (!path) return;
  recentFiles = [path, ...recentFiles.filter((p) => p !== path)].slice(0, RECENT_MAX);
  saveRecentFiles();
  renderRecentFiles();
}

function renderRecentFiles() {
  const list = $('recent-list');
  list.innerHTML = '';
  if (!recentFiles.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No recent files';
    list.appendChild(empty);
    return;
  }
  for (const path of recentFiles) {
    const el = document.createElement('div');
    el.className = 'object-item';
    el.title = path;
    const dot = document.createElement('span');
    dot.className = 'dot';
    const wrap = document.createElement('span');
    const name = document.createElement('span');
    name.textContent = baseName(path);
    const sub = document.createElement('span');
    sub.className = 'obj-sub';
    sub.textContent = path;
    wrap.appendChild(name);
    wrap.appendChild(sub);
    el.appendChild(dot);
    el.appendChild(wrap);
    el.addEventListener('click', () => loadModelFromPath(path));
    list.appendChild(el);
  }
}

$('btn-recent-clear').addEventListener('click', () => {
  recentFiles = [];
  saveRecentFiles();
  renderRecentFiles();
});

// ---------------------------------------------------------------------------
// Wire: project files + autosave (feature: .swh project files)
// ---------------------------------------------------------------------------
// Desktop builds save through the native dialog; the browser dev preview falls
// back to a blob download so every export path is testable headlessly.
const inTauri = !!(window.__TAURI_INTERNALS__ || window.__TAURI__);

function downloadBytes(bytes, name) {
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function saveBytes(bytes, defaultName) {
  if (inTauri) return saveOutputFile(defaultName, bytes);
  downloadBytes(bytes, defaultName);
  return defaultName;
}

const { markEdited, projectBytes, restoreProject, openProjectPath, startAutosave, restoreAutosaveIfNeeded } =
  installDocumentController({ viewer, sceneManager, inTauri, setStatus, saveBytes, baseName,
    bedMmPerUnit, refreshBed, refreshAll, refreshObjectList });

// ---------------------------------------------------------------------------
// Wire: metric threads (feature: thread generator + fit calculator)
// ---------------------------------------------------------------------------
{
  const sel = $('thread-size');
  METRIC_COARSE.forEach((t, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = `M${t.d} × ${t.p} mm`;
    if (t.d === 8) opt.selected = true;
    sel.appendChild(opt);
  });
  show($('thread-fit-fields'), $('thread-type').value === 'nut');
}

function threadSelectedSize() {
  const i = parseInt($('thread-size').value, 10) || 0;
  return METRIC_COARSE[Math.min(Math.max(i, 0), METRIC_COARSE.length - 1)];
}

function threadMmPerUnit() {
  return Math.min(1000, Math.max(0.1, parseFloat($('thread-scale').value) || 1));
}

$('thread-type').addEventListener('change', () => {
  show($('thread-fit-fields'), $('thread-type').value === 'nut');
});

$('btn-thread-generate').addEventListener('click', () => {
  try {
    const { d, p } = threadSelectedSize();
    const lengthMm = Math.min(200, Math.max(1, parseFloat($('thread-length').value) || 20));
    // The generator works in mm; `scale` converts to scene units (units per mm).
    const scale = 1 / threadMmPerUnit();
    const type = $('thread-type').value;
    let geo, name;
    if (type === 'nut') {
      geo = nutThreadGeometry({
        dMm: d, pitchMm: p, lengthMm, wallMm: 3, scale,
        fitClass: $('thread-fit').value,
      });
      name = `M${d} nut ${lengthMm}mm`;
    } else {
      geo = boltThreadGeometry({ dMm: d, pitchMm: p, lengthMm, scale });
      name = `M${d} bolt ${lengthMm}mm`;
    }
    // normalize:false — the mm-per-unit scale is the whole point of the panel.
    sceneManager.mutate(() => {
      viewer.addObject(new THREE.Mesh(geo, new THREE.MeshStandardMaterial()), name, { normalize: false });
    });
    setStatus($('thread-status'),
      `Generated ${name} — ${triangleCount(geo).toLocaleString()} triangles at ${threadMmPerUnit()} mm/unit`);
  } catch (e) {
    setStatus($('thread-status'), `Failed: ${e.message}`, true);
  }
});

$('btn-thread-fit-info').addEventListener('click', () => {
  const { d, p } = threadSelectedSize();
  const info = threadFitInfo(d, p, $('thread-fit').value);
  const lines = [
    `M${d} × ${p} — ${info.fitClass.label}`,
    `External: major ${info.external.major.toFixed(3)} / pitch ${info.external.pitch.toFixed(3)} / minor ${info.external.minor.toFixed(3)} mm`,
    `Internal: major ${info.internal.major.toFixed(3)} / pitch ${info.internal.pitch.toFixed(3)} / minor ${info.internal.minor.toFixed(3)} mm`,
    `Clearance: pitch ${info.pitchClearance.toFixed(3)} mm, radial ${info.radialClearance.toFixed(3)} mm`,
  ];
  setStatus($('thread-status'), lines.join('\n'));
});

// ---------------------------------------------------------------------------
// Wire: print bed (feature: print-bed visualization)
// ---------------------------------------------------------------------------
// The bed group lives in viewer.scene (NOT under the model root), so it is
// never picked, never BVH-built, never normalized, and never exported.
let bedGroup = null;

function currentBedPreset() {
  const id = $('bed-preset').value;
  return BED_PRESETS.find((b) => b.id === id) || BED_PRESETS[0];
}

function bedMmPerUnit() {
  return Math.min(1000, Math.max(0.1, parseFloat($('bed-mm-per-unit').value) || 1));
}

function bedSizeMm() {
  const preset = currentBedPreset();
  if (preset.id === 'custom') {
    return {
      w: Math.min(1000, Math.max(50, parseFloat($('bed-width').value) || 200)),
      d: Math.min(1000, Math.max(50, parseFloat($('bed-depth').value) || 200)),
    };
  }
  return { w: preset.w, d: preset.d };
}

function refreshBed() {
  if (bedGroup) {
    viewer.scene.remove(bedGroup);
    disposeBedGroup(bedGroup);
    bedGroup = null;
  }
  if (!$('bed-enabled').checked) {
    setStatus($('bed-status'), 'Bed hidden');
    return;
  }
  const { w, d } = bedSizeMm();
  const mm = bedMmPerUnit();
  const { w: uw, d: ud } = bedSizeInUnits(w, d, mm);
  bedGroup = buildBedGroup(uw / 2, ud / 2);
  viewer.scene.add(bedGroup);
  const util = bedUtilization(viewer.getObjects(), uw / 2, ud / 2);
  setStatus($('bed-status'),
    `${w} × ${d} mm bed @ ${mm} mm/unit — scene covers ${util.usedPct.toFixed(1)}% of the plate`);
}

{
  const sel = $('bed-preset');
  for (const b of BED_PRESETS) {
    const opt = document.createElement('option');
    opt.value = b.id;
    opt.textContent = b.label;
    sel.appendChild(opt);
  }
}

$('bed-enabled').addEventListener('change', refreshBed);
$('bed-preset').addEventListener('change', () => {
  show($('bed-custom-fields'), $('bed-preset').value === 'custom');
  refreshBed();
});
$('bed-width').addEventListener('input', refreshBed);
$('bed-depth').addEventListener('input', refreshBed);
for (const id of ['bed-mm-per-unit','thread-scale','raft-mm-per-unit']) {
  $(id).addEventListener('input', () => {
    if (!$(id).checkValidity() || !$(id).value) return;
    for (const peer of ['bed-mm-per-unit','thread-scale','raft-mm-per-unit']) $(peer).value = $(id).value;
    refreshBed();
    markEdited();
    document.dispatchEvent(new Event('studio-selection'));
  });
}

$('btn-bed-drop').addEventListener('click', () => {
  const obj = viewer.selected;
  if (!obj) return setStatus($('bed-status'), 'Select an object first', true);
  sceneManager.mutate(() => { dropToBed(obj, { center: true }); });
  const { w, d } = bedSizeMm();
  const { w: uw, d: ud } = bedSizeInUnits(w, d, bedMmPerUnit());
  const fit = bedFit(footprintOf(obj), uw / 2, ud / 2);
  const marginMm = Math.min(fit.marginX, fit.marginZ) * bedMmPerUnit();
  setStatus($('bed-status'), fit.fits
    ? `Dropped to bed — fits (margin ${marginMm.toFixed(1)} mm)`
    : `Dropped to bed — [WARN] does not fit (overflow ${(-marginMm).toFixed(1)} mm)`);
});

// ---------------------------------------------------------------------------
// Wire: printability report (feature: printability report)
// ---------------------------------------------------------------------------
let lastPrintabilityMarkdown = '';

function printabilityOptions() {
  const { w, d } = bedSizeMm();
  const mm = bedMmPerUnit();
  const { w: uw, d: ud } = bedSizeInUnits(w, d, mm);
  return {
    mmPerUnit: mm,
    bedHalfW: uw / 2,
    bedHalfD: ud / 2,
    overhangDeg: Math.min(80, Math.max(10, parseFloat($('printability-overhang').value) || 45)),
    bedLabel: `${w} × ${d} mm bed`,
  };
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

$('btn-printability-run').addEventListener('click', async () => {
  const statusEl = $('printability-status');
  try {
    const opts = printabilityOptions();
    const scope = $('printability-scope').value;
    const el = $('printability-report');
    if (scope === 'selected') {
      const obj = viewer.selected;
      if (!obj) return setStatus(statusEl, 'Select an object first', true);
      setStatus(statusEl, 'Analysing…');
      const r = await inspectObject(obj, opts);
      lastPrintabilityMarkdown = renderReport(r, opts);
    } else {
      const items = sceneManager.list();
      if (!items.length) return setStatus(statusEl, 'Scene is empty', true);
      setStatus(statusEl, 'Analysing…');
      showProgress({ title: 'Printability report', text: 'Preparing…' });
      const reports = [];
      try {
        for (let i = 0; i < items.length; i++) {
          setProgress(i / items.length, `Object ${i + 1} of ${items.length}: ${items[i].name}`);
          await nextFrame();
          reports.push(await inspectObject(items[i].object, opts));
        }
      } finally {
        hideProgress();
      }
      lastPrintabilityMarkdown = renderSummary(reports, opts);
    }
    el.textContent = lastPrintabilityMarkdown;
    show(el, true);
    setStatus(statusEl, 'Report ready');
  } catch (e) {
    hideProgress();
    setStatus(statusEl, `Failed: ${e.message}`, true);
  }
});

$('btn-printability-export').addEventListener('click', async () => {
  if (!lastPrintabilityMarkdown) return setStatus($('printability-status'), 'Run a report first', true);
  try {
    const bytes = new TextEncoder().encode(lastPrintabilityMarkdown);
    const saved = await saveBytes(bytes, 'printability-report.md');
    setStatus($('printability-status'), saved ? `Saved: ${saved}` : 'Cancelled');
  } catch (e) {
    setStatus($('printability-status'), `Export failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: batch build operations (feature: batch ops)
// ---------------------------------------------------------------------------
// One undoable step for the whole batch: the snapshot is pushed once, then
// each object is processed with a progress yield so the overlay can update.
let batchCancelled = false;

function batchReportLines(lines) {
  const el = $('batch-ops-report');
  el.textContent = lines.join('\n');
  show(el, true);
}

async function runBatchMeshOp(kind) {
  const items = sceneManager.list();
  if (!items.length) return setStatus($('batch-ops-status'), 'Scene is empty', true);
  const ratio = parseInt($('batch-simplify-ratio').value, 10) / 100;
  batchCancelled = false;
  showProgress({
    title: kind === 'simplify' ? 'Simplifying scene' : 'Optimizing scene',
    text: 'Preparing…',
    onCancel: () => { batchCancelled = true; },
  });
  sceneManager.history.push(captureScene(viewer));
  const lines = [];
  let done = 0;
  try {
    for (let i = 0; i < items.length; i++) {
      if (batchCancelled) break;
      const { name, object } = items[i];
      setProgress(i / items.length, `Object ${i + 1} of ${items.length}: ${name}`);
      await nextFrame(); // let the overlay paint between objects
      if (batchCancelled) break;
      let before = 0, after = 0;
      const meshes = [];
      eachMesh(object, mesh=>meshes.push(mesh));
      for (const mesh of meshes) {
        const g = mesh.geometry;
        if (!g || !g.getAttribute('position')) continue;
        before += triangleCount(g);
        if (desktopEngine() && Array.isArray(mesh.material) && mesh.material.length>1) throw Error('Separate materials first');
        const ng = desktopEngine() ? (await reindex(g,'simplify',{ratio,optimize:kind==='optimize'})).result : kind === 'simplify'
          ? simplifyGeometry(g, ratio)
          : optimizeGeometry(g, { ratio });
        mesh.geometry = ng;
        after += triangleCount(ng);
      }
      done++;
      lines.push(`${name}: ${before.toLocaleString()} → ${after.toLocaleString()} triangles`);
    }
  } catch (e) {
    lines.push(`[BLOCKING] Failed on an object: ${e.message}`);
  } finally {
    hideProgress();
    sceneManager.finishBatch(); // commit partial work as ONE undoable step
  }
  batchReportLines(lines);
  setStatus($('batch-ops-status'),
    batchCancelled
      ? `Cancelled after ${done}/${items.length} object(s) — undo restores the scene`
      : `Processed ${done}/${items.length} object(s)`);
}

$('btn-batch-drop-bed').addEventListener('click', () => {
  const objs = sceneManager.list().map((i) => i.object);
  if (!objs.length) return setStatus($('batch-ops-status'), 'Scene is empty', true);
  sceneManager.mutate(() => {
    for (const o of objs) dropToBed(o);
  });
  setStatus($('batch-ops-status'), `Dropped ${objs.length} object(s) to the bed`);
});

$('btn-batch-reset-transforms').addEventListener('click', () => {
  const objs = sceneManager.list().map((i) => i.object);
  if (!objs.length) return setStatus($('batch-ops-status'), 'Scene is empty', true);
  sceneManager.mutate(() => {
    for (const o of objs) {
      o.position.set(0, 0, 0);
      o.quaternion.identity();
      o.scale.set(1, 1, 1);
    }
  });
  setStatus($('batch-ops-status'), `Reset ${objs.length} object(s) to identity`);
});

$('btn-batch-simplify').addEventListener('click', () => runBatchMeshOp('simplify'));
$('btn-batch-optimize').addEventListener('click', () => runBatchMeshOp('optimize'));

// ---------------------------------------------------------------------------
// Wire: mesh optimize (feature: meshoptimizer) — Modify panel
// ---------------------------------------------------------------------------
$('btn-meshopt-simplify').addEventListener('click', async () => {
  const obj = viewer.selected;
  if (!obj) return setStatus($('modify-status'), 'Select an object first', true);
  try {
    const ratio = parseInt($('meshopt-ratio').value, 10) / 100;
    let before = 0, after = 0;
    if (desktopEngine()) {
      ({before,after}=await editMeshes(sceneManager,obj,'simplify',{ratio,optimize:false}));
    } else sceneManager.mutate(() => {
      eachMesh(obj, (mesh) => {
        const g = mesh.geometry;
        if (!g || !g.getAttribute('position')) return;
        before += triangleCount(g);
        const ng = simplifyGeometry(g, ratio);
        mesh.geometry = ng;
        after += triangleCount(ng);
      });
    });
    setStatus($('modify-status'), `Simplified: ${before.toLocaleString()} → ${after.toLocaleString()} triangles`);
  } catch (e) {
    setStatus($('modify-status'), `Simplify failed: ${e.message}`, true);
  }
});

$('btn-meshopt-optimize').addEventListener('click', async () => {
  const obj = viewer.selected;
  if (!obj) return setStatus($('modify-status'), 'Select an object first', true);
  try {
    const ratio = parseInt($('meshopt-ratio').value, 10) / 100;
    let before = 0, after = 0;
    if (desktopEngine()) {
      ({before,after}=await editMeshes(sceneManager,obj,'simplify',{ratio,optimize:true}));
    } else sceneManager.mutate(() => {
      eachMesh(obj, (mesh) => {
        const g = mesh.geometry;
        if (!g || !g.getAttribute('position')) return;
        before += triangleCount(g);
        const ng = optimizeGeometry(g, { ratio });
        mesh.geometry = ng;
        after += triangleCount(ng);
      });
    });
    setStatus($('modify-status'), `Optimized: ${before.toLocaleString()} → ${after.toLocaleString()} triangles`);
  } catch (e) {
    setStatus($('modify-status'), `Optimize failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: 3MF export + selected-object STL (feature: 3MF export)
// ---------------------------------------------------------------------------
$('btn-export-3mf').addEventListener('click', async () => {
  try {
    const objs = viewer.getObjects().filter(obj => obj.visible);
    if (!objs.length) return setStatus($('export-status'), 'Scene is empty', true);
    const review = exportReview(objs, $('keep-3mf-fields').checked);
    if (review.message && !window.confirm(review.message)) return;
    setStatus($('export-status'), 'Building 3MF…');
    const res = await export3MF(objs, { mmPerUnit: bedMmPerUnit(), colors: true, metadata: review.metadata });
    const saved = await saveBytes(res.bytes, 'scene.3mf');
    setStatus($('export-status'), saved
      ? `Exported ${res.objectCount} object(s), ${res.triangleCount.toLocaleString()} triangles → ${saved}`
      : 'Cancelled');
  } catch (e) {
    setStatus($('export-status'), `3MF export failed: ${e.message}`, true);
  }
});

$('btn-export-selected-stl').addEventListener('click', async () => {
  const obj = viewer.selected;
  if (!obj) return setStatus($('export-status'), 'Select an object first', true);
  try {
    const bytes = await exportSTL(obj, bedMmPerUnit());
    const name = `${obj.userData.sceneName || obj.name || 'model'}.stl`;
    const saved = await saveBytes(bytes, name);
    setStatus($('export-status'), saved ? `Saved: ${saved}` : 'Cancelled');
  } catch (e) {
    setStatus($('export-status'), `Export failed: ${e.message}`, true);
  }
});

// Boot-time wiring for the new sidebar features.
initBuildSubtabs();
renderRecentFiles();


// ---------------------------------------------------------------------------
// Wire: Build — primitives
// ---------------------------------------------------------------------------
{
  const sel = $('primitive-type');
  for (const p of PrimitiveTypes) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    sel.appendChild(opt);
  }
}

$('btn-add-primitive').addEventListener('click', () => {
  try {
    const mesh = makePrimitive($('primitive-type').value, {
      segments: parseInt($('primitive-quality').value, 10),
    });
    sceneManager.mutate(() => {
      viewer.addObject(mesh, $('primitive-type').selectedOptions[0].textContent);
    });
  } catch (e) {
    setStatus($('modify-status'), `Failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: Build — transform
// ---------------------------------------------------------------------------
function syncTransformInputs() {
  const obj = viewer.selected;
  if (!obj) {
    for (const id of ['tf-pos-x', 'tf-pos-y', 'tf-pos-z', 'tf-rot-x', 'tf-rot-y', 'tf-rot-z', 'tf-scale']) {
      $(id).value = id.startsWith('tf-scale') ? '1' : '0';
    }
    return;
  }
  $('tf-pos-x').value = obj.position.x.toFixed(3);
  $('tf-pos-y').value = obj.position.y.toFixed(3);
  $('tf-pos-z').value = obj.position.z.toFixed(3);
  $('tf-rot-x').value = THREE.MathUtils.radToDeg(obj.rotation.x).toFixed(1);
  $('tf-rot-y').value = THREE.MathUtils.radToDeg(obj.rotation.y).toFixed(1);
  $('tf-rot-z').value = THREE.MathUtils.radToDeg(obj.rotation.z).toFixed(1);
  $('tf-scale').value = obj.scale.x.toFixed(3);
}

for (const btn of document.querySelectorAll('#gizmo-modes .btn')) {
  btn.addEventListener('click', () => {
    for (const b of document.querySelectorAll('#gizmo-modes .btn')) {
      b.classList.remove('active');
      b.setAttribute('aria-pressed', 'false');
    }
    btn.classList.add('active');
    btn.setAttribute('aria-pressed', 'true');
    gizmoMode = btn.dataset.mode;
    if (gizmoMode === 'off') {
      transformControls.detach();
    } else {
      transformControls.setMode(gizmoMode);
      if (viewer.selected) transformControls.attach(viewer.selected);
    }
  });
}

// Snap to grid (feature: snap): TransformControls translation snapping.
function applySnap() {
  const on = $('snap-enabled').checked;
  const step = parseFloat($('snap-size').value) || 0.25;
  transformControls.setTranslationSnap(on ? step : null);
  show($('snap-size-field'), on);
}
$('snap-enabled').addEventListener('change', applySnap);
$('snap-size').addEventListener('change', applySnap);
applySnap();

$('btn-apply-transform').addEventListener('click', () => {
  const obj = viewer.selected;
  if (!obj) return setStatus($('modify-status'), 'Select an object first', true);
  sceneManager.mutate(() => {
    obj.position.set(
      parseFloat($('tf-pos-x').value) || 0,
      parseFloat($('tf-pos-y').value) || 0,
      parseFloat($('tf-pos-z').value) || 0
    );
    obj.rotation.set(
      THREE.MathUtils.degToRad(parseFloat($('tf-rot-x').value) || 0),
      THREE.MathUtils.degToRad(parseFloat($('tf-rot-y').value) || 0),
      THREE.MathUtils.degToRad(parseFloat($('tf-rot-z').value) || 0)
    );
    const s = parseFloat($('tf-scale').value) || 1;
    obj.scale.setScalar(s);
  });
});

$('btn-reset-transform').addEventListener('click', () => {
  const obj = viewer.selected;
  if (!obj) return setStatus($('modify-status'), 'Select an object first', true);
  sceneManager.mutate(() => {
    obj.position.set(0, 0, 0);
    obj.rotation.set(0, 0, 0);
    obj.scale.set(1, 1, 1);
  });
  syncTransformInputs();
});

// ---------------------------------------------------------------------------
// Wire: Build — boolean
// ---------------------------------------------------------------------------
async function runBoolean(op) {
  const sel = viewer.selected;
  const withId = $('boolean-with').value;
  const target = sceneManager.list().find((o) => String(o.id) === withId)?.object;
  if (!sel) return setStatus($('modify-status'), 'Select the base object first', true);
  if (!target) return setStatus($('modify-status'), 'Pick a second object', true);
  if (sel === target) return setStatus($('modify-status'), 'Pick a different object', true);
  showProgress({
    title: `Boolean ${op}`,
    text: 'Running CSG on a worker thread…',
    indeterminate: true,
    onCancel: () => cancelCsg(),
  });
  try {
    const res = await booleanObjectsAsync(viewer, sceneManager, sel, target, op);
    setStatus($('modify-status'), `Boolean ${op} done — ${res.triangles.toLocaleString()} triangles`);
  } catch (e) {
    if (e.message === 'cancelled') {
      setStatus($('modify-status'), 'Boolean cancelled');
    } else {
      setStatus($('modify-status'), `Boolean failed: ${e.message}`, true);
    }
  } finally {
    hideProgress();
  }
}

$('btn-bool-union').addEventListener('click', () => runBoolean('union'));
$('btn-bool-subtract').addEventListener('click', () => runBoolean('subtract'));
$('btn-bool-intersect').addEventListener('click', () => runBoolean('intersect'));

// ---------------------------------------------------------------------------
// Wire: Build — split
// ---------------------------------------------------------------------------
$('btn-split').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('modify-status'), 'Select an object first', true);
  try {
    const plane = $('split-plane').value;
    const sideValue = $('split-side').value;
    const offset = parseFloat($('split-offset').value) || 0;

    const normals = {
      xz: new THREE.Vector3(0, 1, 0),
      xy: new THREE.Vector3(0, 0, 1),
      yz: new THREE.Vector3(1, 0, 0),
    };
    const extents = { xz: 'y', xy: 'z', yz: 'x' };
    const normal = normals[plane];
    const box = new THREE.Box3().setFromObject(sel);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const extent = size[extents[plane]] || 1;
    const point = center.clone().addScaledVector(normal, (offset / 2) * extent);

    const side = sideValue === 'top' ? SplitSides.TOP
      : sideValue === 'bottom' ? SplitSides.BOTTOM
        : SplitSides.BOTH;

    const mat = (sel.material && !Array.isArray(sel.material)) ? sel.material.clone() : null;
    sceneManager.mutate(() => {
      const parts = splitObject(sel, point, normal, side);
      const keep = [];
      if (parts.top) keep.push(['Top', parts.top]);
      if (parts.bottom) keep.push(['Bottom', parts.bottom]);
      if (!keep.length) throw new Error('Split produced no geometry');
      viewer.removeObject(sel);
      for (const [label, part] of keep) {
        if (mat) part.material = mat;
        toRootLocal(part);
        viewer.addObject(part, `${sel.userData.sceneName || sel.name} ${label}`, { normalize: false, select: false });
      }
      viewer.setSelected(keep[0][1]);
    });
    setStatus($('modify-status'), 'Split done');
  } catch (e) {
    setStatus($('modify-status'), `Split failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: Build — Cut (advanced cut types, connectors, recommended cut)
// ---------------------------------------------------------------------------
const CUT_PARAM_GROUPS = {
  planar: ['cut-params-common', 'cut-params-planar'],
  grid: ['cut-params-common', 'cut-params-grid'],
  radial: ['cut-params-common', 'cut-params-radial'],
  regional: [],
  conic: ['cut-params-common', 'cut-params-conic'],
  wormhole: ['cut-params-common', 'cut-params-wormhole'],
  flexi: ['cut-params-common', 'cut-params-flexi'],
  puzzle: ['cut-params-common', 'cut-params-flexi'],
};
const ALL_CUT_GROUPS = [
  'cut-params-common', 'cut-params-planar', 'cut-params-grid', 'cut-params-radial',
  'cut-params-regional', 'cut-params-conic', 'cut-params-wormhole', 'cut-params-flexi',
];

function syncCutParams() {
  const visible = CUT_PARAM_GROUPS[$('cut-type').value] || [];
  for (const id of ALL_CUT_GROUPS) show($(id), visible.includes(id));
  show($('cut-conn-fields'), $('cut-connector').value !== 'none');
}
$('cut-type').addEventListener('change', syncCutParams);
$('cut-connector').addEventListener('change', syncCutParams);
syncCutParams();

function cutParamsFromUI() {
  const num = (id) => parseFloat($(id).value) || 0;
  return {
    type: $('cut-type').value,
    axis: $('cut-axis').value,
    angleDeg: num('cut-angle'),
    offset: num('cut-offset'),
    count: parseInt($('cut-count').value, 10) || 3,
    stagger: $('cut-stagger').checked,
    sectors: parseInt($('cut-sectors').value, 10) || 4,
    boxX: num('cut-box-x') || 0.5,
    boxY: num('cut-box-y') || 0.5,
    boxZ: num('cut-box-z') || 0.5,
    offX: num('cut-off-x'),
    offY: num('cut-off-y'),
    offZ: num('cut-off-z'),
    radius: num('cut-cone-radius') || 0.5,
    height: num('cut-cone-height') || 1,
    holeRadius: num('cut-hole-radius') || 0.15,
    holeOffX: num('cut-hole-off-x'),
    holeOffY: num('cut-hole-off-y'),
    waveAmp: num('cut-wave-amp') || 0.12,
    waveCount: num('cut-wave-count') || 4,
  };
}

function runCut(explicitPlane = null) {
  const sel = viewer.selected;
  if (!sel) return setStatus($('cut-status'), 'Select an object first', true);
  try {
    const params = explicitPlane
      ? { type: CutTypes.PLANAR, plane: explicitPlane }
      : cutParamsFromUI();
    const box = new THREE.Box3().setFromObject(sel);
    const diag = box.getSize(new THREE.Vector3()).length() || 1;
    const mat = (sel.material && !Array.isArray(sel.material)) ? sel.material.clone() : null;
    sceneManager.mutate(() => {
      const { parts, planes } = performCut(sel, params);
      // Multi-piece cuts (grid / radial) yield more than two parts; keep them all.
      let finalParts = parts.filter(Boolean);
      // Connectors only make sense for a single two-part planar interface.
      if (params.type === CutTypes.PLANAR && parts.length === 2 && planes.length
        && $('cut-connector').value !== 'none') {
        const pct = (id) => (parseFloat($(id).value) || 0) / 100 * diag;
        const size = Math.max(pct('cut-conn-size'), diag * 0.005);
        // partA = -normal side (parts[1]), partB = +normal side (parts[0]).
        const res = applyConnectors(parts[1], parts[0], planes[0], {
          type: $('cut-connector').value,
          size,
          clearance: pct('cut-conn-clearance'),
          chamfer: pct('cut-conn-chamfer'),
          count: parseInt($('cut-conn-count').value, 10) || 4,
          depth: size * 1.5,
        });
        finalParts = [res.b, res.a].filter(Boolean);
      }
      viewer.removeObject(sel);
      for (let i = 0; i < finalParts.length; i++) {
        const part = finalParts[i];
        if (mat) part.material = mat;
        toRootLocal(part);
        viewer.addObject(part, `${sel.userData.sceneName || sel.name} piece ${i + 1}`,
          { normalize: false, select: i === 0 });
      }
      viewer.setSelected(finalParts[0]);
    });
    if (!explicitPlane) setStatus($('cut-status'), 'Cut done');
  } catch (e) {
    setStatus($('cut-status'), `Cut failed: ${e.message}`, true);
  }
}

$('btn-cut').addEventListener('click', () => runCut());

$('btn-recommended-cut').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('cut-status'), 'Select an object first', true);
  try {
    setStatus($('cut-status'), 'Searching cut planes…');
    const rec = analyzeRecommendedCut(sel, { thresholdDeg: 45, upAxis: 'y', samples: 9 });
    if (!rec.normal) return setStatus($('cut-status'), 'No suitable cut plane found', true);
    const pct = rec.reductionPct > 0
      ? `support area −${rec.reductionPct.toFixed(0)}% vs printing as one piece`
      : 'no support reduction found — cut is for convenience';
    runCut({ point: rec.point, normal: rec.normal });
    if (!$('cut-status').classList.contains('error')) {
      setStatus($('cut-status'), `Recommended cut: ${pct}`);
    }
  } catch (e) {
    setStatus($('cut-status'), `Recommended cut failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: Build — Intelligent Cut (Print Prep)
// Two strategies: minimize supports (recommended-cut plane) and fit to bed
// (parallel slabs). Both reuse the cut/connector kernel and the Cut panel's
// connector options (sizes are % of the model diagonal, like runCut).
// ---------------------------------------------------------------------------
function icutConnectorOpts(diag) {
  const type = $('icut-connector').value;
  if (type === 'none') return { type: 'none' };
  const pct = (id) => (parseFloat($(id).value) || 0) / 100 * diag;
  const size = Math.max(pct('icut-conn-size'), diag * 0.005);
  return {
    type,
    size,
    clearance: pct('icut-conn-clearance'),
    chamfer: pct('icut-conn-chamfer'),
    count: parseInt($('icut-conn-count').value, 10) || 4,
    depth: size * 1.5,
  };
}

function syncIcutParams() {
  const strategy = $('icut-strategy').value;
  show($('icut-supports-fields'), strategy === 'supports');
  show($('icut-bedfit-fields'), strategy === 'bedfit');
  show($('icut-conn-fields'), $('icut-connector').value !== 'none');
}
$('icut-strategy').addEventListener('change', syncIcutParams);
$('icut-connector').addEventListener('change', syncIcutParams);
syncIcutParams();

// Jump button on the Cut panel: switch to the print subtab and reveal this panel.
$('btn-cut-to-intelligent').addEventListener('click', () => {
  const btn = document.querySelector('#build-subtabs .subtab[data-subtab="print"]');
  if (btn) btn.click();
  const panel = $('panel-intelligent-cut');
  if (panel) {
    panel.open = true;
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
});

// Bed size: prefer the configured print bed (preset + mm-per-unit) when the bed
// panel is enabled; otherwise fall back to the panel's own width/depth/height
// fields. Height always comes from the panel (the bed panel has no height).
function icutBedSize() {
  const bedH = Math.min(2000, Math.max(50, parseFloat($('icut-bed-h').value) || 250));
  const mmPerUnit = bedMmPerUnit();
  if ($('bed-enabled').checked) {
    const { w, d } = bedSizeMm();
    return { bedW: w, bedD: d, bedH, mmPerUnit };
  }
  return {
    bedW: Math.min(2000, Math.max(50, parseFloat($('icut-bed-w').value) || 220)),
    bedD: Math.min(2000, Math.max(50, parseFloat($('icut-bed-d').value) || 220)),
    bedH,
    mmPerUnit,
  };
}

function icutSupportsOptions() {
  return {
    thresholdDeg: Math.min(80, Math.max(10, parseFloat($('icut-overhang').value) || 45)),
    upAxis: 'y',
    samples: Math.min(25, Math.max(3, parseInt($('icut-samples').value, 10) || 9)),
  };
}

$('btn-icut-preview').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('icut-status'), 'Select an object first', true);
  const report = $('icut-report');
  try {
    const lines = [];
    if ($('icut-strategy').value === 'supports') {
      setStatus($('icut-status'), 'Searching cut planes…');
      const rec = analyzeRecommendedCut(sel, icutSupportsOptions());
      if (!rec.normal) {
        lines.push('No suitable cut plane found.');
      } else {
        lines.push(`Best cut plane normal: (${rec.normal.x.toFixed(2)}, ${rec.normal.y.toFixed(2)}, ${rec.normal.z.toFixed(2)})`);
        lines.push(`Support area: ${rec.reductionPct > 0 ? `−${rec.reductionPct.toFixed(0)}%` : 'no reduction'} vs printing as one piece`);
        lines.push(`Candidate planes evaluated: ${rec.evaluated}`);
      }
    } else {
      const bed = icutBedSize();
      const plan = planBedFitCuts(sel, { ...bed, axis: $('icut-axis').value });
      const mm = bed.mmPerUnit;
      lines.push(`Object extent: ${(plan.extent.x * mm).toFixed(0)} × ${(plan.extent.y * mm).toFixed(0)} × ${(plan.extent.z * mm).toFixed(0)} mm`);
      lines.push(`Bed limit: ${(plan.limit.x * mm).toFixed(0)} × ${(plan.limit.y * mm).toFixed(0)} × ${(plan.limit.z * mm).toFixed(0)} mm`);
      if (plan.fits) {
        lines.push('Object already fits the build volume — no cut needed.');
      } else {
        lines.push(`Cut axis: ${plan.axis.toUpperCase()} → ${plan.slices} equal slabs (${plan.planes.length} cut planes)`);
        if (plan.remainingOverflow.length) {
          lines.push(`[WARN] Still overflows after cut: ${plan.remainingOverflow.map((a) => a.toUpperCase()).join(', ')} — consider re-orienting the model.`);
        }
      }
    }
    report.textContent = lines.join('\n');
    report.classList.remove('hidden');
    setStatus($('icut-status'), 'Plan ready');
  } catch (e) {
    report.classList.add('hidden');
    setStatus($('icut-status'), `Preview failed: ${e.message}`, true);
  }
});

$('btn-icut-run').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('icut-status'), 'Select an object first', true);
  try {
    const box = new THREE.Box3().setFromObject(sel);
    const diag = box.getSize(new THREE.Vector3()).length() || 1;
    const connector = icutConnectorOpts(diag);
    const mat = (sel.material && !Array.isArray(sel.material)) ? sel.material.clone() : null;
    const name = sel.userData.sceneName || sel.name;

    if ($('icut-strategy').value === 'supports') {
      setStatus($('icut-status'), 'Searching cut planes…');
      const rec = analyzeRecommendedCut(sel, icutSupportsOptions());
      if (!rec.normal) return setStatus($('icut-status'), 'No suitable cut plane found', true);
      sceneManager.mutate(() => {
        const { parts } = performPlanarCut(sel, { point: rec.point, normal: rec.normal }, connector);
        viewer.removeObject(sel);
        parts.forEach((part, i) => {
          if (mat) part.material = mat;
          toRootLocal(part);
          viewer.addObject(part, `${name} piece ${i + 1}`, { normalize: false, select: i === 0 });
        });
        viewer.setSelected(parts[0]);
      });
      const pct = rec.reductionPct > 0 ? `support area −${rec.reductionPct.toFixed(0)}%` : 'no support reduction';
      setStatus($('icut-status'), `Intelligent cut done (${pct})`);
    } else {
      const bed = icutBedSize();
      const plan = planBedFitCuts(sel, { ...bed, axis: $('icut-axis').value });
      if (plan.fits) return setStatus($('icut-status'), 'Object already fits the bed — no cut needed', true);
      sceneManager.mutate(() => {
        const { parts } = performSequentialCut(sel, plan.planes, { connector, material: mat });
        viewer.removeObject(sel);
        parts.forEach((part, i) => {
          toRootLocal(part);
          viewer.addObject(part, `${name} piece ${i + 1}`, { normalize: false, select: i === 0 });
        });
        viewer.setSelected(parts[0]);
      });
      let msg = `Fit-to-bed cut done: ${plan.slices} pieces along ${plan.axis.toUpperCase()}`;
      if (plan.remainingOverflow.length) {
        msg += ` [WARN] still overflows: ${plan.remainingOverflow.map((a) => a.toUpperCase()).join(', ')}`;
      }
      setStatus($('icut-status'), msg);
    }
  } catch (e) {
    setStatus($('icut-status'), `Intelligent cut failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: Build — lithophane
// ---------------------------------------------------------------------------
let lithoImageData = null;

$('btn-litho-image').addEventListener('click', async () => {
  const path = await pickImageFile();
  if (!path) return;
  $('litho-image-info').textContent = 'Loading image…';
  try {
    const dataUrl = await fileToDataUrl(path);
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    lithoImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    $('litho-image-info').textContent = `${baseName(path)} (${canvas.width}×${canvas.height})`;
  } catch (e) {
    $('litho-image-info').textContent = `Failed: ${e.message}`;
  }
});

$('btn-build-litho').addEventListener('click', () => {
  if (!lithoImageData) {
    $('litho-image-info').textContent = 'Load an image first';
    return;
  }
  try {
    const mesh = lithophaneFromImage(lithoImageData, {
      widthMm: parseFloat($('litho-width').value) || 60,
      minThickness: parseFloat($('litho-min-t').value) || 0.4,
      maxThickness: parseFloat($('litho-max-t').value) || 2.5,
      curvatureX: parseFloat($('litho-curv-x').value) || 0,
      curvatureY: parseFloat($('litho-curv-y').value) || 0,
      borderMm: parseFloat($('litho-border').value) || 0,
      invert: $('litho-invert').checked,
      keychainHole: $('litho-keychain').checked,
      keychainHoleRadius: parseFloat($('litho-keychain-r').value) || 2,
      resolution: parseInt($('litho-res').value, 10) || 256,
    });
    sceneManager.mutate(() => {
      viewer.addObject(mesh, 'Lithophane');
    });
    $('litho-image-info').textContent = 'Lithophane built and added to the scene';
  } catch (e) {
    $('litho-image-info').textContent = `Lithophane failed: ${e.message}`;
  }
});

// Lithophane projected onto the selected model's surface.
$('btn-litho-surface').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) {
    $('litho-image-info').textContent = 'Select a model to apply the lithophane to';
    return;
  }
  if (!lithoImageData) {
    $('litho-image-info').textContent = 'Load an image first';
    return;
  }
  try {
    const reliefFraction = (parseFloat($('litho-surface-depth').value) || 2) / 100;
    const mode = $('litho-surface-mode').value;
    const invert = $('litho-invert').checked;
    sceneManager.mutate(() => {
      eachMesh(sel, (mesh) => {
        lithophaneOnSurfaceMesh(mesh, lithoImageData, { reliefFraction, mode, invert });
      });
    });
    $('litho-image-info').textContent = 'Lithophane applied to the selected model';
  } catch (e) {
    $('litho-image-info').textContent = `Lithophane failed: ${e.message}`;
  }
});

// ---------------------------------------------------------------------------
// Wire: Build — interactive lithophane placement (drag/scale on the model)
// ---------------------------------------------------------------------------
function setPlaceUI(active) {
  $('btn-litho-place').style.display = active ? 'none' : '';
  $('litho-place-controls').style.display = active ? '' : 'none';
}

$('btn-litho-place').addEventListener('click', () => {
  if (!viewer.selected) {
    $('litho-place-info').textContent = 'Select a model to place the lithophane on';
    return;
  }
  if (!lithoImageData) {
    $('litho-place-info').textContent = 'Load an image first';
    return;
  }
  try {
    lithoPlacement.start(lithoImageData, {
      mode: $('litho-surface-mode').value,
      reliefFraction: (parseFloat($('litho-surface-depth').value) || 2) / 100,
      invert: $('litho-invert').checked,
    });
    setPlaceUI(true);
    $('litho-place-info').textContent = 'Drag the rectangle to move it, corner handles to resize. Apply when placed.';
  } catch (e) {
    $('litho-place-info').textContent = e.message;
  }
});

$('btn-litho-place-apply').addEventListener('click', () => {
  try {
    const finals = lithoPlacement.commit();
    sceneManager.mutate(() => {
      for (const { mesh, geometry } of finals) {
        if (mesh.geometry && mesh.geometry !== geometry) mesh.geometry.dispose();
        mesh.geometry = geometry;
      }
    });
    setPlaceUI(false);
    $('litho-place-info').textContent = 'Lithophane placement applied';
  } catch (e) {
    $('litho-place-info').textContent = `Placement failed: ${e.message}`;
  }
});

$('btn-litho-place-cancel').addEventListener('click', () => {
  lithoPlacement.cancel();
  setPlaceUI(false);
  $('litho-place-info').textContent = 'Placement cancelled';
});

// Live-update the preview while the tool is active.
$('litho-surface-depth').addEventListener('input', () => {
  if (lithoPlacement.active) {
    lithoPlacement.setReliefFraction((parseFloat($('litho-surface-depth').value) || 2) / 100);
  }
});
$('litho-invert').addEventListener('change', () => {
  if (lithoPlacement.active) lithoPlacement.setInvert($('litho-invert').checked);
});

// ---------------------------------------------------------------------------
// Wire: Build — extrude
// ---------------------------------------------------------------------------
let extrudeImageData = null;

$('btn-extrude-image').addEventListener('click', async () => {
  const path = await pickImageFile();
  if (!path) return;
  setStatus($('extrude-image-info'), 'Loading image…');
  try {
    const dataUrl = await fileToDataUrl(path);
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    extrudeImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    $('extrude-image-info').textContent = `${baseName(path)} (${canvas.width}×${canvas.height})`;
  } catch (e) {
    $('extrude-image-info').textContent = `Failed: ${e.message}`;
  }
});

// "Build relief solid" turns the loaded image into a watertight relief mesh
// and adds it to the scene.
$('btn-build-relief').addEventListener('click', () => {
  if (!extrudeImageData) return setStatus($('modify-status'), 'Load an image first', true);
  try {
    const heightScale = parseFloat($('extrude-image-height').value) || 0.5;
    const solid = heightmapToSolid(extrudeImageData, { heightScale, resolution: 192 });
    sceneManager.mutate(() => {
      viewer.addObject(solid, 'Image relief');
    });
    setStatus($('modify-status'), 'Relief solid created from image');
  } catch (e) {
    setStatus($('modify-status'), `Relief failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: Build — text
// ---------------------------------------------------------------------------
$('btn-add-text').addEventListener('click', () => {
  const text = $('text-input').value.trim();
  if (!text) return setStatus($('modify-status'), 'Type some text first', true);
  try {
    const mesh = makeTextMesh(text, { size: 0.5, depth: 0.12 });
    sceneManager.mutate(() => {
      viewer.addObject(mesh, `Text "${text}"`);
    });
  } catch (e) {
    setStatus($('modify-status'), `Text failed: ${e.message}`, true);
  }
});

function embossText(depthSign) {
  const sel = viewer.selected;
  if (!sel) return setStatus($('modify-status'), 'Select an object to emboss', true);
  const text = $('text-input').value.trim();
  if (!text) return setStatus($('modify-status'), 'Type some text first', true);
  try {
    const imageData = textToImageData(text, { fontSize: 160 });
    const depth = (parseFloat($('emboss-depth').value) || 0.05) * depthSign;
    const axis = $('emboss-axis').value;
    sceneManager.mutate(() => {
      eachMesh(sel, (mesh) => {
        embossMesh(mesh, imageData, { depth, axis });
      });
    });
    setStatus($('modify-status'), depthSign > 0 ? 'Text embossed' : 'Text debossed');
  } catch (e) {
    setStatus($('modify-status'), `Emboss failed: ${e.message}`, true);
  }
}

$('btn-emboss-text').addEventListener('click', () => embossText(1));
$('btn-deboss-text').addEventListener('click', () => embossText(-1));

// ---------------------------------------------------------------------------
// Wire: Build — measure
// ---------------------------------------------------------------------------
$('measure-mode').addEventListener('change', () => {
  measureTool.setMode($('measure-mode').value || null);
});

$('btn-measure-clear').addEventListener('click', () => {
  measureTool.clear();
});

// ---------------------------------------------------------------------------
// Wire: Build — modify + history
// ---------------------------------------------------------------------------
$('btn-smooth').addEventListener('click', () => {
  try {
    const iterations = parseInt($('smooth-iterations').value, 10) || 8;
    const touched = smoothSelected(sceneManager, { iterations });
    setStatus($('modify-status'), touched ? `Smoothed ${touched} mesh(es)` : 'Nothing to smooth', !touched);
  } catch (e) {
    setStatus($('modify-status'), `Smooth failed: ${e.message}`, true);
  }
});

$('btn-repair').addEventListener('click', async () => {
  try {
    if(!viewer.selected) throw Error('Select an object first');
    const report = desktopEngine() ? await editMeshes(sceneManager,viewer.selected,'repair',{tolerance:1e-4}) : repairSelected(sceneManager);
    setStatus($('modify-status'),
      `Repaired: welded ${report.welded}, degenerate ${report.degenerate}, unused ${report.unused}`);
  } catch (e) {
    setStatus($('modify-status'), `Repair failed: ${e.message}`, true);
  }
});

$('btn-inspect').addEventListener('click', () => {
  const report = inspectSelected(sceneManager);
  if (!report) return setStatus($('modify-status'), 'Select an object first', true);
  setStatus($('modify-status'),
    `Tris ${report.triangles.toLocaleString()} · Verts ${report.vertices.toLocaleString()} · ` +
    `Boundary edges ${report.boundaryEdges} · Non-manifold ${report.nonManifoldEdges}`);
});

// ---------------------------------------------------------------------------
// Wire: Build — hollow / shell
// ---------------------------------------------------------------------------
const syncHollowDrainFields = () => {
  show($('hollow-drain-fields'), $('hollow-drains').checked);
};
$('hollow-drains').addEventListener('change', syncHollowDrainFields);
syncHollowDrainFields();

$('btn-hollow').addEventListener('click', async () => {
  if (!viewer.selected) return setStatus($('hollow-status'), 'Select an object first', true);
  showProgress({
    title: 'Hollowing',
    text: 'Shelling on a worker thread… (cancel any time)',
    indeterminate: true,
    onCancel: () => cancelCsg(),
  });
  try {
    const res = await hollowSelectedAsync(viewer, sceneManager, {
      thicknessPct: parseFloat($('hollow-thickness').value) || 2,
      drains: $('hollow-drains').checked,
      drainCount: parseInt($('hollow-drain-count').value, 10) || 4,
      drainRadiusPct: parseFloat($('hollow-drain-radius').value) || 1,
    });
    setStatus($('hollow-status'),
      `Hollowed — ${res.triangles.toLocaleString()} triangles (was ${res.trianglesBefore.toLocaleString()})`);
  } catch (e) {
    if (e.message === 'cancelled') {
      setStatus($('hollow-status'), 'Hollow cancelled');
    } else {
      setStatus($('hollow-status'), `Hollow failed: ${e.message}`, true);
    }
  } finally {
    hideProgress();
  }
});

// ---------------------------------------------------------------------------
// Wire: Build — nesting / layout
// ---------------------------------------------------------------------------
const syncNestPlateFields = () => {
  show($('nest-plate-fields'), !$('nest-autofit').checked);
};
$('nest-autofit').addEventListener('change', syncNestPlateFields);
syncNestPlateFields();

// "Next layout" cycles the sort order so re-packing yields a different
// arrangement from the same parts.
let nestVariantIndex = 0;

const runNest = () => {
  try {
    const res = nestObjects(sceneManager, {
      autoFit: $('nest-autofit').checked,
      plateWidth: parseFloat($('nest-plate-width').value) || 8,
      plateDepth: parseFloat($('nest-plate-depth').value) || 8,
      partClearance: parseFloat($('nest-clearance').value) || 0,
      borderClearance: parseFloat($('nest-border').value) || 0,
      allowRotate: $('nest-rotate').checked,
      sortVariant: SORT_VARIANTS[nestVariantIndex],
    });
    const overflowNote = res.overflow > 0
      ? ` — ${res.overflow} part${res.overflow > 1 ? 's' : ''} overflowed the plate`
      : '';
    setStatus($('nest-status'),
      `Nested ${res.placed} part${res.placed > 1 ? 's' : ''} on a ${res.plate.width.toFixed(1)}×${res.plate.depth.toFixed(1)} plate (${res.variant})${overflowNote}`);
  } catch (e) {
    setStatus($('nest-status'), `Nest failed: ${e.message}`, true);
  }
};

$('btn-nest').addEventListener('click', runNest);
$('btn-nest-next').addEventListener('click', () => {
  nestVariantIndex = (nestVariantIndex + 1) % SORT_VARIANTS.length;
  runNest();
});

// ---------------------------------------------------------------------------
// Wire: Build — support generation
// ---------------------------------------------------------------------------
$('btn-supports').addEventListener('click', () => {
  if (!viewer.selected) return setStatus($('support-status'), 'Select an object first', true);
  setStatus($('support-status'), 'Generating supports…');
  setTimeout(async () => {
    try {
      const res = await (desktopEngine() ? options=>prepareMesh(sceneManager,"supports",options) : options=>generateSupports(sceneManager,options))( {
        angleDeg: parseFloat($('support-angle').value) || 45,
        spacingPct: parseFloat($('support-spacing').value) || 6,
        radiusPct: parseFloat($('support-radius').value) || 2.5,
      });
      if (res.pillars === 0) {
        setStatus($('support-status'),
          res.overhangSamples === 0
            ? 'No overhangs found at this angle — lower the support angle.'
            : 'No pillars needed (overhangs too close to the bed).');
      } else {
        setStatus($('support-status'),
          `Added ${res.pillars} support pillar${res.pillars > 1 ? 's' : ''} (${res.triangles.toLocaleString()} triangles) as a separate object`);
      }
    } catch (e) {
      setStatus($('support-status'), `Support failed: ${e.message}`, true);
    }
  }, 30);
});

// ---------------------------------------------------------------------------
// Wire: Build — inflate / deflate
// ---------------------------------------------------------------------------
$('btn-inflate').addEventListener('click', () => {
  if (!viewer.selected) return setStatus($('inflate-status'), 'Select an object first', true);
  const amountPct = parseFloat($('inflate-amount').value);
  if (!Number.isFinite(amountPct) || amountPct === 0) {
    return setStatus($('inflate-status'), 'Set a non-zero inflate/deflate amount', true);
  }
  setStatus($('inflate-status'), amountPct > 0 ? 'Inflating…' : 'Deflating…');
  setTimeout(() => {
    try {
      const res = inflateSelected(sceneManager, { amountPct });
      const dir = amountPct > 0 ? 'Inflated' : 'Deflated';
      setStatus($('inflate-status'),
        `${dir} by ${Math.abs(amountPct)}% — ${res.triangles.toLocaleString()} triangles`);
    } catch (e) {
      setStatus($('inflate-status'), `Inflate failed: ${e.message}`, true);
    }
  }, 30);
});

// ---------------------------------------------------------------------------
// Wire: Build — densify
// ---------------------------------------------------------------------------
$('btn-densify').addEventListener('click', () => {
  if (!viewer.selected) return setStatus($('densify-status'), 'Select an object first', true);
  const levels = parseInt($('densify-levels').value, 10) || 1;
  setStatus($('densify-status'), `Densifying (×${Math.pow(4, levels)})…`);
  setTimeout(async () => {
    try {
      const res = await (desktopEngine() ? options=>prepareMesh(sceneManager,"subdivide",options) : options=>densifySelected(sceneManager,options))( { levels });
      setStatus($('densify-status'),
        `Densified — ${res.triangles.toLocaleString()} triangles (was ${res.trianglesBefore.toLocaleString()})`);
    } catch (e) {
      setStatus($('densify-status'), `Densify failed: ${e.message}`, true);
    }
  }, 30);
});

// ---------------------------------------------------------------------------
// Wire: Build — parametric box + lid
// ---------------------------------------------------------------------------
$('btn-pbox').addEventListener('click', () => {
  const num = (id) => parseFloat($(id).value);
  const width = num('pbox-width');
  const depth = num('pbox-depth');
  const height = num('pbox-height');
  const wallThickness = num('pbox-wall');
  const clearance = num('pbox-clearance');
  const lid = $('pbox-lid').checked;

  setStatus($('pbox-status'), 'Building box…');
  setTimeout(() => {
    try {
      const res = createParametricBox(sceneManager, {
        width, depth, height, wallThickness, clearance, lid,
      });
      const parts = [`box ${res.boxTriangles.toLocaleString()} tris`];
      if (res.lidTriangles) parts.push(`lid ${res.lidTriangles.toLocaleString()} tris`);
      setStatus($('pbox-status'), `Built ${res.width}×${res.depth}×${res.height} — ${parts.join(', ')}`);
    } catch (e) {
      setStatus($('pbox-status'), `Box failed: ${e.message}`, true);
    }
  }, 30);
});

// ---------------------------------------------------------------------------
// Wire: Build — parametric cap
// ---------------------------------------------------------------------------
$('btn-pcap').addEventListener('click', () => {
  const num = (id) => parseFloat($(id).value);
  setStatus($('pcap-status'), 'Building cap…');
  setTimeout(() => {
    try {
      const res = createParametricCap(sceneManager, {
        diameter: num('pcap-diameter'),
        height: num('pcap-height'),
        wallThickness: num('pcap-wall'),
        topThickness: num('pcap-top'),
      });
      setStatus($('pcap-status'),
        `Built cap ⌀${res.diameter}×${res.height} — ${res.triangles.toLocaleString()} triangles`);
    } catch (e) {
      setStatus($('pcap-status'), `Cap failed: ${e.message}`, true);
    }
  }, 30);
});

$('btn-undo').addEventListener('click', () => sceneManager.undo());
$('btn-redo').addEventListener('click', () => sceneManager.redo());

window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    sceneManager.undo();
  } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
    e.preventDefault();
    sceneManager.redo();
  } else if (e.key === 'Delete' && viewer.selected) {
    sceneManager.deleteSelected();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openPalette();
  } else if (e.key === 'Escape' && !timelineModal.classList.contains('hidden')) {
    closeTimeline();
  }
});

// ---------------------------------------------------------------------------
// Wire: Render — material panel
// ---------------------------------------------------------------------------
function populateMaterialPresets() {
  const sel = $('pbr-preset');
  sel.innerHTML = '';
  let groupEl = null;
  let currentGroup = null;
  for (const p of listMaterialPresets()) {
    if (p.group !== currentGroup) {
      currentGroup = p.group;
      groupEl = document.createElement('optgroup');
      groupEl.label = p.group;
      sel.appendChild(groupEl);
    }
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    groupEl.appendChild(opt);
  }
  const custom = document.createElement('option');
  custom.value = PBRPresets.CUSTOM;
  custom.textContent = 'Custom…';
  sel.appendChild(custom);
  sel.value = materials.preset;
}
populateMaterialPresets();

$('material-mode').addEventListener('change', () => {
  materials.setMode($('material-mode').value);
  show($('pbr-preset-field'), $('material-mode').value === MaterialModes.PBR);
  viewer.applyMaterial();
});

$('pbr-preset').addEventListener('change', () => {
  materials.setPreset($('pbr-preset').value);
  show($('custom-material'), $('pbr-preset').value === PBRPresets.CUSTOM);
  viewer.applyMaterial();
});

for (const id of ['custom-low-color', 'custom-medium-color', 'custom-high-color',
  'custom-roughness', 'custom-metalness']) {
  $(id).addEventListener('input', () => {
    materials.setCustom({
      low: $('custom-low-color').value,
      medium: $('custom-medium-color').value,
      high: $('custom-high-color').value,
      roughness: parseFloat($('custom-roughness').value),
      metalness: parseFloat($('custom-metalness').value),
    });
    viewer.applyMaterial();
  });
}

// ---------------------------------------------------------------------------
// Wire: Render — lighting panel
// ---------------------------------------------------------------------------
function populateLightingPresets() {
  const sel = $('lighting-preset');
  sel.innerHTML = '';
  let groupEl = null;
  let currentGroup = null;
  for (const p of LIGHTING_PRESETS) {
    if (p.group !== currentGroup) {
      currentGroup = p.group;
      groupEl = document.createElement('optgroup');
      groupEl.label = p.group;
      sel.appendChild(groupEl);
    }
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    groupEl.appendChild(opt);
  }
}
populateLightingPresets();

$('lighting-preset').addEventListener('change', () => refreshAll());

$('btn-custom-env').addEventListener('click', async () => {
  const path = await pickImageFile();
  if (!path) return;
  setStatus($('lighting-status'), 'Loading environment…');
  try {
    customEnvPath = path;
    customEnvDataUrl = await fileToDataUrl(path);
    await lighting.setCustomEnv(customEnvDataUrl);
    const v = parseFloat($('envmap-intensity').value);
    materials.setEnv(lighting.envMap, v);
    viewer.applyMaterial();
    setStatus($('lighting-status'), `Custom environment: ${baseName(path)}`);
    if ($('env-use-as-bg').checked) {
      bgImagePath = path;
      bgImageDataUrl = customEnvDataUrl;
      $('bg-image-info').textContent = baseName(path);
      $('background-type').value = BackgroundTypes.IMAGE;
      show($('bg-image'), true);
      show($('bg-flat'), false);
      show($('bg-gradient'), false);
      await background.setImage(bgImageDataUrl);
    }
  } catch (e) {
    setStatus($('lighting-status'), `Failed: ${e.message}`, true);
  }
});

$('envmap-intensity').addEventListener('input', () => {
  const v = parseFloat($('envmap-intensity').value);
  lighting.setIntensity(v);
  materials.setEnv(lighting.envMap, v);
  viewer.applyMaterial();
});

$('lighting-orientation').addEventListener('input', () => {
  lighting.setOrientation((parseFloat($('lighting-orientation').value) * Math.PI) / 180);
});

$('tone-mapping').addEventListener('change', () => {
  viewer.setToneMapping($('tone-mapping').value);
});

$('exposure').addEventListener('input', () => {
  viewer.setExposure(parseFloat($('exposure').value));
});

$('ao-enabled').addEventListener('change', () => {
  viewer.setAO($('ao-enabled').checked);
});

$('ao-radius').addEventListener('input', () => {
  viewer.setAORadius(parseFloat($('ao-radius').value));
});

$('ao-strength').addEventListener('input', () => {
  viewer.setAOStrength(parseFloat($('ao-strength').value));
});

$('ground-shadow').addEventListener('change', () => {
  viewer.setGroundShadow($('ground-shadow').checked);
});

// ---------------------------------------------------------------------------
// Wire: Render — background panel
// ---------------------------------------------------------------------------
$('background-type').addEventListener('change', () => {
  const t = $('background-type').value;
  show($('bg-flat'), t === BackgroundTypes.FLAT);
  show($('bg-gradient'), t === BackgroundTypes.GRADIENT);
  show($('bg-image'), t === BackgroundTypes.IMAGE);
  background.setType(t);
});

$('btn-bg-image').addEventListener('click', async () => {
  const path = await pickImageFile();
  if (!path) return;
  setStatus($('bg-image-info'), 'Loading image…');
  try {
    bgImagePath = path;
    bgImageDataUrl = await fileToDataUrl(path);
    $('bg-image-info').textContent = baseName(path);
    await background.setImage(bgImageDataUrl);
  } catch (e) {
    $('bg-image-info').textContent = `Failed: ${e.message}`;
  }
});

$('bg-fit').addEventListener('change', () => {
  background.setFit($('bg-fit').value);
});

// Re-crop cover/contain image backgrounds when the viewport changes.
window.addEventListener('resize', () => background.apply());

for (const id of ['bg-flat-color', 'bg-border-color', 'bg-center-color']) {
  $(id).addEventListener('input', () => {
    background.setColors({
      flatColor: $('bg-flat-color').value,
      borderColor: $('bg-border-color').value,
      centerColor: $('bg-center-color').value,
    });
  });
}

// ---------------------------------------------------------------------------
// Wire: Render — export panel
// ---------------------------------------------------------------------------
function videoOptionsFromUI() {
  const size = $('v360-size').value;
  let width, height;
  if (size === '720p') { width = 1280; height = 720; }
  else if (size === '1080p') { width = 1920; height = 1080; }
  return {
    duration: parseInt($('v360-duration').value, 10) || 10,
    fps: parseInt($('v360-fps').value, 10) || 30,
    width,
    height,
  };
}

$('btn-screenshot').addEventListener('click', async () => {
  if (!viewer.model) return setStatus($('export-status'), 'Load a model first', true);
  const scale = parseFloat($('screenshot-scale').value) || 1;
  setStatus($('export-status'), scale > 1 ? `Capturing at ${scale}x…` : 'Capturing…');
  try {
    const saved = await takeScreenshot(viewer, currentModelName, scale);
    setStatus($('export-status'), saved ? `Saved: ${saved}` : 'Cancelled');
  } catch (e) {
    setStatus($('export-status'), `Failed: ${e.message}`, true);
  }
});

$('btn-video360').addEventListener('click', async () => {
  if (!viewer.model) return setStatus($('export-status'), 'Load a model first', true);
  const btn = $('btn-video360');
  btn.disabled = true;
  setStatus($('export-status'), 'Rendering 360…');
  try {
    const saved = await create360Video(viewer, currentModelName, {
      ...videoOptionsFromUI(),
      onProgress: (r) => setStatus($('export-status'), `Rendering 360… ${Math.round(r * 100)}%`),
    });
    setStatus($('export-status'), saved ? `Saved: ${saved}` : 'Cancelled');
  } catch (e) {
    setStatus($('export-status'), `Failed: ${e.message}`, true);
  } finally {
    btn.disabled = false;
  }
});

// ---------------------------------------------------------------------------
// Wire: Render — presets panel
// ---------------------------------------------------------------------------
async function refreshPresetList() {
  try {
    const names = await listPresets();
    const sel = $('preset-select');
    sel.innerHTML = '';
    for (const n of names) {
      const opt = document.createElement('option');
      opt.value = n;
      opt.textContent = n;
      sel.appendChild(opt);
    }
  } catch (e) {
    setStatus($('preset-status'), `Failed to list presets: ${e.message}`, true);
  }
}

$('btn-save-preset').addEventListener('click', async () => {
  const name = prompt('Preset name:');
  if (!name) return;
  try {
    await savePreset(name.trim(), capturePresetState(name.trim()));
    await refreshPresetList();
    $('preset-select').value = name.trim();
    setStatus($('preset-status'), `Saved "${name.trim()}"`);
  } catch (e) {
    setStatus($('preset-status'), `Failed: ${e.message}`, true);
  }
});

$('btn-load-preset').addEventListener('click', async () => {
  const name = $('preset-select').value;
  if (!name) return setStatus($('preset-status'), 'Select a preset first', true);
  try {
    const state = await loadPreset(name);
    await applyPresetState(state);
    setStatus($('preset-status'), `Loaded "${name}"`);
  } catch (e) {
    setStatus($('preset-status'), `Failed: ${e.message}`, true);
  }
});

$('btn-delete-preset').addEventListener('click', async () => {
  const name = $('preset-select').value;
  if (!name) return setStatus($('preset-status'), 'Select a preset first', true);
  if (!confirm(`Delete preset "${name}"?`)) return;
  try {
    await deletePreset(name);
    await refreshPresetList();
    setStatus($('preset-status'), `Deleted "${name}"`);
  } catch (e) {
    setStatus($('preset-status'), `Failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: Render — batch panel
// ---------------------------------------------------------------------------
$('btn-batch-folder').addEventListener('click', async () => {
  const folder = await pickFolder();
  if (!folder) return;
  batchFolder = folder;
  $('batch-folder-info').textContent = folder;
  try {
    const models = await listModelsInFolder(folder);
    setStatus($('batch-status'), `${models.length} model(s) found`);
  } catch (e) {
    setStatus($('batch-status'), `Failed: ${e.message}`, true);
  }
});

function shotSettings(force=false){
  if(!force && !$('shot-enabled').checked)return null;
  const views=[...new Set($('shot-views').value.trim().toLowerCase().split(/[, ]+/))];
  const size=+$('shot-size').value;
  const prefix=$('shot-prefix').value.trim();
  if(!views.every(v=>['front','back','left','right','top','bottom','iso'].includes(v)))
    throw Error('Choose front, back, left, right, top, bottom or iso');
  if(!Number.isInteger(size)||size<256||size>4096||!/^[a-zA-Z0-9_-]*$/.test(prefix))throw Error('Check size and file prefix');
  const height=Number($('shot-height').value)||size;
  if(!Number.isInteger(height)||height<256||height>4096)throw Error('Choose a height between 256 and 4096');
  return {views,size,height,prefix:prefix?prefix+'-':''};
}
for(const op of ['save','load'])$('shot-'+op).onclick=async()=>{
  try{
    const key='studio.shots.'+$('shot-name').value.trim();
    if(op==='save'){
      localStorage.setItem(key,JSON.stringify({shots:shotSettings(true),appearance:capturePresetState('shots'),
        video:['v360-duration','v360-size','v360-fps'].map(id=>[id,$(id).value]),
        actions:Array.from($('batch-actions').selectedOptions,o=>o.value)}));
    }else{
      const template=JSON.parse(localStorage.getItem(key));
      if(!template)throw Error('Unknown shot list');
      await applyPresetState(template.appearance);
      for(const [id,v] of template.video||[])$(id).value=v;
      if(template.actions)for(const opt of $('batch-actions').options)opt.selected=template.actions.includes(opt.value);
      $('shot-size').value=template.shots.size;
      $('shot-height').value=template.shots.height===template.shots.size?'':template.shots.height??'';
      $('shot-views').value=template.shots.views.join(', ');
      $('shot-prefix').value=template.shots.prefix.slice(0,-1);
    }
    $('shot-enabled').checked=true;
    setStatus($('batch-status'),op==='save'?'Shot list saved':'Shot list loaded');
  }catch(e){setStatus($('batch-status'),e.message,true);}
};

async function showBatchHistory() {
  let history;
  try { history = await batchHistory(); }
  catch (error) { $('batch-history').textContent = 'Cannot read batch history: ' + error; return; }
  $('batch-history').textContent = history.map(job => {
    const states = Object.values(job.items);
    return [new Date(job.started).toLocaleString(), job.output,
      states.filter(s => s === 'done').length + ' done, ' + states.filter(s => s === 'failed').length + ' failed'].join('\n');
  }).join('\n\n') || 'No batches yet';
}
showBatchHistory();
$('btn-batch-run').addEventListener('click', async () => {
  const folder = batchFolder;
  if (!batchFolder) return setStatus($('batch-status'), 'Choose a folder first', true);
  const actions = Array.from($('batch-actions').selectedOptions).map((o) => o.value);
  if (actions.length === 0) return setStatus($('batch-status'), 'Select at least one action', true);

  const btn = $('btn-batch-run');
  btn.disabled = true;
  show($('batch-progress'), true);
  const fill = $('batch-progress-fill');
  const text = $('batch-progress-text');
  batchAbort = new AbortController();

  let done = 0;
  let total = 0;
  let errors = 0;
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;left:-4096px;width:1600px;height:1200px';
  document.body.append(container);
  let batchViewer, batchLights;
  try {
    batchViewer = new Viewer(container);
    batchViewer.init();
    batchViewer.importScale = viewer.importScale;
    const batchMaterials = new MaterialManager();
    batchLights = new LightingManager(batchViewer.renderer, batchViewer.scene);
    const batchBackground = new BackgroundManager(batchViewer.scene);
    batchViewer.setMaterialProvider(batchMaterials.getProvider());
    await applyAppearance(batchViewer, batchMaterials, batchLights, batchBackground);
    const videoOptions = videoOptionsFromUI();
    const shots=shotSettings();
    const worker=+$('batch-worker').value, count=+$('batch-workers').value;
    const models=partition(await listModelsInFolder(folder),worker,count);
    const settings=[capturePresetState('batch'), videoOptions, batchViewer.importScale,shots];
    if (count>1) settings.push({worker,count});
    const job = await prepareBatch(folder, models, actions, $('batch-mode').value,settings);
    total = job.models.length;
    setStatus($('batch-status'), `Running batch on ${total} model(s)…`);

    await runBatch({
      ...job, folder, shots,
      gpuBytes: Math.max(0, Math.min(131072,+$('batch-gpu').value))*1048576,
      reserveBytes: Math.max(0, Math.min(65536, +$('batch-reserve').value)) * 1048576,
      maxBytes: Math.max(1,Math.min(2048,+$('batch-limit').value||256))*1048576,
      actions,
      viewer: batchViewer,
      videoOptions,
      signal: batchAbort.signal,
      onModelStart: (model, i, n) => {
        text.textContent = `(${i + 1}/${n}) ${model.name}`;
        fill.style.width = `${(i / n) * 100}%`;
      },
      onModelProgress: (model, i, n, phase, ratio) => {
        const overall = ((i + ratio) / n) * 100;
        fill.style.width = `${overall}%`;
        if (phase === 'video360') {
          text.textContent = `(${i + 1}/${n}) ${model.name} — 360 ${Math.round(ratio * 100)}%`;
        }
      },
      onModelDone: (model, i, n) => {
        done++;
        fill.style.width = `${((i + 1) / n) * 100}%`;
      },
      onModelError: (model, i, n, e) => {
        done++;
        errors++;
        console.error(`[batch] ${model.name} failed:`, e);
      },
    });

    if (batchAbort.signal.aborted) {
      setStatus($('batch-status'), `Batch cancelled (${done}/${total} done)`);
    } else {
      setStatus($('batch-status'),
        `Batch complete: ${done - errors}/${total} succeeded, ${errors} failed. Outputs saved in ${job.outputFolder}`);
    }
  } catch (e) {
    setStatus($('batch-status'), `Batch stopped: ${e.message ?? e}`, true);
  } finally {
    btn.disabled = false;
    batchLights?.dispose();
    batchViewer?.dispose();
    container.remove();
    batchAbort = null;
    showBatchHistory();
    setTimeout(() => show($('batch-progress'), false), 3000);
  }
});

// ---------------------------------------------------------------------------
// Wire: Texture section
// ---------------------------------------------------------------------------
{
  const sel = $('texture-pattern');
  for (const p of PatternList) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    sel.appendChild(opt);
  }
  const proj = $('texture-projection');
  for (const p of ProjectionModes) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    proj.appendChild(opt);
  }
}

// ---------------------------------------------------------------------------
// Wire: Texture — Intelligent Paint (feature: intelligent paint)
// ---------------------------------------------------------------------------
function syncPaintParams() {
  const mode = $('paint-mode').value;
  const isRadius = mode === 'brush' || mode === 'eraser';
  show($('paint-brush-fields'), isRadius);
  // Surface angle applies to smooth + smart fills; the snap checkbox is
  // smart-only but lives in the same group.
  show($('paint-smart-fields'), mode === 'smart' || mode === 'smooth');
}
$('paint-mode').addEventListener('change', syncPaintParams);
syncPaintParams();

$('btn-paint-clear').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('paint-status'), 'Select an object first', true);
  let cleared = 0;
  sceneManager.mutate(() => {
    sel.traverse((obj) => {
      if (obj.isMesh && hasPaint(obj)) cleared += clearPaint(obj);
    });
  });
  // Re-run the provider: meshes without a color attribute fall back to their
  // normal material (matColor / PBR / global).
  viewer.applyMaterial();
  setStatus($('paint-status'), cleared ? `Cleared paint (${cleared} faces)` : 'No paint to clear');
});

function setTextureSource(canvas) {
  textureSource = { canvas, heightmap: canvasToHeightmap(canvas) };
  // Draw the preview.
  const preview = $('texture-preview');
  const ctx = preview.getContext('2d');
  ctx.clearRect(0, 0, preview.width, preview.height);
  ctx.drawImage(canvas, 0, 0, preview.width, preview.height);
  setStatus($('texture-status'), `Source: ${canvas.width}×${canvas.height}`);
}

$('texture-pattern').addEventListener('change', () => {
  setTextureSource(renderPattern($('texture-pattern').value));
});

$('btn-texture-image').addEventListener('click', async () => {
  const path = await pickImageFile();
  if (!path) return;
  setStatus($('texture-status'), 'Loading image…');
  try {
    const dataUrl = await fileToDataUrl(path);
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    setTextureSource(canvas);
  } catch (e) {
    setStatus($('texture-status'), `Failed: ${e.message}`, true);
  }
});

$('btn-texture-use-text').addEventListener('click', () => {
  const text = $('texture-text').value.trim();
  if (!text) return setStatus($('texture-status'), 'Type some text first', true);
  const imageData = textToImageData(text, { fontSize: 128 });
  const canvas = document.createElement('canvas');
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  canvas.getContext('2d').putImageData(imageData, 0, 0);
  setTextureSource(canvas);
});

function textureLayerOptions() {
  return {
    heightmap: textureSource.heightmap,
    mode: $('texture-projection').value,
    scale: parseFloat($('texture-scale').value) || 1,
    offset: [parseFloat($('texture-offset-u').value) || 0, parseFloat($('texture-offset-v').value) || 0],
  };
}

function refreshDensityInfo() {
  const obj = viewer.selected;
  if (!obj) {
    $('density-info').textContent = '';
    return;
  }
  let tris = 0;
  eachMesh(obj, (mesh) => { tris += triangleCount(mesh.geometry); });
  $('density-info').textContent = `${tris.toLocaleString()} triangles selected`;
}

$('btn-texture-preview').addEventListener('click', () => {
  const obj = viewer.selected;
  if (!obj) return setStatus($('texture-apply-status'), 'Select an object first', true);
  if (!textureSource) return setStatus($('texture-apply-status'), 'Pick a texture source first', true);
  try {
    const targetEdge = parseFloat($('texture-target-edge').value) || 0.02;
    const decimatePct = parseInt($('texture-decimate').value, 10) || 0;
    const amplitude = parseFloat($('texture-amplitude').value) || 0.08;
    const symmetric = $('texture-symmetric').checked;
    const layer = textureLayerOptions();

    if (!textureBaseState) textureBaseState = captureScene(viewer);

    sceneManager.mutate(() => {
      eachMesh(obj, (mesh) => {
        let geo = mesh.geometry;
        // 0. Weld the triangle soup into a watertight mesh with shared,
        //    smooth vertex normals. STL/OBJ imports are unshared per-triangle
        //    vertices; displacing those pushes neighbours apart and tears the
        //    surface into faceted scars. Welding first makes displacement
        //    continuous and clean.
        repairMesh(geo);
        // 1. Subdivide so fine detail has vertices to land on.
        let edge = averageEdgeLength(geo);
        let iters = 0;
        while (edge > targetEdge && iters < 6) {
          const next = subdivideGeometry(geo, 1);
          geo.dispose();
          geo = next;
          iters++;
          edge /= 2;
        }
        mesh.geometry = geo;
        // 2. Displace along normals.
        applyDisplacement(geo, [layer], { amplitude, symmetric });
        // 3. Optionally decimate back down.
        if (decimatePct > 0) {
          const tris = triangleCount(geo);
          const target = Math.max(12, Math.round(tris * (1 - decimatePct / 100)));
          const dec = decimateGeometry(geo, target);
          geo.dispose();
          mesh.geometry = dec;
        }
      });
    });
    refreshDensityInfo();
    setStatus($('texture-apply-status'), 'Preview applied (Cancel to revert)');
  } catch (e) {
    setStatus($('texture-apply-status'), `Preview failed: ${e.message}`, true);
  }
});

$('btn-texture-cancel').addEventListener('click', () => {
  if (!textureBaseState) return setStatus($('texture-apply-status'), 'Nothing to cancel', true);
  restoreScene(viewer, textureBaseState);
  textureBaseState = null;
  refreshObjectList();
  refreshDensityInfo();
  setStatus($('texture-apply-status'), 'Preview reverted');
});

$('btn-texture-export').addEventListener('click', async () => {
  const obj = viewer.selected;
  if (!obj) return setStatus($('texture-apply-status'), 'Select an object first', true);
  try {
    setStatus($('texture-apply-status'), 'Exporting STL…');
    const bytes = await exportSTL(obj, bedMmPerUnit());
    const name = `${obj.userData.sceneName || obj.name || 'model'}.stl`;
    const saved = await saveOutputFile(name, bytes);
    setStatus($('texture-apply-status'), saved ? `Saved: ${saved}` : 'Cancelled');
  } catch (e) {
    setStatus($('texture-apply-status'), `Export failed: ${e.message}`, true);
  }
});

// ===========================================================================
// Feature batch 2 wiring
// ===========================================================================

// ---------------------------------------------------------------------------
// Wire: Build — align & distribute (feature: align/distribute)
// ---------------------------------------------------------------------------
function alignSelection(axis, mode) {
  const list = viewer.getSelectedList();
  const reference = $('align-reference-world').checked ? 'world' : 'selection';
  if (list.length < 2 && reference === 'selection') {
    return setStatus($('align-status'), 'Select 2+ objects (Ctrl+click)', true);
  }
  try {
    sceneManager.mutate(() => {
      alignObjects(list, axis, mode, reference);
    }, 'Align');
    setStatus($('align-status'), `Aligned ${list.length} object(s) on ${axis.toUpperCase()} (${mode})`);
  } catch (e) {
    setStatus($('align-status'), `Align failed: ${e.message}`, true);
  }
}
for (const axis of ['x', 'y', 'z']) {
  for (const mode of ['min', 'center', 'max']) {
    const btn = $(`btn-align-${axis}-${mode === 'min' ? 'min' : mode === 'center' ? 'center' : 'max'}`);
    if (btn) btn.addEventListener('click', () => alignSelection(axis, mode));
  }
}
$('btn-distribute-x').addEventListener('click', () => {
  const list = viewer.getSelectedList();
  if (list.length < 3) return setStatus($('align-status'), 'Select 3+ objects to distribute', true);
  sceneManager.mutate(() => { distributeObjects(list, 'x'); }, 'Distribute');
  setStatus($('align-status'), `Distributed ${list.length} objects on X`);
});
$('btn-distribute-z').addEventListener('click', () => {
  const list = viewer.getSelectedList();
  if (list.length < 3) return setStatus($('align-status'), 'Select 3+ objects to distribute', true);
  sceneManager.mutate(() => { distributeObjects(list, 'z'); }, 'Distribute');
  setStatus($('align-status'), `Distributed ${list.length} objects on Z`);
});
$('btn-center-xz').addEventListener('click', () => {
  const list = viewer.getSelectedList();
  if (!list.length) return setStatus($('align-status'), 'Select objects first', true);
  sceneManager.mutate(() => { centerObjects(list, ['x', 'z']); }, 'Center');
  setStatus($('align-status'), `Centered ${list.length} object(s) on the origin`);
});

// ---------------------------------------------------------------------------
// Wire: Build — mirror (feature: mirror)
// ---------------------------------------------------------------------------
function mirrorSelected(obj, axis, through) {
  try {
    let report = null;
    sceneManager.mutate(() => {
      report = mirrorObject(obj, axis, { through });
    }, 'Mirror');
    setStatus($('mirror-status'),
      `Mirrored ${report.meshes} mesh(es), ${report.triangles.toLocaleString()} triangles`);
  } catch (e) {
    setStatus($('mirror-status'), `Mirror failed: ${e.message}`, true);
  }
}
$('btn-mirror').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('mirror-status'), 'Select an object first', true);
  mirrorSelected(sel, $('mirror-axis').value, $('mirror-through').value);
});
$('btn-mirror-copy').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('mirror-status'), 'Select an object first', true);
  try {
    let copy = null;
    sceneManager.mutate(() => {
      copy = makeMirroredCopy(sel, $('mirror-axis').value, { through: $('mirror-through').value });
      viewer.addObject(copy, copy.name, { normalize: false });
    }, 'Mirror copy');
    setStatus($('mirror-status'), `Mirrored copy added: ${copy.name}`);
  } catch (e) {
    setStatus($('mirror-status'), `Mirror copy failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: Build — array (feature: array)
// ---------------------------------------------------------------------------
$('array-type').addEventListener('change', () => {
  const t = $('array-type').value;
  show($('array-linear-fields'), t === 'linear');
  show($('array-radial-fields'), t === 'radial');
  show($('array-stack-fields'), t === 'stack');
});
$('btn-array-generate').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('array-status'), 'Select an object first', true);
  const type = $('array-type').value;
  const count = parseInt($('array-count').value, 10) || 4;
  try {
    let copies = [];
    if (type === 'linear') {
      copies = linearArray(sel, {
        count,
        step: {
          x: parseFloat($('array-step-x').value) || 0,
          y: parseFloat($('array-step-y').value) || 0,
          z: parseFloat($('array-step-z').value) || 0,
        },
      });
    } else if (type === 'radial') {
      const radius = parseFloat($('array-radial-radius').value) || 0;
      copies = radialArray(sel, {
        count,
        angleDeg: parseFloat($('array-radial-angle').value) || 360,
        radius: radius || null,
        axis: $('array-radial-axis').value,
      });
    } else {
      copies = stackArray(sel, { count, gap: parseFloat($('array-stack-gap').value) || 0 });
    }
    if (!copies.length) return setStatus($('array-status'), 'Nothing to generate', true);
    sceneManager.mutate(() => {
      for (const c of copies) viewer.addObject(c, c.name, { normalize: false, select: false });
    }, 'Array');
    setStatus($('array-status'), `Added ${copies.length} copies`);
  } catch (e) {
    setStatus($('array-status'), `Array failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: Build — exploded view (feature: exploded view)
// ---------------------------------------------------------------------------
// Non-destructive: the assembled positions are captured once when the spread
// first goes above 0 (and made undoable), then every slider move restores the
// originals and re-applies offsets computed from them.
let explodeState = null; // { originalPositions: Map<object, Vector3> }
$('explode-factor').addEventListener('input', () => {
  const factor = parseFloat($('explode-factor').value) || 0;
  const objects = viewer.getObjects();
  if (factor === 0) {
    if (explodeState) {
      restoreExplode(objects, explodeState.originalPositions);
      explodeState = null;
      sceneManager.modelBBoxRefresh();
      setStatus($('explode-status'), 'Reassembled');
    }
    return;
  }
  if (!explodeState) {
    // Capture the assembled state once so Undo reassembles the scene.
    sceneManager.history.push(captureScene(viewer), 'Explode');
    const originalPositions = new Map();
    for (const obj of objects) originalPositions.set(obj, obj.position.clone());
    explodeState = { originalPositions };
    refreshHistoryStatus();
  }
  restoreExplode(objects, explodeState.originalPositions);
  const offsets = computeExplodeOffsets(objects, factor);
  applyExplode(objects, offsets);
  sceneManager.modelBBoxRefresh();
  setStatus($('explode-status'), `Spread ${Math.round(factor * 100)}%`);
});
$('btn-explode-reset').addEventListener('click', () => {
  $('explode-factor').value = '0';
  $('explode-factor').dispatchEvent(new Event('input'));
});

// ---------------------------------------------------------------------------
// Wire: Build — capped section (feature: capped section)
// ---------------------------------------------------------------------------
$('btn-section-cap').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('section-cap-status'), 'Select an object first', true);
  showProgress({ title: 'Capped section', text: 'Cutting and capping via CSG…', indeterminate: true });
  nextFrame().then(() => {
    try {
      const mesh = cappedSectionMesh(sel, {
        axis: $('section-axis').value,
        fraction: parseFloat($('section-fraction').value),
        keep: $('section-keep').value,
      });
      sceneManager.mutate(() => {
        viewer.addObject(mesh, 'Section', { normalize: false });
      });
      hideProgress();
      setStatus($('section-cap-status'), 'Capped section added to the scene');
    } catch (e) {
      hideProgress();
      setStatus($('section-cap-status'), `Section failed: ${e.message}`, true);
    }
  });
});

// ---------------------------------------------------------------------------
// Wire: Build — auto-repair + voxel remesh (features: auto-repair, remesh)
// ---------------------------------------------------------------------------
$('btn-auto-repair').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('modify-status'), 'Select an object first', true);
  try {
    let report = null;
    sceneManager.mutate(() => {
      eachMesh(sel, (mesh) => {
        const g = mesh.geometry;
        if (!g || !g.getAttribute('position')) return;
        const r = autoRepairGeometry(g);
        report = report || { welded: 0, degenerate: 0, holes: 0, meshes: 0 };
        report.welded += r.welded;
        report.degenerate += r.degenerate;
        report.holes += r.holes.loopsFilled;
        report.meshes++;
      });
    }, 'Auto-repair');
    setStatus($('modify-status'), report
      ? `Repaired ${report.meshes} mesh(es): ${report.welded} verts welded, ${report.degenerate} degenerate removed, ${report.holes} holes filled`
      : 'Nothing to repair');
  } catch (e) {
    setStatus($('modify-status'), `Repair failed: ${e.message}`, true);
  }
});

$('btn-voxel-remesh').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('modify-status'), 'Select an object first', true);
  const resolution = parseInt($('remesh-resolution').value, 10) || 48;
  showProgress({ title: 'Voxel remesh', text: 'Voxelising and rebuilding surface…', indeterminate: true });
  nextFrame().then(() => {
    try {
      const baked = bakeWorldGeometry(sel);
      if (!baked) throw new Error('Object has no meshes');
      const remeshed = voxelRemesh(baked, { resolution, smoothIterations: 2 });
      baked.dispose();
      sceneManager.mutate(() => {
        const replacement = new THREE.Mesh(remeshed, new THREE.MeshStandardMaterial({
          color: 0xb8c4d8, roughness: 0.55, metalness:0.05,
        }));
        replacement.name = sel.name;
        replacement.userData.sceneName = sel.userData.sceneName;
        if (sel.userData.matColor) replacement.userData.matColor = sel.userData.matColor;
        replacement.castShadow = true;
        replacement.receiveShadow = true;
        const old = sel;
        viewer.addObject(replacement, replacement.name, { normalize: false });
        viewer.removeObject(old);
      }, 'Voxel remesh');
      hideProgress();
      setStatus($('modify-status'), `Remeshed at ${resolution}³ voxels`);
    } catch (e) {
      hideProgress();
      setStatus($('modify-status'), `Remesh failed: ${e.message}`, true);
    }
  });
});

// ---------------------------------------------------------------------------
// Wire: Print — auto-orient (feature: auto-orient)
// ---------------------------------------------------------------------------
let orientSuggestion = null; // { quaternion, report }
$('btn-orient-suggest').addEventListener('click', async () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('orient-status'), 'Select an object first', true);
  try {
    orientSuggestion = null;
    const result = await planOrientation(sel, {
      overhangDeg: parseFloat($('orient-overhang').value) || 45,
    });
    if (viewer.selected !== sel) return;
    orientSuggestion = {...result,source:sel};
    const r = orientSuggestion.report;
    const pct = (v) => `${Math.round((v || 0) * 100)}%`;
    const lines = [
      `Best: overhang ${pct(r.best.overhangFrac)}, bed contact ${pct(r.best.contactRatio)}`,
      '',
      'Candidates (score / overhang / contact):',
      ...r.candidates.slice(0, 6).map((c, i) =>
        `  ${i + 1}. ${c.score.toFixed(3)}  ${pct(c.overhangFrac)}  ${pct(c.contactRatio)}`),
    ];
    $('orient-report').textContent = lines.join('\n');
    show($('orient-report'), true);
    setStatus($('orient-status'), 'Suggestion ready — press Apply to rotate');
  } catch (e) {
    setStatus($('orient-status'), `Orient failed: ${e.message}`, true);
  }
});
$('btn-orient-apply').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('orient-status'), 'Select an object first', true);
  if (orientSuggestion?.source !== sel) return setStatus($('orient-status'), 'Run Suggest first', true);
  sceneManager.mutate(() => {
    sel.quaternion.premultiply(orientSuggestion.quaternion);
  }, 'Auto-orient');
  orientSuggestion = null;
  setStatus($('orient-status'), 'Orientation applied — use Drop to bed to re-seat');
});

// ---------------------------------------------------------------------------
// Wire: Print — raft & brim (feature: raft/brim)
// ---------------------------------------------------------------------------
let lastRaftOrBrim = null;
$('btn-build-raft').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('raft-status'), 'Select an object first', true);
  try {
    const raft = buildRaft(sel, {
      mmPerUnit: parseFloat($('raft-mm-per-unit').value) || 1,
      thicknessMm: parseFloat($('raft-thickness').value) || 0.3,
      marginMm: parseFloat($('raft-margin').value) || 4,
    });
    if (!raft) return setStatus($('raft-status'), 'Object has no footprint', true);
    sceneManager.mutate(() => {
      viewer.addObject(raft, 'Raft', { normalize: false, select: false });
    });
    lastRaftOrBrim = raft;
    setStatus($('raft-status'), 'Raft added under the object');
  } catch (e) {
    setStatus($('raft-status'), `Raft failed: ${e.message}`, true);
  }
});
$('btn-build-brim').addEventListener('click', () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('raft-status'), 'Select an object first', true);
  try {
    const brim = buildBrim(sel, {
      mmPerUnit: parseFloat($('raft-mm-per-unit').value) || 1,
      widthMm: parseFloat($('brim-width').value) || 8,
    });
    if (!brim) return setStatus($('raft-status'), 'Object has no footprint', true);
    sceneManager.mutate(() => {
      viewer.addObject(brim, 'Brim', { normalize: false, select: false });
    });
    lastRaftOrBrim = brim;
    setStatus($('raft-status'), 'Brim added around the object');
  } catch (e) {
    setStatus($('raft-status'), `Brim failed: ${e.message}`, true);
  }
});
$('btn-remove-raft').addEventListener('click', () => {
  if (!lastRaftOrBrim) return setStatus($('raft-status'), 'No raft/brim to remove', true);
  sceneManager.mutate(() => {
    viewer.removeObject(lastRaftOrBrim);
  }, 'Remove raft');
  lastRaftOrBrim = null;
  setStatus($('raft-status'), 'Removed');
});

// ---------------------------------------------------------------------------
// Wire: Generators — heightmap terrain (feature: heightmap generator)
// ---------------------------------------------------------------------------
function populateHeightmapTypes() {
  const sel = $('heightmap-type');
  sel.innerHTML = '';
  for (const t of HEIGHTMAP_TYPES) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.label;
    sel.appendChild(opt);
  }
}
populateHeightmapTypes();

$('btn-heightmap-generate').addEventListener('click', () => {
  try {
    const hm = generateHeightmap({
      type: $('heightmap-type').value,
      res: parseInt($('heightmap-res').value, 10) || 128,
      seed: parseInt($('heightmap-seed').value, 10) || 1,
      octaves: parseInt($('heightmap-octaves').value, 10) || 5,
    });
    const solid = heightmapToSolidGen(hm, {
      size: parseFloat($('heightmap-size').value) || 2,
      height: parseFloat($('heightmap-height').value) || 0.5,
    });
    const mesh = new THREE.Mesh(solid, new THREE.MeshStandardMaterial({
      color: 0x8fa38f, roughness: 0.85, metalness: 0,
    }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    sceneManager.mutate(() => {
      viewer.addObject(mesh, 'Terrain', { normalize: false });
    });
    const tris = solid.getAttribute('position').count / 3;
    setStatus($('heightmap-status'), `Terrain: ${hm.res}×${hm.res}, ${tris.toLocaleString()} triangles`);
  } catch (e) {
    setStatus($('heightmap-status'), `Terrain failed: ${e.message}`, true);
  }
});
$('btn-heightmap-reroll').addEventListener('click', () => {
  $('heightmap-seed').value = String(Math.floor(Math.random() * 100000));
  $('btn-heightmap-generate').click();
});

// ---------------------------------------------------------------------------
// Wire: Generators — fits calculator (feature: fits calculator)
// ---------------------------------------------------------------------------
function populateFitClasses() {
  const sel = $('fits-class');
  sel.innerHTML = '';
  for (const c of FIT_CLASSES_GEN) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = c.label;
    sel.appendChild(opt);
  }
}
populateFitClasses();

$('btn-fits-compute').addEventListener('click', () => {
  try {
    const r = computeFit({
      nominalMm: parseFloat($('fits-nominal').value),
      fitClass: $('fits-class').value,
      holeAdjustMm: parseFloat($('fits-hole-adjust').value) || 0,
      pinAdjustMm: parseFloat($('fits-pin-adjust').value) || 0,
    });
    $('fits-result').textContent = [
      r.label,
      `Use: ${r.use}`,
      '',
      `Nominal:   ${r.nominalMm} mm`,
      `Hole:      ${r.holeMm} mm  (printed holes run small — the hole gets the clearance)`,
      `Pin:       ${r.pinMm} mm`,
      `Clearance: ${r.clearanceMm} mm diametral (${r.radialMm} mm radial)`,
      '',
      r.note,
    ].join('\n');
    show($('fits-result'), true);
    setStatus($('fits-status'), '');
  } catch (e) {
    setStatus($('fits-status'), e.message, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: Render — export OBJ / PLY / GLB (feature: multi-format export)
// ---------------------------------------------------------------------------
function exportBaseName(obj) {
  return String(obj.userData?.sceneName || obj.name || 'model').replace(/[^\w.-]+/g, '_') || 'model';
}
$('btn-export-obj').addEventListener('click', async () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('export-status'), 'Select an object first', true);
  try {
    setStatus($('export-status'), 'Exporting OBJ…');
    const text = objectToOBJ(sel, { name: exportBaseName(sel) });
    const bytes = new TextEncoder().encode(text);
    const saved = await saveBytes(bytes, `${exportBaseName(sel)}.obj`);
    setStatus($('export-status'), saved ? `Saved: ${saved}` : 'Cancelled');
  } catch (e) {
    setStatus($('export-status'), `Export failed: ${e.message}`, true);
  }
});
$('btn-export-ply').addEventListener('click', async () => {
  const sel = viewer.selected;
  if (!sel) return setStatus($('export-status'), 'Select an object first', true);
  try {
    setStatus($('export-status'), 'Exporting PLY…');
    const bytes = objectToPLY(sel, { binary: true });
    const saved = await saveBytes(bytes, `${exportBaseName(sel)}.ply`);
    setStatus($('export-status'), saved ? `Saved: ${saved}` : 'Cancelled');
  } catch (e) {
    setStatus($('export-status'), `Export failed: ${e.message}`, true);
  }
});
$('btn-export-glb').addEventListener('click', async () => {
  const target = viewer.selected || viewer.model;
  if (!target) return setStatus($('export-status'), 'Load a model first', true);
  try {
    setStatus($('export-status'), 'Exporting GLB…');
    const exporter = new GLTFExporter();
    const meters = new THREE.Group();
    meters.scale.setScalar(bedMmPerUnit() / 1000);
    meters.add(target.clone(true));
    const glb = await exporter.parseAsync(meters, { binary: true });
    const bytes = new Uint8Array(glb);
    const saved = await saveBytes(bytes, `${exportBaseName(target)}.glb`);
    setStatus($('export-status'), saved ? `Saved: ${saved}` : 'Cancelled');
  } catch (e) {
    setStatus($('export-status'), `Export failed: ${e.message}`, true);
  }
});

// ---------------------------------------------------------------------------
// Wire: Render — display modes (features: x-ray, wireframe overlay, heatmap)
// ---------------------------------------------------------------------------
$('display-xray').addEventListener('change', (e) => {
  viewer.setXRay(e.target.checked);
  setStatus($('display-status'), e.target.checked ? 'X-ray on' : 'X-ray off');
});
$('display-edges').addEventListener('change', (e) => {
  viewer.setEdgeOverlay(e.target.checked);
  setStatus($('display-status'), e.target.checked ? 'Wireframe overlay on' : 'Wireframe overlay off');
});

// Overhang heatmap: swaps the selected object's meshes to vertex-colored
// clones; the originals are kept so the toggle is fully reversible.
let heatmapState = null; // { object, entries: [{ mesh, geometry, material }] }
function applyHeatmap() {
  const on = $('display-heatmap').checked;
  if (heatmapState) {
    for (const entry of heatmapState.entries) {
      entry.mesh.geometry = entry.geometry;
      entry.mesh.material = entry.material;
    }
    heatmapState = null;
  }
  if (!on) {
    setStatus($('display-status'), 'Heatmap off');
    return;
  }
  const sel = viewer.selected;
  if (!sel) {
    $('display-heatmap').checked = false;
    return setStatus($('display-status'), 'Select an object for the heatmap', true);
  }
  const threshold = parseFloat($('heatmap-threshold').value) || 45;
  const entries = [];
  eachMesh(sel, (mesh) => {
    const g = mesh.geometry;
    if (!g || !g.getAttribute('position')) return;
    entries.push({ mesh, geometry: g, material: mesh.material });
    const colored = buildOverhangColoredGeometry(g, { overhangDeg: threshold });
    colored.computeVertexNormals(); // the colored clone carries no normals
    mesh.geometry = colored;
    mesh.material = makeOverhangMaterial();
  });
  heatmapState = { object: sel, entries };
  setStatus($('display-status'), `Heatmap on (${entries.length} mesh(es), ${threshold}°)`);
}
$('display-heatmap').addEventListener('change', applyHeatmap);
$('heatmap-threshold').addEventListener('change', () => {
  if (heatmapState) applyHeatmap();
});

// ---------------------------------------------------------------------------
// Wire: Render — camera views (feature: camera views)
// ---------------------------------------------------------------------------
for (const btn of document.querySelectorAll('[data-view]')) {
  btn.addEventListener('click', () => viewer.setViewPreset(btn.dataset.view));
}
$('btn-camera-fit').addEventListener('click', () => viewer.fitCamera());
$('camera-ortho').addEventListener('change', (e) => {
  viewer.setOrthographic(e.target.checked);
  setStatus($('camera-status'), e.target.checked ? 'Orthographic projection' : 'Perspective projection');
});
function refreshBookmarkList() {
  const sel = $('camera-bookmark-select');
  const current = sel.value;
  sel.innerHTML = '';
  for (const bm of viewer.listCameraBookmarks()) {
    const opt = document.createElement('option');
    opt.value = bm.name;
    opt.textContent = bm.name;
    sel.appendChild(opt);
  }
  if (current && Array.from(sel.options).some((o) => o.value === current)) sel.value = current;
}
$('btn-bookmark-save').addEventListener('click', () => {
  const name = prompt('Bookmark name:');
  if (!name) return;
  viewer.saveCameraBookmark(name.trim());
  refreshBookmarkList();
  $('camera-bookmark-select').value = name.trim();
  setStatus($('camera-status'), `Saved view "${name.trim()}"`);
});
$('btn-bookmark-restore').addEventListener('click', () => {
  const name = $('camera-bookmark-select').value;
  if (!name) return setStatus($('camera-status'), 'Select a bookmark first', true);
  if (viewer.restoreCameraBookmark(name)) {
    $('camera-ortho').checked = viewer.isOrthographic;
    setStatus($('camera-status'), `Restored "${name}"`);
  } else {
    setStatus($('camera-status'), 'Bookmark not found', true);
  }
});
$('btn-bookmark-delete').addEventListener('click', () => {
  const name = $('camera-bookmark-select').value;
  if (!name) return setStatus($('camera-status'), 'Select a bookmark first', true);
  viewer.deleteCameraBookmark(name);
  refreshBookmarkList();
  setStatus($('camera-status'), `Deleted "${name}"`);
});
refreshBookmarkList();

// ---------------------------------------------------------------------------
// Wire: context menu (feature: context menu)
// ---------------------------------------------------------------------------
const contextMenu = $('context-menu');
function hideContextMenu() {
  show(contextMenu, false);
}
function showContextMenu(clientX, clientY, obj) {
  contextMenu.innerHTML = '';
  const add = (label, icon, fn, danger = false) => {
    const b = document.createElement('button');
    b.className = 'ctx-item' + (danger ? ' danger' : '');
    b.setAttribute('role', 'menuitem');
    b.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#${icon}" /></svg><span></span>`;
    b.querySelector('span').textContent = label;
    b.addEventListener('click', () => { hideContextMenu(); fn(); });
    contextMenu.appendChild(b);
  };
  const addSep = () => {
    const s = document.createElement('div');
    s.className = 'ctx-sep';
    contextMenu.appendChild(s);
  };
  const addLabel = (text) => {
    const d = document.createElement('div');
    d.className = 'ctx-label';
    d.textContent = text;
    contextMenu.appendChild(d);
  };

  addLabel(obj.userData.sceneName || obj.name || 'Object');
  add('Duplicate', 'i-copy', () => {
    sceneManager.mutate(() => {
      const copy = sceneManager.cloneObject(obj);
      copy.position.x += 0.3;
      copy.position.z += 0.3;
      copy.name = `${obj.name} copy`;
      copy.userData.sceneName = copy.name;
      viewer.addObject(copy, copy.name, { normalize: false });
    }, 'Duplicate');
  });
  add('Mirror X', 'i-mirror', () => mirrorSelected(obj, 'x', 'object'));
  add('Mirror Y', 'i-mirror', () => mirrorSelected(obj, 'y', 'object'));
  add('Mirror Z', 'i-mirror', () => mirrorSelected(obj, 'z', 'object'));
  add('Drop to bed', 'i-download', () => {
    sceneManager.mutate(() => { dropToBed(obj); }, 'Drop to bed');
    setStatus($('bed-status'), 'Dropped to bed');
  });
  addSep();
  add(obj.visible ? 'Hide' : 'Show', 'i-eye', () => {
    obj.visible = !obj.visible;
    refreshObjectList();
  });
  add(obj.userData.locked ? 'Unlock' : 'Lock', 'i-ban', () => {
    obj.userData.locked = !obj.userData.locked;
    if (obj.userData.locked && viewer.selected === obj) viewer.setSelected(null);
    refreshObjectList();
  });
  addSep();
  add('Delete', 'i-trash', () => {
    viewer.setSelected(obj);
    sceneManager.deleteSelected();
  }, true);

  // Position relative to the viewport, clamped inside it.
  const vpRect = viewport.getBoundingClientRect();
  show(contextMenu, true);
  const mw = contextMenu.offsetWidth;
  const mh = contextMenu.offsetHeight;
  let x = clientX - vpRect.left + 4;
  let y = clientY - vpRect.top + 4;
  x = Math.max(4, Math.min(x, vpRect.width - mw - 4));
  y = Math.max(4, Math.min(y, vpRect.height - mh - 4));
  contextMenu.style.left = `${x}px`;
  contextMenu.style.top = `${y}px`;
}
viewer.renderer.domElement.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const rect = viewer.renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, viewer.camera);
  const hits = raycaster.intersectObjects(viewer.getObjects().filter(obj => obj.visible), true);
  let obj = null;
  for (const hit of hits) {
    let o = hit.object;
    while (o.parent && o.parent !== viewer.model) o = o.parent;
    if (o.userData && o.userData.locked) continue;
    if (!o.visible) continue;
    obj = o;
    break;
  }
  if (!obj) { hideContextMenu(); return; }
  if (!viewer.selectedSet.has(obj)) viewer.setSelected(obj);
  showContextMenu(e.clientX, e.clientY, obj);
});
// Dismiss the menu on any click outside it, on scroll, or on Escape.
window.addEventListener('pointerdown', (e) => {
  if (!contextMenu.classList.contains('hidden') && !contextMenu.contains(e.target)) {
    hideContextMenu();
  }
});
viewport.addEventListener('wheel', () => hideContextMenu(), { passive: true });

// ---------------------------------------------------------------------------
// Wire: command palette (feature: command palette)
// ---------------------------------------------------------------------------
const paletteModal = $('palette-modal');
const paletteInput = $('palette-input');
const paletteList = $('palette-list');
let paletteCommands = [];
let paletteMatches = [];
let paletteActive = 0;

function buildPaletteCommands() {
  const cmds = [];
  const add = (title, hint, icon, fn) => cmds.push({ title, hint, icon, fn });

  // Views
  for (const v of ['front', 'back', 'left', 'right', 'top', 'bottom', 'iso']) {
    add(`View: ${v[0].toUpperCase()}${v.slice(1)}`, 'camera', 'i-camera', () => viewer.setViewPreset(v));
  }
  add('Camera: fit to scene', 'camera', 'i-maximize', () => viewer.fitCamera());
  add('Camera: toggle orthographic', 'camera', 'i-box', () => {
    $('camera-ortho').checked = !viewer.isOrthographic;
    viewer.setOrthographic($('camera-ortho').checked);
  });

  // Shapes
  for (const p of ['box', 'sphere', 'cylinder', 'cone', 'torus']) {
    add(`Add ${p[0].toUpperCase()}${p.slice(1)}`, 'shape', 'i-plus', () => {
      $('primitive-type').value = p;
      $('btn-add-primitive').click();
    });
  }

  // Edit
  add('Align: left (min X)', 'edit', 'i-align', () => alignSelection('x', 'min'));
  add('Align: right (max X)', 'edit', 'i-align', () => alignSelection('x', 'max'));
  add('Align: center X', 'edit', 'i-align', () => alignSelection('x', 'center'));
  add('Align: bottom (min Y)', 'edit', 'i-align', () => alignSelection('y', 'min'));
  add('Align: top (max Y)', 'edit', 'i-align', () => alignSelection('y', 'max'));
  add('Align: center Y', 'edit', 'i-align', () => alignSelection('y', 'center'));
  add('Mirror X (in place)', 'edit', 'i-mirror', () => {
    if (viewer.selected) mirrorSelected(viewer.selected, 'x', 'object');
  });
  add('Mirror Y (in place)', 'edit', 'i-mirror', () => {
    if (viewer.selected) mirrorSelected(viewer.selected, 'y', 'object');
  });
  add('Mirror Z (in place)', 'edit', 'i-mirror', () => {
    if (viewer.selected) mirrorSelected(viewer.selected, 'z', 'object');
  });
  add('Duplicate selection', 'edit', 'i-copy', () => sceneManager.duplicateSelected());
  add('Delete selection', 'edit', 'i-trash', () => sceneManager.deleteSelected());
  add('Undo', 'history', 'i-undo', () => sceneManager.undo());
  add('Redo', 'history', 'i-redo', () => sceneManager.redo());
  add('Open history timeline', 'history', 'i-clock', () => openTimeline());

  // Print prep
  add('Drop selection to bed', 'print', 'i-download', () => {
    if (viewer.selected) sceneManager.mutate(() => { dropToBed(viewer.selected); }, 'Drop to bed');
  });
  add('Auto-repair selection', 'print', 'i-wrench', () => $('btn-auto-repair').click());
  add('Auto-orient: suggest', 'print', 'i-compass', () => $('btn-orient-suggest').click());

  // Display
  add('Toggle X-ray', 'display', 'i-eye', () => {
    $('display-xray').checked = !$('display-xray').checked;
    viewer.setXRay($('display-xray').checked);
  });
  add('Toggle wireframe overlay', 'display', 'i-box', () => {
    $('display-edges').checked = !$('display-edges').checked;
    viewer.setEdgeOverlay($('display-edges').checked);
  });

  // Export
  add('Export 3MF', 'export', 'i-box', () => $('btn-export-3mf').click());
  add('Export selected → STL', 'export', 'i-download', () => $('btn-export-selected-stl').click());
  add('Export selected → OBJ', 'export', 'i-download', () => $('btn-export-obj').click());
  add('Export selected → PLY', 'export', 'i-download', () => $('btn-export-ply').click());
  add('Export selected → GLB', 'export', 'i-download', () => $('btn-export-glb').click());

  // Files
  add('Open file…', 'file', 'i-folder-open', () => $('btn-open-file').click());
  add('Add file to scene…', 'file', 'i-plus-square', () => $('btn-add-file').click());
  add('Save project…', 'file', 'i-save', () => $('btn-project-save')?.click());
  add('Help', 'help', 'i-help', () => $('btn-help').click());
  return cmds;
}

function renderPalette() {
  const q = paletteInput.value.trim().toLowerCase();
  paletteMatches = paletteCommands.filter((c) => !q || c.title.toLowerCase().includes(q));
  paletteActive = Math.max(0, Math.min(paletteActive, paletteMatches.length - 1));
  paletteList.innerHTML = '';
  if (!paletteMatches.length) {
    const d = document.createElement('div');
    d.className = 'palette-empty';
    d.textContent = 'No matching commands';
    paletteList.appendChild(d);
    return;
  }
  paletteMatches.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'palette-item' + (i === paletteActive ? ' active' : '');
    b.setAttribute('role', 'option');
    b.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#${c.icon}" /></svg><span class="palette-title"></span><span class="palette-hint"></span>`;
    b.querySelector('.palette-title').textContent = c.title;
    b.querySelector('.palette-hint').textContent = c.hint || '';
    b.addEventListener('click', () => { closePalette(); c.fn(); });
    b.addEventListener('mousemove', () => {
      if (paletteActive !== i) { paletteActive = i; renderPalette(); }
    });
    paletteList.appendChild(b);
  });
}
function openPalette() {
  paletteCommands = buildPaletteCommands();
  paletteInput.value = '';
  paletteActive = 0;
  renderPalette();
  show(paletteModal, true);
  paletteInput.focus();
}
function closePalette() {
  show(paletteModal, false);
}
$('btn-command-palette').addEventListener('click', openPalette);
$('btn-palette-close').addEventListener('click', closePalette);
paletteModal.addEventListener('click', (e) => {
  if (e.target === paletteModal) closePalette();
});
paletteInput.addEventListener('input', () => { paletteActive = 0; renderPalette(); });
paletteInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    paletteActive = Math.min(paletteActive + 1, paletteMatches.length - 1);
    renderPalette();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    paletteActive = Math.max(paletteActive - 1, 0);
    renderPalette();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const c = paletteMatches[paletteActive];
    if (c) { closePalette(); c.fn(); }
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closePalette();
  }
});

// ---------------------------------------------------------------------------
// Wire: history timeline (feature: history timeline)
// ---------------------------------------------------------------------------
const timelineModal = $('timeline-modal');
const timelineList = $('timeline-list');
function openTimeline() {
  timelineList.innerHTML = '';
  const rows = sceneManager.history.timeline();
  if (!rows.length) {
    const d = document.createElement('div');
    d.className = 'timeline-empty';
    d.textContent = 'No history yet — every edit will appear here.';
    timelineList.appendChild(d);
  }
  // Newest first.
  for (const row of [...rows].reverse()) {
    const b = document.createElement('button');
    b.className = 'timeline-item';
    const time = new Date(row.time).toLocaleTimeString();
    b.innerHTML = '<span class="tl-index"></span><span class="tl-label"></span><span class="tl-time"></span>';
    b.querySelector('.tl-index').textContent = `#${row.index + 1}`;
    b.querySelector('.tl-label').textContent = row.label;
    b.querySelector('.tl-time').textContent = time;
    b.title = 'Rewind the scene to the state captured by this step';
    b.addEventListener('click', () => {
      sceneManager.jumpToHistory(row.index);
      closeTimeline();
      setStatus($('history-status'), `Rewound to "${row.label}"`);
    });
    timelineList.appendChild(b);
  }
  show(timelineModal, true);
}
function closeTimeline() {
  show(timelineModal, false);
}
$('btn-history-timeline').addEventListener('click', openTimeline);
$('btn-timeline-close').addEventListener('click', closeTimeline);
timelineModal.addEventListener('click', (e) => {
  if (e.target === timelineModal) closeTimeline();
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
async function listenForMacProjects() {
  let pending = Promise.resolve();
  const drain = () => {
    pending = pending.then(async () => {
      for (const path of await takeOpenProjects()) {
        if (viewer.getObjects().length && !await confirmProjectReplace(baseName(path))) continue;
        try {
          await openProjectPath(path);
        } catch (error) {
          setStatus($('project-status'), `Open failed: ${error.message}`, true);
        }
      }
    }).catch(error => logFromFrontend(`Finder open failed: ${error}`));
    return pending;
  };
  window.addEventListener('studio-open-projects', drain);
  await drain();
}

async function boot() {
  // Surface the WebGL renderer (GPU vs software) as soon as the UI is up.
  reportRendererInfo();

  // Wire the global progress overlay's cancel button.
  initProgressOverlay();

  // Initial UI visibility.
  show($('pbr-preset-field'), $('material-mode').value === MaterialModes.PBR);
  show($('custom-material'), $('pbr-preset').value === PBRPresets.CUSTOM);
  show($('bg-flat'), $('background-type').value === BackgroundTypes.FLAT);
  show($('bg-gradient'), $('background-type').value === BackgroundTypes.GRADIENT);
  show($('bg-image'), $('background-type').value === BackgroundTypes.IMAGE);

  activateSection('build');
  setTextureSource(renderPattern('flat'));
  refreshObjectList();

  await refreshAll();
  await refreshPresetList();

  // CLI arguments: open a file/folder and optionally a preset.
  try {
    const cli = await getCliArgs();
    if (cli?.preset) {
      try {
        const state = await loadPreset(cli.preset);
        await applyPresetState(state);
      } catch (e) {
        logFromFrontend(`CLI preset '${cli.preset}' not found`);
      }
    }
    if (cli?.inputPath) {
      if (cli.isFolder) {
        batchFolder = cli.inputPath;
        $('batch-folder-info').textContent = cli.inputPath;
        const models = await listModelsInFolder(cli.inputPath);
        if (models.length > 0) await loadModelFromPath(models[0].path);
      } else {
        await loadModelFromPath(cli.inputPath);
      }
    }
  } catch (e) {
    logFromFrontend(`boot error: ${e}`);
  }

  if (inTauri && /^Mac/.test(navigator.platform)) await listenForMacProjects();
  startAutosave();
  await restoreAutosaveIfNeeded();

  // Diagnostic: sample steady-state FPS + BVH build time once the UI has
  // settled (and again later), so large-model slowness can be pinned to
  // rendering vs. a one-time BVH freeze. Written to the diag file.
  const sample = (tag) => {
    const fps = viewer.getFps();
    saveDiag(`${tag}: fps=${fps ? fps.toFixed(1) : 'n/a'} bvhMs=${viewer._lastBvhMs ?? 'n/a'} model=${currentModelName ?? 'none'}`);
  };
  setTimeout(() => sample('fps@4s'), 4000);
  setTimeout(() => sample('fps@12s'), 12000);
}

import { installStudio } from './lib/studio.js';
installStudio({ viewer, sceneManager, projectBytes, restoreProject, saveBytes, activateSection,
  bedMmPerUnit, icutBedSize, toRootLocal, refreshAll, loadModelFromPath, inTauri });
boot();

// Debug hook for devtools / automated smoke tests.
window.__psv = {
  THREE, viewer, materials, lighting, background, sceneManager,
  transformControls, measureTool, lithoPlacement, render360Video,
  build: {
    makePrimitive, booleanObjects, splitObject, extrudeFace, heightmapToSolid,
    makeTextMesh, textToImageData, embossMesh, smoothSelected, repairSelected, inspectSelected,
    hollowSelected, performCut, applyConnectors, analyzeRecommendedCut, lithophaneFromImage,
    lithophaneOnSurfaceMesh, CutTypes, LithoPlacementTool, nestObjects, SORT_VARIANTS,
    generateSupports, inflateSelected, densifySelected,
    createParametricBox, makeBoxGeometry, makeLidGeometry,
    createParametricCap, makeCapGeometry,
    // New feature modules (sidebar rebuild + mesh kernel + print prep).
    threads: { METRIC_COARSE, FIT_CLASSES, threadFitInfo, boltThreadGeometry, nutThreadGeometry },
    meshkernel: { simplifyGeometry, compactGeometry, reorderGeometry, optimizeGeometry },
    printbed: { BED_PRESETS, bedSizeInUnits, footprintOf, bedFit, dropToBed, bedUtilization },
    printability: { analyzeObject, renderReport, renderSummary },
    threemf: { build3MF },
    project: { serializeProject, loadProjectIntoViewer },
    _csg: CSG,
    // Feature batch 2 (the next 20 features) — pure-logic modules for tests.
    batch2: {
      align: { alignObjects, distributeObjects, centerObjects },
      mirror: { mirrorObject, makeMirroredCopy },
      array: { linearArray, radialArray, stackArray },
      explode: { computeExplodeOffsets, applyExplode, restoreExplode },
      heightmap: { generateHeightmap, heightmapToSolid: heightmapToSolidGen, HEIGHTMAP_TYPES },
      fits: { FIT_CLASSES: FIT_CLASSES_GEN, computeFit, fitStack },
      exporters: { objectToOBJ, objectToPLY, exportedTriangleCount },
      raft: { buildRaft, buildBrim, disposeRaftOrBrim },
      voxelRemesh: { voxelRemesh },
      repair: { autoRepairGeometry },
      autoOrient: { suggestOrientation },
      overhangOverlay: { buildOverhangColoredGeometry, makeOverhangMaterial },
      sectionCap: { cappedSectionMesh },
      bakeWorldGeometry,
    },
    // Intelligent Cut + Intelligent Paint (new features).
    intelligentCut: { planBedFitCuts, performPlanarCut, performSequentialCut },
    paint: { PAINT_MODES, paintFace, clearPaint, hasPaint },
  },
  texture: {
    PatternList, ProjectionModes, renderPattern, applyDisplacement,
    subdivideGeometry, decimateGeometry, objectToBinarySTL, repairMesh,
  },
};