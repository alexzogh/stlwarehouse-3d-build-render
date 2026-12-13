// Compact half-edge table for triangle soup. Only quantize the comparison
// keys. Original coordinates, winding, and saved face numbers stay untouched.
function hash(a, b, c) {
  let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}
export function analyze(xyz, kind, angle = 45, seed = -1) {
  const n = xyz.length / 3;
  if (!n || n % 3 || n > 12000000) throw Error('Select a mesh with up to four million triangles');
  const faces = n / 3,
    limit = Math.cos((angle * Math.PI) / 180);
  const mask = 2 ** Math.ceil(Math.log2(n * 1.5)) - 1;
  const table = new Uint32Array(mask + 1);
  const vertices = new Uint32Array(n);
  const edges = new Int32Array(n).fill(-1);
  const flags = new Uint8Array(faces);
  const normals = new Float32Array(n);
  let max = 0;
  for (let k = 0; k < xyz.length; k++) max = Math.max(max, Math.abs(xyz[k]));
  if (!Number.isFinite(max)) throw Error('Invalid vertex');
  // Only suppress near-zero floating point seams (sin(pi), sphere poles).
  const tiny = max * 1e-12;
  for (let k = 0; k < xyz.length; k++) if (Math.abs(xyz[k]) < tiny) xyz[k] = 0;
  const bits = new Uint32Array(xyz.buffer, xyz.byteOffset, xyz.length);
  for (let i = 0; i < n; i++) {
    const off = i * 3;
    let slot = hash(bits[off], bits[off + 1], bits[off + 2]) & mask;
    while (table[slot]) {
      const j = (table[slot] - 1) * 3;
      if (xyz[j] === xyz[off] && xyz[j + 1] === xyz[off + 1] && xyz[j + 2] === xyz[off + 2]) break;
      slot = (slot + 1) & mask;
    }
    if (!table[slot]) table[slot] = i + 1;
    vertices[i] = table[slot];
  }
  table.fill(0);
  const next = (i) => (i % 3 === 2 ? i - 2 : i + 1);
  for (let i = 0; i < n; i++) {
    const a = vertices[i],
      b = vertices[next(i)];
    let slot = hash(Math.min(a, b), Math.max(a, b), 0) & mask;
    while (table[slot]) {
      const j = table[slot] - 1,
        c = vertices[j],
        d = vertices[next(j)];
      if ((a === c && b === d) || (a === d && b === c)) {
        if (edges[j] === -1) {
          edges[j] = i;
          edges[i] = j;
        } else {
          if (edges[j] >= 0) edges[edges[j]] = -2;
          edges[j] = edges[i] = -2;
        }
        break;
      }
      slot = (slot + 1) & mask;
    }
    if (!table[slot]) table[slot] = i + 1;
  }
  let count = 0;
  for (let i = 0; i < faces; i++) {
    const j = i * 9,
      k = i * 3;
    const x = xyz[j + 3] - xyz[j],
      y = xyz[j + 4] - xyz[j + 1],
      z = xyz[j + 5] - xyz[j + 2];
    const u = xyz[j + 6] - xyz[j],
      v = xyz[j + 7] - xyz[j + 1],
      w = xyz[j + 8] - xyz[j + 2];
    const a = y * w - z * v,
      b = z * u - x * w,
      c = x * v - y * u,
      len = Math.hypot(a, b, c);
    if (len) {
      normals[k] = a / len;
      normals[k + 1] = b / len;
      normals[k + 2] = c / len;
    }
    const target = kind === 'Open' ? -1 : -2;
    if (kind === 'Region') continue;
    if (
      kind === 'Degenerate'
        ? !len
        : kind === 'Overhang'
          ? normals[k + 1] < -limit
          : edges[k] === target || edges[k + 1] === target || edges[k + 2] === target
    ) {
      flags[i] = 1;
      count++;
    }
  }
  if (kind === 'Region') {
    if (!Number.isInteger(seed) || seed < 0 || seed >= faces) throw Error('Choose a valid triangle number');
    const queue = new Uint32Array(faces);
    queue[0] = seed;
    flags[seed] = 1;
    count = 1;
    for (let i = 0; i < count; i++) {
      const a = 3 * queue[i];
      for (let j = a; j < a + 3; j++) {
        const face = Math.floor(edges[j] / 3);
        if (face < 0 || flags[face]) continue;
        const b = face * 3;
        if (
          normals[a] * normals[b] + normals[a + 1] * normals[b + 1] + normals[a + 2] * normals[b + 2] >=
          limit - 1e-6
        ) {
          flags[face] = 1;
          queue[count++] = face;
        }
      }
    }
  }
  const ids = new Uint32Array(count),
    keys = new Float64Array(kind === 'Region' ? 0 : count);
  for (let i = 0, k = 0; i < faces; i++) {
    if (!flags[i]) continue;
    ids[k] = i;
    if (keys.length) {
      let sum = 0,
        xor = 0;
      for (let j = i * 9; j < i * 9 + 9; j += 3) {
        const h = hash(bits[j], bits[j + 1], bits[j + 2]);
        sum += h;
        xor ^= h;
      }
      keys[k] = (sum >>> 0) * 2097152 + (xor & 2097151);
    }
    k++;
  }
  return { ids, keys };
}
