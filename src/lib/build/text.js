// Text → 3D geometry (for emboss/deboss and standalone text objects).
// Uses the helvetiker font bundled with the three package.
import * as THREE from 'three';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
import helvetikerFont from 'three/examples/fonts/helvetiker_regular.typeface.json';

let cachedFont = null;

export function getFont() {
  if (!cachedFont) {
    cachedFont = new FontLoader().parse(helvetikerFont);
  }
  return cachedFont;
}

// options: { size = 0.5, depth = 0.1, bevelEnabled = true, bevelSize = 0.01,
//            curveSegments = 8, align = 'center' }
export function makeTextMesh(text, options = {}) {
  const font = getFont();
  const geometry = new TextGeometry(text, {
    font,
    size: options.size ?? 0.5,
    depth: options.depth ?? 0.1,
    curveSegments: options.curveSegments ?? 8,
    bevelEnabled: options.bevelEnabled ?? true,
    bevelThickness: options.bevelSize ?? 0.01,
    bevelSize: options.bevelSize ?? 0.01,
    bevelSegments: options.bevelSegments ?? 2,
  });
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const center = box.getCenter(new THREE.Vector3());
  geometry.translate(-center.x, -center.y, -center.z);
  geometry.computeVertexNormals();

  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: 0xd8cbb8 })
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// Render text to an offscreen canvas and return its ImageData — the
// heightmap source for emboss/deboss projection.
// options: { fontSize = 128, padding = 32, font = 'bold ...px sans-serif' }
export function textToImageData(text, options = {}) {
  const fontSize = options.fontSize ?? 128;
  const padding = options.padding ?? 32;
  const fontSpec = options.font ?? `bold ${fontSize}px "Segoe UI", Arial, sans-serif`;

  const measure = document.createElement('canvas').getContext('2d');
  measure.font = fontSpec;
  const metrics = measure.measureText(text);
  const width = Math.ceil(metrics.width) + padding * 2;
  const height = Math.ceil(fontSize * 1.4) + padding * 2;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, width);
  canvas.height = Math.max(2, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.font = fontSpec;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);

  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}