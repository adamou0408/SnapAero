import { type SoftMask, THRESHOLD } from '../core/mask.ts';
import type { RgbaImage } from '../core/rectify.ts';

export function toCanvas(image: RgbaImage): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = image.width;
  c.height = image.height;
  const ctx = c.getContext('2d')!;
  const data = ctx.createImageData(image.width, image.height);
  data.data.set(image.data);
  ctx.putImageData(data, 0, 0);
  return c;
}

/** Dims everything outside the selection and outlines it. */
export function selectionOverlay(m: SoftMask): HTMLCanvasElement {
  const { width: w, height: h, data } = m;
  const px = new Uint8ClampedArray(w * h * 4);
  const r = Math.max(1, Math.round(Math.max(w, h) / 600));
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[y * w + x]! >= THRESHOLD;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (inside(x, y)) continue;
      const edge = inside(x - r, y) || inside(x + r, y) || inside(x, y - r) || inside(x, y + r);
      if (edge) {
        px[i] = 61;
        px[i + 1] = 220;
        px[i + 2] = 151;
        px[i + 3] = 255;
      } else {
        px[i] = 10;
        px[i + 1] = 15;
        px[i + 2] = 34;
        px[i + 3] = 178;
      }
    }
  return toCanvas({ data: px, width: w, height: h });
}

export const toPng = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'),
  );
