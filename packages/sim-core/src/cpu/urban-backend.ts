import {
  airDensity,
  type FieldFrame,
  type RawMetrics,
  type Scene,
  type SolverBackend,
  type SolverInfo,
  VoxelGrid,
} from '@snapaero/schema';
import { heatSurfaces } from '../thermal';
import { Flow3D } from './flow3d';

const CELLS = { preview: 60_000, standard: 130_000, high: 320_000 };

/** 3D 建築風場與氣溫（CPU）。計算格與輸入體素不必相同：會依品質重新取樣，並在四周留出空間。 */
export class CpuUrbanBackend implements SolverBackend {
  private sim!: Flow3D;
  private scene!: Scene;
  private frame!: FieldFrame;
  private raw!: Float32Array;
  private span = 1;

  async init(scene: Scene): Promise<SolverInfo> {
    const g = VoxelGrid.parse(scene.geometry);
    this.scene = scene;
    for (const m of Object.values(g.materials))
      if ((m.porosity ?? 0) > 0) throw new Error(`尚未支援透風材質：${m.name}`);
    const a = (scene.wind.directionDeg * Math.PI) / 180;
    const snap = (v: number) => (Math.abs(v) < 1e-6 ? 0 : v);
    const dir: [number, number] = [snap(Math.cos(a)), snap(Math.sin(a))];
    const { size, dx, origin, material, ground } = resample(g, dir, CELLS[scene.quality]);
    const [nx, ny, nz] = size;
    const airTemp = scene.air.temperatureC;
    const s = heatSurfaces({
      size,
      material,
      ground,
      materials: g.materials,
      airTemp,
      speed: scene.wind.speed,
      thermal: scene.thermal,
    });
    const solid = Uint8Array.from(material, (v) => (v ? 1 : 0));
    this.sim = new Flow3D({
      size,
      dx,
      solid,
      airTemp,
      wind: { speed: scene.wind.speed, dir, profile: scene.wind.profile },
      surfaces: s,
    });
    this.span = Math.abs(dir[0]) * nx * dx + Math.abs(dir[1]) * nz * dx;
    const n = nx * ny * nz;
    this.raw = new Float32Array(n * 4);
    const position = s.position.map((v, i) => v * dx + origin[i % 3]);
    this.frame = {
      dims: 3,
      size,
      cellSize: dx,
      origin,
      time: 0,
      velocity: { kind: 'cpu', data: new Float32Array(n * 3), components: 3 },
      pressure: { kind: 'cpu', data: new Float32Array(n), components: 1 },
      temperature: { kind: 'cpu', data: new Float32Array(n).fill(airTemp), components: 1 },
      solid: { kind: 'cpu', data: Float32Array.from(solid), components: 1 },
      surface: { count: s.cell.length, position, normal: s.normal, temperatureC: s.temp },
    };
    return { backend: 'cpu', size, cellSize: dx, secondsPerStep: (1.5 * dx) / (scene.wind.speed * 1.5) };
  }

  step(substeps: number) {
    for (let i = 0; i < substeps; i++) this.sim.step();
  }

  fields(): FieldFrame {
    const { raw, frame, sim } = this;
    sim.snapshot(raw);
    const { velocity, temperature, pressure } = frame;
    if (velocity.kind === 'cpu' && temperature?.kind === 'cpu' && pressure.kind === 'cpu') {
      for (let i = 0, a = 0, b = 0; i < raw.length; i += 4) {
        velocity.data[a++] = raw[i];
        velocity.data[a++] = raw[i + 1];
        velocity.data[a++] = raw[i + 2];
        temperature.data[b++] = raw[i + 3];
      }
      sim.pressure(pressure.data, airDensity(this.scene.air.temperatureC));
    }
    frame.time = sim.t;
    return frame;
  }

  async probe(): Promise<RawMetrics> {
    return {
      warmup: Math.min(1, (this.sim.t * this.scene.wind.speed) / (this.span * 1.5)),
      stable: Number.isFinite(this.sim.divergence()),
    };
  }

  dispose() {}
}

/** 決定計算範圍與格子大小，把體素重新取樣進去。 */
export function resample(g: VoxelGrid, dir: readonly [number, number], budget: number) {
  const [gx, gy, gz] = g.size;
  const v = g.voxelSize;
  const at = (i: number, j: number, k: number) => g.occupancy[i + gx * (j + gy * k)];
  const j0 = Math.max(0, Math.round(-g.origin[1] / v)); // 地表以上的第一層
  let x0 = gx;
  let x1 = -1;
  let z0 = gz;
  let z1 = -1;
  let top = -1;
  for (let k = 0; k < gz; k++)
    for (let j = j0; j < gy; j++)
      for (let i = 0; i < gx; i++)
        if (at(i, j, k)) {
          x0 = Math.min(x0, i);
          x1 = Math.max(x1, i);
          z0 = Math.min(z0, k);
          z1 = Math.max(z1, k);
          top = Math.max(top, j);
        }
  if (x1 < 0) throw new Error('地表以上沒有任何建築');
  const H = g.origin[1] + (top + 1) * v;
  const minX = g.origin[0] + x0 * v;
  const maxX = g.origin[0] + (x1 + 1) * v;
  const minZ = g.origin[2] + z0 * v;
  const maxZ = g.origin[2] + (z1 + 1) * v;
  const scale = Math.max(H, 0.5 * Math.min(maxX - minX, maxZ - minZ));
  // 上風處 1.3 倍、側面 1.2 倍、下風處 2.6 倍樓高
  const pad = (d: number) => scale * (1.2 + (d > 0 ? 1.4 * d : 0.1 * -d));
  const lo = [minX - pad(-dir[0]), 0, minZ - pad(-dir[1])];
  const span = [maxX + pad(dir[0]) - lo[0], H * 2.2, maxZ + pad(dir[1]) - lo[2]];
  const dx = Math.cbrt((span[0] * span[1] * span[2]) / budget);
  const size: [number, number, number] = [
    Math.max(8, Math.round(span[0] / dx)),
    Math.max(8, Math.round(span[1] / dx)),
    Math.max(8, Math.round(span[2] / dx)),
  ];
  const [nx, ny, nz] = size;
  const origin: [number, number, number] = [lo[0], 0, lo[2]];
  const material = new Uint8Array(nx * ny * nz);
  const ground = new Uint8Array(nx * nz);
  const n = Math.max(2, Math.min(4, Math.ceil(dx / v)));
  const need = (n * n * n) / 2;
  for (let k = 0; k < nz; k++)
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        let hit = 0;
        let code = 0;
        for (let c = 0; c < n; c++)
          for (let b = 0; b < n; b++)
            for (let a = 0; a < n; a++) {
              const I = Math.floor((lo[0] + (i + (a + 0.5) / n) * dx - g.origin[0]) / v);
              const J = Math.floor(((j + (b + 0.5) / n) * dx - g.origin[1]) / v);
              const K = Math.floor((lo[2] + (k + (c + 0.5) / n) * dx - g.origin[2]) / v);
              if (I < 0 || J < j0 || K < 0 || I >= gx || J >= gy || K >= gz) continue;
              const o = at(I, J, K);
              if (o) {
                hit++;
                code = o;
              }
            }
        if (hit >= need) material[i + nx * (j + ny * k)] = code;
      }
      if (j0 > 0) {
        // 計算範圍超出輸入時，沿用最近的地面材質
        const I = Math.min(gx - 1, Math.max(0, Math.floor((lo[0] + (i + 0.5) * dx - g.origin[0]) / v)));
        const K = Math.min(gz - 1, Math.max(0, Math.floor((lo[2] + (k + 0.5) * dx - g.origin[2]) / v)));
        ground[i + nx * k] = at(I, j0 - 1, K);
      }
    }
  return { size, dx, origin, material, ground };
}
