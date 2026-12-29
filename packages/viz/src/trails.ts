import {
  Fn,
  float,
  hash,
  If,
  instancedArray,
  instanceIndex,
  int,
  Loop,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import type { Blending, ComputeNode, Mesh, WebGPURenderer } from 'three/webgpu';
import { colormapTexture } from './colormaps.ts';
import type { FieldSource, N } from './field-source.ts';
import { createRibbons } from './ribbons.ts';
import { type FlowReference, normalizeNode, type ScalarStyle, scalarNode } from './scalars.ts';

export interface TrailOptions {
  source: FieldSource;
  reference: FlowReference;
  color: ScalarStyle;
  count: number;
  /** Points kept per trail. */
  points?: number;
  widthPx?: number;
  opacity?: number;
  /** Greater than 1 concentrates particles near the ground, where people are. */
  groundBias?: number;
  /** Metres above the domain floor; particles start below this. */
  maxHeight?: number;
  /** See RibbonOptions. */
  shadeOpacity?: readonly [number, number];
  blending?: Blending;
  depthTest?: boolean;
}

/** Updates between two stored trail points; the head itself moves on every update. */
const RECORD_EVERY = 3;

/** Air particles that leave a fading trail. All state lives on the GPU. */
export class Trails {
  readonly mesh: Mesh;
  private readonly head = uniform(0, 'int') as N;
  private readonly dt = uniform(0) as N;
  private readonly tick = uniform(0) as N;
  private readonly lifetime = uniform(1) as N;
  private readonly lo: N;
  private readonly hi: N;
  readonly opacity: N;
  readonly widthPx: N;
  private readonly step: ComputeNode;
  private readonly points: number;
  private readonly lut;
  private readonly buffers: N[];
  private updates = 0;

  constructor(o: TrailOptions) {
    const K = (this.points = o.points ?? 20);
    const { source } = o;
    const [ex, ey, ez] = source.extent;
    const [ox, oy, oz] = source.origin;
    this.lo = uniform(o.color.range[0]);
    this.hi = uniform(o.color.range[1]);
    this.opacity = uniform(o.opacity ?? 0.8);
    this.widthPx = uniform(o.widthPx ?? 1.5);
    this.lifetime.value = (ex / o.reference.windSpeed) * 0.7;

    const history = instancedArray(o.count * K, 'vec4') as N;
    const state = instancedArray(o.count, 'vec4') as N; // position, remaining life in seconds
    this.buffers = [history, state];

    this.step = Fn(() => {
      const i = int(instanceIndex as N);
      const s = state.element(i);
      const p = s.xyz.toVar();
      const life = s.w.sub(this.dt).toVar();
      // Midpoint rule: Euler steps visibly spiral out of vortices.
      const mid = p.add(source.velocity(p).mul(this.dt.mul(0.5)));
      p.addAssign(source.velocity(mid).mul(this.dt));
      const color = (at: N) => normalizeNode(scalarNode(source, o.color.kind, o.reference, at), this.lo, this.hi);

      If(life.lessThanEqual(0).or(source.inside(p).not()).or(source.solid(p).greaterThan(0.5)), () => {
        const seed = i.toFloat().mul(4.37).add(this.tick.mul(17.13));
        const rnd = (k: number) => hash(seed.add(k * 1013.7)) as N;
        p.assign(
          vec3(
            rnd(0).mul(ex).add(ox),
            rnd(1)
              .pow(o.groundBias ?? 1)
              .mul(Math.min(ey, o.maxHeight ?? ey))
              .add(oy),
            source.dims === 3 ? rnd(2).mul(ez).add(oz) : float(oz + ez / 2),
          ),
        );
        life.assign(this.lifetime.mul(rnd(3).mul(0.8).add(0.2)));
        // Collapse the old trail, or a line would jump across the scene.
        const fresh = vec4(p, color(p)).toVar();
        Loop(K, ({ i: k }: { i: N }) => {
          history.element(i.mul(K).add(int(k))).assign(fresh);
        });
      }).Else(() => {
        history.element(i.mul(K).add(this.head)).assign(vec4(p, color(p)));
      });
      state.element(i).assign(vec4(p, life));
    })().compute(o.count) as unknown as ComputeNode;

    this.lut = colormapTexture(o.color.colormap);
    this.mesh = createRibbons({
      lines: o.count,
      points: K,
      pointAt: (i, j) => history.element(i.mul(K).add(this.head.add(K).sub(j).mod(K))),
      colormap: this.lut,
      widthPx: this.widthPx,
      opacity: this.opacity,
      fade: (t) => (smoothstep(1, 0.1, t) as N).mul(smoothstep(0, 0.03, t.add(0.02))),
      shadeOpacity: o.shadeOpacity,
      blending: o.blending,
      depthTest: o.depthTest,
    });
  }

  setRange(range: [number, number]): void {
    [this.lo.value, this.hi.value] = range;
  }

  /** Advance by `dt` seconds of flow time. */
  update(renderer: WebGPURenderer, dt: number): void {
    if (dt <= 0) return;
    this.dt.value = dt;
    this.tick.value = (this.tick.value + 1) % 4096;
    if (++this.updates % RECORD_EVERY === 0) this.head.value = (this.head.value + 1) % this.points;
    renderer.compute(this.step);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as { dispose(): void }).dispose();
    this.lut.dispose();
    this.step.dispose();
    for (const b of this.buffers) b.dispose?.();
  }
}
