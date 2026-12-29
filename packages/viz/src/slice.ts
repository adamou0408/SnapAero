import { float, min, positionWorld, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl';
import { DoubleSide, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { colormapTexture } from './colormaps.ts';
import { airMask, type FieldSource, type N } from './field-source.ts';
import { type FlowReference, normalizeNode, type ScalarStyle, scalarNode } from './scalars.ts';

export interface SliceOptions {
  source: FieldSource;
  reference: FlowReference;
  color: ScalarStyle;
  /** 'z': side view (x-y). 'y': plan view at a height (x-z). 'x': cross-wind (y-z). */
  axis: 'x' | 'y' | 'z';
  /** Position along the axis in world metres. */
  at: number;
  opacity?: number;
  /** Fade out the low part of the scale, so undisturbed air stays clear: [start, full] in 0..1. */
  fadeLow?: [number, number];
  /** Fade towards the domain edges over this share of its size, instead of a hard border. */
  edgeFade?: number;
}

/** A cut through the domain, coloured by one scalar. Drag it with `setPosition`. */
export class Slice {
  readonly mesh: Mesh;
  readonly opacity: N;
  private readonly lo: N;
  private readonly hi: N;
  private readonly lut;
  private readonly axis: 'x' | 'y' | 'z';
  private readonly limits: [number, number];

  constructor(o: SliceOptions) {
    const [ex, ey, ez] = o.source.extent;
    this.axis = o.axis;
    const [ox, oy, oz] = o.source.origin;
    this.limits = ({ x: [ox, ox + ex], y: [oy, oy + ey], z: [oz, oz + ez] } as const)[o.axis].slice() as [
      number,
      number,
    ];
    this.lo = uniform(o.color.range[0]);
    this.hi = uniform(o.color.range[1]);
    this.opacity = uniform(o.opacity ?? 1);
    this.lut = colormapTexture(o.color.colormap);

    const [w, h] = o.axis === 'z' ? [ex, ey] : o.axis === 'y' ? [ex, ez] : [ez, ey];
    const material = new MeshBasicNodeMaterial();
    const pos = positionWorld as N;
    const t = normalizeNode(scalarNode(o.source, o.color.kind, o.reference, pos), this.lo, this.hi);
    material.colorNode = texture(this.lut, vec2(t, 0.5)).rgb as N;
    const fade = o.fadeLow ? smoothstep(o.fadeLow[0], o.fadeLow[1], t) : 1;
    let edge = float(1) as N;
    if (o.edgeFade) {
      const uvw = pos.sub(vec3(ox, oy, oz)).div(vec3(ex, ey, ez));
      const near = min(uvw, uvw.oneMinus()) as N;
      const [a, b] =
        o.axis === 'y' ? [near.x, near.z] : o.axis === 'z' ? [near.x, uvw.y.oneMinus()] : [near.z, uvw.y.oneMinus()];
      edge = (smoothstep(0, o.edgeFade, a) as N).mul(smoothstep(0, o.edgeFade, b));
    }
    material.opacityNode = airMask(o.source, pos).mul(this.opacity).mul(fade).mul(edge) as N;
    material.transparent = true;
    material.depthWrite = false;
    material.side = DoubleSide;
    material.toneMapped = false;

    this.mesh = new Mesh(new PlaneGeometry(w, h), material);
    this.mesh.position.set(ox + ex / 2, oy + ey / 2, oz + ez / 2);
    if (o.axis === 'y') this.mesh.rotation.x = -Math.PI / 2;
    if (o.axis === 'x') this.mesh.rotation.y = Math.PI / 2;
    this.setPosition(o.at);
  }

  setPosition(metres: number): void {
    this.mesh.position[this.axis] = Math.min(this.limits[1], Math.max(this.limits[0], metres));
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
