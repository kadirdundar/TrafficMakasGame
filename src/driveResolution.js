// Render to a smaller rectangle of the same MSAA buffer. Only the WebGL
// canvas is enlarged by the compositor. The HUD and mirror keep their size.
export class DriveResolution {
  constructor(enabled = false) {
    this.enabled = enabled;
    this.reset();
  }

  reset() {
    this.scale = 1;
    this.elapsed = this.frames = this.slow = this.fast = 0;
    this.grace = 3;
  }

  step(dt, fps) {
    if (!this.enabled || fps !== 60) return (this.scale = 1);
    if (dt <= 0 || dt > .25) return this.scale;
    if (this.grace > 0) {
      this.grace -= dt;
      return this.scale;
    }
    this.elapsed += dt;
    this.frames++;
    if (this.elapsed < 1) return this.scale;
    const rate = this.frames / this.elapsed;
    this.elapsed = this.frames = 0;
    this.slow = rate < 54 ? this.slow + 1 : 0;
    this.fast = rate >= 58 ? this.fast + 1 : 0;
    if (this.slow >= 2 || this.fast >= 6) {
      this.scale = this.slow >= 2 ? (this.scale === 1 ? .9 : .8)
        : this.scale === .8 ? .9 : 1;
      this.fast = this.slow = 0;
    }
    return this.scale;
  }

  apply(renderer) {
    const canvas = renderer.domElement;
    const { width, height, style } = canvas;
    if (!width || !height) return;
    if (this.applied === this.scale && width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.applied = this.scale;
    const w = Math.round(width * this.scale);
    const h = Math.round(height * this.scale);
    const dpr = renderer.getPixelRatio();
    renderer.setViewport(0, 0, w / dpr, h / dpr);
    style.transformOrigin = 'left bottom';
    style.transform = this.scale === 1 ? '' : 'scale(' + width / w + ',' + height / h + ')';
  }
}
