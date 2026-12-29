import {
  airDensity,
  type FieldFrame,
  kelvin,
  type RawMetrics,
  type Scene,
  type SolverBackend,
  type SolverInfo,
} from '@snapaero/schema';
import { ROUGHNESS, windAt } from '../cpu/flow3d';
import { setupUrban, surfaceField } from '../urban-setup';
import { URBAN_WGSL } from './urban.wgsl';

const CELLS = { preview: 130_000, standard: 300_000, high: 800_000 };
const U_LATTICE = 0.07; // 樓頂風速的格子值；局部加速兩倍後仍遠低於格子音速
const FREE_CONVECTION = 0.5; // m/s，無風時仍有的熱交換

/** 3D 建築風場與氣溫（WebGPU）。流場留在 GPU，probe() 時才讀回給 fields()。 */
export class GpuUrbanBackend implements SolverBackend {
  private scene!: Scene;
  private frame!: FieldFrame;
  private info!: SolverInfo;
  private groups!: [GPUBindGroup, GPUBindGroup];
  private pipes!: { flow: GPUComputePipeline; heat: GPUComputePipeline };
  private groupsPer!: [number, number, number];
  private macro!: GPUBuffer;
  private temps!: [GPUBuffer, GPUBuffer];
  private staging!: GPUBuffer;
  private buffers: GPUBuffer[] = [];
  private toSpeed = 1;
  private span = 1;
  private steps = 0;
  private stable = true;
  private reading: Promise<RawMetrics> | null = null;

  constructor(
    private readonly device: GPUDevice,
    private readonly options: { cells?: number } = {},
  ) {}

  async init(scene: Scene): Promise<SolverInfo> {
    const { device } = this;
    // 每格 19 個數值，受限於單一緩衝區的上限
    const limit = Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize) / (19 * 4);
    const u = setupUrban(scene, Math.min(this.options.cells ?? CELLS[scene.quality], limit * 0.95));
    const { size, dx, dir } = u;
    const [nx, ny, nz] = size;
    const n = nx * ny * nz;
    const { speed, profile } = scene.wind;
    const airTemp = scene.air.temperatureC;
    const top = Math.max(windAt(speed, u.height, profile), speed * 0.5);
    const dt = (U_LATTICE * dx) / top;
    this.toSpeed = dx / dt;
    this.scene = scene;
    this.span = u.span;

    const kind = new Uint32Array(n);
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const c = i + nx * (j + ny * k);
          if (u.solid[c]) kind[c] = 1;
          else if (j === ny - 1) kind[c] = 2;
          else if (i === nx - 1 && dir[0] > 1e-3) kind[c] = 3;
          else if (i === 0 && dir[0] < -1e-3) kind[c] = 4;
          else if (k === nz - 1 && dir[1] > 1e-3) kind[c] = 5;
          else if (k === 0 && dir[1] < -1e-3) kind[c] = 6;
          else if (i === 0 || k === 0 || i === nx - 1 || k === nz - 1) kind[c] = 2;
        }
    const warm = new Float32Array(2 * n);
    u.surfaces.cell.forEach((c, i) => {
      warm[2 * c + 1] = (warm[2 * c + 1] * warm[2 * c] + u.surfaces.temp[i]) / (warm[2 * c] + 1);
      warm[2 * c]++;
    });

    const S = GPUBufferUsage.STORAGE;
    const params = this.buffer(64, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const raw = new ArrayBuffer(64);
    new Uint32Array(raw).set([nx, ny, nz, n]);
    new Float32Array(raw).set(
      [
        dir[0],
        dir[1],
        speed / this.toSpeed,
        profile === 'uniform' ? -1 : ROUGHNESS,
        dx,
        3 * 0.002 + 0.5, // 分子黏滯遠小於格子能解析的尺度，由亂流模型主導
        18 * Math.SQRT2 * 0.16 ** 2,
        ((9.81 / kelvin(airTemp)) * dt * dt) / dx,
        airTemp,
        0.008,
        (0.04 * (speed + 0.5) * dt) / (dx * dx),
        FREE_CONVECTION / this.toSpeed,
      ],
      4,
    );
    device.queue.writeBuffer(params, 0, raw);
    const kinds = this.buffer(4 * n, S | GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(kinds, 0, kind);
    const warms = this.buffer(8 * n, S | GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(warms, 0, warm);
    const f = [this.buffer(76 * n, S), this.buffer(76 * n, S)];
    this.macro = this.buffer(16 * n, S | GPUBufferUsage.COPY_SRC);
    this.temps = [this.buffer(4 * n, S | GPUBufferUsage.COPY_SRC), this.buffer(4 * n, S | GPUBufferUsage.COPY_SRC)];
    this.staging = this.buffer(20 * n, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);

    const module = device.createShaderModule({ code: URBAN_WGSL });
    const types: GPUBufferBindingType[] = [
      'uniform',
      'read-only-storage',
      'read-only-storage',
      'storage',
      'storage',
      'read-only-storage',
      'storage',
      'read-only-storage',
    ];
    const layout = device.createBindGroupLayout({
      entries: types.map((type, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } })),
    });
    const pipe = (entryPoint: string) =>
      device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        compute: { module, entryPoint },
      });
    const [init, flow, heat] = await Promise.all([pipe('init'), pipe('flow'), pipe('heat')]);
    this.pipes = { flow, heat };
    const group = (a: 0 | 1, b: 0 | 1) =>
      device.createBindGroup({
        layout,
        entries: [params, kinds, f[a], f[b], this.macro, this.temps[a], this.temps[b], warms].map(
          (buffer, binding) => ({
            binding,
            resource: { buffer },
          }),
        ),
      });
    this.groups = [group(0, 1), group(1, 0)];
    this.groupsPer = [Math.ceil(nx / 4), Math.ceil(ny / 4), Math.ceil(nz / 4)];
    const e = device.createCommandEncoder();
    const pass = e.beginComputePass();
    pass.setPipeline(init);
    pass.setBindGroup(0, this.groups[1]); // 初始值寫進第 0 組，第一步由它讀取
    pass.dispatchWorkgroups(...this.groupsPer);
    pass.end();
    device.queue.submit([e.finish()]);

    this.frame = {
      dims: 3,
      size,
      cellSize: dx,
      origin: u.origin,
      time: 0,
      velocity: { kind: 'cpu', data: new Float32Array(3 * n), components: 3 },
      pressure: { kind: 'cpu', data: new Float32Array(n), components: 1 },
      temperature: { kind: 'cpu', data: new Float32Array(n).fill(airTemp), components: 1 },
      solid: { kind: 'cpu', data: Float32Array.from(u.solid), components: 1 },
      surface: surfaceField(u),
    };
    this.info = { backend: 'webgpu', size, cellSize: dx, secondsPerStep: dt };
    return this.info;
  }

  step(substeps: number) {
    const e = this.device.createCommandEncoder();
    const pass = e.beginComputePass();
    for (let i = 0; i < substeps; i++) {
      pass.setBindGroup(0, this.groups[this.steps & 1]);
      pass.setPipeline(this.pipes.flow);
      pass.dispatchWorkgroups(...this.groupsPer);
      pass.setPipeline(this.pipes.heat);
      pass.dispatchWorkgroups(...this.groupsPer);
      this.steps++;
    }
    pass.end();
    this.device.queue.submit([e.finish()]);
  }

  /** 最近一次 probe() 讀回的流場。 */
  fields(): FieldFrame {
    return this.frame;
  }

  probe(): Promise<RawMetrics> {
    this.reading ??= this.read().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async read(): Promise<RawMetrics> {
    const { device, macro, staging, frame, toSpeed } = this;
    const [nx, ny, nz] = frame.size;
    const n = nx * ny * nz;
    const time = this.steps * this.info.secondsPerStep;
    const e = device.createCommandEncoder();
    e.copyBufferToBuffer(macro, 0, staging, 0, 16 * n);
    e.copyBufferToBuffer(this.temps[this.steps & 1], 0, staging, 16 * n, 4 * n);
    device.queue.submit([e.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const m = new Float32Array(staging.getMappedRange());
    const { velocity: v, pressure: p, temperature: t, solid: s } = frame;
    if (v.kind === 'cpu' && p.kind === 'cpu' && t?.kind === 'cpu' && s.kind === 'cpu') {
      const q = (airDensity(this.scene.air.temperatureC) * toSpeed * toSpeed) / 3;
      let sum = 0;
      for (let c = 0; c < n; c++) {
        if (s.data[c]) continue;
        v.data[3 * c] = m[4 * c] * toSpeed;
        v.data[3 * c + 1] = m[4 * c + 1] * toSpeed;
        v.data[3 * c + 2] = m[4 * c + 2] * toSpeed;
        p.data[c] = (m[4 * c + 3] - 1) * q;
        t.data[c] = m[4 * n + c];
        sum += m[4 * c + 3];
      }
      this.stable = Number.isFinite(sum);
    }
    staging.unmap();
    frame.time = time;
    return { warmup: Math.min(1, (time * this.scene.wind.speed) / (this.span * 1.5)), stable: this.stable };
  }

  dispose() {
    for (const b of this.buffers) b.destroy();
    this.buffers = [];
  }

  private buffer(size: number, usage: GPUBufferUsageFlags) {
    const b = this.device.createBuffer({ size, usage });
    this.buffers.push(b);
    return b;
  }
}
