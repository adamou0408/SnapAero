import { airViscosity, cellIndex, type Scene, type VoxelGrid } from '@snapaero/schema';

const VOXEL = 3;
const SIZE: [number, number, number] = [66, 30, 62];

/** An invented street block: x, z, width, depth, height in metres. */
const BLOCKS = [
  [0, 0, 36, 30, 24],
  [0, 48, 36, 24, 36],
  [0, 90, 30, 36, 18],
  [0, 144, 36, 33, 27],
  [54, 0, 30, 30, 45],
  [54, 48, 30, 24, 21],
  [51, 87, 33, 39, 78],
  [54, 144, 30, 33, 33],
  [102, 0, 36, 30, 21],
  [102, 48, 24, 24, 60],
  [102, 90, 36, 36, 24],
  [102, 144, 36, 33, 42],
  [156, 0, 24, 30, 30],
  [153, 48, 30, 24, 18],
  [156, 90, 24, 36, 36],
  [153, 144, 30, 33, 15],
];

export function cityVoxels(): VoxelGrid {
  const [nx, ny, nz] = SIZE;
  const occupancy = new Uint8Array(nx * ny * nz);
  const box = (x: number, y: number, z: number, w: number, h: number, d: number) => {
    for (let k = z / VOXEL; k < (z + d) / VOXEL; k++)
      for (let j = y / VOXEL; j < (y + h) / VOXEL; j++)
        for (let i = x / VOXEL; i < (x + w) / VOXEL; i++) occupancy[cellIndex(i, j, k, nx, ny)] = 1;
  };
  BLOCKS.forEach(([x, z, w, d, h], i) => {
    box(x, 0, z, w, h, d);
    // Setbacks and roof plant, so the blocks are not plain boxes.
    if (h > 40) box(x + 6, h, z + 6, w - 12, 9, d - 12);
    else if (i % 2 === 0) box(x + 6, h, z + 6, 9, 3, 9);
  });
  return {
    occupancy,
    size: SIZE,
    voxelSize: VOXEL,
    origin: [0, 0, 0],
    materials: { 1: { name: 'concrete', albedo: 0.3 } },
  };
}

/** One building in the middle of open ground, for the photo-front view. */
export function towerVoxels(): VoxelGrid {
  const size: [number, number, number] = [20, 26, 14];
  const occupancy = new Uint8Array(size[0] * size[1] * size[2]);
  for (let k = 0; k < size[2]; k++)
    for (let j = 0; j < size[1]; j++)
      for (let i = 0; i < size[0]; i++)
        if (j < 22 || (i >= 5 && i < 15 && k >= 4 && k < 11)) occupancy[cellIndex(i, j, k, size[0], size[1])] = 1;
  return { occupancy, size, voxelSize: 1, origin: [-10, 0, -7], materials: { 1: { name: 'brick', albedo: 0.35 } } };
}
export const towerScene = (): Scene => ({ ...cityScene(), geometry: towerVoxels(), quality: 'standard' });

export const CITY_AIR = 32;
export const CITY_WIND = 3;
export const CITY_SUN = 55;

export const cityScene = (): Scene => ({
  kind: '3d-urban',
  geometry: cityVoxels(),
  wind: { speed: CITY_WIND, directionDeg: 0, profile: 'log-law' },
  air: { temperatureC: CITY_AIR, kinematicViscosity: airViscosity(CITY_AIR) },
  thermal: { enabled: true, sunElevationDeg: CITY_SUN, sunAzimuthDeg: 127, sunFactor: 1 },
  quality: 'high',
});
