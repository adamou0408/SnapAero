import {
  airDensity,
  type FieldFrame,
  type RawMetrics,
  type Scene,
  type SolverBackend,
  type SolverInfo,
} from '@snapaero/schema';
import { setupUrban, surfaceField } from '../urban-setup';
import { Flow3D } from './flow3d';
import { cpuFrame, readFlow } from './frame';

const CELLS = { preview: 60_000, standard: 130_000, high: 320_000 };

/** 3D 建築風場與氣溫（CPU）。計算格與輸入體素不必相同：會依品質重新取樣，並在四周留出空間。 */
export class CpuUrbanBackend implements SolverBackend {
  private sim!: Flow3D;
  private scene!: Scene;
  private frame!: FieldFrame;
  private raw!: Float32Array;
  private span = 1;

  async init(scene: Scene): Promise<SolverInfo> {
    const u = setupUrban(scene, CELLS[scene.quality]);
    const { size, dx, solid } = u;
    const airTemp = scene.air.temperatureC;
    this.scene = scene;
    this.sim = new Flow3D({
      size,
      dx,
      solid,
      airTemp,
      wind: { speed: scene.wind.speed, dir: u.dir, profile: scene.wind.profile },
      surfaces: u.surfaces,
    });
    this.span = u.span;
    const n = size[0] * size[1] * size[2];
    this.raw = new Float32Array(n * 4);
    this.frame = cpuFrame(size, dx, u.origin, solid, surfaceField(u));
    return { backend: 'cpu', size, cellSize: dx, secondsPerStep: (1.5 * dx) / (scene.wind.speed * 1.5) };
  }

  step(substeps: number) {
    for (let i = 0; i < substeps; i++) this.sim.step();
  }

  fields(): FieldFrame {
    return readFlow(this.sim, this.raw, this.frame, airDensity(this.scene.air.temperatureC));
  }

  async probe(): Promise<RawMetrics> {
    return {
      warmup: Math.min(1, (this.sim.t * this.scene.wind.speed) / (this.span * 1.5)),
      stable: Number.isFinite(this.sim.divergence()),
    };
  }

  dispose() {}
}
