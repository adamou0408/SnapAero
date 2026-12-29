import {
  Fn,
  float,
  fract,
  hash,
  If,
  instancedArray,
  instanceIndex,
  int,
  Loop,
  max,
  smoothstep,
  time,
  uniform,
  vec4,
} from 'three/tsl';
import type { Blending, ComputeNode, Mesh, WebGPURenderer } from 'three/webgpu';
import { colormapTexture } from './colormaps.ts';
import type { FieldSource, N } from './field-source.ts';
import { createRibbons } from './ribbons.ts';
import { type FlowReference, normalizeNode, type ScalarStyle, scalarNode } from './scalars.ts';

export interface StreamlineOptions {
  source: FieldSource;
  reference: FlowReference;
  color: ScalarStyle;
  /** Start points in world metres. */
  seeds: readonly (readonly [number, number, number])[];
  points?: number;
  /** Arc length per segment in cells. */
  stepCells?: number;
  widthPx?: number;
  opacity?: number;
  /** Moving pulses that show direction; 0 draws plain lines. */
  pulse?: number;
  /** See RibbonOptions. */
  shadeOpacity?: readonly [number, number];
  blending?: Blending;
  depthTest?: boolean;
}

/** Evenly spaced start points on the inlet plane. */
export function inletSeeds(
  { extent, origin }: Pick<FieldSource, 'extent' | 'origin'>,
  rows: number,
  columns: number,
  opts: { maxHeight?: number; groundBias?: number; windDirectionDeg?: number } = {},
): [number, number, number][] {
  const top = Math.min(opts.maxHeight ?? extent[1], extent[1]);
  const a = ((opts.windDirectionDeg ?? 0) * Math.PI) / 180;
  const [dx, dz] = [Math.cos(a), Math.sin(a)];
  // Half sizes just inside the domain, and half the width it shows to the wind.
  const [hx, hz] = [extent[0] * 0.49, extent[2] * 0.49];
  const reach = Math.abs(dz) * hx + Math.abs(dx) * hz;
  const out: [number, number, number][] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const across = (((c + 0.5) / columns) * 2 - 1) * reach;
      // Walk upwind from the far side of the across-wind line until the domain edge.
      const [px, pz] = [-dz * across, dx * across];
      const span = (p: number, d: number, h: number): [number, number] => {
        if (Math.abs(d) < 1e-6) return Math.abs(p) <= h ? [-Infinity, Infinity] : [1, -1];
        const [t0, t1] = [(-h - p) / d, (h - p) / d];
        return t0 < t1 ? [t0, t1] : [t1, t0];
      };
      const [x0, x1] = span(px, dx, hx);
      const [z0, z1] = span(pz, dz, hz);
      const t = Math.max(x0, z0);
      if (t > Math.min(x1, z1)) continue;
      out.push([
        origin[0] + extent[0] / 2 + px + dx * t,
        origin[1] + ((r + 0.5) / rows) ** (opts.groundBias ?? 1) * top,
        origin[2] + extent[2] / 2 + pz + dz * t,
      ]);
    }
  }
  return out;
}

/** Streamlines of the current frame, integrated on the GPU so solver textures are never read back. */
export class Streamlines {
  readonly mesh: Mesh;
  private readonly trace: ComputeNode;
  private readonly lut;
  private readonly buffers: N[];
  private readonly lo: N;
  private readonly hi: N;
  readonly opacity: N;
  private dirty = true;

  constructor(o: StreamlineOptions) {
    const M = o.points ?? 160;
    const count = o.seeds.length;
    const { source } = o;
    const h = source.cellSize * (o.stepCells ?? 0.9);
    this.lo = uniform(o.color.range[0]);
    this.hi = uniform(o.color.range[1]);
    this.opacity = uniform(o.opacity ?? 0.8);

    const seedData = new Float32Array(count * 4);
    for (const [i, s] of o.seeds.entries()) seedData.set(s, i * 4);
    const seeds = instancedArray(seedData, 'vec4') as N;
    const path = instancedArray(count * M, 'vec4') as N;
    this.buffers = [seeds, path];

    this.trace = Fn(() => {
      const i = int(instanceIndex as N);
      const p = seeds.element(i).xyz.toVar();
      const alive = float(1).toVar();
      const shade = float(0).toVar();
      // Unit speed: spacing by arc length keeps calm regions from eating all the points.
      const direction = (at: N) => {
        const v = source.velocity(at);
        return v.div(max(v.length(), o.reference.windSpeed * 1e-3));
      };
      Loop(M, ({ i: k }: { i: N }) => {
        If(alive.greaterThan(0.5), () => {
          shade.assign(normalizeNode(scalarNode(source, o.color.kind, o.reference, p), this.lo, this.hi));
        });
        path.element(i.mul(M).add(int(k))).assign(vec4(p, shade));
        // A finished line repeats its last point, which draws nothing.
        If(alive.greaterThan(0.5), () => {
          const mid = p.add(direction(p).mul(h * 0.5));
          const next = p.add(direction(mid).mul(h)).toVar();
          If(source.inside(next).not().or(source.solid(next).greaterThan(0.5)), () => {
            alive.assign(0);
          }).Else(() => {
            p.assign(next);
          });
        });
      });
    })().compute(count) as unknown as ComputeNode;

    const pulse = o.pulse ?? 0;
    this.lut = colormapTexture(o.color.colormap);
    this.mesh = createRibbons({
      lines: count,
      points: M,
      pointAt: (i, j) => path.element(i.mul(M).add(j)),
      colormap: this.lut,
      widthPx: uniform(o.widthPx ?? 1.5),
      opacity: this.opacity,
      fade: (t, line) => {
        const ends = (smoothstep(0, 0.04, t) as N).mul(smoothstep(1, 0.92, t));
        if (pulse === 0) return ends;
        const phase = fract(
          t
            .mul(4)
            .sub((time as N).mul(0.35))
            .add(hash(line.add(0.5).floor()) as N),
        );
        return ends.mul(float(1 - pulse).add((phase as N).pow(3).mul(pulse)));
      },
      shadeOpacity: o.shadeOpacity,
      blending: o.blending,
      depthTest: o.depthTest,
    });
  }

  setRange(range: [number, number]): void {
    [this.lo.value, this.hi.value] = range;
    this.dirty = true;
  }

  /** Call when the field changed. */
  invalidate(): void {
    this.dirty = true;
  }

  update(renderer: WebGPURenderer): void {
    if (!this.dirty) return;
    this.dirty = false;
    renderer.compute(this.trace);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as { dispose(): void }).dispose();
    this.lut.dispose();
    this.trace.dispose();
    for (const b of this.buffers) b.dispose?.();
  }
}
