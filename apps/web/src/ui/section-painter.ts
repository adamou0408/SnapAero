import type { FieldFrame, Silhouette } from '@snapaero/schema';
import type { SectionLayer } from '../state';

const RAMP: Record<SectionLayer, string[]> = {
  wake: ['#241a3f', '#5b1f6e', '#a52c60', '#e25734', '#fb9b06', '#fcf6b0'],
  speed: ['#22306b', '#2c6fb0', '#35b3b8', '#9be08a', '#fdf39a'],
  pressure: ['#3b8bea', '#2a3f7d', '#241a3f', '#8a2f55', '#ff7b54'],
};
const LUT = Object.fromEntries(
  Object.entries(RAMP).map(([name, stops]) => {
    const rgb = stops.map((h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16)));
    const lut = new Uint8Array(768);
    for (let i = 0; i < 256; i++) {
      const p = (i / 255) * (rgb.length - 1);
      const a = Math.min(rgb.length - 2, Math.floor(p));
      for (let j = 0; j < 3; j++) lut[i * 3 + j] = rgb[a][j] + (p - a) * (rgb[a + 1][j] - rgb[a][j]);
    }
    return [name, lut];
  }),
) as Record<SectionLayer, Uint8Array>;
export const rampCss = (l: SectionLayer) => `linear-gradient(90deg, ${RAMP[l].join(',')})`;

const DOTS = 900;

/** 把 2D 流場畫成色彩底圖、氣流細線與去背照片。 */
export class SectionPainter {
  private readonly g: CanvasRenderingContext2D;
  private heat = document.createElement('canvas');
  private trail = document.createElement('canvas');
  private tg = this.trail.getContext('2d')!;
  private image: ImageData | null = null;
  private dots = new Float32Array(DOTS * 3);
  private photo: { img: HTMLImageElement; shape: Silhouette } | null = null;
  private last = 0;

  constructor(private readonly cv: HTMLCanvasElement) {
    this.g = cv.getContext('2d')!;
  }
  setPhoto(img: HTMLImageElement, shape: Silhouette) {
    this.photo = { img, shape };
  }
  reset() {
    this.image = null;
  }

  private setup(f: FieldFrame, w: number, h: number) {
    const dpr = Math.min(2, devicePixelRatio || 1);
    for (const c of [this.cv, this.trail]) {
      c.width = w * dpr;
      c.height = h * dpr;
    }
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.tg.setTransform(dpr, 0, 0, dpr, 0, 0);
    [this.heat.width, this.heat.height] = f.size;
    this.image = new ImageData(f.size[0], f.size[1]);
    this.last = f.time;
    for (let i = 0; i < DOTS; i++) this.seed(i, f, true);
  }
  private seed(i: number, f: FieldFrame, anywhere: boolean) {
    this.dots[i * 3] = anywhere ? Math.random() * f.size[0] : Math.random() * 3;
    this.dots[i * 3 + 1] = Math.random() * (f.size[1] - 1);
    this.dots[i * 3 + 2] = 60 + Math.random() * 240;
  }

  draw(f: FieldFrame, layer: SectionLayer, windSpeed = 100 / 3.6) {
    const { clientWidth: w, clientHeight: h } = this.cv;
    if (f.velocity.kind !== 'cpu' || f.pressure.kind !== 'cpu' || f.solid.kind !== 'cpu') return;
    if (!this.image) this.setup(f, w, h);
    const [nx, ny] = f.size;
    const v = f.velocity.data;
    const p = f.pressure.data;
    const solid = f.solid.data;
    const d = this.image!.data;
    const lut = LUT[layer];
    const q = 0.5 * 1.2 * windSpeed * windSpeed;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const c = i + nx * j;
        const o = 4 * (i + nx * (ny - 1 - j));
        const s =
          layer === 'wake'
            ? (1 - v[2 * c] / windSpeed) / 1.4
            : layer === 'speed'
              ? Math.hypot(v[2 * c], v[2 * c + 1]) / windSpeed / 1.6
              : 0.5 + p[c] / q / 3;
        const t = 3 * (solid[c] ? 0 : Math.max(0, Math.min(255, Math.floor(s * 255))));
        d[o] = lut[t];
        d[o + 1] = lut[t + 1];
        d[o + 2] = lut[t + 2];
        d[o + 3] = 255;
      }
    this.heat.getContext('2d')!.putImageData(this.image!, 0, 0);
    const { g } = this;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.heat, 0, 0, w, h);
    this.moveDots(f, v, solid, w, h);
    g.drawImage(this.trail, 0, 0, w, h);
    this.drawPhoto(f, w, h);
  }

  private moveDots(f: FieldFrame, v: Float32Array, solid: Float32Array, w: number, h: number) {
    const { tg, dots } = this;
    const [nx, ny] = f.size;
    const kx = w / nx;
    const ky = h / ny;
    const dt = Math.max(0, f.time - this.last) / f.cellSize;
    this.last = f.time;
    tg.globalCompositeOperation = 'destination-out';
    tg.fillStyle = 'rgba(0,0,0,.09)';
    tg.fillRect(0, 0, w, h);
    tg.globalCompositeOperation = 'source-over';
    tg.strokeStyle = 'rgba(186,232,244,.6)';
    tg.lineWidth = 1;
    tg.beginPath();
    for (let i = 0; i < DOTS; i++) {
      const x = dots[i * 3];
      const y = dots[i * 3 + 1];
      const c = Math.min(nx - 1, Math.floor(x)) + nx * Math.min(ny - 1, Math.floor(y));
      const X = x + v[2 * c] * dt;
      const Y = y + v[2 * c + 1] * dt;
      const gone = --dots[i * 3 + 2] < 0;
      if (gone || X >= nx || X < 0 || Y < 0 || Y >= ny || solid[Math.floor(X) + nx * Math.floor(Y)]) {
        this.seed(i, f, gone);
        continue;
      }
      tg.moveTo(x * kx, h - y * ky);
      tg.lineTo(X * kx, h - Y * ky);
      dots[i * 3] = X;
      dots[i * 3 + 1] = Y;
    }
    tg.stroke();
  }

  private drawPhoto(f: FieldFrame, w: number, h: number) {
    if (!this.photo) return;
    const { img, shape } = this.photo;
    const kx = w / (f.size[0] * f.cellSize);
    const ky = h / (f.size[1] * f.cellSize);
    const m = shape.metersPerPixel;
    const x = -f.origin[0] * kx;
    const base = shape.groundY ?? shape.height;
    const y = h + f.origin[1] * ky - base * m * ky;
    this.g.drawImage(img, x, y, shape.width * m * kx, shape.height * m * ky);
  }
}
