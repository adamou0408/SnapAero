import type { FieldFrame } from '@snapaero/schema';

export interface UrbanSummary {
  /** 行人高度（約 1.5 m）的最大風速。 */
  peakPedestrianWind: number;
  /** 空氣比氣溫高出的最大值 (°C)，取前 0.1% 位置以排除單格極值。 */
  airRiseC: number;
  hottestWallC: number | null;
  hottestGroundC: number | null;
}

export function summarizeUrban(f: FieldFrame, airC: number): UrbanSummary {
  if (f.velocity.kind !== 'cpu' || f.solid.kind !== 'cpu') throw new Error('需要 CPU 流場');
  const [nx, ny, nz] = f.size;
  const v = f.velocity.data;
  const solid = f.solid.data;
  const j = Math.min(ny - 1, Math.max(0, Math.floor((1.5 - f.origin[1]) / f.cellSize)));
  let peak = 0;
  for (let k = 1; k < nz - 1; k++)
    for (let i = 1; i < nx - 1; i++) {
      const c = i + nx * (j + ny * k);
      if (!solid[c]) peak = Math.max(peak, Math.hypot(v[3 * c], v[3 * c + 2]));
    }
  let rise = 0;
  if (f.temperature?.kind === 'cpu') {
    const t = f.temperature.data.slice().sort();
    rise = Math.max(0, t[Math.floor((t.length - 1) * 0.999)] - airC);
  }
  let wall: number | null = null;
  let ground: number | null = null;
  const s = f.surface;
  for (let i = 0; s && i < s.count; i++) {
    const t = s.temperatureC[i];
    if (s.position[3 * i + 1] < 1e-3) ground = Math.max(ground ?? t, t);
    else if (s.normal[3 * i + 1] === 0) wall = Math.max(wall ?? t, t);
  }
  return { peakPedestrianWind: peak, airRiseC: rise, hottestWallC: wall, hottestGroundC: ground };
}
