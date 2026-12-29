import type { FieldFrame } from '@snapaero/schema';
import { expect, test } from 'vitest';
import { summarizeUrban, sunPosition } from '../src';

test('太陽：早上在東、下午在西，夏至正午接近天頂', () => {
  expect(sunPosition(9, 'equinox').compassDeg).toBeGreaterThan(90);
  expect(sunPosition(9, 'equinox').compassDeg).toBeLessThan(180);
  expect(sunPosition(15, 'equinox').compassDeg).toBeGreaterThan(180);
  expect(sunPosition(12, 'summer').elevationDeg).toBeCloseTo(89.4, 0);
  expect(sunPosition(12, 'winter').elevationDeg).toBeCloseTo(42.6, 0);
  expect(sunPosition(2, 'summer').elevationDeg).toBeLessThan(0);
});

test('建築摘要忽略固體格，並區分牆面與地面溫度', () => {
  const n = 4;
  const velocity = new Float32Array(n * n * n * 3);
  const solid = new Float32Array(n * n * n);
  const at = (i: number, j: number, k: number) => i + n * (j + n * k);
  velocity[3 * at(1, 0, 1)] = 3;
  velocity[3 * at(1, 0, 1) + 2] = 4;
  velocity[3 * at(2, 0, 2)] = 99;
  solid[at(2, 0, 2)] = 1;
  const f: FieldFrame = {
    dims: 3,
    size: [n, n, n],
    cellSize: 2,
    origin: [0, 0, 0],
    time: 0,
    velocity: { kind: 'cpu', data: velocity, components: 3 },
    pressure: { kind: 'cpu', data: new Float32Array(64), components: 1 },
    temperature: { kind: 'cpu', data: new Float32Array(64).fill(32), components: 1 },
    solid: { kind: 'cpu', data: solid, components: 1 },
    surface: {
      count: 2,
      position: Float32Array.from([1, 0, 1, 4, 3, 5]),
      normal: Float32Array.from([0, 1, 0, 1, 0, 0]),
      temperatureC: Float32Array.from([55, 44]),
    },
  };
  expect(summarizeUrban(f, 30)).toEqual({ peakPedestrianWind: 5, airRiseC: 2, hottestWallC: 44, hottestGroundC: 55 });
});
