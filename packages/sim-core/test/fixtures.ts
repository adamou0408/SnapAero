import type { Scene, VoxelGrid } from '@snapaero/schema';
import { CpuUrbanBackend } from '../src/cpu/urban-backend';

/** 寬 18 m、高 21 m、深 12 m 的方正大樓，正面朝 -x（迎風）。 */
export function tower(): VoxelGrid {
  const size: [number, number, number] = [12, 21, 18];
  return {
    occupancy: new Uint8Array(size[0] * size[1] * size[2]).fill(1),
    size,
    voxelSize: 1,
    origin: [-6, 0, -9],
    materials: { 1: { name: '混凝土', albedo: 0.35 } },
  };
}

export function urbanScene(over: Partial<Scene> = {}): Scene {
  return {
    kind: '3d-urban',
    geometry: tower(),
    wind: { speed: 3, directionDeg: 0, profile: 'log-law' },
    air: { temperatureC: 30, kinematicViscosity: 1.6e-5 },
    quality: 'preview',
    ...over,
  };
}

export async function run(scene: Scene, steps: number) {
  const b = new CpuUrbanBackend();
  await b.init(scene);
  b.step(steps);
  const f = b.fields();
  const [nx, ny, nz] = f.size;
  const data = (h: typeof f.velocity) => {
    if (h.kind !== 'cpu') throw new Error('cpu only');
    return h.data;
  };
  const at = (h: typeof f.velocity, x: number, y: number, z: number, c = 0) => {
    const n = h.kind === 'cpu' ? h.components : 1;
    const i = Math.floor((x - f.origin[0]) / f.cellSize);
    const j = Math.floor((y - f.origin[1]) / f.cellSize);
    const k = Math.floor((z - f.origin[2]) / f.cellSize);
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) throw new Error('超出範圍');
    return data(h)[n * (i + nx * (j + ny * k)) + c];
  };
  return { b, f, at, data };
}
