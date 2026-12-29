import type { FieldHandle, SolverBackend } from '@snapaero/schema';
import { createBackend } from '@snapaero/sim-core';
import type { FromWorker, ToWorker } from './protocol';

/** 整個 worker 共用一個 GPU；沒有 WebGPU 時為 undefined，由 sim-core 改用 CPU。 */
let gpu: Promise<GPUDevice | undefined> | null = null;
async function requestGpu() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return undefined;
  const { maxStorageBufferBindingSize, maxBufferSize } = adapter.limits;
  const device = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize, maxBufferSize } });
  return device;
}

let backend: SolverBackend | null = null;
let current = 0;
let stepMs = 4;
let gpuRun = false;
/** GPU 執行到一半失效（手機切到背景、記憶體不足、驅動重置）就不再使用，改由 CPU 重算。 */
let gpuFailed = false;

const send = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, { transfer });
const cpu = (h: FieldHandle) => {
  if (h.kind !== 'cpu') throw new Error('worker 只處理 CPU 流場');
  return h.data;
};
const copy = (h: FieldHandle, into?: Float32Array) => {
  const data = cpu(h);
  if (into?.length !== data.length) return data.slice();
  into.set(data);
  return into;
};

let started: Extract<ToWorker, { type: 'init' }> | null = null;
async function init(m: Extract<ToWorker, { type: 'init' }>) {
  started = m;
  current = m.id;
  backend?.dispose();
  backend = null;
  gpu ??= requestGpu().catch(() => undefined);
  const device = m.scene.kind === '2d-section' || gpuFailed ? undefined : await gpu;
  if (current !== m.id) return;
  gpuRun = !!device;
  const b = createBackend(m.scene, { aspect: m.aspect, device });
  const info = await b.init(m.scene);
  if (current !== m.id) return b.dispose();
  backend = b;
  stepMs = gpuRun ? 1 : 4;
  const f = b.fields();
  send({
    type: 'ready',
    id: m.id,
    info,
    dims: f.dims,
    origin: f.origin,
    solid: cpu(f.solid).slice(),
    surface: f.surface,
  });
}

self.onmessage = async ({ data: m }: MessageEvent<ToWorker>) => {
  try {
    if (m.type === 'init') return await init(m);
    if (!backend || m.id !== current) return;
    const start = performance.now();
    const n = Math.max(1, Math.min(gpuRun ? 40 : 12, Math.floor(m.budgetMs / stepMs)));
    backend.step(n);
    // GPU 要等讀回才知道實際花了多久
    const metrics = await backend.probe();
    stepMs += ((performance.now() - start) / n - stepMs) * 0.2;
    const f = backend.fields();
    const velocity = copy(f.velocity, m.recycle?.velocity);
    const pressure = copy(f.pressure, m.recycle?.pressure);
    const temperature = f.temperature && copy(f.temperature, m.recycle?.temperature);
    send({ type: 'frame', id: m.id, time: f.time, velocity, pressure, temperature, metrics }, [
      velocity.buffer,
      pressure.buffer,
      ...(temperature ? [temperature.buffer] : []),
    ]);
  } catch (e) {
    let cause = e;
    if (gpuRun && started && m.id === current) {
      gpuFailed = true;
      try {
        return await init(started);
      } catch (again) {
        cause = again;
      }
    }
    send({ type: 'error', id: m.id, message: cause instanceof Error ? cause.message : String(cause) });
  }
};
