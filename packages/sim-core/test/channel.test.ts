import { expect, test } from 'vitest';
import { Tunnel2D, U0 } from '../src/cpu/tunnel2d';

test('兩片長平板之間發展成拋物線速度剖面，且流量守恆', () => {
  // 板距 20 格、Re = 20：入口後約 0.05·Re·h = 20 格就完全發展
  const nx = 240;
  const ny = 80;
  const s = new Tunnel2D(nx, ny, { nu: (U0 * 20) / 20, cs: 0, ground: false });
  const m = new Uint8Array(nx * ny);
  for (const [a, b] of [
    [26, 30],
    [50, 54],
  ])
    for (let y = a; y < b; y++) m.fill(1, 40 + y * nx, 200 + y * nx);
  s.setSolid(m);
  for (let t = 0; t < 12000; t++) s.step();
  const profile = (x: number) => Array.from({ length: 20 }, (_, i) => s.ux[x + (30 + i) * nx]);
  const flow = (x: number) =>
    Array.from({ length: 20 }, (_, i) => s.ux[x + (30 + i) * nx] * s.rho[x + (30 + i) * nx]).reduce((a, b) => a + b);
  const u = profile(150);
  const mean = u.reduce((a, b) => a + b) / 20;
  u.forEach((v, i) => {
    const y = (i + 0.5) / 20;
    expect(v / mean).toBeCloseTo(6 * y * (1 - y), 1);
  });
  expect(Math.max(...u) / mean).toBeCloseTo(1.5, 1);
  expect(flow(180) / flow(80)).toBeCloseTo(1, 2);
}, 120_000);
