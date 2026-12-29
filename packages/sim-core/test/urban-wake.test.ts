import { expect, test } from 'vitest';
import { run, urbanScene } from './fixtures';

test('建築背後停滯、兩側加速、沒有日照就不升溫', async () => {
  const { b, f, at, data } = await run(urbanScene(), 260);
  expect((await b.probe()).stable).toBe(true);
  expect((await b.probe()).warmup).toBe(1);
  const upstream = at(f.velocity, -20, 8, 0);
  expect(at(f.velocity, 12, 8, 0)).toBeLessThan(0.4 * upstream);
  expect(at(f.velocity, 0, 8, 16)).toBeGreaterThan(1.1 * upstream);
  expect(at(f.pressure, -8, 10, 0)).toBeGreaterThan(at(f.pressure, 8, 10, 0));
  expect(Math.max(...data(f.temperature!))).toBeLessThan(30.001);
}, 120_000);

test('風向轉 90 度，尾流跟著轉', async () => {
  const { f, at } = await run(urbanScene({ wind: { speed: 3, directionDeg: 90, profile: 'log-law' } }), 200);
  expect(at(f.velocity, 0, 8, 15, 2)).toBeLessThan(0.5 * at(f.velocity, 0, 8, -25, 2));
}, 120_000);
