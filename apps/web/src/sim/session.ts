import type { FieldFrame, RawMetrics, Scene } from '@snapaero/schema';
import type { FieldBuffers, FromWorker, ToWorker } from './protocol';

/** 在 worker 裡跑一個解算器。每次畫面更新呼叫 pump()，有新流場時由 frame 取得。 */
export class SimSession {
  frame: FieldFrame | null = null;
  metrics: RawMetrics | null = null;
  /** 每收到一筆新流場就加一。 */
  version = 0;
  onError?: (message: string) => void;
  onReady?: () => void;
  private readonly worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private id = 0;
  private busy = true;
  private spare: FieldBuffers | undefined;

  constructor() {
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    this.worker.onerror = (e) => this.onError?.(e.message || '模擬無法啟動');
  }

  start(scene: Scene, aspect?: number) {
    this.busy = true;
    this.frame = null;
    this.metrics = null;
    this.spare = undefined;
    this.id++;
    this.post({ type: 'init', id: this.id, scene, aspect });
  }

  pump(budgetMs: number) {
    if (this.busy) return;
    this.busy = true;
    const recycle = this.spare;
    this.spare = undefined;
    const list = recycle
      ? [recycle.velocity, recycle.pressure, ...(recycle.temperature ? [recycle.temperature] : [])]
      : [];
    this.post(
      { type: 'step', id: this.id, budgetMs, recycle },
      list.map((a) => a.buffer),
    );
  }

  dispose() {
    this.id++;
    this.worker.terminate();
  }

  private post(m: ToWorker, transfer: Transferable[] = []) {
    this.worker.postMessage(m, transfer);
  }

  private receive(m: FromWorker) {
    if (m.id !== this.id) return;
    if (m.type === 'error') return this.onError?.(m.message);
    this.busy = false;
    if (m.type === 'ready') {
      const n = m.info.size[0] * m.info.size[1] * m.info.size[2];
      this.frame = {
        dims: m.dims,
        size: m.info.size,
        cellSize: m.info.cellSize,
        origin: m.origin,
        time: 0,
        velocity: { kind: 'cpu', data: new Float32Array(n * m.dims), components: m.dims },
        pressure: { kind: 'cpu', data: new Float32Array(n), components: 1 },
        solid: { kind: 'cpu', data: m.solid, components: 1 },
        surface: m.surface,
      };
      this.onReady?.();
      return;
    }
    const f = this.frame;
    if (f?.velocity.kind !== 'cpu' || f.pressure.kind !== 'cpu') return;
    this.spare = {
      velocity: f.velocity.data,
      pressure: f.pressure.data,
      temperature: f.temperature?.kind === 'cpu' ? f.temperature.data : undefined,
    };
    this.frame = {
      ...f,
      time: m.time,
      velocity: { ...f.velocity, data: m.velocity },
      pressure: { ...f.pressure, data: m.pressure },
      temperature: m.temperature && { kind: 'cpu', data: m.temperature, components: 1 },
    };
    this.metrics = m.metrics;
    this.version++;
  }
}
