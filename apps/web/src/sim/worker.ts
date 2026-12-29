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
  device.lost.then(() => {
    gpu = null;
  });
  return device;
}

let backend: SolverBackend | null = null;
let current = 0;
let stepMs = 4;
let gpuRun = false;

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

self.onmessage = async ({ data: m }: MessageEvent<ToWorker>) => {
  try {
    if (m.type === 'init') {
      current = m.id;
      backend?.dispose();
      gpu ??= requestGpu().catch(() => undefined);
      const device = m.scene.kind === '2d-section' ? undefined : await gpu;
      if (current !== m.id) return;
      const b = createBackend(m.scene, { aspect: m.aspect, device });
      const info = await b.init(m.scene);
      if (current !== m.id) return b.dispose();
      backend = b;
      gpuRun = info.backend === 'webgpu';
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
      return;
    }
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
    send({ type: 'error', id: m.id, message: e instanceof Error ? e.message : String(e) });
  }
};
