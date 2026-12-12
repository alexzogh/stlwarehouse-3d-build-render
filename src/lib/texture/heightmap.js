// Heightmap representation + sampling.
// A heightmap is { width, height, data: Float32Array } with values in 0..1
// (luminance). Sampling is bilinear with optional wrap.

export function imageDataToHeightmap(imageData) {
  const { width, height, data } = imageData;
  const out = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const j = i * 4;
    out[i] = (data[j] * 0.299 + data[j + 1] * 0.587 + data[j + 2] * 0.114) / 255;
  }
  return { width, height, data: out };
}

export function canvasToHeightmap(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return imageDataToHeightmap(ctx.getImageData(0, 0, canvas.width, canvas.height));
}

// Bilinear sample at normalized (u, v). u/v outside [0,1] clamp or wrap.
export function sampleHeightmap(hm, u, v, wrap = true) {
  const { width, height, data } = hm;
  let fu = u * (width - 1);
  let fv = v * (height - 1);
  if (wrap) {
    fu = ((fu % (width - 1)) + (width - 1)) % (width - 1);
    fv = ((fv % (height - 1)) + (height - 1)) % (height - 1);
  } else {
    fu = Math.min(Math.max(fu, 0), width - 1);
    fv = Math.min(Math.max(fv, 0), height - 1);
  }
  const x0 = Math.floor(fu), y0 = Math.floor(fv);
  const x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1);
  const tx = fu - x0, ty = fv - y0;
  const v00 = data[y0 * width + x0];
  const v10 = data[y0 * width + x1];
  const v01 = data[y1 * width + x0];
  const v11 = data[y1 * width + x1];
  return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}