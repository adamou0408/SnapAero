import type { Silhouette } from '@snapaero/schema';
import { DEFAULT_FOCAL_35MM, focalFraction } from './exif.ts';
import {
  distance,
  estimateAspect,
  IDENTITY,
  invert,
  isUsableQuad,
  type Mat3,
  multiply,
  type Point,
  project,
  type Quad,
  quadToRect,
  rotation,
  scaling,
  translation,
} from './geometry.ts';
import { createMask, maskBounds, type SoftMask, THRESHOLD } from './mask.ts';

export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface Perspective {
  /** Focal length as a fraction of the image diagonal. Defaults to a typical phone. */
  focal?: number;
  /** Four corners of something that is a true rectangle in the object's side plane. */
  quad: Quad;
  /** Real size of that rectangle, when known. Both are needed to set the scale. */
  widthM?: number;
  heightM?: number;
}

export interface RectifyInput {
  image: RgbaImage;
  mask: SoftMask;
  perspective?: Perspective | null;
  /** Two points on the ground (or on any line that should be level). */
  levelLine: [Point, Point];
  /** True when the object does not touch the ground. The line then only levels. */
  floating: boolean;
  /** Longest side of the output, in pixels. */
  targetSize?: number;
}

export interface Rectified {
  /** Cut-out: colour from the photo, alpha from the mask. */
  image: RgbaImage;
  /** Binary, 1 = solid. */
  mask: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  groundY: number | null;
  /** Known only when the perspective rectangle came with a real size. */
  metersPerPixel: number | null;
}

export type RectifyErrorCode = 'empty-mask' | 'bad-quad' | 'beyond-horizon' | 'below-ground';
export class RectifyError extends Error {
  readonly code: RectifyErrorCode;
  constructor(code: RectifyErrorCode) {
    super(code);
    this.code = code;
  }
}

const PADDING = 6;

function perspectiveMatrix(p: Perspective, image: RgbaImage): { m: Mat3; metersPerUnit: number | null } {
  if (!isUsableQuad(p.quad)) throw new RectifyError('bad-quad');
  const real = p.widthM && p.heightM ? { w: p.widthM, h: p.heightM } : null;
  const aspect = real ? real.w / real.h : estimateAspect(p.quad, image, p.focal ?? focalFraction(DEFAULT_FOCAL_35MM));
  const [tl, tr, br, bl] = p.quad;
  const width = (distance(tl, tr) + distance(bl, br)) / 2;
  return { m: quadToRect(p.quad, width, width / aspect), metersPerUnit: real ? real.w / width : null };
}

/** Straightens, levels and crops the photo and its mask in a single resample. */
export function rectify(input: RectifyInput): Rectified {
  const { image, mask, levelLine, floating, targetSize = 1200 } = input;
  const src = maskBounds(mask);
  if (!src) throw new RectifyError('empty-mask');

  const persp = input.perspective ? perspectiveMatrix(input.perspective, image) : { m: IDENTITY, metersPerUnit: null };
  const g0 = project(persp.m, levelLine[0]);
  const g1 = project(persp.m, levelLine[1]);
  if (!g0 || !g1) throw new RectifyError('beyond-horizon');
  const [left, right] = g0.x <= g1.x ? [g0, g1] : [g1, g0];
  const levelled = multiply(rotation(-Math.atan2(right.y - left.y, right.x - left.x)), persp.m);
  const groundLine = project(levelled, levelLine[0])!.y;

  // Bounds of the transformed object, from its row and column extremes.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (x: number, y: number) => {
    const p = project(levelled, { x, y });
    if (!p) throw new RectifyError('beyond-horizon');
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  };
  for (let y = src.minY; y <= src.maxY; y++) {
    let first = -1;
    let last = -1;
    for (let x = src.minX; x <= src.maxX; x++)
      if (mask.data[y * mask.width + x]! >= THRESHOLD) {
        if (first < 0) first = x;
        last = x;
      }
    if (first >= 0) {
      include(first, y);
      include(last + 1, y + 1);
      include(first, y + 1);
      include(last + 1, y);
    }
  }
  if (!floating) {
    if (groundLine <= minY) throw new RectifyError('below-ground');
    maxY = groundLine;
  }

  const scale = targetSize / Math.max(maxX - minX, maxY - minY);
  if (!Number.isFinite(scale) || scale < 1e-3) throw new RectifyError('beyond-horizon');
  const width = Math.round((maxX - minX) * scale) + PADDING * 2;
  const height = Math.round((maxY - minY) * scale) + PADDING * 2;
  const groundY = floating ? null : Math.min(height - 1, Math.round((groundLine - minY) * scale) + PADDING);

  const forward = multiply(
    translation(PADDING, PADDING),
    multiply(scaling(scale), multiply(translation(-minX, -minY), levelled)),
  );
  const back = invert(forward);

  const out: Rectified = {
    image: { data: new Uint8ClampedArray(width * height * 4), width, height },
    mask: new Uint8Array(width * height),
    width,
    height,
    groundY,
    metersPerPixel: persp.metersPerUnit === null ? null : persp.metersPerUnit / scale,
  };
  // The mask may be at a different resolution than the photo.
  const mx = mask.width / image.width;
  const my = mask.height / image.height;
  for (let y = 0; y < (groundY ?? height); y++)
    for (let x = 0; x < width; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const w = back[6] * px + back[7] * py + back[8];
      const sx = (back[0] * px + back[1] * py + back[2]) / w;
      const sy = (back[3] * px + back[4] * py + back[5]) / w;
      if (!(sx >= 0 && sy >= 0 && sx < image.width && sy < image.height)) continue;
      const alpha = sample(mask.data, mask.width, mask.height, 1, 0, sx * mx - 0.5, sy * my - 0.5);
      if (alpha < 8) continue;
      const i = y * width + x;
      if (alpha >= THRESHOLD) out.mask[i] = 1;
      for (let c = 0; c < 3; c++)
        out.image.data[i * 4 + c] = sample(image.data, image.width, image.height, 4, c, sx - 0.5, sy - 0.5);
      out.image.data[i * 4 + 3] = alpha;
    }
  return out;
}

function sample(
  data: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  stride: number,
  channel: number,
  x: number,
  y: number,
): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const xa = Math.min(w - 1, Math.max(0, x0));
  const xb = Math.min(w - 1, Math.max(0, x0 + 1));
  const ya = Math.min(h - 1, Math.max(0, y0)) * w;
  const yb = Math.min(h - 1, Math.max(0, y0 + 1)) * w;
  const top = data[(ya + xa) * stride + channel]! * (1 - fx) + data[(ya + xb) * stride + channel]! * fx;
  const bottom = data[(yb + xa) * stride + channel]! * (1 - fx) + data[(yb + xb) * stride + channel]! * fx;
  return top * (1 - fy) + bottom * fy;
}

/** Mirrors left to right, so the front of the object can face the wind. */
export function mirror(r: Rectified): Rectified {
  const { width, height } = r;
  const mask = new Uint8Array(r.mask.length);
  const from = new Uint32Array(r.image.data.buffer, r.image.data.byteOffset, width * height);
  const pixels = new Uint32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const a = y * width + x;
      const b = y * width + (width - 1 - x);
      mask[a] = r.mask[b]!;
      pixels[a] = from[b]!;
    }
  return { ...r, mask, image: { data: new Uint8ClampedArray(pixels.buffer), width, height } };
}

export function binaryBounds(mask: Uint8Array, width: number, height: number) {
  const soft = createMask(width, height);
  for (let i = 0; i < mask.length; i++) soft.data[i] = mask[i] ? 255 : 0;
  return maskBounds(soft);
}

export function toSilhouette(r: Rectified, metersPerPixel: number): Silhouette {
  if (!(metersPerPixel > 0 && Number.isFinite(metersPerPixel))) throw new RangeError('metersPerPixel must be positive');
  return { mask: r.mask, width: r.width, height: r.height, metersPerPixel, groundY: r.groundY };
}
