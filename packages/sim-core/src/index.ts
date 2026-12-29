import type { Scene, SolverBackend } from '@snapaero/schema';
import { CpuIndoorBackend } from './cpu/indoor-backend';
import { CpuSectionBackend } from './cpu/section-backend';
import { CpuUrbanBackend } from './cpu/urban-backend';
import { GpuUrbanBackend } from './gpu/urban-backend';

export { windAt } from './cpu/flow3d';
export { sunlight } from './thermal';

/**
 * 解算器的唯一入口：呼叫端不需要知道用的是哪一種實作。
 * 建築有 device 時用 WebGPU，沒有時退回較粗的 CPU 版；側面風洞目前都在 CPU 上執行，手機也跑得動。
 */
export function createBackend(scene: Scene, options: { device?: GPUDevice; aspect?: number } = {}): SolverBackend {
  if (scene.kind === '2d-section') return new CpuSectionBackend(options);
  if (scene.kind === '3d-indoor') return new CpuIndoorBackend();
  return options.device ? new GpuUrbanBackend(options.device) : new CpuUrbanBackend();
}
