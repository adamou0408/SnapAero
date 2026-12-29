import type { FieldHandle, SolverBackend } from '@snapaero/schema';
import { createBackend } from '@snapaero/sim-core';
import type { FromWorker, ToWorker } from './protocol';

let backend: SolverBackend | null = null;
let current = 0;
let stepMs = 4;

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
      const b = createBackend(m.scene, { aspect: m.aspect });
      const info = await b.init(m.scene);
      if (current !== m.id) return b.dispose();
      backend = b;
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
    const n = Math.max(1, Math.min(12, Math.floor(m.budgetMs / stepMs)));
    backend.step(n);
    stepMs += ((performance.now() - start) / n - stepMs) * 0.2;
    const f = backend.fields();
    const velocity = copy(f.velocity, m.recycle?.velocity);
    const pressure = copy(f.pressure, m.recycle?.pressure);
    const temperature = f.temperature && copy(f.temperature, m.recycle?.temperature);
    const metrics = await backend.probe();
    send({ type: 'frame', id: m.id, time: f.time, velocity, pressure, temperature, metrics }, [
      velocity.buffer,
      pressure.buffer,
      ...(temperature ? [temperature.buffer] : []),
    ]);
  } catch (e) {
    send({ type: 'error', id: m.id, message: e instanceof Error ? e.message : String(e) });
  }
};
