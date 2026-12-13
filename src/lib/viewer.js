import { desktopEngine, runEngine } from './engine.js';
import { notePackage } from './compatibility.js';
import * as THREE from 'three';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

// BVH-accelerated raycasting (three-mesh-bvh). A geometry with a boundsTree
// raycasts in ~O(log n) instead of O(triangles), which is the difference
// between instant and multi-second picking on multi-million-triangle models.
// Geometries WITHOUT a boundsTree fall back to the standard raycast (identical
// results, just slower), so installing this globally is safe. Build tools
// replace geometries with fresh ones (no stale BVH), so correctness holds.
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { parseThreeMF } from './threemf.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

// Normalize loader input (ArrayBuffer / Uint8Array / DataView) to ArrayBuffer.
function toArrayBuffer(data) {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  }
  throw new Error('Unsupported model data type');
}

// Detect file type from a filename/extension.
export function detectFileType(filename) {
  const m = String(filename).match(/\.([a-z0-9]+)$/i);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  if (ext === 'stl') return 'STL';
  if (ext === 'obj') return 'OBJ';
  if (ext === 'glb') return 'GLB';
  if (ext === '3mf') return 'THREEMF';
  return null;
}

// Tone mapping options. AgX (three r167+) and Neutral (Khronos PBR Neutral)
// are the modern photorealistic choices; ACES is the legacy filmic default.
export const ToneMappings = {
  AGX: 'AGX',
  NEUTRAL: 'NEUTRAL',
  ACES: 'ACES',
  REINHARD: 'REINHARD',
  LINEAR: 'LINEAR',
};

const TONE_MAP_THREE = {
  [ToneMappings.AGX]: THREE.AgXToneMapping,
  [ToneMappings.NEUTRAL]: THREE.NeutralToneMapping,
  [ToneMappings.ACES]: THREE.ACESFilmicToneMapping,
  [ToneMappings.REINHARD]: THREE.ReinhardToneMapping,
  [ToneMappings.LINEAR]: THREE.LinearToneMapping,
};

export class Viewer {
  constructor(container) {
    this.container = container;
    this.importScale = 1;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 5000);
    this.camera.position.set(3, 2, 3);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      alpha: false,
      // Prefer the discrete GPU when a machine has one (common on laptops
      // with both an iGPU and a dGPU) — large models can saturate the iGPU.
      powerPreference: 'high-performance',
    });
    // Cap the device pixel ratio: at 2x on a HiDPI display the fragment load
    // quadruples, which is the main cause of slideshow-level FPS on large
    // models. 1.5x keeps UI/text crisp while cutting fill cost ~44%.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = false;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;

    this.model = null; // Root THREE.Group holding every scene object
    this.modelBBox = new THREE.Box3();
    this.materialProvider = null; // (mesh) => material

    // Build-mode selection highlight (feature: multi-select).
    // `selected` is the PRIMARY object (gizmo target, panel subject);
    // `selectedSet` holds every selected object (Ctrl+click adds/removes).
    this.selected = null;
    this.selectedSet = new Set();
    this.selectionHelpers = []; // one BoxHelper per selected object
    this.selectionHelper = null; // primary helper (compat alias)
    this.onSelectionChanged = null; // (object3d|null) => void

    // Display modes (features: x-ray, wireframe overlay).
    this.xray = false;
    this.edgeOverlay = false;
    this._edgeGroup = null;
    this._edgeMaterial = null;

    // Camera bookmarks (feature: camera views).
    this._bookmarks = new Map();
    this.autoRotate = false;
    this.autoRotateSpeed = 1.0;
    this.autoRotateAxis = 'y';

    // Post-processing (GTAO ambient occlusion). Created lazily.
    this.composer = null;
    this.gtaoPass = null;
    this.aoEnabled = false;
    this.aoRadius = 0.25;
    this.aoStrength = 1.0;

    // Ground shadow rig (light + shadow-catcher plane).
    this.shadowRig = null;
    this.shadowLight = null;
    this.shadowPlane = null;
    this.groundShadow = false;

    // Cross-section clipping (feature: clipping slider). Planes are applied to
    // model mesh materials only (localClippingEnabled), so scene-level helpers
    // like the print bed are never clipped. The plane ARRAY is swapped when
    // clipping is toggled (needs a shader recompile); individual plane
    // constants move freely for slider drags (no recompile).
    this.renderer.localClippingEnabled = true;
    this._clipPlanes = [];

    this._raf = null;
    this._bvhGeneration = 0; // guards async BVH builds against stale model swaps
    this._frameTimes = []; // rolling frame deltas (ms) for the FPS diagnostic
    this._lastFrameTime = undefined;
    this._lastBvhMs = null; // duration of the most recent BVH build (ms)
    this._onResize = this._onResize.bind(this);
    this._animate = this._animate.bind(this);
  }

  init() {
    container_setup(this);
    window.addEventListener('resize', this._onResize);
    this._onResize();
    this.renderer.setAnimationLoop(this._animate);
  }

  // Report the ACTUAL WebGL renderer so we can tell hardware acceleration
  // (e.g. "ANGLE (NVIDIA GeForce ..., D3D11)") from a software fallback
  // ("SwiftShader" / "llvmpipe" / "Microsoft Basic Render Driver"). A software
  // renderer makes multi-million-triangle models crawl regardless of CPU speed,
  // because every triangle is rasterized on the CPU. This is the ground truth
  // for "is the GPU being used?".
  getRendererInfo() {
    // Cache the first successful read. A lost WebGL context makes getParameter
    // return null, and the renderer identity never changes for a given context,
    // so caching keeps the diagnostic stable across context loss / resets.
    if (this._rendererInfo) return this._rendererInfo;
    const info = { vendor: 'unknown', renderer: 'unknown', software: false, webgl2: false };
    try {
      const gl = this.renderer.getContext();
      info.webgl2 = typeof WebGL2RenderingContext !== 'undefined' &&
        gl instanceof WebGL2RenderingContext;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        info.vendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL));
        info.renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
      } else {
        info.vendor = String(gl.getParameter(gl.VENDOR));
        info.renderer = String(gl.getParameter(gl.RENDERER));
      }
      // Only classify + cache once we actually got a renderer string. Match the
      // unambiguous software rasterizers: SwiftShader (Chromium/WebView2),
      // llvmpipe/softpipe (Mesa), Microsoft Basic Render Driver (Windows WARP).
      // A real GPU reports its vendor (ANGLE (NVIDIA/Intel/AMD ..., D3D11)).
      if (info.renderer && info.renderer !== 'null' && info.renderer !== 'unknown') {
        info.software = /swiftshader|llvmpipe|softpipe|microsoft basic render|basic render driver/i
          .test(info.renderer);
        this._rendererInfo = info;
      }
    } catch (e) {
      // Renderer detection failed; leave values unknown rather than throw.
    }
    return info;
  }

  // Average FPS over the recent frame-time window (diagnostic). Returns null
  // until enough frames have been sampled.
  getFps() {
    const ft = this._frameTimes;
    if (!ft || ft.length < 10) return null;
    let sum = 0;
    for (let i = 0; i < ft.length; i++) sum += ft[i];
    const avg = sum / ft.length;
    return avg > 0 ? 1000 / avg : null;
  }

  _onResize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    if (this.camera.isOrthographicCamera) {
      // Ortho: keep the vertical extent, widen/narrow with the viewport.
      const halfH = (this.camera.top - this.camera.bottom) / 2;
      const halfW = halfH * (w / h);
      this.camera.left = -halfW;
      this.camera.right = halfW;
      this.camera.top = halfH;
      this.camera.bottom = -halfH;
    } else {
      this.camera.aspect = w / h;
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) this.composer.setSize(w, h);
  }

  _animate() {
    // Rolling frame-time window for the FPS diagnostic (steady-state render cost).
    const now = performance.now();
    if (this._lastFrameTime !== undefined) {
      this._frameTimes.push(now - this._lastFrameTime);
      if (this._frameTimes.length > 240) this._frameTimes.shift();
    }
    this._lastFrameTime = now;

    if (this.autoRotate && this.model) {
      // Orbit the camera so inspection never changes printable transforms.
      const axis = this.autoRotateAxis === 'z' ? new THREE.Vector3(0,0,1) : new THREE.Vector3(0,1,0);
      this.camera.position.sub(this.controls.target)
        .applyAxisAngle(axis, -this.autoRotateSpeed * 0.01).add(this.controls.target);
    }
    for (const h of this.selectionHelpers) h.update();
    this.controls.update();
    this._render();
  }

  // Render one frame through the post chain (or directly when AO is off).
  _render() {
    if (this.aoEnabled && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  // ------------------------------------------------------------------
  // Tone mapping / exposure
  // ------------------------------------------------------------------
  setToneMapping(name) {
    const tm = TONE_MAP_THREE[name] ?? THREE.AgXToneMapping;
    if (this.renderer.toneMapping === tm) return;
    this.renderer.toneMapping = tm;
    // Tone mapping is baked into material programs; force a recompile.
    this.scene.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => { m.needsUpdate = true; });
      }
    });
  }

  setExposure(v) {
    this.renderer.toneMappingExposure = v;
  }

  // ------------------------------------------------------------------
  // Ambient occlusion (GTAO) via EffectComposer
  // ------------------------------------------------------------------
  _ensureComposer() {
    if (this.composer) return this.composer;
    const size = this.renderer.getSize(new THREE.Vector2());
    // HalfFloat target preserves HDR values for the OutputPass tone mapping;
    // samples=4 gives MSAA inside the composer (WebGL2).
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
      samples: 4,
      type: THREE.HalfFloatType,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtaoPass = new GTAOPass(this.scene, this.camera, size.x, size.y, undefined, {
      radius: this.aoRadius,
      distanceExponent: 1,
      thickness: 1,
      scale: 1,
      samples: 16,
      distanceFallOff: 1,
      screenSpaceRadius: false,
    });
    this.gtaoPass.output = GTAOPass.OUTPUT.Default;
    this.gtaoPass.blendIntensity = this.aoStrength;
    this.composer.addPass(this.gtaoPass);
    this.composer.addPass(new OutputPass());
    return this.composer;
  }

  setAO(enabled) {
    this.aoEnabled = !!enabled;
    if (this.aoEnabled) {
      try {
        this._ensureComposer();
      } catch (e) {
        // Post-processing unavailable (e.g. no WebGL2): fall back to direct render.
        console.warn('[viewer] ambient occlusion unavailable, rendering directly', e);
        this.aoEnabled = false;
        this.composer = null;
        this.gtaoPass = null;
      }
    }
  }

  setAORadius(r) {
    this.aoRadius = r;
    if (this.gtaoPass) this.gtaoPass.updateGtaoMaterial({ radius: r });
  }

  setAOStrength(s) {
    this.aoStrength = s;
    if (this.gtaoPass) this.gtaoPass.blendIntensity = s;
  }

  // ------------------------------------------------------------------
  // Ground shadows
  // ------------------------------------------------------------------
  setGroundShadow(enabled) {
    this.groundShadow = !!enabled;
    this.renderer.shadowMap.enabled = this.groundShadow;
    if (this.groundShadow) {
      this._ensureShadowRig();
      this.updateShadowRig();
    } else {
      this._removeShadowRig();
    }
    // Shadow defines are baked into programs; force a recompile.
    this.scene.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => { m.needsUpdate = true; });
      }
    });
  }

  _ensureShadowRig() {
    if (this.shadowRig) return;
    this.shadowLight = new THREE.DirectionalLight(0xffffff, 1.6);
    this.shadowLight.castShadow = true;
    this.shadowLight.shadow.mapSize.set(2048, 2048);
    this.shadowLight.shadow.bias = -0.0005;
    this.shadowLight.shadow.normalBias = 0.02;
    this.shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShadowMaterial({ opacity: 0.35 })
    );
    this.shadowPlane.receiveShadow = true;
    this.shadowRig = new THREE.Group();
    this.shadowRig.add(this.shadowLight, this.shadowPlane);
    this.scene.add(this.shadowRig);
  }

  _removeShadowRig() {
    if (!this.shadowRig) return;
    this.scene.remove(this.shadowRig);
    this.shadowPlane.geometry.dispose();
    this.shadowPlane.material.dispose();
    this.shadowRig = null;
    this.shadowLight = null;
    this.shadowPlane = null;
  }

  // Position the shadow light + catcher plane around the current model.
  updateShadowRig() {
    if (!this.groundShadow || !this.shadowRig || !this.model) return;
    const box = this.modelBBox;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;

    this.shadowLight.position.set(
      center.x + maxDim * 1.2,
      center.y + maxDim * 2.0,
      center.z + maxDim * 0.8
    );
    this.shadowLight.target.position.copy(center);
    this.shadowLight.target.updateMatrixWorld();
    this.shadowRig.add(this.shadowLight.target);

    const cam = this.shadowLight.shadow.camera;
    const half = maxDim * 1.6;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = maxDim * 0.01;
    cam.far = maxDim * 6;
    cam.updateProjectionMatrix();

    this.shadowPlane.scale.set(maxDim * 6, maxDim * 6, 1);
    this.shadowPlane.rotation.x = -Math.PI / 2;
    this.shadowPlane.position.set(center.x, box.min.y - maxDim * 0.002, center.z);

    // Models cast shadows onto the catcher.
    this.model.traverse((obj) => {
      if (obj.isMesh) obj.castShadow = true;
    });
  }

  // ------------------------------------------------------------------
  // Cross-section clipping (feature: clipping slider)
  // ------------------------------------------------------------------
  // Planes are world-space THREE.Plane objects applied to every model mesh
  // material. Region kept: normal·p + constant >= 0. Use makeClipPlane to
  // build a plane that keeps everything below a fraction of the model bbox.
  //
  // Swapping the plane array (enable/disable, axis change) recompiles shaders
  // (plane count is a shader define); moving a plane's constant does not, so
  // slider drags should mutate the existing plane instead of re-calling this.
  setClipPlanes(planes) {
    const next = planes || [];
    const countChanged = this._clipPlanes.length !== next.length;
    this._clipPlanes = next;
    this._applyClipToMaterials(countChanged);
  }

  getClipPlanes() {
    return this._clipPlanes;
  }

  // Build a clipping plane along `axis` ('x' | 'y' | 'z') positioned at
  // `fraction` (0..1) of the model's bounding box along that axis. Keeps the
  // material on the low side of the plane (everything "behind" the cut).
  makeClipPlane(axis, fraction) {
    const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    const box = this.modelBBox;
    const lo = box.min.getComponent(idx);
    const hi = box.max.getComponent(idx);
    const pos = lo + (hi - lo) * THREE.MathUtils.clamp(fraction, 0, 1);
    const normal = new THREE.Vector3();
    normal.setComponent(idx, -1); // keep x/y/z <= pos
    return new THREE.Plane(normal, pos);
  }

  _applyClipToMaterials(forceRecompile) {
    if (!this.model) return;
    this.model.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        m.clippingPlanes = this._clipPlanes;
        m.clipShadows = true;
        if (forceRecompile) m.needsUpdate = true;
      });
    });
  }

  // ------------------------------------------------------------------
  // Model loading
  // ------------------------------------------------------------------

  // Parse model data into a THREE object (no scene mutation).
  async parseModelData(data, filename) {
    const type = detectFileType(filename);
    if (!type) throw new Error(`Unsupported file type: ${filename}`);

    if (type === 'STL') {
      const buffer = toArrayBuffer(data);
      // Preserve STLLoader's ASCII and Magics embedded colour support.
      if (desktopEngine() && buffer.byteLength >= 84 &&
          84 + 50 * new DataView(buffer).getUint32(80,true) === buffer.byteLength &&
          !new TextDecoder().decode(new Uint8Array(buffer,0,80)).includes('COLOR=')) {
        const {bytes} = await runEngine('read-stl',{files:{input:new Uint8Array(buffer)},scale:this.importScale});
        const geometry = new THREE.BufferGeometry();
        const values = new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
        const split = values.length/2;
        geometry.setAttribute('position',new THREE.BufferAttribute(values.subarray(0,split),3));
        geometry.setAttribute('normal',new THREE.BufferAttribute(values.subarray(split),3));
        return {type, object:new THREE.Mesh(geometry,new THREE.MeshStandardMaterial())};
      }
      const loader = new STLLoader();
      const geometry = loader.parse(buffer);
      geometry.scale(this.importScale, this.importScale, this.importScale);
      geometry.computeVertexNormals();
      return { type, object: new THREE.Mesh(geometry, new THREE.MeshStandardMaterial()) };
    }
    if (type === 'OBJ') {
      const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
      const loader = new OBJLoader();
      const object = loader.parse(text);
      object.scale.multiplyScalar(this.importScale);
      return { type, object };
    }
    if (type === 'GLB') {
      // GLTFLoader.parse only accepts string or ArrayBuffer; the Tauri
      // bridge hands us a Uint8Array, so normalize first.
      const loader = new GLTFLoader();
      const gltf = await loader.parseAsync(toArrayBuffer(data), '');
      const object = gltf.scene;
      object.scale.multiplyScalar(1000); // glTF uses metres
      // Remember the authored materials (with their textures) so the
      // "Original" material mode can restore them.
      object.traverse((obj) => {
        if (obj.isMesh && obj.material) obj.userData.origMaterial = obj.material;
      });
      return { type, object };
    }
    if (type === 'THREEMF') {
      // 3MF is a ZIP+XML container; parse it ourselves (see threemf.js).
      // Authored colors are baked into vertex colors and the parser stores
      // the shared material in userData.origMaterial for "Original" mode.
      if (desktopEngine()) {
        const {bytes} = await runEngine('read-3mf',{files:{input:new Uint8Array(toArrayBuffer(data))}});
        return {type,object:notePackage(readNativeAssembly(bytes),new Uint8Array(toArrayBuffer(data)))};
      }
      const result = parseThreeMF(data);
      return { type, object: notePackage(result.object,new Uint8Array(toArrayBuffer(data))) };
    }
    throw new Error(`Unknown type ${type}`);
  }

  async loadModel(data, filename) {
    const { type, object } = await this.parseModelData(data, filename);

    this.clearModel();

    this.normalizeObject(object);

    const group = new THREE.Group();
    group.add(object);
    this.model = group;
    this.scene.add(group);

    // Recompute bounding box in world space after transform.
    this.modelBBox.setFromObject(group);

    // Apply material.
    this.applyMaterial();
    this.fitCamera();
    this.updateShadowRig();

    // Build BVH acceleration structures in the background so picking is fast
    // on large models. Not awaited: the model is usable immediately, and any
    // raycast before the build finishes falls back to the standard path.
    // Time it for the diagnostic: a single huge geometry means one blocking
    // computeBoundsTree() call, which can freeze the UI for seconds.
    const bvhT0 = performance.now();
    this.buildBVHs().then(() => {
      this._lastBvhMs = Math.round(performance.now() - bvhT0);
    });
    return { type, object, group };
  }

  clearModel() {
    if (this.model) {
      // Abort any in-flight BVH build so it never touches disposed geometry.
      this._bvhGeneration++;
      this.scene.remove(this.model);
      this.model.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => m.dispose());
        }
        // GLB authored materials kept via userData may not be the current one.
        const orig = obj.userData && obj.userData.origMaterial;
        if (orig && orig !== obj.material && orig.dispose) orig.dispose();
      });
      this.model = null;
      this.setSelected(null);
    }
  }

  // ------------------------------------------------------------------
  // Multi-object scene management (Build mode)
  // ------------------------------------------------------------------

  // Ensure a root group exists and return it.
  _ensureRoot() {
    if (!this.model) {
      this.model = new THREE.Group();
      this.model.name = '__scene_root';
      this.scene.add(this.model);
    }
    return this.model;
  }

  // Top-level scene objects (children of the root group).
  getObjects() {
    return this.model ? [...this.model.children] : [];
  }

  // ------------------------------------------------------------------
  // BVH acceleration structures (three-mesh-bvh)
  // ------------------------------------------------------------------
  // Build a bounding-volume hierarchy for every mesh in the scene so picking
  // (selection clicks, placement drags, measurement) runs in ~O(log n) instead
  // of O(triangles). Without this, a single click on a multi-million-triangle
  // model tests every triangle and can freeze the UI for seconds. The build is
  // chunked one geometry per animation frame so the UI stays responsive, and
  // reports progress through onProgress(0..1). Resolves when done.
  //
  // Only meshes under this.model are traversed, so gizmos/helpers (which live
  // directly in viewer.scene) are skipped. Geometries left without a boundsTree
  // fall back to the standard raycast (identical results), so this is safe.
  buildBVHs(onProgress) {
    const geoms = [];
    if (this.model) {
      this.model.traverse((obj) => {
        // Skip wireframe overlay twins (they share the source geometry, which
        // is already in the list — building twice would waste memory).
        if (obj.isMesh && !obj.userData.isEdgeOverlay
          && obj.geometry && obj.geometry.attributes.position) {
          geoms.push(obj.geometry);
        }
      });
    }
    const total = geoms.length;
    if (total === 0) {
      if (onProgress) onProgress(1);
      return Promise.resolve();
    }

    // Generation counter: if a newer build starts (or the model is replaced)
    // while this one is mid-flight, the stale loop aborts instead of building
    // trees on disposed geometry.
    const gen = ++this._bvhGeneration;
    let done = 0;
    return new Promise((resolve) => {
      const step = () => {
        if (gen !== this._bvhGeneration) { resolve(); return; }
        const geom = geoms[done];
        if (geom) {
          try {
            if (typeof geom.computeBoundsTree === 'function') geom.computeBoundsTree({indirect:true});
          } catch (e) {
            // A failed BVH build is non-fatal: that geometry simply keeps the
            // standard (slower) raycast path.
            console.warn('[viewer] BVH build failed for a mesh; using standard raycast.', e);
          }
          done++;
          if (onProgress) onProgress(done / total);
        }
        if (done < total) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }

  // Drop every cached boundsTree so the next buildBVHs() starts from scratch.
  // Call this before rebuilding after a geometry swap; computeBoundsTree would
  // replace the tree anyway, but clearing first frees the old buffers sooner.
  clearBVHs() {
    if (!this.model) return;
    this.model.traverse((obj) => {
      if (obj.isMesh && obj.geometry) obj.geometry.boundsTree = undefined;
    });
  }

  // Center without changing the physical dimensions of the imported assembly.
  normalizeObject(object) {
    const center = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
    object.position.sub(center);
    object.updateMatrixWorld(true);
  }

  // Add an object to the scene as a new top-level object.
  // options: { normalize = true, select = true, fit = false }
  addObject(object, name = 'Object', options = {}) {
    const root = this._ensureRoot();
    object.name = name;
    object.userData.sceneName = name;
    if (options.normalize !== false) this.normalizeObject(object);
    root.add(object);
    this.modelBBox.setFromObject(root);
    this.applyMaterial();
    if (options.select !== false) this.setSelected(object);
    if (options.fit) this.fitCamera();
    if (this.groundShadow) this.updateShadowRig();
    return object;
  }

  // Remove a top-level object from the scene and dispose its resources.
  removeObject(object) {
    if (!object || !this.model) return;
    if (this.selected === object) this.setSelected(null);
    this.model.remove(object);
    object.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => m.dispose());
      }
    });
    this.modelBBox.setFromObject(this.model);
    if (this.groundShadow) this.updateShadowRig();
  }

  // Select (or clear) the highlighted object. Replaces any multi-selection
  // with the single object (or clears everything when null).
  setSelected(object) {
    this.selected = object || null;
    this.selectedSet = object ? new Set([object]) : new Set();
    this._refreshSelectionHelpers();
    if (this.onSelectionChanged) this.onSelectionChanged(this.selected);
  }

  // Toggle one object in the multi-selection (feature: multi-select).
  // `selected` follows the most recently toggled object so the gizmo and the
  // single-object panels keep a sensible subject.
  toggleSelect(object) {
    if (!object) { this.setSelected(null); return; }
    if (this.selectedSet.has(object)) {
      this.selectedSet.delete(object);
      if (this.selected === object) {
        const rest = [...this.selectedSet];
        this.selected = rest.length ? rest[rest.length - 1] : null;
      }
    } else {
      this.selectedSet.add(object);
      this.selected = object;
    }
    this._refreshSelectionHelpers();
    if (this.onSelectionChanged) this.onSelectionChanged(this.selected);
  }

  // Every selected object (multi-select aware).
  getSelectedList() {
    return [...this.selectedSet];
  }

  // Rebuild one BoxHelper per selected object.
  _refreshSelectionHelpers() {
    for (const h of this.selectionHelpers) {
      this.scene.remove(h);
      h.dispose();
    }
    this.selectionHelpers = [];
    for (const obj of this.selectedSet) {
      const helper = new THREE.BoxHelper(obj, 0xffc400);
      this.scene.add(helper);
      this.selectionHelpers.push(helper);
    }
    this.selectionHelper = this.selectionHelpers[0] || null;
  }

  setMaterialProvider(fn) {
    this.materialProvider = fn;
    this.applyMaterial();
  }

  applyMaterial() {
    if (!this.model) return;
    if (this.materialProvider) {
      const meshes = [];
      this.model.traverse((obj) => {
        // Wireframe overlay twins keep their own basic material.
        if (obj.isMesh && !obj.userData.isEdgeOverlay) meshes.push(obj);
      });
      const bounds = this.modelBBox;
      meshes.forEach((obj, i) => {
        const mat = this.materialProvider(obj, bounds, i, meshes.length);
        if (mat) obj.material = mat;
      });
    }
    // Fresh materials from the provider have no clipping planes yet; re-apply
    // the active set (no recompile needed unless the count changed, which it
    // did not here — planes are assigned, not added/removed).
    this._applyClipToMaterials(false);
    // Keep x-ray in force across material refreshes.
    if (this.xray) this._applyXRayToMaterials();
    if (this.groundShadow) this.updateShadowRig();
  }

  fitCamera() {
    if (!this.model) return;
    const box = this.modelBBox;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const aspect = this.container.clientWidth / (this.container.clientHeight || 1) || 1;
    const dist = maxDim * 1.15 / Math.min(1, aspect);
    if (this.camera.isOrthographicCamera) {
      this.camera.zoom = (this.camera.top - this.camera.bottom) / (dist * 1.25);
    }
    this.camera.position.set(center.x + dist, center.y + dist * 0.6, center.z + dist);
    this.camera.near = maxDim / 100;
    this.camera.far = maxDim * 100;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.update();
  }

  setAutoRotate(enabled, speed = 1.0, axis = 'y') {
    this.autoRotate = enabled;
    this.autoRotateSpeed = speed;
    this.autoRotateAxis = axis;
  }

  // ------------------------------------------------------------------
  // Camera: orthographic toggle, view presets, bookmarks
  // (feature: camera views)
  // ------------------------------------------------------------------

  // Swap between perspective and orthographic projection, preserving the
  // current view direction and visible extent as closely as possible.
  setOrthographic(enabled) {
    const want = !!enabled;
    if (want === !!this.camera.isOrthographicCamera) return;
    const old = this.camera;
    const dist = old.position.distanceTo(this.controls.target);
    let cam;
    if (want) {
      // Perspective -> ortho: frustum height = the visible height at target distance.
      const halfH = Math.tan(THREE.MathUtils.degToRad(old.fov / 2)) * dist;
      const halfW = halfH * (old.aspect || 1);
      cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, old.near, old.far);
    } else {
      // Ortho -> perspective: recover the fov from the frustum height.
      const halfH = Math.abs(old.top - old.bottom) / 2;
      const fov = halfH > 0 ? 2 * THREE.MathUtils.radToDeg(Math.atan2(halfH, Math.max(dist, 1e-6))) : 45;
      cam = new THREE.PerspectiveCamera(fov || 45, old.aspect || 1, old.near, old.far);
    }
    cam.position.copy(old.position);
    cam.quaternion.copy(old.quaternion);
    this.camera = cam;
    this.controls.object = this.camera;
    this.controls.update();
    this._onResize();
    // The post chain holds camera references; rebuild it when AO is on.
    if (this.composer) {
      this.composer = null;
      this.gtaoPass = null;
      if (this.aoEnabled) this.setAO(true);
    }
  }

  get isOrthographic() {
    return !!this.camera.isOrthographicCamera;
  }

  // Snap the camera to a standard view: front/back/left/right/top/bottom/iso.
  setViewPreset(name) {
    const box = this.modelBBox;
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const dist = maxDim * 2.2;
    const dirs = {
      front: [0, 0, 1],
      back: [0, 0, -1],
      right: [1, 0, 0],
      left: [-1, 0, 0],
      top: [0, 1, 0.0001],   // tiny z offset avoids the OrbitControls up-vector singularity
      bottom: [0, -1, 0.0001],
      iso: [1, 0.7, 1],
    };
    const d = dirs[name];
    if (!d) return false;
    const dir = new THREE.Vector3(d[0], d[1], d[2]).normalize();
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.camera.near = maxDim / 1000;
    this.camera.far = maxDim * 100;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.update();
    return true;
  }

  // Camera bookmarks (feature: camera views). Stored in memory for the session.
  saveCameraBookmark(name) {
    const key = String(name || '').trim();
    if (!key) return null;
    const bm = {
      position: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
      ortho: !!this.camera.isOrthographicCamera,
      time: Date.now(),
    };
    this._bookmarks.set(key, bm);
    return bm;
  }

  restoreCameraBookmark(name) {
    const bm = this._bookmarks.get(String(name || '').trim());
    if (!bm) return false;
    if (bm.ortho !== !!this.camera.isOrthographicCamera) this.setOrthographic(bm.ortho);
    this.camera.position.fromArray(bm.position);
    this.controls.target.fromArray(bm.target);
    this.controls.update();
    return true;
  }

  deleteCameraBookmark(name) {
    return this._bookmarks.delete(String(name || '').trim());
  }

  listCameraBookmarks() {
    return [...this._bookmarks.entries()].map(([name, bm]) => ({ name, ...bm }));
  }

  // ------------------------------------------------------------------
  // Display modes (features: x-ray, wireframe overlay)
  // ------------------------------------------------------------------

  // X-ray: make every model material translucent so interior geometry shows.
  // Original material state is saved per material and restored on toggle-off.
  setXRay(enabled) {
    this.xray = !!enabled;
    this._applyXRayToMaterials();
  }

  _applyXRayToMaterials() {
    if (!this.model) return;
    this.model.traverse((obj) => {
      if (!obj.isMesh || !obj.material || obj.userData.isEdgeOverlay) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (this.xray) {
          if (m.userData._xraySaved === undefined) {
            m.userData._xraySaved = {
              transparent: m.transparent,
              opacity: m.opacity,
              depthWrite: m.depthWrite,
            };
          }
          m.transparent = true;
          m.opacity = 0.35;
          m.depthWrite = false;
        } else if (m.userData._xraySaved !== undefined) {
          m.transparent = m.userData._xraySaved.transparent;
          m.opacity = m.userData._xraySaved.opacity;
          m.depthWrite = m.userData._xraySaved.depthWrite;
          delete m.userData._xraySaved;
        }
        m.needsUpdate = true;
      });
    });
  }

  // Wireframe overlay: a wireframe twin of every model mesh, parented to the
  // mesh so it follows transforms for free. The overlay is excluded from
  // picking, BVH building and material assignment (see guards there).
  setEdgeOverlay(enabled) {
    this.edgeOverlay = !!enabled;
    this._rebuildEdgeOverlay();
  }

  _rebuildEdgeOverlay() {
    // Detach old overlay wires (they share geometry with their source mesh,
    // so only the wire objects are removed — never dispose shared geometry).
    if (this.model) {
      const stale = [];
      this.model.traverse((obj) => {
        if (obj.userData.isEdgeOverlay) stale.push(obj);
      });
      for (const o of stale) {
        if (o.parent) o.parent.remove(o);
        o.geometry = null;
      }
    }
    if (this._edgeMaterial) {
      this._edgeMaterial.dispose();
      this._edgeMaterial = null;
    }
    if (!this.edgeOverlay || !this.model) return;

    this._edgeMaterial = new THREE.MeshBasicMaterial({
      color: 0x4f8dff,
      wireframe: true,
      transparent: true,
      opacity: 0.35,
      depthTest: true,
    });
    const sources = [];
    this.model.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry || obj.userData.isEdgeOverlay) return;
      sources.push(obj);
    });
    for (const src of sources) {
      const wire = new THREE.Mesh(src.geometry, this._edgeMaterial);
      wire.userData.isEdgeOverlay = true;
      wire.raycast = () => {}; // never pickable
      wire.matrixAutoUpdate = false; // identity local transform: follows the mesh
      src.add(wire);
    }
  }

  // Render one frame and return the canvas as a PNG Blob.
  // scale > 1 supersamples the capture (e.g. 2 => 2x resolution).
  captureFrame(scale = 1) {
    if (scale > 1) {
      const size = this.renderer.getSize(new THREE.Vector2());
      return this.captureFrameSized(Math.round(size.x * scale), Math.round(size.y * scale));
    }
    this._render();
    return new Promise((resolve) => {
      this.renderer.domElement.toBlob((blob) => resolve(blob), 'image/png');
    });
  }

  // Render one frame at a specific canvas size (for 360 export resizing).
  captureFrameSized(width, height) {
    const prevSize = new THREE.Vector2();
    this.renderer.getSize(prevSize);
    const prevRatio = this.renderer.getPixelRatio();
    const prevAspect = this.camera.aspect;

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    if (this.composer) this.composer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this._render();

    return new Promise((resolve) => {
      this.renderer.domElement.toBlob((blob) => {
        // Restore.
        this.renderer.setPixelRatio(prevRatio);
        this.renderer.setSize(prevSize.x, prevSize.y, false);
        if (this.composer) this.composer.setSize(prevSize.x, prevSize.y);
        this.camera.aspect = prevAspect;
        this.camera.updateProjectionMatrix();
        resolve(blob);
      }, 'image/png');
    });
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.renderer.setAnimationLoop(null);
    this.clearModel();
    this._removeShadowRig();
    if (this.composer) this.composer.dispose?.();
    this.renderer.dispose();
  }
}

function container_setup(viewer) {
  viewer.container.appendChild(viewer.renderer.domElement);
}
export function readNativeAssembly(bytes) {
  const group=new THREE.Group();
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  const decoder=new TextDecoder();
  let at=0;
  function attribute(count) {
    const values=new Float32Array(bytes.buffer,bytes.byteOffset+at,count*3);
    at+=values.byteLength;
    return new THREE.BufferAttribute(values,3);
  }
  while (at<bytes.length) {
    const len=view.getUint32(at,true);
    at+=4;
    const [name,count,paint]=JSON.parse(decoder.decode(bytes.subarray(at,at+len)));
    at=Math.ceil((at+len)/4)*4;
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',attribute(count));
    if(paint) geometry.setAttribute('color',attribute(count));
    geometry.computeVertexNormals();
    const material=new THREE.MeshStandardMaterial({vertexColors:paint,roughness:0.55});
    const mesh=new THREE.Mesh(geometry,material);
    mesh.name=name;
    if(paint) mesh.userData.origMaterial=material;
    group.add(mesh);
  }
  return group;
}
