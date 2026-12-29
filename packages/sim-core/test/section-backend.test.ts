import type { Scene } from '@snapaero/schema';
import { expect, test } from 'vitest';
import { createBackend } from '../src';

function scene(groundY: number | null): Scene {
  // 100×60 的遮罩，物體在第 20–79 欄、第 10–49 列；左高右低，用來檢查方向
  const mask = new Uint8Array(6000);
  for (let y = 10; y < 50; y++) for (let x = 20; x < 80; x++) if (y > 10 + (x - 20) / 2) mask[x + 100 * y] = 1;
  return {
    kind: '2d-section',
    geometry: { mask, width: 100, height: 60, metersPerPixel: 0.05, groundY },
    wind: { speed: 20, directionDeg: 0, profile: 'uniform' },
    air: { temperatureC: 20, kinematicViscosity: 1.5e-5 },
    quality: 'preview',
  };
}

test('輸出為 SI 單位，y 向上，位置與遮罩對齊', async () => {
  const b = createBackend(scene(50), { aspect: 1.6 });
  await b.init(scene(50));
  b.step(200);
  const f = b.fields();
  if (f.velocity.kind !== 'cpu' || f.solid.kind !== 'cpu') throw new Error('cpu only');
  const [nx] = f.size;
  const solid = f.solid.data;
  const at = (x: number, y: number) =>
    solid[Math.floor((x - f.origin[0]) / f.cellSize) + nx * Math.floor((y - f.origin[1]) / f.cellSize)];
  expect(f.origin[1]).toBeCloseTo(0, 6);
  expect(at(1.3, 1.6)).toBe(1); // 左側高
  expect(at(3.7, 1.6)).toBe(0); // 右側低
  expect(at(3.7, 0.2)).toBe(1);
  expect(at(0.7, 0.2)).toBe(0);
  expect(f.velocity.data[2 * (2 + nx * (f.size[1] - 3))]).toBeCloseTo(20, -1);
});

test('懸空物體上下都有空間', async () => {
  const b = createBackend(scene(null));
  await b.init(scene(null));
  expect(b.fields().origin[1]).toBeLessThan(-1);
});

test('空輪廓會報錯', async () => {
  const s = scene(null);
  if ('mask' in s.geometry) s.geometry.mask.fill(0);
  await expect(createBackend(s).init(s)).rejects.toThrow('空的');
});
