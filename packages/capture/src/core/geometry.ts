export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
/** Corners in the order top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];
/** Row-major 3x3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function multiply(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      out[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[c + 3]! + a[r * 3 + 2]! * b[c + 6]!;
  return out as Mat3;
}

export function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-14) throw new Error('singular matrix');
  return [
    A / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    C / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
}

/** Returns null when the point lies on or behind the horizon of the projection. */
export function project(m: Mat3, p: Point): Point | null {
  const w = m[6] * p.x + m[7] * p.y + m[8];
  if (w <= 1e-6) return null;
  return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w };
}

export const translation = (x: number, y: number): Mat3 => [1, 0, x, 0, 1, y, 0, 0, 1];
export const scaling = (s: number): Mat3 => [s, 0, 0, 0, s, 0, 0, 0, 1];
export function rotation(angle: number): Mat3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

/** Convex, and wound the way `Quad` documents. */
export function isUsableQuad(q: Quad, minSide = 8): boolean {
  for (let i = 0; i < 4; i++) {
    const a = q[i]!;
    const b = q[(i + 1) % 4]!;
    const c = q[(i + 2) % 4]!;
    if (distance(a, b) < minSide) return false;
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) <= 0) return false;
  }
  return true;
}

/** Homography that takes the unit square to `q` (Heckbert's closed form). */
function squareToQuad(q: Quad): Mat3 {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  return [
    p1.x - p0.x + g * p1.x,
    p3.x - p0.x + h * p3.x,
    p0.x,
    p1.y - p0.y + g * p1.y,
    p3.y - p0.y + h * p3.y,
    p0.y,
    g,
    h,
    1,
  ];
}

/** Homography that takes `quad` to a width x height rectangle at the origin. */
export function quadToRect(quad: Quad, width: number, height: number): Mat3 {
  const toUnit = invert(squareToQuad(quad));
  const m = multiply([width, 0, 0, 0, height, 0, 0, 0, 1], toUnit);
  // Fix the overall sign so points inside the quad have positive w.
  const cx = (quad[0].x + quad[2].x) / 2;
  const cy = (quad[0].y + quad[2].y) / 2;
  return m[6] * cx + m[7] * cy + m[8] < 0 ? (m.map((v) => -v) as Mat3) : m;
}

/**
 * True width / height of a rectangle seen in perspective, after Zhang & He,
 * "Whiteboard scanning and image enhancement" (2007). Assumes the optical
 * centre is the image centre.
 *
 * `focal` is the focal length as a fraction of the image diagonal. The corners
 * alone cannot give it when one pair of sides stays parallel in the picture,
 * which is every photo of a wall taken with the phone held level.
 */
export function estimateAspect(quad: Quad, image: Size, focal: number): number {
  const [tl, tr, br, bl] = quad;
  type V = [number, number, number];
  const f = focal * Math.hypot(image.width, image.height);
  const v = (p: Point): V => [(p.x - image.width / 2) / f, (p.y - image.height / 2) / f, 1];
  const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const [m1, m2, m3, m4] = [v(tl), v(tr), v(bl), v(br)];
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const horizontal = m2.map((c, i) => k2 * c - m1[i]!) as V;
  const vertical = m3.map((c, i) => k3 * c - m1[i]!) as V;
  return Math.sqrt(dot(horizontal, horizontal) / dot(vertical, vertical));
}
