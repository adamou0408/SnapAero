import type { Scene } from '@snapaero/schema';
import { type measure, urbanScene } from './fixtures';

type Result = Awaited<ReturnType<typeof measure>>;
/** 量到的數值，以及它必須落在的範圍。 */
export interface Check {
  what: string;
  value: number;
  min: number;
  max: number;
}
export interface UrbanCase {
  name: string;
  scene: Scene;
  passes: number;
  checks: (r: Result) => Check[];
}

const between = (what: string, value: number, min: number, max: number): Check => ({ what, value, min, max });

/** 每個 3D 後端都要各自通過的案例（docs/ARCHITECTURE.md 第 8 節）。 */
export const urbanCases: UrbanCase[] = [
  {
    name: '大樓背後停滯、兩側加速、流量守恆，沒有日照就不升溫',
    scene: urbanScene(),
    passes: 2,
    checks: ({ f, at, data, stable }) => {
      const upstream = at(f.velocity, -20, 8, 0);
      const v = data(f.velocity);
      const T = data(f.temperature!);
      return [
        between('穩定', Number(stable), 1, 1),
        between('屋後風速 / 上游', at(f.velocity, 12, 8, 0) / upstream, -0.6, 0.4),
        between('屋側風速 / 上游', at(f.velocity, 0, 8, 16) / upstream, 1.1, 2),
        between('前後壓差 (Pa)', at(f.pressure, -8, 10, 0) - at(f.pressure, 8, 10, 0), 0.5, 30),
        between('最高氣溫', max(T), 29.99, 30.001),
        between('最大分量風速 / 10 m 風速', max(v.map(Math.abs)) / 3, 1, 3),
        between('流量誤差', massError(f.size, v), 0, 0.03),
      ];
    },
  },
  {
    name: '風向轉 90 度，尾流跟著轉',
    scene: urbanScene({ wind: { speed: 3, directionDeg: 90, profile: 'log-law' } }),
    passes: 1.3,
    checks: ({ f, at }) => [
      between('屋後風速 / 上游', at(f.velocity, 0, 8, 15, 2) / at(f.velocity, 0, 8, -25, 2), -0.6, 0.5),
    ],
  },
  {
    name: '曬到的面較熱、熱空氣上升、氣溫不超過表面溫度',
    scene: urbanScene({
      wind: { speed: 0.6, directionDeg: 0, profile: 'log-law' },
      // 太陽在 +x 上方：背風牆受曬、迎風牆在陰影
      thermal: { enabled: true, sunElevationDeg: 50, sunAzimuthDeg: 0 },
    }),
    passes: 0.6,
    checks: ({ f, data, stable }) => {
      const s = f.surface!;
      const wall = (nx: number) => {
        const t = s.temperatureC.filter((_, i) => s.normal[3 * i] === nx);
        return t.reduce((a, b) => a + b, 0) / t.length;
      };
      const T = data(f.temperature!);
      const v = data(f.velocity);
      const hot = max(s.temperatureC);
      let flux = 0;
      for (let i = 0; i < T.length; i++) flux += v[3 * i + 1] * (T[i] - 30);
      return [
        between('穩定', Number(stable), 1, 1),
        between('受曬牆比陰影牆高', wall(1) - wall(-1), 5, 40),
        between('最高表面溫度', hot, 40, 80),
        between('最高氣溫', max(T), 30.5, hot),
        between('最低氣溫', -max(T.map((t) => -t)), 29.99, 30.5),
        between('向上熱通量', flux, 1e-6, Infinity),
      ];
    },
  },
];

const max = (a: Float32Array) => a.reduce((x, y) => Math.max(x, y), -Infinity);

/** 進口流量減去斷面流量與頂面流出量，取最大誤差；四周其餘的面沒有流量。 */
function massError([nx, ny, nz]: readonly [number, number, number], v: Float32Array) {
  const at = (i: number, j: number, k: number, c: number) => v[3 * (i + nx * (j + ny * k)) + c];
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
  let lost = 0;
  let worst = 0;
  for (let i = 2; i < nx - 1; i++) {
    lost += (upward(i - 1) + upward(i)) / 2;
    worst = Math.max(worst, Math.abs(through(i) + lost - inlet) / inlet);
  }
  return worst;
}
