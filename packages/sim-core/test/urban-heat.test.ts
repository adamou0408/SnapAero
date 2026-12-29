import { expect, test } from 'vitest';
import { run, urbanScene } from './fixtures';

test('曬到的面較熱、熱空氣上升、氣溫不超過表面溫度', async () => {
  const { f, data } = await run(
    urbanScene({
      wind: { speed: 0.6, directionDeg: 0, profile: 'log-law' },
      // 太陽在 +x 上方：背風牆受曬、迎風牆在陰影
      thermal: { enabled: true, sunElevationDeg: 50, sunAzimuthDeg: 0 },
    }),
    200,
  );
  const s = f.surface!;
  const wall = (nx: number) => {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < s.count; i++)
      if (s.normal[3 * i] === nx) {
        sum += s.temperatureC[i];
        n++;
      }
    return sum / n;
  };
  const hot = Math.max(...s.temperatureC);
  expect(wall(1)).toBeGreaterThan(wall(-1) + 5);
  expect(hot).toBeGreaterThan(40);
  expect(hot).toBeLessThan(80);
  const T = data(f.temperature!);
  const v = data(f.velocity);
  let flux = 0;
  let max = 0;
  let min = 99;
  for (let i = 0; i < T.length; i++) {
    flux += v[3 * i + 1] * (T[i] - 30);
    max = Math.max(max, T[i]);
    min = Math.min(min, T[i]);
  }
  expect(max).toBeGreaterThan(30.5);
  expect(max).toBeLessThan(hot);
  expect(min).toBeGreaterThan(29.99);
  expect(flux).toBeGreaterThan(0);
}, 120_000);
