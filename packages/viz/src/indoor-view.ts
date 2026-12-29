import type { FieldFrame } from '@snapaero/schema';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  Box3,
  BoxGeometry,
  Color,
  DirectionalLight,
  EdgesGeometry,
  HemisphereLight,
  LineBasicNodeMaterial,
  LineSegments,
  Mesh,
  type Object3D,
  PerspectiveCamera,
  Scene,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import { colormapCss, type Legend } from './colormaps.ts';
import { FieldSource } from './field-source.ts';
import { type FlowReference, SCALAR_INFO, type ScalarStyle } from './scalars.ts';
import { Slice } from './slice.ts';
import { Streamlines } from './streamlines.ts';
import { Trails } from './trails.ts';

type Vec3 = [number, number, number];
interface Box {
  min: Vec3;
  max: Vec3;
}
/** The parts of a home the view needs; `IndoorModel` from @snapaero/geometry fits. */
export interface IndoorHome {
  height: number;
  bounds: Box;
  rooms: { id: string; outdoor: boolean; boxes: Box[] }[];
  openings: { id: string; type: 'window' | 'door'; box: Box; clear: Box; between: [string | null, string | null] }[];
}
export type IndoorMode = 'temperature' | 'wind';

export interface IndoorViewOptions {
  frame: FieldFrame;
  home: IndoorHome;
  /** The home's meshes; nodes carry `userData.part` and, for panes, `userData.opening`. The view takes ownership. */
  model: Object3D;
  /** Ids of the openings that are open. */
  open: ReadonlySet<string>;
  mode: IndoorMode;
  temperatureRange: [number, number];
  windRange: [number, number];
  sunElevationDeg?: number;
  sunAzimuthDeg?: number;
  controlsElement?: HTMLElement;
}

/** Height of the colour map: a seated person's head. */
const PLAN_HEIGHT = 1.1;
/** Walls are cut here in the overview so that every room shows. */
const CUT_HEIGHT = 1.35;
const EYE_HEIGHT = 1.6;
const NIGHT = new Color(0x141a2b);
/** Seen through the windows from inside. */
const SKY = new Color(0x7f9fc4);

/** A home seen from above with its walls cut, or from inside a room with the ceiling on. */
export class IndoorView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(34, 1, 0.05, 200);
  private readonly home: IndoorHome;
  private readonly source: FieldSource;
  private readonly controls: OrbitControls | null;
  private readonly styles: Record<IndoorMode, ScalarStyle>;
  private readonly reference: FlowReference;
  private readonly parts: { node: Object3D; part: string; opening?: string; box: Box3; at: Vector3; size: Vector3 }[] =
    [];
  private readonly outline: LineSegments;
  private layers!: { lines: Streamlines; trails: Trails; plan: Slice };
  private open: ReadonlySet<string>;
  private frame: FieldFrame;
  private room: string | null = null;
  mode: IndoorMode;

  constructor(o: IndoorViewOptions) {
    this.home = o.home;
    this.open = o.open;
    this.mode = o.mode;
    this.frame = o.frame;
    this.source = new FieldSource(o.frame);
    this.reference = { windSpeed: 0.35, airDensity: 1.2 };
    this.styles = {
      temperature: { kind: 'temperature', range: o.temperatureRange, colormap: 'thermal' },
      wind: { kind: 'speed', range: o.windRange, colormap: 'thermal' },
    };

    o.model.updateMatrixWorld(true);
    o.model.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      // A node with several materials becomes a group, so the part name may sit on the parent.
      const data = node.userData.part ? node.userData : (node.parent?.userData ?? {});
      node.castShadow = node.receiveShadow = data.part !== 'pane';
      this.parts.push({
        node,
        part: data.part ?? 'item',
        opening: data.opening,
        box: new Box3().setFromObject(node),
        at: node.position.clone(),
        size: node.scale.clone(),
      });
    });
    this.scene.add(o.model);

    // The ceiling's edges stay visible when the ceiling itself is taken off.
    const { min, max } = o.home.bounds;
    const shell = new BoxGeometry(max[0] - min[0], o.home.height, max[2] - min[2]);
    const lines = new LineBasicNodeMaterial({ color: 0x9fb2dd, transparent: true, opacity: 0.55 });
    this.outline = new LineSegments(new EdgesGeometry(shell), lines);
    shell.dispose();
    this.outline.position.set((min[0] + max[0]) / 2, o.home.height / 2, (min[2] + max[2]) / 2);
    this.scene.add(this.outline);

    this.addLights(o.sunElevationDeg ?? 50, o.sunAzimuthDeg ?? 60);
    this.buildLayers();
    if (o.controlsElement) {
      this.controls = new OrbitControls(this.camera, o.controlsElement);
      this.controls.enableDamping = true;
    } else this.controls = null;
    this.setRoom(null);
  }

  get legend(): Legend {
    const style = this.styles[this.mode];
    const info = SCALAR_INFO[style.kind];
    return { label: info.label, unit: info.unit, range: style.range, css: colormapCss(style.colormap) };
  }

  setMode(mode: IndoorMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.rebuildLayers();
  }

  setRanges(temperature: [number, number], wind: [number, number]): void {
    this.styles.temperature.range = temperature;
    this.styles.wind.range = wind;
    const { range } = this.styles[this.mode];
    this.layers.lines.setRange(range);
    this.layers.trails.setRange(range);
    this.layers.plan.setRange(range);
  }

  setOpen(open: ReadonlySet<string>): void {
    this.open = open;
    this.arrange();
    this.rebuildLayers();
  }

  setFrame(frame: FieldFrame): void {
    this.frame = frame;
    this.source.update(frame);
    this.layers.lines.invalidate();
  }

  /** Stand inside a room with the ceiling on, or pass null for the whole home from above. */
  setRoom(id: string | null): void {
    this.room = id;
    this.arrange();
    const { camera, controls, home } = this;
    const { min, max } = home.bounds;
    const place = (eye: Vector3, target: Vector3) => {
      camera.position.copy(eye);
      camera.lookAt(target);
      controls?.target.copy(target);
    };
    if (id === null) {
      const target = new Vector3((min[0] + max[0]) / 2, 0.4, (min[2] + max[2]) / 2);
      const reach = Math.max(max[0] - min[0], max[2] - min[2]);
      if (controls) {
        Object.assign(controls, { rotateSpeed: 1, enableZoom: true, enablePan: true });
        controls.minDistance = reach * 0.4;
        controls.maxDistance = reach * 6;
        controls.maxPolarAngle = Math.PI * 0.49;
      }
      // Far enough for the corners to fit the narrower side of the picture.
      const radius = Math.hypot(max[0] - min[0], max[2] - min[2]) / 2;
      place(target.clone().add(new Vector3(0.12, 1.75, 0.95).setLength(radius * 3.3)), target);
    } else {
      const [eye, towards] = this.standIn(id);
      // Turning around on the spot: the orbit centre sits just in front of the eyes.
      if (controls) {
        Object.assign(controls, { rotateSpeed: -0.45, enableZoom: false, enablePan: false });
        controls.minDistance = 0;
        controls.maxDistance = Infinity;
        controls.maxPolarAngle = Math.PI * 0.95;
      }
      place(eye, eye.clone().add(towards.sub(eye).setLength(0.02)));
    }
    controls?.update();
    this.resize(camera.aspect);
    this.layers.plan.mesh.visible = id === null;
    this.scene.background = id === null ? NIGHT : SKY;
  }

  /** Where a world position lands on the canvas, in 0..1; null when it is behind the camera. */
  screen(x: number, y: number, z: number): [number, number] | null {
    const p = new Vector3(x, y, z).project(this.camera);
    return p.z > 1 ? null : [(p.x + 1) / 2, (1 - p.y) / 2];
  }

  resize(aspect: number): void {
    const { camera } = this;
    const base = this.room === null ? 34 : 76;
    const limit = this.room === null ? 62 : 90;
    camera.aspect = aspect;
    const fitted = (2 * Math.atan(Math.tan((base * Math.PI) / 360) / aspect) * 180) / Math.PI;
    camera.fov = aspect >= 1 ? base : Math.min(limit, fitted);
    camera.updateProjectionMatrix();
  }

  update(renderer: WebGPURenderer, seconds: number): void {
    this.controls?.update();
    // Room air is slow; show it at a few times real speed.
    this.layers.trails.update(renderer, Math.min(seconds, 0.05) * 2.5);
    this.layers.lines.update(renderer);
  }

  dispose(): void {
    this.controls?.dispose();
    this.disposeLayers();
    this.source.dispose();
    this.outline.geometry.dispose();
    (this.outline.material as LineBasicNodeMaterial).dispose();
    for (const { node } of this.parts) {
      const mesh = node as Mesh;
      mesh.geometry.dispose();
      for (const m of [mesh.material].flat()) m.dispose();
    }
  }

  /** Cut the walls for the overview, take the ceiling off, and slide or hide open panes. */
  private arrange(): void {
    const overview = this.room === null;
    for (const p of this.parts) {
      const { node, box } = p;
      node.position.copy(p.at);
      node.scale.copy(p.size);
      node.visible = !(overview && p.part === 'ceiling');
      if (p.part === 'pane' && this.open.has(p.opening ?? '')) node.visible = this.slidePane(p);
      // Columns keep their full height, which shows where they are and how high the ceiling is.
      if (!overview || p.part === 'column' || box.max.y <= CUT_HEIGHT) continue;
      if (box.min.y >= CUT_HEIGHT - 0.01) {
        node.visible = false;
        continue;
      }
      // Everything tall is a box or close to it, so squashing it gives a clean, capped cut.
      const f = (CUT_HEIGHT - box.min.y) / (box.max.y - box.min.y);
      node.scale.y = p.size.y * f;
      node.position.y = box.min.y + (p.at.y - box.min.y) * f;
    }
    this.outline.visible = overview;
  }

  /** Shrink an open window's pane to the half that stays shut. False when nothing of it is left. */
  private slidePane({ node, opening, box, at }: (typeof this.parts)[number]): boolean {
    const o = this.home.openings.find((q) => q.id === opening);
    if (o?.type !== 'window') return false;
    const a = o.box.max[0] - o.box.min[0] > o.box.max[2] - o.box.min[2] ? 0 : 2;
    const axis = a === 0 ? 'x' : 'z';
    const left = o.clear.min[a] - o.box.min[a];
    const right = o.box.max[a] - o.clear.max[a];
    const [lo, hi] = left > right ? [o.box.min[a], o.clear.min[a]] : [o.clear.max[a], o.box.max[a]];
    if (hi - lo < 0.05) return false;
    const f = (hi - lo) / (box.max[axis] - box.min[axis]);
    node.scale[axis] *= f;
    node.position[axis] = lo + (at[axis] - box.min[axis]) * f;
    return true;
  }

  /** A corner of the room to look across it from, preferring one that faces a window. */
  private standIn(id: string): [Vector3, Vector3] {
    const room = this.home.rooms.find((r) => r.id === id);
    if (!room) throw new Error(`Unknown room ${id}`);
    const area = (b: Box) => (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]);
    const { min, max } = room.boxes.reduce((a, b) => (area(b) > area(a) ? b : a));
    const near = this.home.openings.filter((o) => o.between.includes(id));
    const window = near.find((o) => o.type === 'window') ?? near[0];
    const goal = window
      ? new Vector3((window.box.min[0] + window.box.max[0]) / 2, 1.5, (window.box.min[2] + window.box.max[2]) / 2)
      : null;
    let best: [Vector3, Vector3] | null = null;
    let score = -Infinity;
    for (const inset of [0.35, 0.7, 1.1])
      for (const [cx, cz] of [
        [0, 0],
        [0, 1],
        [1, 0],
        [1, 1],
      ]) {
        const eye = new Vector3(cx ? max[0] - inset : min[0] + inset, EYE_HEIGHT, cz ? max[2] - inset : min[2] + inset);
        const towards = goal ?? new Vector3(cx ? min[0] : max[0], 1.2, cz ? min[2] : max[2]);
        const s = eye.distanceTo(towards) - (this.isSolid(eye) ? 100 : 0) - inset;
        if (s > score) [best, score] = [[eye, towards.clone()], s];
      }
    return best!;
  }

  private isSolid(p: Vector3): boolean {
    const { solid, size, origin, cellSize } = this.frame;
    const [i, j, k] = p.toArray().map((v, a) => Math.floor((v - origin[a]) / cellSize));
    return solid.kind === 'cpu' && solid.data[i + size[0] * (j + size[1] * k)] > 0.5;
  }

  /** Start points in every open opening, plus a loose grid through the rooms. */
  private seeds(): Vec3[] {
    const out: Vec3[] = [];
    for (const o of this.home.openings) {
      if (!this.open.has(o.id)) continue;
      const { min, max } = o.clear;
      const along = max[0] - min[0] > max[2] - min[2] ? 0 : 2;
      for (let a = 0; a < 5; a++)
        for (let b = 0; b < 6; b++) {
          const p: Vec3 = [(min[0] + max[0]) / 2, min[1] + ((b + 0.5) / 6) * (max[1] - min[1]), (min[2] + max[2]) / 2];
          p[along] = min[along] + ((a + 0.5) / 5) * (max[along] - min[along]);
          out.push(p);
        }
    }
    for (const r of this.home.rooms) {
      if (r.outdoor) continue;
      for (const { min, max } of r.boxes)
        for (let x = min[0] + 0.45; x < max[0]; x += 0.9)
          for (let z = min[2] + 0.45; z < max[2]; z += 0.9) for (const y of [0.5, 1.5]) out.push([x, y, z]);
    }
    return out;
  }

  private buildLayers(): void {
    const { source, reference } = this;
    const color = this.styles[this.mode];
    const lines = new Streamlines({
      source,
      reference,
      color,
      seeds: this.seeds(),
      points: 110,
      stepCells: 0.6,
      widthPx: 1.8,
      opacity: 0.75,
      pulse: 0.7,
    });
    const trails = new Trails({ source, reference, color, count: 2600, points: 14, widthPx: 1.7, opacity: 0.85 });
    const plan = new Slice({ source, reference, color, axis: 'y', at: PLAN_HEIGHT, opacity: 0.72 });
    plan.mesh.visible = this.room === null;
    plan.mesh.renderOrder = 1;
    lines.mesh.renderOrder = 2;
    trails.mesh.renderOrder = 3;
    this.layers = { lines, trails, plan };
    this.scene.add(plan.mesh, lines.mesh, trails.mesh);
  }

  private disposeLayers(): void {
    for (const l of Object.values(this.layers)) {
      this.scene.remove(l.mesh);
      l.dispose();
    }
  }

  private rebuildLayers(): void {
    this.disposeLayers();
    this.buildLayers();
  }

  private addLights(elevationDeg: number, azimuthDeg: number): void {
    const { min, max } = this.home.bounds;
    const e = (elevationDeg * Math.PI) / 180;
    const a = (azimuthDeg * Math.PI) / 180;
    const sun = new DirectionalLight(0xfff1dc, elevationDeg > 2 ? 2.2 : 0);
    const reach = Math.hypot(max[0] - min[0], max[2] - min[2], max[1]);
    sun.target.position.set((min[0] + max[0]) / 2, 0, (min[2] + max[2]) / 2);
    sun.position
      .set(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a))
      .multiplyScalar(reach * 1.5)
      .add(sun.target.position);
    sun.castShadow = true;
    const half = reach * 0.6;
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 0.5, far: reach * 3 });
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun, sun.target, new HemisphereLight(0xffffff, 0x8d8478, 2.1));
  }
}
