import { expect, test } from 'vitest';
import { airDensity, airViscosity, cellIndex, dynamicPressure, kmhToMs, Silhouette, VoxelGrid } from '../src';

test('遮罩大小不符會被擋下', () => {
  const s = { mask: new Uint8Array(6), width: 3, height: 2, metersPerPixel: 0.01, groundY: null };
  expect(Silhouette.safeParse(s).success).toBe(true);
  expect(Silhouette.safeParse({ ...s, width: 4 }).success).toBe(false);
});

test('體素材質代碼可以用數字查', () => {
  const v = VoxelGrid.parse({
    occupancy: new Uint8Array(8),
    size: [2, 2, 2],
    voxelSize: 1,
    origin: [0, 0, 0],
    materials: { 1: { name: '混凝土', albedo: 0.35 } },
  });
  expect(v.materials[1]?.name).toBe('混凝土');
  expect(cellIndex(1, 1, 1, 2, 2)).toBe(7);
});

test('空氣性質與風壓', () => {
  expect(airDensity(20)).toBeCloseTo(1.204, 2);
  expect(airViscosity(20) * 1e5).toBeCloseTo(1.51, 1);
  expect(dynamicPressure(kmhToMs(110))).toBeCloseTo(562, -1);
});
