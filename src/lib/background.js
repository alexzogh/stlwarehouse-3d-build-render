import * as THREE from 'three';

export const BackgroundTypes = {
  FLAT: 'FLAT',
  GRADIENT: 'GRADIENT',
  IMAGE: 'IMAGE',
};

// How an image background is fitted to the viewport.
export const BackgroundFits = {
  STRETCH: 'STRETCH', // fill the viewport, ignoring aspect
  COVER: 'COVER', // fill the viewport, cropping the overflow
  CONTAIN: 'CONTAIN', // fit inside the viewport, letterboxing
};

export class BackgroundManager {
  // getAspect: () => number, viewport width/height ratio (defaults to 16/9).
  constructor(scene, getAspect) {
    this.scene = scene;
    this.getAspect = getAspect || (() => 16 / 9);
    this.type = BackgroundTypes.FLAT;
    this.flatColor = '#1a1a1e';
    this.borderColor = '#0d0d10';
    this.centerColor = '#2c2c34';
    this.fit = BackgroundFits.COVER;
    this.sourceTexture = null; // user-loaded image texture
    this._imageCanvasTex = null; // cropped/letterboxed canvas texture
    this._gradientCanvas = null;
  }

  setType(type) {
    this.type = type;
    this.apply();
  }

  setFit(fit) {
    this.fit = fit;
    if (this.type === BackgroundTypes.IMAGE) this.apply();
  }

  setColors({ flatColor, borderColor, centerColor } = {}) {
    if (flatColor !== undefined) this.flatColor = flatColor;
    if (borderColor !== undefined) this.borderColor = borderColor;
    if (centerColor !== undefined) this.centerColor = centerColor;
    if (this.type === BackgroundTypes.GRADIENT) this._rebuildGradient();
    if (this.type === BackgroundTypes.IMAGE && this.fit === BackgroundTypes.CONTAIN) this.apply();
    this.apply();
  }

  // Load an image (url or data-url) as the background.
  async setImage(url) {
    const loader = new THREE.TextureLoader();
    const tex = await loader.loadAsync(url);
    tex.colorSpace = THREE.SRGBColorSpace;
    if (this.sourceTexture) this.sourceTexture.dispose();
    this.sourceTexture = tex;
    this.type = BackgroundTypes.IMAGE;
    this.apply();
  }

  hasImage() {
    return !!this.sourceTexture;
  }

  _rebuildGradient() {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, this.centerColor);
    grad.addColorStop(1, this.borderColor);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    if (this._gradientCanvas) this._gradientCanvas.dispose();
    this._gradientCanvas = tex;
  }

  // Build a canvas texture that crops/letterboxes the source image to the
  // current viewport aspect for COVER / CONTAIN fits.
  _rebuildImageCanvas() {
    const img = this.sourceTexture.image;
    if (!img || !img.width || !img.height) return null;

    const aspect = this.getAspect() || 1;
    const W = 1024;
    const H = Math.max(2, Math.round(W / aspect));
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const imgAspect = img.width / img.height;
    if (this.fit === BackgroundFits.COVER) {
      // Scale to cover, center-crop the overflow.
      let sw = img.width;
      let sh = img.height;
      let sx = 0;
      let sy = 0;
      if (imgAspect > aspect) {
        sw = img.height * aspect;
        sx = (img.width - sw) / 2;
      } else {
        sh = img.width / aspect;
        sy = (img.height - sh) / 2;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
    } else {
      // CONTAIN: letterbox with the flat color, fit the whole image inside.
      ctx.fillStyle = this.flatColor;
      ctx.fillRect(0, 0, W, H);
      let dw = W;
      let dh = H;
      if (imgAspect > aspect) {
        dh = W / imgAspect;
      } else {
        dw = H * imgAspect;
      }
      ctx.drawImage(img, 0, 0, img.width, img.height, (W - dw) / 2, (H - dh) / 2, dw, dh);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    if (this._imageCanvasTex) this._imageCanvasTex.dispose();
    this._imageCanvasTex = tex;
    return tex;
  }

  apply() {
    switch (this.type) {
      case BackgroundTypes.IMAGE:
        if (this.fit === BackgroundFits.STRETCH) {
          this.scene.background = this.sourceTexture;
        } else {
          const tex = this._rebuildImageCanvas();
          this.scene.background = tex || this.sourceTexture;
        }
        break;
      case BackgroundTypes.GRADIENT:
        if (!this._gradientCanvas) this._rebuildGradient();
        this.scene.background = this._gradientCanvas;
        break;
      case BackgroundTypes.FLAT:
      default:
        this.scene.background = new THREE.Color(this.flatColor);
        break;
    }
  }

  dispose() {
    if (this.sourceTexture) this.sourceTexture.dispose();
    if (this._imageCanvasTex) this._imageCanvasTex.dispose();
    if (this._gradientCanvas) this._gradientCanvas.dispose();
  }
}