import { expect, test } from 'vitest';
import { Tunnel2D } from '../src/cpu/tunnel2d';

test('佔風洞三分之一高的方塊長時間不發散', () => {
  const s = new Tunnel2D(320, 180);
  const m = new Uint8Array(320 * 180);
  for (let y = 120; y < 179; y++) m.fill(1, 60 + y * 320, 160 + y * 320);
  s.setSolid(m);
  for (let t = 0; t < 12000; t++) {
    s.step();
    if (t % 20 === 0) s.sample();
  }
  expect(s.ux.every(Number.isFinite)).toBe(true);
  expect(s.rho.every((r) => r > 0.6 && r < 1.4)).toBe(true);
  expect(s.avg!.loss).toBeGreaterThan(0.3);
}, 120_000);
