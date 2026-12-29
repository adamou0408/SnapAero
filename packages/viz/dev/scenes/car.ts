import { airViscosity, kmhToMs, type Scene, type Silhouette } from '@snapaero/schema';

/** Our own drawing of an estate car with a roof box, standing in for a user's photo. Metres, nose at x = 0. */
export type Pt = readonly [number, number];
export const WIDTH = 4.82;
export const HEIGHT = 2.05;

/** Centripetal Catmull-Rom through the points: no loops at sharp corners. */
function smooth(points: Pt[], per = 8): Pt[] {
  const n = points.length;
  const gap = (a: Pt, b: Pt) => Math.sqrt(Math.hypot(a[0] - b[0], a[1] - b[1])) || 1e-6;
  return points.flatMap((_, i) => {
    const [p0, p1, p2, p3] = [-1, 0, 1, 2].map((k) => points[(i + k + n) % n]);
    const t1 = gap(p0, p1);
    const t2 = t1 + gap(p1, p2);
    const t3 = t2 + gap(p2, p3);
    return Array.from({ length: per }, (_, s): Pt => {
      const u = t1 + ((t2 - t1) * s) / per;
      const f = (k: 0 | 1) => {
        const L = (a: number, b: number, ta: number, tb: number) => (a * (tb - u) + b * (u - ta)) / (tb - ta);
        const a1 = L(p0[k], p1[k], 0, t1);
        const a2 = L(p1[k], p2[k], t1, t2);
        const a3 = L(p2[k], p3[k], t2, t3);
        return L(L(a1, a2, 0, t2), L(a2, a3, t1, t3), t1, t2);
      };
      return [f(0), f(1)];
    });
  });
}

export const BODY = smooth([
  [0.02, 0.3],
  [0, 0.52],
  [0.08, 0.7],
  [0.45, 0.83],
  [1.2, 0.96],
  [1.35, 1],
  [1.98, 1.38],
  [2.3, 1.45],
  [3, 1.48],
  [3.75, 1.45],
  [4.25, 1.37],
  [4.42, 1.28],
  [4.68, 0.95],
  [4.76, 0.86],
  [4.8, 0.6],
  [4.76, 0.36],
  [4.6, 0.26],
  [3, 0.22],
  [1.6, 0.22],
  [0.3, 0.22],
]);
export const GLASS = smooth([
  [1.48, 1],
  [2.02, 1.32],
  [2.35, 1.39],
  [3, 1.41],
  [3.8, 1.38],
  [4.2, 1.31],
  [4.42, 1.05],
  [4.3, 1],
  [3, 0.98],
  [2, 0.98],
]);
export const WHEELS = [0.92, 3.82].map((x) => ({ x, y: 0.335, r: 0.335 }));
export const FEET = [2.35, 3.4].map((x) => ({ x, y: 1.42, width: 0.1, height: 0.18 }));

const BOX = smooth([
  [0, 0.1],
  [0.5, 0.24],
  [1.1, 0.36],
  [1.7, 0.41],
  [2.12, 0.4],
  [2.24, 0.32],
  [2.27, 0.18],
  [2.2, 0.05],
  [2, 0.01],
  [1, 0],
  [0.3, 0.02],
]);
export const roofBox = (backwards: boolean): Pt[] => BOX.map(([x, y]) => [1.75 + (backwards ? 2.27 - x : x), y + 1.56]);

function inside(x: number, y: number, poly: Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

export function carSilhouette(backwards: boolean): Silhouette {
  const m = 0.01;
  const width = Math.round(WIDTH / m);
  const height = Math.round(HEIGHT / m);
  const box = roofBox(backwards);
  const mask = new Uint8Array(width * height);
  for (let row = 0; row < height; row++)
    for (let col = 0; col < width; col++) {
      const x = (col + 0.5) * m;
      const y = HEIGHT - (row + 0.5) * m;
      if (
        inside(x, y, BODY) ||
        inside(x, y, box) ||
        WHEELS.some((w) => Math.hypot(x - w.x, y - w.y) < w.r) ||
        FEET.some((f) => x > f.x && x < f.x + f.width && y > f.y && y < f.y + f.height)
      )
        mask[col + width * row] = 1;
    }
  return { mask, width, height, metersPerPixel: m, groundY: height };
}

export const CAR_WIND = kmhToMs(110);

export const carScene = (backwards: boolean): Scene => ({
  kind: '2d-section',
  geometry: carSilhouette(backwards),
  wind: { speed: CAR_WIND, directionDeg: 0, profile: 'uniform' },
  air: { temperatureC: 20, kinematicViscosity: airViscosity(20) },
  quality: 'high',
});
