// Procedural built-in displacement patterns (the texture gallery).
// Each pattern renders a grayscale canvas; luminance becomes the heightmap.
// Custom user images and generated text are handled elsewhere.

export const PatternList = [
  { id: 'flat', label: 'Flat (no displacement)' },
  { id: 'waves', label: 'Waves' },
  { id: 'bricks', label: 'Bricks' },
  { id: 'honeycomb', label: 'Honeycomb' },
  { id: 'dots', label: 'Dots' },
  { id: 'grid', label: 'Grid' },
  { id: 'checker', label: 'Checker' },
  { id: 'stripes', label: 'Stripes' },
  { id: 'crosshatch', label: 'Crosshatch' },
  { id: 'noise', label: 'Noise' },
  { id: 'voronoi', label: 'Voronoi' },
  { id: 'ripples', label: 'Ripples' },
  { id: 'scales', label: 'Scales' },
  { id: 'diamond', label: 'Diamond plate' },
  { id: 'gears', label: 'Gears' },
  { id: 'stars', label: 'Stars' },
  { id: 'spiral', label: 'Spiral' },
  { id: 'wood', label: 'Wood grain' },
  { id: 'marble', label: 'Marble' },
  { id: 'circuit', label: 'Circuit' },
  { id: 'hexgrid', label: 'Hex grid' },
  { id: 'chevron', label: 'Chevron' },
  { id: 'frame', label: 'Frame border' },
];

const SIZE = 512;

function makeCanvas() {
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  return c;
}

// Deterministic pseudo-random for reproducible patterns.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Value noise with smooth interpolation.
function valueNoise(ctx, w, h, cells, seed) {
  const rnd = mulberry32(seed);
  const grid = [];
  for (let y = 0; y <= cells; y++) {
    grid[y] = [];
    for (let x = 0; x <= cells; x++) grid[y][x] = rnd();
  }
  const img = ctx.createImageData(w, h);
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * cells;
      const fy = (y / h) * cells;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = smooth(fx - x0), ty = smooth(fy - y0);
      const v00 = grid[y0][x0], v10 = grid[y0][x0 + 1];
      const v01 = grid[y0 + 1][x0], v11 = grid[y0 + 1][x0 + 1];
      const v = (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
      const i = (y * w + x) * 4;
      const c = Math.round(v * 255);
      img.data[i] = c; img.data[i + 1] = c; img.data[i + 2] = c; img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

const painters = {
  flat(ctx) {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, SIZE, SIZE);
  },
  waves(ctx) {
    const img = ctx.createImageData(SIZE, SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const v = 0.5 + 0.5 * Math.sin((x / SIZE) * Math.PI * 8 + Math.sin((y / SIZE) * Math.PI * 4) * 2);
        const i = (y * SIZE + x) * 4;
        const c = Math.round(v * 255);
        img.data[i] = c; img.data[i + 1] = c; img.data[i + 2] = c; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  },
  bricks(ctx) {
    ctx.fillStyle = '#303030';
    ctx.fillRect(0, 0, SIZE, SIZE);
    const bh = SIZE / 8, bw = SIZE / 4;
    ctx.fillStyle = '#e0e0e0';
    for (let row = 0; row < 8; row++) {
      const offset = (row % 2) * (bw / 2);
      for (let col = -1; col < 5; col++) {
        ctx.fillRect(col * bw + offset + 3, row * bh + 3, bw - 6, bh - 6);
      }
    }
  },
  honeycomb(ctx) {
    ctx.fillStyle = '#202020';
    ctx.fillRect(0, 0, SIZE, SIZE);
    const r = SIZE / 14;
    const h = r * Math.sqrt(3);
    ctx.fillStyle = '#e8e8e8';
    for (let row = 0; row * h < SIZE + h; row++) {
      for (let col = 0; col * r * 1.5 < SIZE + r; col++) {
        const cx = col * r * 1.5;
        const cy = row * h + (col % 2) * (h / 2);
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI / 3) * k;
          const px = cx + Math.cos(a) * (r - 3);
          const py = cy + Math.sin(a) * (r - 3);
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      }
    }
  },
  dots(ctx) {
    ctx.fillStyle = '#282828';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = '#f0f0f0';
    const step = SIZE / 10;
    for (let y = step / 2; y < SIZE; y += step) {
      for (let x = step / 2; x < SIZE; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, step * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  },
  grid(ctx) {
    ctx.fillStyle = '#181818';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = 6;
    const step = SIZE / 8;
    for (let i = 0; i <= 8; i++) {
      ctx.beginPath(); ctx.moveTo(i * step, 0); ctx.lineTo(i * step, SIZE); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i * step); ctx.lineTo(SIZE, i * step); ctx.stroke();
    }
  },
  checker(ctx) {
    const n = 8, s = SIZE / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        ctx.fillStyle = (x + y) % 2 ? '#f0f0f0' : '#202020';
        ctx.fillRect(x * s, y * s, s, s);
      }
    }
  },
  stripes(ctx) {
    const n = 12, s = SIZE / n;
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = i % 2 ? '#f0f0f0' : '#282828';
      ctx.fillRect(i * s, 0, s, SIZE);
    }
  },
  crosshatch(ctx) {
    ctx.fillStyle = '#202020';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.strokeStyle = '#e0e0e0';
    ctx.lineWidth = 4;
    const step = SIZE / 16;
    for (let i = -SIZE; i < SIZE * 2; i += step) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + SIZE, SIZE); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(i + SIZE, 0); ctx.lineTo(i, SIZE); ctx.stroke();
    }
  },
  noise(ctx) {
    valueNoise(ctx, SIZE, SIZE, 32, 1234);
  },
  voronoi(ctx) {
    const rnd = mulberry32(99);
    const pts = [];
    const n = 24;
    for (let i = 0; i < n; i++) pts.push([rnd() * SIZE, rnd() * SIZE]);
    const img = ctx.createImageData(SIZE, SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        let d1 = 1e9, d2 = 1e9;
        for (const [px, py] of pts) {
          const d = Math.hypot(x - px, y - py);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
        }
        const v = Math.min(1, (d2 - d1) / 40);
        const i = (y * SIZE + x) * 4;
        const c = Math.round(v * 255);
        img.data[i] = c; img.data[i + 1] = c; img.data[i + 2] = c; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  },
  ripples(ctx) {
    const img = ctx.createImageData(SIZE, SIZE);
    const cx = SIZE / 2, cy = SIZE / 2;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const d = Math.hypot(x - cx, y - cy) / SIZE;
        const v = 0.5 + 0.5 * Math.sin(d * Math.PI * 16);
        const i = (y * SIZE + x) * 4;
        const c = Math.round(v * 255);
        img.data[i] = c; img.data[i + 1] = c; img.data[i + 2] = c; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  },
  scales(ctx) {
    ctx.fillStyle = '#282828';
    ctx.fillRect(0, 0, SIZE, SIZE);
    const r = SIZE / 12;
    ctx.fillStyle = '#e8e8e8';
    for (let row = 0; row * r < SIZE + r; row++) {
      for (let col = 0; col * r * 2 < SIZE + r * 2; col++) {
        const cx = col * r * 2 + (row % 2) * r;
        const cy = row * r;
        ctx.beginPath();
        ctx.arc(cx, cy, r - 3, 0, Math.PI);
        ctx.fill();
      }
    }
  },
  diamond(ctx) {
    ctx.fillStyle = '#202020';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = '#e0e0e0';
    const step = SIZE / 8;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const cx = x * step + step / 2 + (y % 2) * (step / 2);
        const cy = y * step + step / 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-step * 0.28, -step * 0.28, step * 0.56, step * 0.56);
        ctx.restore();
      }
    }
  },
  gears(ctx) {
    ctx.fillStyle = '#181818';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = '#e8e8e8';
    const drawGear = (cx, cy, r, teeth) => {
      ctx.beginPath();
      for (let i = 0; i < teeth * 2; i++) {
        const a = (Math.PI / teeth) * i;
        const rr = i % 2 ? r : r * 0.78;
        const px = cx + Math.cos(a) * rr;
        const py = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#181818';
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e8e8e8';
    };
    drawGear(SIZE * 0.3, SIZE * 0.3, SIZE * 0.22, 10);
    drawGear(SIZE * 0.72, SIZE * 0.62, SIZE * 0.18, 8);
    drawGear(SIZE * 0.25, SIZE * 0.75, SIZE * 0.14, 7);
  },
  stars(ctx) {
    ctx.fillStyle = '#202020';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = '#f0f0f0';
    const step = SIZE / 5;
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        const cx = x * step + step / 2 + (y % 2) * (step / 2);
        const cy = y * step + step / 2;
        ctx.beginPath();
        for (let k = 0; k < 10; k++) {
          const a = (Math.PI / 5) * k - Math.PI / 2;
          const rr = k % 2 ? step * 0.18 : step * 0.4;
          const px = cx + Math.cos(a) * rr;
          const py = cy + Math.sin(a) * rr;
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      }
    }
  },
  spiral(ctx) {
    const img = ctx.createImageData(SIZE, SIZE);
    const cx = SIZE / 2, cy = SIZE / 2;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const dx = x - cx, dy = y - cy;
        const d = Math.hypot(dx, dy);
        const a = Math.atan2(dy, dx);
        const v = 0.5 + 0.5 * Math.sin(a * 3 + d * 0.15);
        const i = (y * SIZE + x) * 4;
        const c = Math.round(v * 255);
        img.data[i] = c; img.data[i + 1] = c; img.data[i + 2] = c; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  },
  wood(ctx) {
    const img = ctx.createImageData(SIZE, SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const d = Math.hypot(x - SIZE * 0.3, y - SIZE * 0.4);
        const warp = Math.sin(y * 0.02) * 18 + Math.sin(x * 0.013) * 10;
        const v = 0.5 + 0.5 * Math.sin((d + warp) * 0.25);
        const i = (y * SIZE + x) * 4;
        const c = Math.round(v * 255);
        img.data[i] = c; img.data[i + 1] = c; img.data[i + 2] = c; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  },
  marble(ctx) {
    const img = ctx.createImageData(SIZE, SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const t = x / SIZE * 6 + y / SIZE * 3;
        const v = 0.5 + 0.5 * Math.sin(t + Math.sin(t * 1.7) * 2 + Math.sin((x + y) * 0.01) * 3);
        const i = (y * SIZE + x) * 4;
        const c = Math.round(v * 255);
        img.data[i] = c; img.data[i + 1] = c; img.data[i + 2] = c; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  },
  circuit(ctx) {
    ctx.fillStyle = '#101010';
    ctx.fillRect(0, 0, SIZE, SIZE);
    const rnd = mulberry32(7);
    ctx.strokeStyle = '#e0e0e0';
    ctx.lineWidth = 5;
    ctx.fillStyle = '#e0e0e0';
    const step = SIZE / 16;
    for (let i = 0; i < 40; i++) {
      let x = Math.floor(rnd() * 16) * step;
      let y = Math.floor(rnd() * 16) * step;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 0; k < 4; k++) {
        if (rnd() > 0.5) x += (rnd() > 0.5 ? 1 : -1) * step * (1 + Math.floor(rnd() * 3));
        else y += (rnd() > 0.5 ? 1 : -1) * step * (1 + Math.floor(rnd() * 3));
        x = Math.max(0, Math.min(SIZE, x));
        y = Math.max(0, Math.min(SIZE, y));
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  hexgrid(ctx) {
    ctx.fillStyle = '#181818';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = 5;
    const r = SIZE / 10;
    const h = r * Math.sqrt(3);
    for (let row = -1; row * h / 2 < SIZE + h; row++) {
      for (let col = -1; col * r * 1.5 < SIZE + r; col++) {
        const cx = col * r * 1.5;
        const cy = row * h / 2 + (col % 2 ? h / 4 : 0);
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI / 3) * k;
          const px = cx + Math.cos(a) * (r - 4);
          const py = cy + Math.sin(a) * (r - 4);
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
  },
  chevron(ctx) {
    ctx.fillStyle = '#202020';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = 10;
    const step = SIZE / 8;
    for (let y = -step; y < SIZE + step; y += step) {
      ctx.beginPath();
      for (let x = 0; x <= SIZE; x += step / 2) {
        const yy = y + Math.abs(((x / (step / 2)) % 2) - 1) * (step / 2);
        if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
  },
  frame(ctx) {
    ctx.fillStyle = '#181818';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = '#e8e8e8';
    const m = SIZE * 0.12;
    ctx.fillRect(m, m, SIZE - 2 * m, SIZE - 2 * m);
    ctx.fillStyle = '#181818';
    const m2 = SIZE * 0.22;
    ctx.fillRect(m2, m2, SIZE - 2 * m2, SIZE - 2 * m2);
  },
};

// Render a pattern by id and return its canvas.
export function renderPattern(id) {
  const canvas = makeCanvas();
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const painter = painters[id] || painters.flat;
  painter(ctx);
  return canvas;
}