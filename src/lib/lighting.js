import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

// Lighting presets.
//  - type "equirect": a single equirectangular .hdr (or .jpg/.png/.webp) map.
//  - type "cubemap":  six face files (px, nx, py, ny, pz, nz).
// The four original presets plus their Cineon variants ship with the app;
// STUDIO/WORKSHOP/DAYLIGHT are CC0 HDRIs from Poly Haven.
export const LIGHTING_PRESETS = [
  { id: 'DEFAULT', label: 'Default', group: 'Bundled', type: 'equirect', path: 'img/environments/default/equirectangular.hdr' },
  { id: 'NEUTRAL', label: 'Neutral', group: 'Bundled', type: 'equirect', path: 'img/environments/neutral/equirectangular.hdr' },
  { id: 'WARM_COLD', label: 'Warm cold', group: 'Bundled', type: 'equirect', path: 'img/environments/warmcold/equirectangular.hdr' },
  { id: 'FANCY', label: 'Fancy', group: 'Bundled', type: 'equirect', path: 'img/environments/fancy/equirectangular.hdr' },
  { id: 'STUDIO', label: 'Studio', group: 'Studio & outdoor', type: 'equirect', path: 'img/environments/studio/equirectangular.hdr' },
  { id: 'WORKSHOP', label: 'Workshop', group: 'Studio & outdoor', type: 'equirect', path: 'img/environments/workshop/equirectangular.hdr' },
  { id: 'DAYLIGHT', label: 'Daylight sky', group: 'Studio & outdoor', type: 'equirect', path: 'img/environments/daylight/equirectangular.hdr' },
  { id: 'DEFAULT_CINEON', label: 'Default (Cineon)', group: 'Cineon', type: 'cubemap', dir: 'img/environments/default-cineon' },
  { id: 'NEUTRAL_CINEON', label: 'Neutral (Cineon)', group: 'Cineon', type: 'cubemap', dir: 'img/environments/neutral-cineon' },
  { id: 'WARM_COLD_CINEON', label: 'Warm cold (Cineon)', group: 'Cineon', type: 'cubemap', dir: 'img/environments/warmcold-cineon' },
  { id: 'FANCY_CINEON', label: 'Fancy (Cineon)', group: 'Cineon', type: 'cubemap', dir: 'img/environments/fancy-cineon' },
];

// Fallback flat lighting per preset (used when an environment map fails to load,
// and as a subtle key/fill rig on top of every environment).
// `hemi` is a sky/ground hemisphere fill: without it, downward-facing surfaces
// (chins, necks, overhangs) receive only ambient and render as hard black
// wedges, which reads as a "plane" slicing through the model.
const PRESET_FALLBACK = {
  DEFAULT: { ambient: 0x404040, key: 0xffffff, keyIntensity: 2.0, fill: 0x8899bb, fillIntensity: 0.6, hemiSky: 0xcfd8e8, hemiGround: 0x8d8478, hemiIntensity: 0.5 },
  NEUTRAL: { ambient: 0x3a3a3a, key: 0xffffff, keyIntensity: 1.8, fill: 0x99aabb, fillIntensity: 0.5, hemiSky: 0xd8d8d8, hemiGround: 0x8a8a8a, hemiIntensity: 0.5 },
  WARM_COLD: { ambient: 0x333333, key: 0xffe0b0, keyIntensity: 2.2, fill: 0x88aaff, fillIntensity: 0.8, hemiSky: 0xffe8c8, hemiGround: 0x7788aa, hemiIntensity: 0.55 },
  FANCY: { ambient: 0x2a2a33, key: 0xffd9a0, keyIntensity: 2.4, fill: 0x6688ff, fillIntensity: 1.0, hemiSky: 0xffd9a0, hemiGround: 0x5566aa, hemiIntensity: 0.6 },
  STUDIO: { ambient: 0x404040, key: 0xffffff, keyIntensity: 2.0, fill: 0x8899bb, fillIntensity: 0.6, hemiSky: 0xcfd8e8, hemiGround: 0x8d8478, hemiIntensity: 0.5 },
  WORKSHOP: { ambient: 0x383430, key: 0xffe8c8, keyIntensity: 2.2, fill: 0x8899bb, fillIntensity: 0.6, hemiSky: 0xffe8c8, hemiGround: 0x6f665c, hemiIntensity: 0.5 },
  DAYLIGHT: { ambient: 0x445060, key: 0xffffff, keyIntensity: 2.4, fill: 0x88aaff, fillIntensity: 0.7, hemiSky: 0xbfd4ff, hemiGround: 0x9a8f7a, hemiIntensity: 0.6 },
};

const CUBEMAP_FACES = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];

export class LightingManager {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();
    this.envMap = null;
    this.preset = 'DEFAULT';
    this.intensity = 1.0;
    this.orientation = 0; // Y-rotation of the environment, radians
    this.customEnvSource = null; // url/data-url of a user-loaded environment
    this._fallbackLights = null;
    this._cache = new Map();
  }

  // Load an equirectangular texture (HDR or LDR image) from url/data-url.
  async _loadEquirect(url) {
    let tex = this._cache.get(url);
    if (!tex) {
      if (/\.hdr(\?|$)/i.test(url)) {
        tex = await new RGBELoader().loadAsync(url);
      } else {
        tex = await new THREE.TextureLoader().loadAsync(url);
        tex.colorSpace = THREE.SRGBColorSpace;
      }
      tex.mapping = THREE.EquirectangularReflectionMapping;
      this._cache.set(url, tex);
    }
    return tex;
  }

  // Load a six-face cubemap from a directory containing px/nx/py/ny/pz/nz.hdr.
  // CubeTextureLoader cannot parse HDR, so faces are loaded with RGBELoader
  // and assembled into a CubeTexture of DataTextures (three uploads their
  // raw float data for cube faces).
  async _loadCubemap(dir) {
    const key = `cubemap:${dir}`;
    let tex = this._cache.get(key);
    if (!tex) {
      const urls = CUBEMAP_FACES.map((f) => `${dir}/${f}.hdr`);
      const faces = await Promise.all(urls.map((u) => new RGBELoader().loadAsync(u)));
      tex = new THREE.CubeTexture(faces);
      tex.format = faces[0].format;
      tex.type = faces[0].type;
      tex.colorSpace = THREE.LinearSRGBColorSpace;
      tex.needsUpdate = true;
      this._cache.set(key, tex);
    }
    return tex;
  }

  _applyEnvTexture(tex) {
    const rt = this.pmrem.fromEquirectangular(tex);
    if (this.envMap && this.envMap.dispose) this.envMap.dispose();
    this.envMap = rt.texture;
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = this.intensity;
    this.scene.environmentRotation.set(0, this.orientation, 0);
    this.scene.background = null; // background handled by BackgroundManager
  }

  async setPreset(name) {
    this.preset = name;
    const def = LIGHTING_PRESETS.find((p) => p.id === name);
    if (!def) return this._applyFallback();

    try {
      let tex;
      if (def.type === 'cubemap') {
        tex = await this._loadCubemap(def.dir);
        const rt = this.pmrem.fromCubemap(tex);
        if (this.envMap && this.envMap.dispose) this.envMap.dispose();
        this.envMap = rt.texture;
        this.scene.environment = this.envMap;
        this.scene.environmentIntensity = this.intensity;
        this.scene.environmentRotation.set(0, this.orientation, 0);
        this.scene.background = null;
      } else {
        tex = await this._loadEquirect(def.path);
        this._applyEnvTexture(tex);
      }
      this._applyFallback(); // keep a subtle key light on top for definition
      return this.envMap;
    } catch (e) {
      console.warn('[lighting] environment load failed, using fallback lights', e);
      return this._applyFallback();
    }
  }

  // Load a user-provided environment (data-url or path): .hdr via RGBELoader,
  // otherwise .jpg/.png/.webp as an LDR equirectangular map.
  async setCustomEnv(url) {
    this.customEnvSource = url;
    try {
      const tex = await this._loadEquirect(url);
      this._applyEnvTexture(tex);
      this._applyFallback();
      return this.envMap;
    } catch (e) {
      console.warn('[lighting] custom environment load failed', e);
      this.customEnvSource = null;
      return null;
    }
  }

  _applyFallback() {
    this._clearFallback();
    const f = PRESET_FALLBACK[this.preset] || PRESET_FALLBACK.DEFAULT;
    const ambient = new THREE.AmbientLight(f.ambient, 0.6);
    const key = new THREE.DirectionalLight(f.key, f.keyIntensity);
    key.position.set(3, 5, 2);
    const fill = new THREE.DirectionalLight(f.fill, f.fillIntensity);
    fill.position.set(-4, 2, -3);
    // Sky/ground fill so downward-facing surfaces never drop to ambient-only.
    const hemi = new THREE.HemisphereLight(f.hemiSky, f.hemiGround, f.hemiIntensity);
    hemi.position.set(0, 1, 0);
    this._fallbackLights = new THREE.Group();
    this._fallbackLights.add(ambient, key, fill, hemi);
    this._fallbackLights.rotation.y = this.orientation;
    this.scene.add(this._fallbackLights);
    return null;
  }

  _clearFallback() {
    if (this._fallbackLights) {
      this.scene.remove(this._fallbackLights);
      this._fallbackLights = null;
    }
  }

  setIntensity(v) {
    this.intensity = v;
    if (this.scene.environment) this.scene.environmentIntensity = v;
  }

  setOrientation(radians) {
    this.orientation = radians;
    // Rotate the environment map itself (three r167+) so highlights move.
    if (this.scene.environment) this.scene.environmentRotation.set(0, radians, 0);
    if (this._fallbackLights) {
      this._fallbackLights.rotation.y = radians;
    }
  }

  dispose() {
    this._clearFallback();
    this.pmrem.dispose();
    this._cache.forEach((t) => t.dispose());
    this._cache.clear();
  }
}