import type { Scene } from '@snapaero/schema';
import { expect, test } from 'vitest';
import { Flow3D } from '../src/cpu/flow3d';
import { CpuIndoorBackend } from '../src/cpu/indoor-backend';
import { setupIndoor, windPressure } from '../src/indoor-setup';

/** 長 4、寬 3、高 2.4 公尺的密閉房間，x 兩端可各開一扇 1 × 1 公尺的窗。 */
function room(windows: ('low' | 'high')[], over: Partial<Scene> = {}, temps = { start: 28, wall: 28 }): Scene {
  const h = 0.1;
  const size: [number, number, number] = [42, 26, 32];
  const occupancy = new Uint8Array(size[0] * size[1] * size[2]).fill(1);
  const carve = (min: number[], max: number[]) => {
    for (let k = min[2]; k < max[2]; k++)
      for (let j = min[1]; j < max[1]; j++)
        for (let i = min[0]; i < max[0]; i++) occupancy[i + size[0] * (j + size[1] * k)] = 0;
  };
  carve([2, 1, 1], [40, 25, 31]);
  const vents = windows.map((w) => {
    const x = w === 'low' ? 1 : 40;
    carve([x, 10, 11], [x + 1, 20, 21]);
    return {
      min: [x * h, 1, 1.1] as [number, number, number],
      max: [(x + 1) * h, 2, 2.1] as [number, number, number],
      outward: [w === 'low' ? -1 : 1, 0] as [number, number],
    };
  });
  return {
    kind: '3d-indoor',
    geometry: { occupancy, size, voxelSize: h, origin: [0, 0, 0], materials: { 1: { name: '牆', albedo: 0.6 } } },
    wind: { speed: 2, directionDeg: 0, profile: 'uniform' },
    air: { temperatureC: 28, kinematicViscosity: 1.6e-5 },
    indoor: { vents, glazing: [], startTempC: temps.start, wallTempC: temps.wall },
    quality: 'standard',
    ...over,
  };
}

async function run(scene: Scene, seconds: number) {
  const b = new CpuIndoorBackend();
  await b.init(scene);
  let time = 0;
  while (time < seconds) {
    b.step(10);
    time = b.fields().time;
  }
  const f = b.fields();
  const data = (h: typeof f.velocity) => (h.kind === 'cpu' ? h.data : new Float32Array());
  return { m: await b.probe(), f, v: data(f.velocity), t: data(f.temperature!), solid: data(f.solid) };
}
const VOLUME = 3.8 * 2.4 * 3;

test('對流通風量符合孔口公式', async () => {
  for (const speed of [1, 3]) {
    const { m } = await run(
      room(['low', 'high'], { wind: { speed, directionDeg: 0, profile: 'uniform' } }),
      90 / speed,
    );
    const dp = 0.5 * speed ** 2 * (windPressure([1, 0], [-1, 0]) - windPressure([1, 0], [1, 0]));
    // 兩個相同開口串聯，各分到一半壓差；流量係數常用 0.6，正對的窗會因氣流直穿而略高
    const flow = ((m.airChangesPerHour ?? 0) * VOLUME) / 3600;
    const cd = flow / Math.sqrt(dp);
    expect(m.stable).toBe(true);
    expect(cd).toBeGreaterThan(0.55);
    expect(cd).toBeLessThan(0.75);
  }
}, 60_000);

test('門窗全關時沒有換氣，空氣也不會自己動起來', async () => {
  const { m, v } = await run(room([]), 60);
  expect(m.airChangesPerHour).toBe(0);
  expect(v.reduce((a, b) => Math.max(a, Math.abs(b)), 0)).toBeLessThan(0.01);
}, 60_000);

test('沒有風時，單側開窗靠溫差換氣：涼空氣由下方進、熱空氣由上方出', async () => {
  const { m, f, v, t, solid } = await run(
    room(
      ['low'],
      {
        wind: { speed: 0.01, directionDeg: 0, profile: 'uniform' },
        air: { temperatureC: 20, kinematicViscosity: 1.5e-5 },
      },
      { start: 30, wall: 30 },
    ),
    60,
  );
  const [nx, ny] = f.size;
  const u = (j: number) => v[3 * (2 + nx * (j + ny * 16))];
  expect(u(11)).toBeGreaterThan(0.05);
  expect(u(18)).toBeLessThan(-0.05);
  const air = t.filter((_, i) => !solid[i]);
  expect(Math.min(...air)).toBeGreaterThan(19.9);
  expect(Math.max(...air)).toBeLessThan(30.1);
  // 單側開窗的溫差換氣：Q = Cd·A/3·√(g·H·ΔT/T)，Cd 約 0.6
  const flow = ((m.airChangesPerHour ?? 0) * VOLUME) / 3600;
  const cd = flow / (Math.sqrt((9.81 * 1 * 10) / 298) / 3);
  expect(cd).toBeGreaterThan(0.4);
  expect(cd).toBeLessThan(0.75);
}, 60_000);

test('所有開口風壓相同時，仍靠溫差換氣，而不是只出不進', async () => {
  const side = { wind: { speed: 3, directionDeg: 90, profile: 'uniform' as const } };
  const { m } = await run(
    room(['low', 'high'], { ...side, air: { temperatureC: 20, kinematicViscosity: 1.5e-5 } }, { start: 30, wall: 30 }),
    15,
  );
  expect(m.airChangesPerHour).toBeGreaterThan(5);
}, 60_000);

test('穩定後，所有開口的淨流量為零', () => {
  const u = setupIndoor(room(['low', 'high']));
  const sim = new Flow3D({
    size: u.size,
    dx: u.dx,
    solid: u.solid,
    airTemp: 28,
    wind: { speed: 0.3, dir: [0, 0], profile: 'uniform' },
    surfaces: u.surfaces,
    vents: u.vents,
  });
  while (sim.t < 40) sim.step();
  const flows = sim.ventFlow(new Float32Array(u.vents.cell.length));
  const inflow = flows.reduce((a, q) => a + Math.max(0, q), 0);
  expect(inflow).toBeGreaterThan(0.3);
  expect(Math.abs(flows.reduce((a, q) => a + q, 0)) / inflow).toBeLessThan(0.01);
}, 60_000);
