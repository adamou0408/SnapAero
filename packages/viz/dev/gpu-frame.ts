import type { FieldFrame, FieldHandle } from '@snapaero/schema';
import { packHalf } from '../src/field-source.ts';

/** Re-create a CPU frame as raw GPU textures, the way a WebGPU solver will hand them over. */
export function toGpuFrame(device: GPUDevice, frame: FieldFrame): FieldFrame {
  const [nx, ny, nz] = frame.size;
  const upload = (h: FieldHandle): FieldHandle => {
    if (h.kind === 'gpu') return h;
    const channels = h.components === 3 ? 4 : h.components;
    const format = ({ 1: 'r16float', 2: 'rg16float', 4: 'rgba16float' } as const)[channels as 1 | 2 | 4];
    const texture = device.createTexture({
      size: [nx, ny, nz],
      dimension: frame.dims === 3 ? '3d' : '2d',
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture(
      { texture },
      packHalf(h.data, h.components) as Uint16Array<ArrayBuffer>,
      { bytesPerRow: nx * channels * 2, rowsPerImage: ny },
      [nx, ny, nz],
    );
    return { kind: 'gpu', texture, format };
  };
  return {
    ...frame,
    velocity: upload(frame.velocity),
    pressure: upload(frame.pressure),
    solid: upload(frame.solid),
    temperature: frame.temperature && upload(frame.temperature),
  };
}
