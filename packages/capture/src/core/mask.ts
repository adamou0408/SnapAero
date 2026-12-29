import type { Point, Size } from './geometry.ts';

/** Soft mask: 0..255 per pixel, row-major, row 0 at the top. */
export interface SoftMask extends Size {
  data: Uint8Array;
}
export interface Bounds {
  minX: number;
  minY: number;
  /** Inclusive. */
  maxX: number;
  maxY: number;
}

export const THRESHOLD = 128;

export const createMask = (width: number, height: number): SoftMask => ({
  width,
  height,
  data: new Uint8Array(width * height),
});

export function maskArea(m: SoftMask): number {
  let n = 0;
  for (const v of m.data) if (v >= THRESHOLD) n++;
  return n;
}

export function maskBounds(m: SoftMask): Bounds | null {
  let minX = m.width;
  let minY = m.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < m.height; y++)
    for (let x = 0; x < m.width; x++)
      if (m.data[y * m.width + x]! >= THRESHOLD) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        maxY = y;
      }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}

export function addMask(target: SoftMask, other: SoftMask): void {
  for (let i = 0; i < target.data.length; i++) target.data[i] = Math.max(target.data[i]!, other.data[i]!);
}

export function subtractMask(target: SoftMask, other: SoftMask): void {
  for (let i = 0; i < target.data.length; i++) target.data[i] = Math.min(target.data[i]!, 255 - other.data[i]!);
}

/** Paints a round-capped polyline. `value` 255 adds, 0 erases. */
export function paintStroke(m: SoftMask, points: Point[], radius: number, value: 0 | 255): void {
  const r2 = radius * radius;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1] ?? a;
    if (i > 0 && i === points.length - 1) break;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - radius));
    const x1 = Math.min(m.width - 1, Math.ceil(Math.max(a.x, b.x) + radius));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - radius));
    const y1 = Math.min(m.height - 1, Math.ceil(Math.max(a.y, b.y) + radius));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const t = len2 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
        if ((x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2 <= r2) m.data[y * m.width + x] = value;
      }
  }
}

/**
 * Removes specks and pinholes that would become stray obstacles or leaks in
 * the flow. Sizes are fractions of the largest solid part, so a separate roof
 * box or trailer survives.
 */
export function cleanMask(m: SoftMask, minIsland = 0.01, maxHole = 0.01): SoftMask {
  const { width, height } = m;
  const out: SoftMask = { width, height, data: m.data.slice() };
  const label = new Int32Array(width * height).fill(-1);
  const stack: number[] = [];
  const parts: { solid: boolean; pixels: number[]; border: boolean }[] = [];
  for (let start = 0; start < label.length; start++) {
    if (label[start] !== -1) continue;
    const solid = m.data[start]! >= THRESHOLD;
    const part = { solid, pixels: [] as number[], border: false };
    label[start] = parts.length;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      part.pixels.push(i);
      const x = i % width;
      const y = (i - x) / width;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) part.border = true;
      const visit = (j: number) => {
        if (label[j] === -1 && m.data[j]! >= THRESHOLD === solid) {
          label[j] = parts.length;
          stack.push(j);
        }
      };
      if (x > 0) visit(i - 1);
      if (x < width - 1) visit(i + 1);
      if (y > 0) visit(i - width);
      if (y < height - 1) visit(i + width);
    }
    parts.push(part);
  }
  const largest = parts.reduce((n, p) => (p.solid ? Math.max(n, p.pixels.length) : n), 0);
  for (const p of parts) {
    if (p.solid && p.pixels.length < largest * minIsland) for (const i of p.pixels) out.data[i] = 0;
    if (!p.solid && !p.border && p.pixels.length < largest * maxHole) for (const i of p.pixels) out.data[i] = 255;
  }
  return out;
}

/**
 * The line the object would rest on: the edge of its lower convex hull that
 * lies under its centroid. For a car that is the line under both tyres.
 */
export function detectGroundLine(m: SoftMask): [Point, Point] | null {
  const b = maskBounds(m);
  if (!b) return null;
  const bottoms: Point[] = [];
  let sumX = 0;
  let count = 0;
  for (let x = b.minX; x <= b.maxX; x++) {
    let bottom = -1;
    for (let y = b.minY; y <= b.maxY; y++)
      if (m.data[y * m.width + x]! >= THRESHOLD) {
        bottom = y;
        sumX += x;
        count++;
      }
    if (bottom >= 0) bottoms.push({ x, y: bottom + 1 });
  }
  const cx = sumX / count;
  const hull: Point[] = [];
  for (const p of bottoms) {
    while (hull.length >= 2) {
      const o = hull[hull.length - 2]!;
      const a = hull[hull.length - 1]!;
      if ((a.x - o.x) * (p.y - o.y) - (a.y - o.y) * (p.x - o.x) >= 0) hull.pop();
      else break;
    }
    hull.push(p);
  }
  const width = b.maxX - b.minX + 1;
  const flat: [Point, Point] = [
    { x: b.minX + width * 0.1, y: b.maxY + 1 },
    { x: b.maxX - width * 0.1, y: b.maxY + 1 },
  ];
  for (let i = 0; i + 1 < hull.length; i++) {
    const p = hull[i]!;
    const q = hull[i + 1]!;
    if (p.x <= cx && cx <= q.x) {
      const wide = q.x - p.x > width * 0.15;
      const gentle = Math.abs(Math.atan2(q.y - p.y, q.x - p.x)) < (20 * Math.PI) / 180;
      return wide && gentle ? [p, q] : flat;
    }
  }
  return flat;
}
