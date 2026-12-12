import * as THREE from 'three';

export const MaterialModes = {
  PBR: 'PBR',
  ORIGINAL: 'ORIGINAL',
  PARTS: 'PARTS',
  WIREFRAME: 'WIREFRAME',
  BLUEPRINT: 'BLUEPRINT',
};

export const PBRPresets = {
  PLASTER: 'PLASTER',
  GOLD: 'GOLD',
  CLAY: 'CLAY',
  CUSTOM: 'CUSTOM',
};

// PBR preset definitions. Optional physical fields (clearcoat / sheen / ...)
// switch the preset to MeshPhysicalMaterial for lacquered, painted, silky or
// velvet-like looks.
// low/medium/high are the three stops of the height gradient; single-tone
// presets repeat the same color, wood/stone presets use subtle tonal spread.
const PRESET_DEFS = {
  // Classic
  PLASTER: { label: 'Plaster', group: 'Classic', roughness: 0.75, metalness: 0.0, low: 0xdddddd, medium: 0xdddddd, high: 0xdddddd },
  CLAY: { label: 'Clay', group: 'Classic', roughness: 1.0, metalness: 0.0, low: 0xc1785c, medium: 0xc1785c, high: 0xc1785c },
  GOLD: { label: 'Gold', group: 'Classic', roughness: 0.29, metalness: 0.89, low: 0xedba68, medium: 0xedba68, high: 0xedba68 },

  // Plastics & paint
  SHINY_PLASTIC: { label: 'Shiny plastic', group: 'Plastic & paint', roughness: 0.18, metalness: 0.0, clearcoat: 0.6, clearcoatRoughness: 0.12, low: 0xe8e6e2, medium: 0xe8e6e2, high: 0xe8e6e2 },
  MATTE_PLASTIC: { label: 'Matte plastic', group: 'Plastic & paint', roughness: 0.65, metalness: 0.0, low: 0xd9d9d9, medium: 0xd9d9d9, high: 0xd9d9d9 },
  SATIN_PAINT: { label: 'Satin paint', group: 'Plastic & paint', roughness: 0.45, metalness: 0.0, clearcoat: 0.35, clearcoatRoughness: 0.25, low: 0xcfd4da, medium: 0xcfd4da, high: 0xcfd4da },
  GLOSS_PAINT: { label: 'Gloss paint', group: 'Plastic & paint', roughness: 0.22, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.06, low: 0xcfd4da, medium: 0xcfd4da, high: 0xcfd4da },
  SOFT_TOUCH: { label: 'Soft-touch', group: 'Plastic & paint', roughness: 0.85, metalness: 0.0, sheen: 0.5, sheenRoughness: 0.7, sheenColor: 0xffffff, low: 0x9a9a9a, medium: 0x9a9a9a, high: 0x9a9a9a },

  // Metals
  CHROME: { label: 'Chrome', group: 'Metal', roughness: 0.06, metalness: 1.0, low: 0xf5f5f5, medium: 0xf5f5f5, high: 0xf5f5f5 },
  BRUSHED_STEEL: { label: 'Brushed steel', group: 'Metal', roughness: 0.35, metalness: 1.0, low: 0xc0c0c0, medium: 0xc0c0c0, high: 0xc0c0c0 },
  ALUMINIUM: { label: 'Aluminium', group: 'Metal', roughness: 0.45, metalness: 1.0, low: 0xd6d6d6, medium: 0xd6d6d6, high: 0xd6d6d6 },
  COPPER: { label: 'Copper', group: 'Metal', roughness: 0.25, metalness: 1.0, low: 0xb87333, medium: 0xb87333, high: 0xb87333 },

  // Wood (subtle tonal spread mimics grain variation)
  OAK: { label: 'Oak', group: 'Wood', roughness: 0.55, metalness: 0.0, clearcoat: 0.15, clearcoatRoughness: 0.4, low: 0xb08d5f, medium: 0xc8a06a, high: 0xb08d5f },
  WALNUT: { label: 'Walnut', group: 'Wood', roughness: 0.5, metalness: 0.0, low: 0x5b4232, medium: 0x6f4e37, high: 0x5b4232 },
  MAPLE: { label: 'Maple', group: 'Wood', roughness: 0.4, metalness: 0.0, clearcoat: 0.2, clearcoatRoughness: 0.35, low: 0xd9b98a, medium: 0xe6c89a, high: 0xd9b98a },

  // 3D printing materials
  PLA: { label: 'PLA', group: '3D print', roughness: 0.32, metalness: 0.0, low: 0xe3e3e3, medium: 0xe3e3e3, high: 0xe3e3e3 },
  PLA_SILK: { label: 'Silk PLA', group: '3D print', roughness: 0.12, metalness: 0.15, clearcoat: 0.7, clearcoatRoughness: 0.1, low: 0xd8d8dc, medium: 0xcfd2da, high: 0xd8d8dc },
  PETG: { label: 'PETG', group: '3D print', roughness: 0.18, metalness: 0.0, clearcoat: 0.5, clearcoatRoughness: 0.1, low: 0xdfe8e6, medium: 0xdfe8e6, high: 0xdfe8e6 },
  ABS: { label: 'ABS', group: '3D print', roughness: 0.45, metalness: 0.0, low: 0xdadada, medium: 0xdadada, high: 0xdadada },
  RESIN: { label: 'Resin (SLA)', group: '3D print', roughness: 0.12, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.08, low: 0xd8d4cc, medium: 0xd8d4cc, high: 0xd8d4cc },
  NYLON: { label: 'Nylon (PA12)', group: '3D print', roughness: 0.6, metalness: 0.0, low: 0xcfcfc8, medium: 0xcfcfc8, high: 0xcfcfc8 },

  // Stone
  MARBLE: { label: 'Marble', group: 'Stone', roughness: 0.22, metalness: 0.0, clearcoat: 0.4, clearcoatRoughness: 0.15, low: 0xe9e7e1, medium: 0xf4f2ec, high: 0xe9e7e1 },
  CONCRETE: { label: 'Concrete', group: 'Stone', roughness: 0.9, metalness: 0.0, low: 0xadadad, medium: 0xadadad, high: 0xadadad },
};

// Dropdown rows: [id, label, group] in definition order.
export function listMaterialPresets() {
  return Object.entries(PRESET_DEFS).map(([id, d]) => ({ id, label: d.label, group: d.group }));
}

function hexToColor(hex) {
  if (hex instanceof THREE.Color) return hex.clone();
  if (typeof hex === 'number') return new THREE.Color(hex);
  return new THREE.Color(hex); // css string like #rrggbb
}

export class MaterialManager {
  constructor() {
    this.mode = MaterialModes.PBR;
    this.preset = PBRPresets.PLASTER;
    this.custom = {
      low: '#8395c2',
      medium: '#8395c2',
      high: '#8395c2',
      roughness: 0.21,
      metalness: 0.33,
    };
    this.envMap = null;
    this.envMapIntensity = 1.0;
    this._cache = new Map();
    this._partsColors = null;
  }

  setMode(mode) {
    this.mode = mode;
    this._cache.clear();
  }

  setPreset(preset) {
    this.preset = preset;
    this._cache.clear();
  }

  setCustom(custom) {
    Object.assign(this.custom, custom);
    this._cache.clear();
  }

  setEnv(envMap, intensity) {
    this.envMap = envMap;
    this.envMapIntensity = intensity;
    this._cache.clear();
  }

  _currentDef() {
    if (this.preset === PBRPresets.CUSTOM) {
      return {
        roughness: this.custom.roughness,
        metalness: this.custom.metalness,
        low: hexToColor(this.custom.low),
        medium: hexToColor(this.custom.medium),
        high: hexToColor(this.custom.high),
      };
    }
    const d = PRESET_DEFS[this.preset] || PRESET_DEFS.PLASTER;
    return {
      roughness: d.roughness,
      metalness: d.metalness,
      clearcoat: d.clearcoat,
      clearcoatRoughness: d.clearcoatRoughness,
      sheen: d.sheen,
      sheenRoughness: d.sheenRoughness,
      sheenColor: d.sheenColor,
      low: hexToColor(d.low),
      medium: hexToColor(d.medium),
      high: hexToColor(d.high),
    };
  }

  // Build a PBR material with a height-based 3-color gradient injected via onBeforeCompile.
  _buildGradient(bounds) {
    const def = this._currentDef();
    const minY = bounds && isFinite(bounds.min.y) ? bounds.min.y : 0;
    const maxY = bounds && isFinite(bounds.max.y) ? bounds.max.y : 1;

    // Physical features (clearcoat / sheen) need MeshPhysicalMaterial;
    // plain presets stay on the cheaper MeshStandardMaterial.
    const physical = def.clearcoat !== undefined || def.sheen !== undefined;
    const params = {
      color: 0xffffff,
      roughness: def.roughness,
      metalness: def.metalness,
      envMap: this.envMap,
      envMapIntensity: this.envMapIntensity,
    };
    if (physical) {
      if (def.clearcoat !== undefined) {
        params.clearcoat = def.clearcoat;
        params.clearcoatRoughness = def.clearcoatRoughness ?? 0.1;
      }
      if (def.sheen !== undefined) {
        params.sheen = def.sheen;
        params.sheenRoughness = def.sheenRoughness ?? 0.5;
        params.sheenColor = hexToColor(def.sheenColor ?? 0xffffff);
      }
    }
    const mat = physical
      ? new THREE.MeshPhysicalMaterial(params)
      : new THREE.MeshStandardMaterial(params);

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uLowColor = { value: def.low };
      shader.uniforms.uMediumColor = { value: def.medium };
      shader.uniforms.uHighColor = { value: def.high };
      shader.uniforms.uMinY = { value: minY };
      shader.uniforms.uMaxY = { value: maxY };

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
         varying float vGradientT;
         uniform float uMinY;
         uniform float uMaxY;`
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 gWorldPos = modelMatrix * vec4( transformed, 1.0 );
         float gRange = max( uMaxY - uMinY, 0.0001 );
         vGradientT = clamp( ( gWorldPos.y - uMinY ) / gRange, 0.0, 1.0 );`
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
         varying float vGradientT;
         uniform vec3 uLowColor;
         uniform vec3 uMediumColor;
         uniform vec3 uHighColor;
         vec3 psvGradient() {
           if ( vGradientT < 0.5 ) {
             return mix( uLowColor, uMediumColor, vGradientT * 2.0 );
           }
           return mix( uMediumColor, uHighColor, ( vGradientT - 0.5 ) * 2.0 );
         }`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         diffuseColor.rgb = psvGradient();`
      );
    };

    // Ensure a unique program per material instance.
    mat.customProgramCacheKey = () => 'psv-gradient';
    return mat;
  }

  _buildWireframe() {
    return new THREE.MeshBasicMaterial({ color: 0x9aa0aa, wireframe: true });
  }

  _buildBlueprint() {
    return new THREE.MeshBasicMaterial({ color: 0x1e3a5f });
  }

  // PARTS mode: assign a distinct color per mesh (simplified connected-parts).
  _partsColor(index, total) {
    if (!this._partsColors || this._partsColors.length !== total) {
      this._partsColors = [];
      for (let i = 0; i < total; i++) {
        const hue = (i * 137.508) % 360; // golden-angle spacing
        const color = new THREE.Color();
        color.setHSL(hue / 360, 0.55, 0.6);
        this._partsColors.push(color);
      }
    }
    return this._partsColors[index % this._partsColors.length];
  }

  // Material provider: (mesh, bounds, meshIndex, meshCount) => material
  getProvider() {
    return (mesh, bounds, meshIndex = 0, meshCount = 1) => {
      // ORIGINAL mode must see per-mesh authored materials before any
      // shared cache lookup (the cache key does not identify the mesh).
      if (this.mode === MaterialModes.ORIGINAL) {
        const orig = mesh.userData && mesh.userData.origMaterial;
        if (orig) return orig;
      }
      const key = `${this.mode}|${this.preset}|${JSON.stringify(this.custom)}|${
        bounds ? bounds.min.y + ',' + bounds.max.y : ''
      }`;
      if (this._cache.has(key)) {
        const cached = this._cache.get(key);
        if (this.mode === MaterialModes.PARTS && cached.length) {
          return cached[meshIndex % cached.length];
        }
        return cached;
      }

      let material;
      switch (this.mode) {
        case MaterialModes.WIREFRAME:
          material = this._buildWireframe();
          this._cache.set(key, material);
          break;
        case MaterialModes.BLUEPRINT:
          material = this._buildBlueprint();
          this._cache.set(key, material);
          break;
        case MaterialModes.ORIGINAL: {
          // Keep the source-authored material (GLB textures etc.). Meshes
          // without one (plain STL) fall back to the current PBR preset.
          const orig = mesh.userData && mesh.userData.origMaterial;
          if (orig) return orig;
          material = this._buildGradient(bounds);
          this._cache.set(key, material);
          break;
        }
        case MaterialModes.PARTS: {
          // Build one gradient material per part with a distinct tint.
          const mats = [];
          for (let i = 0; i < Math.max(meshCount, 1); i++) {
            const m = this._buildGradient(bounds);
            mats.push(m);
          }
          this._cache.set(key, mats);
          return mats[meshIndex % mats.length];
        }
        default:
          material = this._buildGradient(bounds);
          this._cache.set(key, material);
          break;
      }
      return material;
    };
  }

  dispose() {
    this._cache.forEach((v) => {
      if (Array.isArray(v)) v.forEach((m) => m.dispose());
      else if (v && v.dispose) v.dispose();
    });
    this._cache.clear();
  }
}