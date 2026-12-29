import {
  airDensity,
  type FieldFrame,
  type RawMetrics,
  type Scene,
  type SolverBackend,
  type SolverInfo,
} from '@snapaero/schema';
import { setupIndoor } from '../indoor-setup';
import { Flow3D } from './flow3d';
import { cpuFrame, readFlow } from './frame';

/** 室內氣流混合熱量的代表風速 (m/s)。 */
const ROOM_AIR = 0.3;
/** 沒有對外開口時，模擬這麼久就視為穩定（秒）。 */
const STILL_SECONDS = 300;

/** 室內通風與氣溫（CPU）：風壓與溫差推動空氣從開著的門窗進出。 */
export class CpuIndoorBackend implements SolverBackend {
  private sim!: Flow3D;
  private frame!: FieldFrame;
  private raw!: Float32Array;
  private flows!: Float32Array;
  private volume = 1;
  private rho = 1.2;
  private exchanged = 0;
  /** 最近的平均進風量 (m³/s)。 */
  private inflow = 0;

  async init(scene: Scene): Promise<SolverInfo> {
    const u = setupIndoor(scene);
    const { size, dx, solid, vents, surfaces } = u;
    this.sim = new Flow3D({
      size,
      dx,
      solid,
      airTemp: scene.air.temperatureC,
      startTemp: scene.indoor?.startTempC,
      wind: { speed: ROOM_AIR, dir: [0, 0], profile: 'uniform' },
      surfaces,
      vents,
    });
    this.volume = u.volume;
    this.rho = airDensity(scene.air.temperatureC);
    this.exchanged = 0;
    this.inflow = 0;
    this.flows = new Float32Array(vents.cell.length);
    this.frame = cpuFrame(size, dx, u.origin, solid, u.surfaceField);
    this.raw = new Float32Array(solid.length * 4);
    return { backend: 'cpu', size, cellSize: dx, secondsPerStep: dx / 1 };
  }

  step(substeps: number) {
    for (let i = 0; i < substeps; i++) {
      this.sim.step();
      const q = this.sim.ventFlow(this.flows).reduce((a, b) => a + Math.max(0, b), 0);
      this.exchanged += q * this.sim.dt;
      // 約 20 秒的移動平均，避免數字一直跳
      this.inflow += (q - this.inflow) * Math.min(1, this.sim.dt / 20 + 1 / (1 + this.sim.t));
    }
  }

  fields(): FieldFrame {
    return readFlow(this.sim, this.raw, this.frame, this.rho);
  }

  async probe(): Promise<RawMetrics> {
    return {
      warmup: Math.min(1, Math.max(this.exchanged / this.volume / 1.5, this.sim.t / STILL_SECONDS)),
      stable: Number.isFinite(this.sim.divergence()),
      airChangesPerHour: (this.inflow * 3600) / this.volume,
    };
  }

  dispose() {}
}
