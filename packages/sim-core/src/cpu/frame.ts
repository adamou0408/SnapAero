import type { FieldFrame, SurfaceField } from '@snapaero/schema';
import type { Flow3D } from './flow3d';

/** 建立 3D CPU 解算器共用的空白流場。 */
export function cpuFrame(
  size: [number, number, number],
  cellSize: number,
  origin: [number, number, number],
  solid: Uint8Array,
  surface: SurfaceField,
): FieldFrame {
  const n = solid.length;
  return {
    dims: 3,
    size,
    cellSize,
    origin,
    time: 0,
    velocity: { kind: 'cpu', data: new Float32Array(n * 3), components: 3 },
    pressure: { kind: 'cpu', data: new Float32Array(n), components: 1 },
    temperature: { kind: 'cpu', data: new Float32Array(n), components: 1 },
    solid: { kind: 'cpu', data: Float32Array.from(solid), components: 1 },
    surface,
  };
}

/** 把解算器目前的狀態寫進 frame；raw 是長度 4n 的暫存區。 */
export function readFlow(sim: Flow3D, raw: Float32Array, frame: FieldFrame, rho: number) {
  sim.snapshot(raw);
  const { velocity, temperature, pressure } = frame;
  if (velocity.kind === 'cpu' && temperature?.kind === 'cpu' && pressure.kind === 'cpu') {
    for (let i = 0, a = 0, b = 0; i < raw.length; i += 4) {
      velocity.data[a++] = raw[i];
      velocity.data[a++] = raw[i + 1];
      velocity.data[a++] = raw[i + 2];
      temperature.data[b++] = raw[i + 3];
    }
    sim.pressure(pressure.data, rho);
  }
  frame.time = sim.t;
  return frame;
}
