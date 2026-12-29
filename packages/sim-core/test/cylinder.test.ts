import { expect, test } from 'vitest';
import { Tunnel2D, U0 } from '../src/cpu/tunnel2d';

// 文獻：Cd 約 1.33–1.4、St 約 0.164–0.17；有限寬度風洞會略高
test('圓柱 Re=100 的阻力係數與渦街頻率', () => {
  const D = 12;
  const nx = 280;
  const ny = 192;
  const s = new Tunnel2D(nx, ny, { nu: (U0 * D) / 100, cs: 0, ground: false });
  const m = new Uint8Array(nx * ny);
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) if ((x - 72) ** 2 + (y - 96.3) ** 2 < (D / 2) ** 2) m[x + y * nx] = 1;
  s.setSolid(m);
  const lift: number[] = [];
  let cd = 0;
  for (let t = 0; t < 15000; t++) {
    s.step();
    if (t >= 8000) {
      lift.push(s.fy);
      cd += s.cd();
    }
  }
  cd /= lift.length;
  const mean = lift.reduce((a, b) => a + b) / lift.length;
  const up: number[] = [];
  for (let i = 1; i < lift.length; i++) if (lift[i - 1] < mean && lift[i] >= mean) up.push(i);
  const st = (((up.length - 1) / (up[up.length - 1] - up[0])) * D) / U0;
  expect(cd).toBeGreaterThan(1.25);
  expect(cd).toBeLessThan(1.65);
  expect(st).toBeGreaterThan(0.155);
  expect(st).toBeLessThan(0.185);
}, 120_000);
