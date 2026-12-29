import type { FieldFrame, Scene } from '@snapaero/schema';
import { GpuUrbanBackend } from '../src/gpu/urban-backend';
import { urbanScene } from '../test/fixtures';

const data = (h: FieldFrame['velocity']) => (h.kind === 'cpu' ? h.data : new Float32Array());

async function run(over: Partial<Scene>, steps: number) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error('沒有 WebGPU');
  const device = await adapter.requestDevice();
  const errors: string[] = [];
  device.addEventListener('uncapturederror', (e) => errors.push((e as GPUUncapturedErrorEvent).error.message));
  const b = new GpuUrbanBackend(device, { cells: 36_000 });
  const info = await b.init(urbanScene(over));
  const t0 = performance.now();
  let metrics = await b.probe();
  for (let done = 0; done < steps; done += 20) {
    b.step(20);
    metrics = await b.probe();
  }
  const f = b.fields();
  const at = (h: FieldFrame['velocity'], x: number, y: number, z: number, c = 0) => {
    const [i, j, k] = [x, y, z].map((v, a) => Math.floor((v - f.origin[a]) / f.cellSize));
    return data(h)[(h.kind === 'cpu' ? h.components : 1) * (i + f.size[0] * (j + f.size[1] * k)) + c];
  };
  const T = data(f.temperature!);
  const v = data(f.velocity);
  let flux = 0;
  let max = -99;
  let min = 99;
  for (let i = 0; i < T.length; i++) {
    flux += v[3 * i + 1] * (T[i] - 30);
    max = Math.max(max, T[i]);
    min = Math.min(min, T[i]);
  }
  const sorted = T.slice().sort();
  return {
    errors,
    info,
    metrics,
    ms: performance.now() - t0,
    upstream: at(f.velocity, -20, 8, 0),
    lee: at(f.velocity, 12, 8, 0),
    side: at(f.velocity, 0, 8, 16),
    roof: at(f.velocity, 0, 32, 0),
    front: at(f.pressure, -8, 10, 0),
    back: at(f.pressure, 8, 10, 0),
    flux,
    max,
    min,
    p999: sorted[Math.floor(sorted.length * 0.999)],
    hot: Math.max(...f.surface!.temperatureC),
    speedMax: v.reduce((a, b) => Math.max(a, Math.abs(b)), 0),
  };
}
Object.assign(globalThis, { run });
