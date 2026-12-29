import { ACESFilmicToneMapping, NoToneMapping, PCFShadowMap, WebGPURenderer } from 'three/webgpu';

export class WebGPUUnavailableError extends Error {
  override name = 'WebGPUUnavailableError';
}

/**
 * Create the renderer. Pass the solver's `device` so GPU field textures can be sampled without a
 * copy: textures cannot cross devices.
 */
export async function createRenderer(options: {
  canvas: HTMLCanvasElement;
  device?: GPUDevice;
  pixelRatio?: number;
  /** Film-like tone mapping. Leave off where legend colours must match exactly. */
  filmic?: boolean;
}): Promise<WebGPURenderer> {
  if (!navigator.gpu) throw new WebGPUUnavailableError('This browser does not support WebGPU');
  const renderer = new WebGPURenderer({ canvas: options.canvas, device: options.device, antialias: true });
  await renderer.init();
  // Three falls back to WebGL2 silently, which has no compute, so trails would never move.
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
    renderer.dispose();
    throw new WebGPUUnavailableError('No usable WebGPU adapter');
  }
  renderer.setPixelRatio(options.pixelRatio ?? Math.min(2, globalThis.devicePixelRatio ?? 1));
  renderer.toneMapping = options.filmic ? ACESFilmicToneMapping : NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  return renderer;
}
