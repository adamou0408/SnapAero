import type { Material, Silhouette, VoxelGrid } from './contracts.ts';
import { DEFAULT_OBJECT_MATERIAL } from './voxelize.ts';

/**
 * Removes specks and fills pinholes left by background removal.
 * Specks are parts smaller than `minPart` of the largest part. Only holes
 * smaller than `maxHole` of the image are filled, because a large opening
 * (under a car, inside a roof rack) is real and air flows through it.
 */
export function cleanSilhouette(s: Silhouette, { minPart = 0.02, maxHole = 0.0005 } = {}): Silhouette {
  const mask = Uint8Array.from(s.mask, (v) => (v ? 1 : 0));
  const parts = label(mask, s.width, s.height, 1);
  const largest = parts.reduce((m, c) => Math.max(m, c.pixels.length), 0);
  for (const c of parts) if (c.pixels.length < largest * minPart) for (const i of c.pixels) mask[i] = 0;
  for (const c of label(mask, s.width, s.height, 0)) {
    if (!c.touchesBorder && c.pixels.length <= mask.length * maxHole) for (const i of c.pixels) mask[i] = 1;
  }
  return { ...s, mask };
}

function label(mask: Uint8Array, w: number, h: number, value: number) {
  const seen = new Uint8Array(mask.length);
  const parts: { pixels: number[]; touchesBorder: boolean }[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (seen[start] || mask[start] !== value) continue;
    const pixels = [start];
    let touchesBorder = false;
    seen[start] = 1;
    for (let head = 0; head < pixels.length; head++) {
      const i = pixels[head];
      const x = i % w;
      const y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesBorder = true;
      for (const [ok, j] of [
        [x > 0, i - 1],
        [x < w - 1, i + 1],
        [y > 0, i - w],
        [y < h - 1, i + w],
      ] as const) {
        if (ok && !seen[j] && mask[j] === value) {
          seen[j] = 1;
          pixels.push(j);
        }
      }
    }
    parts.push({ pixels, touchesBorder });
  }
  return parts;
}

/**
 * Extrudes a side view into a 3D slab of the given width. A cell is solid when
 * at least half of the pixels it covers are. Image left is upwind (-x).
 */
export function extrudeSilhouette(
  s: Silhouette,
  options: { voxelSize: number; depth: number; material?: Material },
): VoxelGrid {
  const { voxelSize: h, depth } = options;
  if (!(h > 0 && depth > 0 && s.metersPerPixel > 0)) {
    throw new RangeError('voxelSize, depth and metersPerPixel must be positive.');
  }
  let [x0, x1, y0, y1] = [s.width, -1, s.height, -1];
  for (let i = 0; i < s.mask.length; i++) {
    if (!s.mask[i]) continue;
    const x = i % s.width;
    const y = (i - x) / s.width;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  if (x1 < 0) throw new RangeError('The silhouette is empty.');

  const cell = h / s.metersPerPixel; // pixels per cell
  const ground = s.groundY ?? y1 + 1;
  const nx = Math.max(1, Math.ceil((x1 + 1 - x0) / cell - 1e-9));
  const ny = Math.max(1, Math.ceil((ground - y0) / cell - 1e-9));
  const nz = Math.max(1, Math.round(depth / h));

  // Summed-area table, so coverage is exact however large a cell is.
  const W = s.width + 1;
  const sum = new Float64Array(W * (s.height + 1));
  for (let y = 0; y < s.height; y++) {
    for (let x = 0, row = 0; x < s.width; x++) {
      row += s.mask[y * s.width + x] ? 1 : 0;
      sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row;
    }
  }
  const at = (x: number, y: number) => {
    const cx = Math.min(s.width, Math.max(0, x));
    const cy = Math.min(s.height, Math.max(0, y));
    const ix = Math.min(s.width - 1, Math.floor(cx));
    const iy = Math.min(s.height - 1, Math.floor(cy));
    const fx = cx - ix;
    const fy = cy - iy;
    const i = iy * W + ix;
    return (
      (sum[i] * (1 - fx) + sum[i + 1] * fx) * (1 - fy) + (sum[i + W] * (1 - fx) + sum[i + W + 1] * fx) * fy
    );
  };

  const occupancy = new Uint8Array(nx * ny * nz);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const [l, r] = [x0 + i * cell, x0 + (i + 1) * cell];
      const [b, t] = [ground - j * cell, ground - (j + 1) * cell];
      const covered = at(r, b) - at(l, b) - at(r, t) + at(l, t);
      if (covered < 0.5 * cell * cell) continue;
      for (let k = 0; k < nz; k++) occupancy[i + nx * (j + ny * k)] = 1;
    }
  }
  return {
    occupancy,
    size: [nx, ny, nz],
    voxelSize: h,
    origin: [(-nx * h) / 2, 0, (-nz * h) / 2],
    materials: { 1: options.material ?? DEFAULT_OBJECT_MATERIAL },
  };
}
