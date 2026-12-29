import type { SurfaceField } from '@snapaero/schema';
import { float, texture, texture3D, uniform, vec2 } from 'three/tsl';
import { ClampToEdgeWrapping, Data3DTexture, HalfFloatType, LinearFilter, RedFormat, Vector3 } from 'three/webgpu';
import { colormapTexture } from './colormaps.ts';
import { type FieldSource, type N, packHalf } from './field-source.ts';
import { normalizeNode, type ScalarStyle } from './scalars.ts';

type Grid = Pick<FieldSource, 'size' | 'cellSize' | 'origin'>;

/**
 * Spread face temperatures into the air cells they touch, then outwards by two cells, so linear
 * filtering at a wall never mixes in cells that have no value.
 */
export function splatSurface({ size, cellSize, origin }: Grid, s: SurfaceField): Float32Array {
  const [nx, ny, nz] = size;
  const sum = new Float32Array(nx * ny * nz);
  const weight = new Float32Array(sum.length);
  let mean = 0;
  for (let i = 0; i < s.count; i++) {
    const cell = [0, 1, 2].map((a) =>
      Math.floor((s.position[3 * i + a] - origin[a]) / cellSize + s.normal[3 * i + a] * 0.5),
    );
    mean += s.temperatureC[i] / s.count;
    if (cell.some((c, a) => c < 0 || c >= size[a])) continue;
    const o = cell[0] + nx * (cell[1] + ny * cell[2]);
    sum[o] += s.temperatureC[i];
    weight[o]++;
  }
  let known: number[] = [];
  for (let o = 0; o < sum.length; o++) {
    if (weight[o]) {
      sum[o] /= weight[o];
      weight[o] = 1;
      known.push(o);
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const total = new Map<number, [number, number]>();
    for (const o of known) {
      const x = o % nx,
        y = Math.floor(o / nx) % ny,
        z = Math.floor(o / (nx * ny));
      for (const [ok, n] of [
        [x > 0, o - 1],
        [x < nx - 1, o + 1],
        [y > 0, o - nx],
        [y < ny - 1, o + nx],
        [z > 0, o - nx * ny],
        [z < nz - 1, o + nx * ny],
      ] as [boolean, number][]) {
        if (!ok || weight[n]) continue;
        const t = total.get(n) ?? [0, 0];
        total.set(n, [t[0] + sum[o], t[1] + 1]);
      }
    }
    known = [];
    for (const [o, [t, n]] of total) {
      sum[o] = t / n;
      weight[o] = 1;
      known.push(o);
    }
  }
  for (let o = 0; o < sum.length; o++) if (!weight[o]) sum[o] = mean;
  return sum;
}

/** Wall and ground temperatures as a texture. Surfaces warm slowly, so uploads are throttled. */
export class SurfaceTemperature {
  private readonly tex: Data3DTexture;
  private readonly grid: FieldSource;
  private readonly luts: { dispose(): void }[] = [];
  private lastUpload = 0;

  constructor(grid: FieldSource, surface: SurfaceField) {
    this.grid = grid;
    this.tex = new Data3DTexture(packHalf(splatSurface(grid, surface), 1) as never, ...grid.size);
    this.tex.format = RedFormat;
    this.tex.type = HalfFloatType;
    this.tex.magFilter = this.tex.minFilter = LinearFilter;
    this.tex.wrapS = this.tex.wrapT = this.tex.wrapR = ClampToEdgeWrapping;
    this.tex.unpackAlignment = 1;
    this.tex.needsUpdate = true;
  }

  update(surface: SurfaceField, now = performance.now()): void {
    if (now - this.lastUpload < 500) return;
    this.lastUpload = now;
    packHalf(splatSurface(this.grid, surface), 1, this.tex.image.data as unknown as Uint16Array);
    this.tex.needsUpdate = true;
  }

  /** Colour at a world position just off the surface. */
  color(pos: N, style: ScalarStyle): N {
    const lut = colormapTexture(style.colormap);
    this.luts.push(lut);
    const [x, y, z] = this.grid.extent;
    const uvw = pos.sub(uniform(vec(this.grid.origin))).div(uniform(vec([x, y, z])));
    const t = normalizeNode((texture3D(this.tex, uvw) as N).level(0).x, float(style.range[0]), float(style.range[1]));
    return (texture(lut, vec2(t, 0.5)) as N).rgb;
  }

  dispose(): void {
    this.tex.dispose();
    for (const l of this.luts) l.dispose();
  }
}
const vec = (v: readonly [number, number, number]) => new Vector3(...v);
