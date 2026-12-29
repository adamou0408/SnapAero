import type { Scene, SolverBackend } from '@snapaero/schema';
import { CpuSectionBackend } from './cpu/section-backend';
import { CpuUrbanBackend } from './cpu/urban-backend';

export { windAt } from './cpu/flow3d';
export { sunlight } from './thermal';

/** 解算器的唯一入口：呼叫端不需要知道用的是哪一種實作。目前都在 CPU 上執行，WebGPU 版完成後由這裡切換。 */
export function createBackend(scene: Scene, options: { device?: GPUDevice; aspect?: number } = {}): SolverBackend {
  return scene.kind === '2d-section' ? new CpuSectionBackend(options) : new CpuUrbanBackend();
}
