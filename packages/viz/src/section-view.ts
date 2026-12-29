import type { FieldFrame } from '@snapaero/schema';
import { float, fract, fwidth, mix, positionWorld, smoothstep, step, texture, uniform, vec3 } from 'three/tsl';
import {
  AdditiveBlending,
  Color,
  Mesh,
  MeshBasicNodeMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu';
import { colormapCss, type Legend } from './colormaps.ts';
import { FieldSource, type N } from './field-source.ts';
import { type FlowReference, SCALAR_INFO, type ScalarKind } from './scalars.ts';
import { Slice } from './slice.ts';
import { inletSeeds, Streamlines } from './streamlines.ts';
import { Trails } from './trails.ts';

/** Metres; y = 0 is the road. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SectionViewOptions {
  frame: FieldFrame;
  reference: FlowReference;
  scalar?: ScalarKind;
  range?: [number, number];
  /** The cut-out photo of the subject and where it sits in the tunnel. */
  subject?: { texture: Texture; rect: Rect };
  /** Part of the tunnel to show; defaults to all of it. */
  visible?: Rect;
  particles?: number;
  /** Real seconds for undisturbed air to cross the tunnel. At true speed the eye cannot follow it. */
  transitSeconds?: number;
}

/** Side-view wind tunnel (dims = 2). */
export class SectionView {
  readonly scene = new Scene();
  readonly camera = new OrthographicCamera();
  readonly source: FieldSource;
  readonly legend: Legend;
  /** Seconds of flow per real second. */
  readonly timeScale: number;
  private readonly wake: Slice;
  private readonly trails: Trails;
  private readonly lines: Streamlines;
  private readonly visible: Rect;
  private readonly owned: { dispose(): void }[] = [];

  constructor(o: SectionViewOptions) {
    if (o.frame.dims !== 2) throw new Error('SectionView draws 2D frames; use UrbanView for 3D');
    this.source = new FieldSource(o.frame);
    const { source } = this;
    const [ex, ey, ez] = source.extent;
    const [ox, oy, oz] = source.origin;
    const z = oz + ez / 2;
    this.visible = o.visible ?? { x: ox, y: oy, width: ex, height: ey };
    this.timeScale = ex / o.reference.windSpeed / (o.transitSeconds ?? 4);

    const kind = o.scalar ?? 'wake-loss';
    const info = SCALAR_INFO[kind];
    const range = o.range ?? defaultRange(kind, o.reference);
    this.legend = { label: info.label, unit: info.unit, range, css: colormapCss(info.colormap) };

    this.scene.background = new Color(0x10172a);
    this.scene.add(this.backdrop(ex, ey, ox));

    this.wake = new Slice({
      source,
      reference: o.reference,
      axis: 'z',
      at: z,
      color: { kind, range, colormap: info.colormap },
      fadeLow: [0.12, 0.42],
    });
    this.wake.mesh.renderOrder = 1;

    const speed = {
      kind: 'speed' as const,
      range: [0, o.reference.windSpeed * 1.35] as [number, number],
      colormap: 'wind' as const,
    };
    this.lines = new Streamlines({
      source,
      reference: o.reference,
      color: speed,
      seeds: inletSeeds(source, 46, 1).map(([x, y]) => [x, y, z]),
      points: 420,
      stepCells: 1.1,
      widthPx: 1,
      opacity: 0.09,
      blending: AdditiveBlending,
      depthTest: false,
    });
    this.lines.mesh.renderOrder = 2;
    this.trails = new Trails({
      source,
      reference: o.reference,
      color: speed,
      count: o.particles ?? 2000,
      points: 22,
      widthPx: 1.3,
      opacity: 0.24,
      blending: AdditiveBlending,
      depthTest: false,
    });
    this.trails.mesh.renderOrder = 3;
    this.scene.add(this.wake.mesh, this.lines.mesh, this.trails.mesh, this.subject(o));
  }

  private backdrop(ex: number, ey: number, ox: number): Mesh {
    const material = new MeshBasicNodeMaterial();
    const p = positionWorld as N;
    const grid = (size: number) => {
      const g = p.xy.div(size);
      const d = fract(g.sub(0.5)).sub(0.5).abs().div(fwidth(g)) as N;
      return smoothstep(1.2, 0, d.x.min(d.y)) as N;
    };
    const air = mix(vec3(...linear(0x3d3563)), vec3(...linear(0x2a2a56)), p.y.div(ey).clamp(0, 1)) as N;
    const road = vec3(...linear(0x16233c));
    const dash = (step(0.45, fract(p.x.div(0.9)) as N) as N).mul(smoothstep(0.018, 0.008, p.y.add(0.11).abs()));
    const kerb = smoothstep(0.022, 0.008, p.y.add(0.012).abs()) as N;
    const below = step(p.y, float(0)) as N;
    material.colorNode = mix(air, road, below)
      .add(grid(1).mul(0.012))
      .add(vec3(...linear(0xb9c9e6)).mul(dash.mul(0.7).add(kerb.mul(0.8)))) as N;
    material.toneMapped = false;
    const depth = ey;
    const mesh = new Mesh(new PlaneGeometry(ex, ey + depth), material);
    mesh.position.set(ox + ex / 2, (ey - depth) / 2, -1);
    this.owned.push(mesh.geometry, material);
    return mesh;
  }

  private subject(o: SectionViewOptions): Mesh {
    const material = new MeshBasicNodeMaterial();
    const [ex, ey] = this.source.extent;
    const [ox, oy] = this.source.origin;
    let mesh: Mesh;
    if (o.subject) {
      const { rect } = o.subject;
      material.colorNode = texture(o.subject.texture) as N;
      mesh = new Mesh(new PlaneGeometry(rect.width, rect.height), material);
      mesh.position.set(rect.x + rect.width / 2, rect.y + rect.height / 2, 1);
    } else {
      // No photo: draw the shape the solver saw.
      const s = this.source.solid(positionWorld as N);
      material.colorNode = uniform(new Color(0xd6deee)) as N;
      material.opacityNode = smoothstep(0.4, 0.6, s) as N;
      mesh = new Mesh(new PlaneGeometry(ex, ey), material);
      mesh.position.set(ox + ex / 2, oy + ey / 2, 1);
    }
    material.transparent = true;
    material.depthTest = false;
    material.toneMapped = false;
    mesh.renderOrder = 10;
    this.owned.push(mesh.geometry, material);
    return mesh;
  }

  setFrame(frame: FieldFrame): void {
    this.source.update(frame);
    this.lines.invalidate();
  }

  /**
   * Fit the tunnel to a viewport of this aspect. Width always fits and the car is never stretched.
   */
  resize(aspect: number): void {
    const { x, y, width, height } = this.visible;
    const h = width / aspect;
    // A tall viewport first shows more air, up to the tunnel's ceiling, then road.
    const ceiling = this.source.origin[1] + this.source.extent[1];
    const top = Math.min(Math.max(ceiling, y + height), y + h * 0.86);
    Object.assign(this.camera, { left: x, right: x + width, bottom: top - h, top, near: 0.1, far: 200 });
    this.camera.position.set(0, 0, 100);
    this.camera.updateProjectionMatrix();
  }

  /** Metres to 0..1 viewport coordinates with the origin at top left, for HTML callouts. */
  project(x: number, y: number): [number, number] {
    const c = this.camera;
    return [(x - c.left) / (c.right - c.left), 1 - (y - c.bottom) / (c.top - c.bottom)];
  }

  /** `seconds` is real time since the last call. */
  update(renderer: WebGPURenderer, seconds: number): void {
    this.trails.update(renderer, Math.min(seconds, 0.05) * this.timeScale);
    this.lines.update(renderer);
  }

  dispose(): void {
    for (const d of [this.wake, this.trails, this.lines, this.source, ...this.owned]) d.dispose();
  }
}

export function defaultRange(kind: ScalarKind, ref: FlowReference): [number, number] {
  const q = 0.5 * ref.airDensity * ref.windSpeed ** 2;
  switch (kind) {
    case 'speed':
      return [0, ref.windSpeed * 1.4];
    case 'wake-loss':
      return [0, 150];
    case 'vorticity':
      return [0, ref.windSpeed * 6];
    case 'pressure':
      return [-1.5 * q, q];
    case 'temperature':
      return [20, 40];
  }
}

function linear(hex: number): [number, number, number] {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
}
