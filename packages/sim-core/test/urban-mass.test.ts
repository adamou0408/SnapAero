import { expect, test } from 'vitest';
import { run, urbanScene } from './fixtures';

test('長時間執行後仍穩定，每一段的淨流入量接近零', async () => {
  const { f, data } = await run(urbanScene(), 500);
  const [nx, ny, nz] = f.size;
  const v = data(f.velocity);
  const at = (i: number, j: number, k: number, c: number) => v[3 * (i + nx * (j + ny * k)) + c];
  // 通過 x 斷面的流量，以及從頂面離開的流量；四周其餘的面沒有流量
  const through = (i: number) => {
    let q = 0;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) q += at(i, j, k, 0);
    return q;
  };
  const upward = (i: number) => {
    let q = 0;
    for (let k = 0; k < nz; k++) q += at(i, ny - 1, k, 1);
    return q;
  };
  const inlet = through(1);
  expect(inlet).toBeGreaterThan(0);
  let lost = 0;
  let worst = 0;
  for (let i = 2; i < nx - 1; i++) {
    lost += (upward(i - 1) + upward(i)) / 2;
    worst = Math.max(worst, Math.abs(through(i) + lost - inlet) / inlet);
  }
  expect(worst).toBeLessThan(0.02);
  expect(v.every(Number.isFinite)).toBe(true);
  expect(v.reduce((a, b) => Math.max(a, Math.abs(b)), 0)).toBeLessThan(3 * 3);
}, 60_000);
