import {
  Break,
  cameraPosition,
  Fn,
  float,
  If,
  interleavedGradientNoise,
  Loop,
  max,
  min,
  positionWorld,
  screenCoordinate,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { BackSide, BoxGeometry, Mesh, MeshBasicNodeMaterial, NormalBlending } from 'three/webgpu';
import { colormapTexture } from './colormaps.ts';
import type { FieldSource, N } from './field-source.ts';
import { normalizeNode, type ScalarStyle } from './scalars.ts';

export interface HeatVolumeOptions {
  source: FieldSource;
  /** Must be a temperature style; warm air above the start of `visible` glows. */
  color: ScalarStyle;
  /** Opacity ramp over the colour scale, 0..1. Air below the first value stays invisible. */
  visible?: [number, number];
  /** Optical density per metre of fully visible air. */
  density?: number;
  steps?: number;
}

/** Warm air as a translucent cloud, ray-marched through the temperature field. */
export class HeatVolume {
  readonly mesh: Mesh;
  readonly density: N;
  private readonly lo: N;
  private readonly hi: N;
  private readonly lut;

  constructor(o: HeatVolumeOptions) {
    if (!o.source.hasTemperature) throw new Error('HeatVolume needs a temperature field');
    const [ex, ey, ez] = o.source.extent;
    const [ox, oy, oz] = o.source.origin;
    this.lo = uniform(o.color.range[0]);
    this.hi = uniform(o.color.range[1]);
    this.density = uniform(o.density ?? 0.02);
    this.lut = colormapTexture(o.color.colormap);
    const steps = o.steps ?? 56;
    const [from, to] = o.visible ?? [0.3, 1];

    const material = new MeshBasicNodeMaterial();
    const result = Fn(() => {
      const origin = cameraPosition as N;
      const dir = (positionWorld as N).sub(origin).normalize().toVar();
      const inv = vec3(1).div(dir);
      const a = vec3(ox, oy, oz).sub(origin).mul(inv).toVar();
      const b = vec3(ox + ex, oy + ey, oz + ez)
        .sub(origin)
        .mul(inv)
        .toVar();
      const near3 = min(a, b) as N;
      const far3 = max(a, b) as N;
      const near = max(max(max(near3.x, near3.y), near3.z), 0).toVar();
      const far = min(min(far3.x, far3.y), far3.z).toVar();
      const ds = far.sub(near).div(steps).toVar();
      // Jitter hides the banding of a coarse march.
      const t = near.add(ds.mul(interleavedGradientNoise((screenCoordinate as N).xy))).toVar();
      const acc = vec4(0).toVar();
      Loop(steps, () => {
        const p = origin.add(dir.mul(t)).toVar();
        // The solid field doubles as the depth test: nothing behind a wall contributes.
        If(o.source.solid(p).greaterThan(0.5).or(acc.a.greaterThan(0.97)), () => {
          Break();
        });
        const s = normalizeNode(o.source.temperature(p), this.lo, this.hi).toVar();
        const alpha = float(1)
          .sub(smoothstep(from, to, s).mul(this.density).mul(ds).negate().exp())
          .mul(acc.a.oneMinus())
          .toVar();
        const rgb = (texture(this.lut, vec2(s, 0.5)) as N).level(0).rgb;
        acc.addAssign(vec4(rgb.mul(alpha), alpha));
        t.addAssign(ds);
      });
      return vec4(acc.rgb.div(max(acc.a, 1e-4)), acc.a);
    })().toVar() as N;

    material.colorNode = result.rgb;
    material.opacityNode = result.a;
    material.transparent = true;
    material.depthWrite = false;
    // The back faces are the ones still on screen when the camera enters the box.
    material.depthTest = false;
    material.side = BackSide;
    material.blending = NormalBlending;
    material.toneMapped = false;
    this.mesh = new Mesh(new BoxGeometry(ex, ey, ez), material);
    this.mesh.position.set(ox + ex / 2, oy + ey / 2, oz + ez / 2);
  }

  setRange(range: [number, number]): void {
    [this.lo.value, this.hi.value] = range;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as { dispose(): void }).dispose();
    this.lut.dispose();
  }
}
