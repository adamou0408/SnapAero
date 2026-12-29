import {
  airDensity,
  type FieldFrame,
  type RawMetrics,
  type Scene,
  Silhouette,
  type SolverBackend,
  type SolverInfo,
} from '@snapaero/schema';
import { Tunnel2D, U0 } from './tunnel2d';

const CELLS = { preview: 30_000, standard: 58_000, high: 120_000 };

/**
 * 2D 側面風洞（CPU）。世界座標：x = 0 是遮罩左緣，y = 0 是地面線（懸空時為遮罩下緣），
 * 所以 sourceImage 可以直接用 metersPerPixel 疊上去。
 */
export class CpuSectionBackend implements SolverBackend {
  private sim!: Tunnel2D;
  private scene!: Scene;
  private frame!: FieldFrame;
  private velocity!: Float32Array;
  private pressure!: Float32Array;
  private info!: SolverInfo;

  /** aspect：計算範圍的寬高比，通常配合畫面。 */
  constructor(private readonly options: { aspect?: number } = {}) {}

  async init(scene: Scene): Promise<SolverInfo> {
    const s = Silhouette.parse(scene.geometry);
    this.scene = scene;
    const aspect = this.options.aspect ?? 1.6;
    const ny = Math.round(Math.sqrt(CELLS[scene.quality] / aspect));
    const nx = Math.round(ny * aspect);
    const b = bounds(s);
    if (!b) throw new Error('輪廓是空的');
    const grounded = s.groundY !== null;
    const w = b.x1 - b.x0 + 1;
    const h = (grounded ? s.groundY! : b.y1 + 1) - b.y0;
    // 物體長度最多佔四成、高度最多佔三分之一，讓上方與尾流有空間
    const px = Math.max(w / (nx * 0.4), h / (ny * 0.34)); // 每格幾個像素
    const cell = px * s.metersPerPixel;
    const left = b.x0 - 0.16 * nx * px; // 計算範圍左緣（像素）
    const bottom = grounded ? s.groundY! : b.y1 + 1 + (ny * 0.5 - h / px / 2) * px; // 最下面一列空氣的底邊（像素）
    const solid = new Uint8Array(nx * ny);
    const n = Math.max(2, Math.min(6, Math.ceil(px)));
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        let hit = 0;
        for (let a = 0; a < n; a++)
          for (let c = 0; c < n; c++) {
            const mx = Math.floor(left + (x + (a + 0.5) / n) * px);
            const my = Math.floor(bottom - (ny - 1 - y - (c + 0.5) / n) * px);
            if (mx >= 0 && my >= 0 && mx < s.width && my < s.height && s.mask[mx + my * s.width]) hit++;
          }
        if (hit * 2 >= n * n) solid[x + y * nx] = 1;
      }
    this.sim = new Tunnel2D(nx, ny, { ground: grounded && scene.movingGround !== false });
    this.sim.setSolid(solid);

    const rows = ny - 1; // 最下面一列是路面，不輸出
    this.velocity = new Float32Array(nx * rows * 2);
    this.pressure = new Float32Array(nx * rows);
    const mask = new Float32Array(nx * rows);
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < nx; i++) mask[i + nx * j] = this.sim.solid[i + nx * (rows - 1 - j)];
    const base = s.groundY ?? s.height;
    this.frame = {
      dims: 2,
      size: [nx, rows, 1],
      cellSize: cell,
      origin: [left * s.metersPerPixel, (base - bottom) * s.metersPerPixel, 0],
      time: 0,
      velocity: { kind: 'cpu', data: this.velocity, components: 2 },
      pressure: { kind: 'cpu', data: this.pressure, components: 1 },
      solid: { kind: 'cpu', data: mask, components: 1 },
    };
    this.info = {
      backend: 'cpu',
      size: this.frame.size,
      cellSize: cell,
      secondsPerStep: (U0 * cell) / scene.wind.speed,
    };
    return this.info;
  }

  step(substeps: number) {
    for (let i = 0; i < substeps; i++) this.sim.step();
    this.sim.sample();
  }

  fields(): FieldFrame {
    const { nx, ny, ux, uy, rho, solid } = this.sim;
    const { velocity, pressure } = this;
    const k = this.scene.wind.speed / U0;
    const q = (airDensity(this.scene.air.temperatureC) * k * k) / 3;
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx; i++) {
        const c = i + nx * (ny - 2 - j);
        const o = i + nx * j;
        velocity[2 * o] = solid[c] ? 0 : ux[c] * k;
        velocity[2 * o + 1] = solid[c] ? 0 : -uy[c] * k;
        pressure[o] = solid[c] ? 0 : (rho[c] - 1) * q;
      }
    this.frame.time = this.sim.t * this.info.secondsPerStep;
    return this.frame;
  }

  async probe(): Promise<RawMetrics> {
    const { warm, avg, rho, nx, ny } = this.sim;
    return {
      warmup: warm,
      stable: Number.isFinite(rho[(nx >> 1) + nx * (ny >> 1)]) && Number.isFinite(this.sim.fx),
      ...(avg && { dragCoefficient: avg.cd, liftCoefficient: avg.cl, wakeLossPct: avg.loss * 100 }),
    };
  }

  dispose() {}
}

function bounds(s: Silhouette) {
  let x0 = s.width;
  let x1 = -1;
  let y0 = s.height;
  let y1 = -1;
  for (let y = 0, i = 0; y < s.height; y++)
    for (let x = 0; x < s.width; x++, i++)
      if (s.mask[i]) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  return x1 < 0 ? null : { x0, x1, y0, y1 };
}
