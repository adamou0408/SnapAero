import type { FieldFrame, VoxelGrid } from '@snapaero/schema';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { fract, fwidth, min, mix, positionWorld, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import {
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import { aboveGround, Buildings, type Facade, solidBounds } from './buildings.ts';
import { colormapCss, type Legend } from './colormaps.ts';
import { FieldSource, type N } from './field-source.ts';
import { HeatVolume } from './heat-volume.ts';
import { type FlowReference, SCALAR_INFO, type ScalarStyle } from './scalars.ts';
import { Slice } from './slice.ts';
import { inletSeeds, Streamlines } from './streamlines.ts';
import { SurfaceTemperature } from './surface-temperature.ts';
import { Trails } from './trails.ts';

/** 'temperature': how hot the air is. 'wind': how fast it moves. 'surface': how hot walls and ground are. */
export type UrbanMode = 'temperature' | 'wind' | 'surface';
export type UrbanLayer = 'streamlines' | 'particles' | 'volume' | 'ground' | 'section';

export interface UrbanViewOptions {
  frame: FieldFrame;
  buildings: VoxelGrid;
  reference: FlowReference;
  /** The user's photo of the building front. */
  facade?: Facade;
  mode?: UrbanMode;
  /** Colour scale ends in °C. */
  temperatureRange?: [number, number];
  /** Colour scale ends for walls and ground in °C; surfaces run much hotter than air. */
  surfaceRange?: [number, number];
  /** Colour scale ends in m/s. */
  windRange?: [number, number];
  /** Where the wind blows to, turning from +x towards +z, as in `Scene.wind`. */
  windDirectionDeg?: number;
  sunElevationDeg?: number;
  /** Direction of the sun, turning from +x towards +z, as in `Scene.thermal`. */
  sunAzimuthDeg?: number;
  /** Element that receives drag and pinch; omit for a fixed camera. */
  controlsElement?: HTMLElement;
  particles?: number;
  transitSeconds?: number;
}

/** Height of the ground map: roughly where people breathe, but at least in the first air cell. */
const PEDESTRIAN_HEIGHT = 1.75;

/** 3D buildings with airflow and air temperature (dims = 3). */
export class UrbanView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(34, 1, 1, 5000);
  readonly source: FieldSource;
  readonly controls: OrbitControls | null;
  readonly timeScale: number;
  private readonly styles: Record<UrbanMode, ScalarStyle>;
  private readonly reference: FlowReference;
  private readonly particleCount: number;
  private readonly windDirectionDeg: number;
  private readonly surface: SurfaceTemperature | null;
  private readonly walls: Buildings;
  private readonly volume: HeatVolume | null;
  private readonly floorTint = uniform(0) as N;
  private readonly owned: { dispose(): void }[] = [];
  private readonly enabled: Record<UrbanLayer, boolean> = {
    streamlines: true,
    particles: true,
    volume: true,
    ground: true,
    section: false,
  };
  private layers!: { lines: Streamlines; trails: Trails; ground: Slice; section: Slice };
  private sectionAt: number;
  /** Air far above the roofs is undisturbed and would only hide the scene. */
  private readonly flowHeight: number;

  mode: UrbanMode;

  constructor(o: UrbanViewOptions) {
    if (o.frame.dims !== 3) throw new Error('UrbanView draws 3D frames; use SectionView for 2D');
    this.source = new FieldSource(o.frame);
    const { source } = this;
    const [ex, , ez] = source.extent;
    const oz = source.origin[2];
    this.reference = o.reference;
    this.particleCount = o.particles ?? 3500;
    this.windDirectionDeg = o.windDirectionDeg ?? 0;
    this.timeScale = ex / o.reference.windSpeed / (o.transitSeconds ?? 9);
    this.sectionAt = oz + ez / 2;
    this.styles = {
      temperature: { kind: 'temperature', range: o.temperatureRange ?? [20, 40], colormap: 'thermal' },
      surface: { kind: 'temperature', range: o.surfaceRange ?? [25, 60], colormap: 'thermal' },
      wind: { kind: 'speed', range: o.windRange ?? [0, o.reference.windSpeed * 1.5], colormap: 'thermal' },
    };
    this.mode = o.mode ?? (source.hasTemperature ? 'temperature' : 'wind');
    this.surface = o.frame.surface ? new SurfaceTemperature(source, o.frame.surface) : null;
    this.assertMode(this.mode);

    this.scene.background = new Color(0x0d1426);
    this.scene.fog = new Fog(0x0d1426, ex * 2.2, ex * 5);
    this.addLights(o.sunElevationDeg ?? 50, o.sunAzimuthDeg ?? 127);
    this.scene.add(this.floor());
    this.walls = new Buildings({
      grid: o.buildings,
      source,
      air: this.styles.temperature,
      surface: this.surface ?? undefined,
      surfaceStyle: this.styles.surface,
      facade: o.facade,
    });
    this.scene.add(this.walls.group);
    this.volume = source.hasTemperature
      ? new HeatVolume({ source, color: this.styles.temperature, visible: [0.22, 0.9], density: 0.016 })
      : null;
    if (this.volume) {
      this.volume.mesh.renderOrder = 2;
      this.scene.add(this.volume.mesh);
    }
    const { min, max } = solidBounds(aboveGround(o.buildings));
    this.flowHeight = max[1] * 1.2;
    this.buildLayers();

    // Frame the buildings rather than the domain, which is mostly open air.
    const reach = Math.max(max[0] - min[0], max[2] - min[2], (max[1] - min[1]) * 1.6);
    const target = new Vector3((min[0] + max[0]) / 2 + reach * 0.12, max[1] * 0.35, (min[2] + max[2]) / 2);
    this.camera.position.set(target.x - reach * 0.66, target.y + reach * 0.86, target.z + reach * 1.55);
    this.camera.lookAt(target);
    if (o.controlsElement) {
      this.controls = new OrbitControls(this.camera, o.controlsElement);
      this.controls.target.copy(target);
      this.controls.enableDamping = true;
      // Never look up from under the ground.
      this.controls.maxPolarAngle = Math.PI * 0.49;
      this.controls.minDistance = reach * 0.4;
      this.controls.maxDistance = ex * 2.5;
      this.controls.update();
    } else {
      this.controls = null;
    }
  }

  get legend(): Legend {
    const style = this.styles[this.mode];
    const info = SCALAR_INFO[style.kind];
    return {
      label: this.mode === 'surface' ? '表面溫度' : info.label,
      unit: info.unit,
      range: style.range,
      css: colormapCss(style.colormap),
    };
  }

  setMode(mode: UrbanMode): void {
    if (mode === this.mode) return;
    this.assertMode(mode);
    this.mode = mode;
    this.disposeLayers();
    this.buildLayers();
  }

  setLayer(layer: UrbanLayer, visible: boolean): void {
    this.enabled[layer] = visible;
    this.applyVisibility();
  }

  /** Move the vertical cut, in metres across the wind. */
  setSection(z: number): void {
    this.sectionAt = z;
    this.layers.section.setPosition(z);
  }

  setFrame(frame: FieldFrame): void {
    this.source.update(frame);
    this.layers.lines.invalidate();
    if (frame.surface) this.surface?.update(frame.surface);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    // Keep the whole block in view on a portrait phone.
    this.camera.fov =
      aspect >= 1 ? 34 : Math.min(54, (2 * Math.atan(Math.tan((34 * Math.PI) / 360) / aspect) * 180) / Math.PI);
    this.camera.updateProjectionMatrix();
  }

  update(renderer: WebGPURenderer, seconds: number): void {
    this.controls?.update();
    if (this.enabled.particles) this.layers.trails.update(renderer, Math.min(seconds, 0.05) * this.timeScale);
    if (this.enabled.streamlines) this.layers.lines.update(renderer);
  }

  dispose(): void {
    this.controls?.dispose();
    this.disposeLayers();
    this.walls.dispose();
    this.volume?.dispose();
    this.surface?.dispose();
    this.source.dispose();
    for (const d of this.owned) d.dispose();
  }

  private buildLayers(): void {
    const { source, reference } = this;
    // Over coloured surfaces the air stays pale, so one colour scale is on screen at a time.
    const color: ScalarStyle =
      this.mode === 'surface'
        ? { kind: 'speed', range: this.styles.wind.range, colormap: 'wind' }
        : this.styles[this.mode];
    // Most lines carry air at the background temperature; keep them as context, not as the message.
    const shadeOpacity = this.mode === 'temperature' ? ([0.14, 1] as const) : ([0.5, 1] as const);
    const lines = new Streamlines({
      source,
      reference,
      color,
      seeds: inletSeeds(source, 7, 26, {
        maxHeight: this.flowHeight,
        groundBias: 1.5,
        windDirectionDeg: this.windDirectionDeg,
      }),
      points: 170,
      stepCells: 0.8,
      widthPx: 2.2,
      opacity: 0.85,
      pulse: 0.6,
      shadeOpacity,
    });
    const trails = new Trails({
      source,
      reference,
      color,
      count: this.particleCount,
      points: 14,
      widthPx: 1.6,
      opacity: 0.8,
      groundBias: 1.6,
      maxHeight: this.flowHeight,
      shadeOpacity,
    });
    const ground = new Slice({
      source,
      reference,
      color,
      axis: 'y',
      at: Math.max(PEDESTRIAN_HEIGHT, source.cellSize * 0.5),
      opacity: 0.8,
      edgeFade: 0.16,
    });
    const section = new Slice({
      source,
      reference,
      color,
      axis: 'z',
      at: this.sectionAt,
      opacity: 0.85,
      // Background air stays clear, or the cut hides everything behind it.
      fadeLow: this.mode === 'temperature' ? [0.02, 0.25] : undefined,
      edgeFade: 0.08,
    });
    ground.mesh.renderOrder = 1;
    section.mesh.renderOrder = 3;
    lines.mesh.renderOrder = 4;
    trails.mesh.renderOrder = 5;
    this.layers = { lines, trails, ground, section };
    this.scene.add(ground.mesh, section.mesh, lines.mesh, trails.mesh);
    this.applyVisibility();
  }

  private applyVisibility(): void {
    const { lines, trails, ground, section } = this.layers;
    lines.mesh.visible = this.enabled.streamlines;
    trails.mesh.visible = this.enabled.particles;
    ground.mesh.visible = this.enabled.ground && this.mode !== 'surface';
    section.mesh.visible = this.enabled.section;
    if (this.volume) this.volume.mesh.visible = this.enabled.volume && this.mode === 'temperature';
    this.walls.airTint.value = this.mode === 'temperature' && this.source.hasTemperature ? 0.55 : 0;
    this.walls.surfaceTint.value = this.floorTint.value = this.mode === 'surface' ? 0.85 : 0;
  }

  private assertMode(mode: UrbanMode): void {
    if (mode === 'temperature' && !this.source.hasTemperature) throw new Error('This run has no temperature field');
    if (mode === 'surface' && !this.surface) throw new Error('This run has no surface temperatures');
  }

  private disposeLayers(): void {
    const { lines, trails, ground, section } = this.layers;
    for (const l of [lines, trails, ground, section]) {
      this.scene.remove(l.mesh);
      l.dispose();
    }
  }

  private addLights(sunElevationDeg: number, sunAzimuthDeg: number): void {
    const [ex, ey, ez] = this.source.extent;
    const [ox, , oz] = this.source.origin;
    const e = (sunElevationDeg * Math.PI) / 180;
    const sun = new DirectionalLight(0xfff1dc, 3);
    const r = ex * 1.2;
    sun.target.position.set(ox + ex / 2, 0, oz + ez / 2);
    const a = (sunAzimuthDeg * Math.PI) / 180;
    sun.position
      .copy(sun.target.position)
      .add(new Vector3(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)).multiplyScalar(r));
    sun.castShadow = true;
    const half = Math.hypot(ex, ez) / 2 + ey * 0.2;
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: r * 2.5 });
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = this.source.cellSize * 0.15;
    this.scene.add(sun, sun.target, new HemisphereLight(0xa9c4ff, 0x28304a, 1.5));
  }

  private floor(): Mesh {
    const [ex, , ez] = this.source.extent;
    const [ox, , oz] = this.source.origin;
    const material = new MeshStandardNodeMaterial({ roughness: 1 });
    const g = (positionWorld as N).xz.div(20);
    const d = fract(g.sub(0.5)).sub(0.5).abs().div(fwidth(g)) as N;
    const line = smoothstep(1.3, 0, d.x.min(d.y)) as N;
    let color = mix(uniform(new Color(0x1a2440)), uniform(new Color(0x33446b)), line.mul(0.6)) as N;
    if (this.surface) {
      const p = positionWorld as N;
      const at = vec3(p.x, this.source.cellSize * 0.5, p.z) as N;
      const heat = this.surface.color(at, this.styles.surface);
      const uv = at.xz.sub(vec2(ox, oz)).div(vec2(ex, ez));
      const near = min(uv, uv.oneMinus()) as N;
      const edge = (smoothstep(0, 0.16, near.x) as N).mul(smoothstep(0, 0.16, near.y));
      color = mix(color, heat, edge.mul(this.floorTint)) as N;
    }
    material.colorNode = color;
    const mesh = new Mesh(new PlaneGeometry(ex * 8, ez * 8), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(ox + ex / 2, -0.05, oz + ez / 2);
    mesh.receiveShadow = true;
    this.owned.push(mesh.geometry, material);
    return mesh;
  }
}
