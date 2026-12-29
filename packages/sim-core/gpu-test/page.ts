import { GpuUrbanBackend } from '../src/gpu/urban-backend';
import { measure } from '../test/fixtures';
import { urbanCases } from '../test/urban-cases';

/** 執行第 i 個案例；由 run.mjs 從瀏覽器外呼叫。 */
async function run(i: number) {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error('沒有 WebGPU');
  const device = await adapter.requestDevice();
  const errors: string[] = [];
  device.addEventListener('uncapturederror', (e) => errors.push((e as GPUUncapturedErrorEvent).error.message));
  const { name, scene, passes, checks } = urbanCases[i];
  const b = new GpuUrbanBackend(device, { cells: 36_000 });
  const start = performance.now();
  const r = await measure(b, scene, passes, 20);
  b.dispose();
  device.destroy();
  return { name, errors, steps: r.steps, seconds: (performance.now() - start) / 1000, checks: checks(r) };
}
Object.assign(globalThis, { run, count: urbanCases.length });
