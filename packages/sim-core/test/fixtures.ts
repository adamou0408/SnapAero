import type { FieldHandle, Scene, SolverBackend, VoxelGrid } from '@snapaero/schema';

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

/** 執行到風吹過整個範圍 passes 次為止，再量測；CPU 與 GPU 用同一套。 */
export async function measure(b: SolverBackend, scene: Scene, passes: number, batch: number) {
  const { size, cellSize, secondsPerStep } = await b.init(scene);
  const [nx, ny, nz] = size;
  const total = Math.ceil((passes * Math.max(nx, nz) * cellSize) / scene.wind.speed / secondsPerStep);
  let { stable } = await b.probe();
  for (let done = 0; done < total && stable; done += batch) {
    b.step(batch);
    ({ stable } = await b.probe());
  }
  const f = b.fields();
  const data = (h: FieldHandle) => {
    if (h.kind !== 'cpu') throw new Error('cpu only');
    return h.data;
  };
  const at = (h: FieldHandle, x: number, y: number, z: number, c = 0) => {
    const [i, j, k] = [x, y, z].map((v, a) => Math.floor((v - f.origin[a]) / f.cellSize));
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) throw new Error('超出範圍');
    return data(h)[(h.kind === 'cpu' ? h.components : 1) * (i + nx * (j + ny * k)) + c];
  };
  return { f, data, at, stable, steps: total };
}
