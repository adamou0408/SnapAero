import { expect, test } from 'vitest';
import { Tunnel2D, U0 } from '../src/cpu/tunnel2d';

test('方腔驅動流 Re = 100 符合 Ghia 等人 (1982) 的中線速度', () => {
  // 以移動路面當作滑動的「頂蓋」，等於把標準方腔上下顛倒；其餘三面用固體圍起來
  const N = 64;
  const left = 5;
  const top = 5;
  const nx = 90;
  const ny = top + N + 1;
  const s = new Tunnel2D(nx, ny, { nu: (U0 * N) / 100, cs: 0 });
  const m = new Uint8Array(nx * ny);
  for (let y = 1; y < ny - 1; y++)
    for (let x = 1; x < nx - 1; x++) if (x < left || x >= left + N || y < top) m[x + y * nx] = 1;
  s.setSolid(m);
  for (let t = 0; t < 16000; t++) s.step();
  // 中線落在兩格之間，取平均
  const mid = left + N / 2;
  const row = top + N / 2;
  const u = Array.from({ length: N }, (_, i) => (s.ux[mid - 1 + (top + i) * nx] + s.ux[mid + (top + i) * nx]) / 2 / U0);
  const v = Array.from({ length: N }, (_, i) => (s.uy[left + i + (row - 1) * nx] + s.uy[left + i + row * nx]) / 2 / U0);
  const within = (got: number, want: number) => expect(Math.abs(got / want - 1), `${got} / ${want}`).toBeLessThan(0.03);
  within(Math.min(...u), -0.2109);
  within(Math.max(...v), 0.1753);
  within(Math.min(...v), -0.2453);
  // 最大回流的位置：離固定底面 0.453
  expect((u.indexOf(Math.min(...u)) + 0.5) / N).toBeCloseTo(0.453, 1);
}, 60_000);
