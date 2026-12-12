// Procedural heightmap generators (feature: heightmaps).
// Seeded, dependency-free terrain synthesis: value noise + fBm with several
// transform variants, converted to a watertight solid (top surface + skirt +
// base). Everything is pure math — no image decoding — so it runs headless.
import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Seeded PRNG + value noise
// ---------------------------------------------------------------------------

// mulberry32: tiny, fast, good-enough seeded PRNG.
export function makeRng(seed = 1) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 2D value-noise lattice built from a seeded PRNG.
function makeLattice(res, rng) {
  const g = new Float32Array(res * res);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  return g;
}

function smoothstep(t) { return t * t * (3 - 2 * t); }

// Sample the lattice at fractional coords (u, v in [0, res)) with bilinear +
// smoothstep interpolation. Wraps at the edges so tiles are seamless.
function sampleLattice(g, res, u, v) {
  const x0 = Math.floor(u) % res, y0 = Math.floor(v) % res;
  const x1 = (x0 + 1) % res, y1 = (y0 + 1) % res;
  const fx = smoothstep(u - Math.floor(u));
  const fy = smoothstep(v - Math.floor(v));
  const a = g[y0 * res + x0], b = g[y0 * res + x1];
  const c = g[y1 * res + x0], d = g[y1 * res + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

// ---------------------------------------------------------------------------
// Heightmap generation
// ---------------------------------------------------------------------------

export const HEIGHTMAP_TYPES = [
  { id: 'fbm', label: 'fBm terrain (rolling hills)' },
  { id: 'ridged', label: 'Ridged (mountain ranges)' },
  { id: 'terraced', label: 'Terraced (rice-field steps)' },
  { id: 'waves', label: 'Waves (interference ripples)' },
  { id: 'craters', label: 'Craters (impacts)' },
  { id: 'dunes', label: 'Dunes (wind ripples)' },
];

// Generate a heightmap. Returns { data: Float32Array(res*res), res, min, max }
// with values normalized to [0, 1].
// options: { type, res = 128, seed = 1, octaves = 5, frequency = 4, amplitude = 1 }
export function generateHeightmap(options = {}) {
  const type = options.type || 'fbm';
  const res = Math.max(16, Math.min(512, Math.round(options.res || 128)));
  const seed = (options.seed ?? 1) >>> 0;
  const octaves = Math.max(1, Math.min(8, Math.round(options.octaves || 5)));
  const baseFreq = Math.max(1, Math.min(32, Math.round(options.frequency || 4)));

  const data = new Float32Array(res * res);
  const rng = makeRng(seed || 1);

  if (type === 'waves') {
    // Interference of a few plane waves + a little noise for organic feel.
    const waves = [];
    const nw = 3 + Math.floor(rng() * 3);
    for (let i = 0; i < nw; i++) {
      const ang = rng() * Math.PI * 2;
      waves.push({
        kx: Math.cos(ang) * (1 + rng() * baseFreq * 0.5),
        ky: Math.sin(ang) * (1 + rng() * baseFreq * 0.5),
        phase: rng() * Math.PI * 2,
        amp: 0.5 + rng() * 0.5,
      });
    }
    for (let y = 0; y < res; y++) {
      for (let x = 0; x < res; x++) {
        const u = x / res, v = y / res;
        let s = 0, ampSum = 0;
        for (const w of waves) {
          s += w.amp * Math.sin((u * w.kx + v * w.ky) * Math.PI * 2 + w.phase);
          ampSum += w.amp;
        }
        data[y * res + x] = (s / ampSum) * 0.5 + 0.5;
      }
    }
  } else if (type === 'craters') {
    // Base fBm + a handful of impact craters (rim + bowl).
    const lattices = [];
    for (let o = 0; o < octaves; o++) {
      lattices.push({ g: makeLattice(baseFreq * (1 << o), rng), freq: baseFreq * (1 << o) });
    }
    for (let y = 0; y < res; y++) {
      for (let x = 0; x < res; x++) {
        const u = x / res, v = y / res;
        let s = 0, amp = 1, freqSum = 0;
        for (const l of lattices) {
          s += amp * sampleLattice(l.g, l.freq, u * l.freq, v * l.freq);
          freqSum += amp; amp *= 0.5;
        }
        data[y * res + x] = s / freqSum;
      }
    }
    const nCraters = 4 + Math.floor(rng() * 5);
    for (let c = 0; c < nCraters; c++) {
      const cx = rng(), cy = rng();
      const r = 0.06 + rng() * 0.16;
      const depth = 0.35 + rng() * 0.4;
      for (let y = 0; y < res; y++) {
        for (let x = 0; x < res; x++) {
          const dx = x / res - cx, dy = y / res - cy;
          const d = Math.sqrt(dx * dx + dy * dy);
          const idx = y * res + x;
          if (d < r) {
            // Bowl: smooth dip; rim: raised ring just outside.
            const t = d / r;
            data[idx] -= depth * (1 - t * t) * (1 - t * t);
          } else if (d < r * 1.35) {
            const t = (d - r) / (r * 0.35);
            data[idx] += depth * 0.35 * Math.sin(t * Math.PI);
          }
        }
      }
    }
  } else {
    // fBm family: fbm / ridged / terraced / dunes share the octave stack.
    const lattices = [];
    for (let o = 0; o < octaves; o++) {
      lattices.push({ g: makeLattice(baseFreq * (1 << o), rng), freq: baseFreq * (1 << o) });
    }
    for (let y = 0; y < res; y++) {
      for (let x = 0; x < res; x++) {
        const u = x / res, v = y / res;
        let s = 0, amp = 1, freqSum = 0;
        for (const l of lattices) {
          let n = sampleLattice(l.g, l.freq, u * l.freq, v * l.freq);
          if (type === 'ridged') n = 1 - Math.abs(n * 2 - 1); // ridge transform
          if (type === 'dunes') n = n * n; // sharpen crests, flatten troughs
          s += amp * n;
          freqSum += amp;
          amp *= 0.5;
        }
        let h = s / freqSum;
        if (type === 'terraced') {
          const steps = 6;
          h = Math.round(h * steps) / steps;
        }
        data[y * res + x] = h;
      }
    }
  }

  // Normalize to [0, 1].
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < data.length; i++) {
    if (data[i] < min) min = data[i];
    if (data[i] > max) max = data[i];
  }
  const span = max - min || 1;
  for (let i = 0; i < data.length; i++) data[i] = (data[i] - min) / span;
  return { data, res, min: 0, max: 1 };
}

// ---------------------------------------------------------------------------
// Heightmap -> watertight solid
// ---------------------------------------------------------------------------

// Build a solid mesh from a heightmap: top surface grid + vertical skirt +
// flat base. options: { size = 2 (world units, XZ extent), height = 0.5,
// baseThickness = 0 (extra slab under min) }.
// Returns a NEW non-indexed BufferGeometry with position + normal.
export function heightmapToSolid(hm, options = {}) {
  const res = hm.res;
  const data = hm.data;
  const size = options.size ?? 2;
  const height = options.height ?? 0.5;
  const baseThickness = options.baseThickness ?? 0;

  const half = size / 2;
  const step = size / (res - 1);
  const yAt = (i) => baseThickness + data[i] * height;
  const xAt = (ix) => -half + ix * step;
  const zAt = (iz) => -half + iz * step;

  const positions = [];
  const pushTri = (a, b, c) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  const P = (ix, iz) => [xAt(ix), yAt(iz * res + ix), zAt(iz)];

  // Top surface (outward = +Y).
  for (let iz = 0; iz < res - 1; iz++) {
    for (let ix = 0; ix < res - 1; ix++) {
      const a = P(ix, iz), b = P(ix + 1, iz), c = P(ix + 1, iz + 1), d = P(ix, iz + 1);
      pushTri(a, c, b);
      pushTri(a, d, c);
    }
  }

  const yb = 0; // base plane
  // Skirt walls: each quad runs from the top edge down to yb, wound so the
  // cross product points outward (-Z, +Z, -X, +X respectively).
  for (let k = 0; k < res - 1; k++) {
    // -Z wall (z = -half), top edge along x at iz = 0.
    {
      const x0 = xAt(k), x1 = xAt(k + 1);
      const t0 = yAt(0 * res + k), t1 = yAt(0 * res + k + 1);
      const A = [x0, yb, -half], B = [x1, yb, -half], C = [x1, t1, -half], D = [x0, t0, -half];
      pushTri(A, C, B);
      pushTri(A, D, C);
    }
    // +Z wall (z = +half), top edge along x at iz = res-1.
    {
      const x0 = xAt(k), x1 = xAt(k + 1);
      const t0 = yAt((res - 1) * res + k), t1 = yAt((res - 1) * res + k + 1);
      const A = [x0, yb, half], B = [x1, yb, half], C = [x1, t1, half], D = [x0, t0, half];
      pushTri(A, B, C);
      pushTri(A, C, D);
    }
    // -X wall (x = -half), top edge along z at ix = 0.
    {
      const z0 = zAt(k), z1 = zAt(k + 1);
      const t0 = yAt(k * res + 0), t1 = yAt((k + 1) * res + 0);
      const A = [-half, yb, z0], B = [-half, yb, z1], C = [-half, t1, z1], D = [-half, t0, z0];
      pushTri(A, B, C);
      pushTri(A, C, D);
    }
    // +X wall (x = +half), top edge along z at ix = res-1.
    {
      const z0 = zAt(k), z1 = zAt(k + 1);
      const t0 = yAt(k * res + res - 1), t1 = yAt((k + 1) * res + res - 1);
      const A = [half, yb, z0], B = [half, yb, z1], C = [half, t1, z1], D = [half, t0, z0];
      pushTri(A, C, B);
      pushTri(A, D, C);
    }
  }

  // Base (outward = -Y). Emitted as a grid matching the top surface so its
  // boundary edges coincide with the skirt bottoms. A single quad would leave
  // the subdivided skirt-bottom edges unmatched (holes): 4*(res-1)+4 boundary
  // edges. Winding a,b,c / a,c,d yields the outward (-Y) normal.
  for (let iz = 0; iz < res - 1; iz++) {
    for (let ix = 0; ix < res - 1; ix++) {
      const a = [xAt(ix), yb, zAt(iz)];
      const b = [xAt(ix + 1), yb, zAt(iz)];
      const c = [xAt(ix + 1), yb, zAt(iz + 1)];
      const d = [xAt(ix), yb, zAt(iz + 1)];
      pushTri(a, b, c);
      pushTri(a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}