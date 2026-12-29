import { type Indoor, type Scene, type SurfaceField, VoxelGrid } from '@snapaero/schema';
import type { Vents } from './cpu/flow3d';
import { FACES, type HeatedSurfaces, sunDirection, sunlight } from './thermal';

/** 玻璃透光率。 */
const GLASS = 0.8;
/** 室內表面的綜合散熱係數 (W/m²K)：自然對流、長波輻射與導入樓板。 */
const ROOM_H = 14;

/**
 * 外牆風壓係數。迎風 +0.6、側面 -0.5、背風 -0.3，中間平滑內插；
 * 為低矮建築牆面平均的常用值，沒有考慮鄰房遮蔽。
 */
export function windPressure(wind: readonly [number, number], outward: readonly [number, number]) {
  const facing = -(wind[0] * outward[0] + wind[1] * outward[1]);
  return facing > 0 ? -0.5 + 1.1 * facing ** 1.5 : -0.5 + 0.2 * facing * facing;
}

export interface IndoorSetup {
  size: [number, number, number];
  dx: number;
  origin: [number, number, number];
  solid: Uint8Array;
  surfaces: HeatedSurfaces;
  surfaceField: SurfaceField;
  vents: Vents;
  /** 室內空氣體積 (m³)。 */
  volume: number;
}

/** 把室內 Scene 轉成計算格、開口壓力與表面溫度。 */
export function setupIndoor(scene: Scene): IndoorSetup {
  const { indoor } = scene;
  if (!indoor) throw new Error('室內場景缺少 indoor 設定');
  const g = VoxelGrid.parse(scene.geometry);
  const { size, voxelSize: dx, origin } = g;
  const [nx, ny, nz] = size;
  const solid = Uint8Array.from(g.occupancy, (v) => (v ? 1 : 0));
  const a = (scene.wind.directionDeg * Math.PI) / 180;
  const wind = [Math.cos(a), Math.sin(a)] as const;

  const cell: number[] = [];
  const pressure: number[] = [];
  for (const v of indoor.vents) {
    const p = 0.5 * scene.wind.speed ** 2 * windPressure(wind, v.outward);
    for (const c of cellsIn(v, g)) {
      if (solid[c]) continue;
      // 只取最外側那一層：再往外一格是實體
      const next = c + Math.round(v.outward[0]) + nx * ny * Math.round(v.outward[1]);
      if (!solid[next]) continue;
      cell.push(c);
      pressure.push(p);
    }
  }
  // 只有壓差會推動空氣。以平均值為零點，求解才不必先把整間房子的壓力拉到同一個偏移量
  const mean = pressure.reduce((a, b) => a + b, 0) / (pressure.length || 1);
  const isVent = new Set(cell);
  let air = 0;
  for (let c = 0; c < solid.length; c++) if (!solid[c] && !isVent.has(c)) air++;
  for (let c = 0; c < solid.length; c++) {
    const i = c % nx;
    const j = Math.floor(c / nx) % ny;
    const k = Math.floor(c / (nx * ny));
    if (!solid[c] && (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1))
      throw new Error('室內模型的最外圈必須是實體');
  }

  const surfaces = roomSurfaces(scene, indoor, g, solid);
  return {
    size,
    dx,
    origin,
    solid,
    surfaces,
    surfaceField: {
      count: surfaces.cell.length,
      position: surfaces.position.map((v, i) => v * dx + origin[i % 3]),
      normal: surfaces.normal,
      temperatureC: surfaces.temp,
    },
    vents: { cell: Int32Array.from(cell), pressure: Float32Array.from(pressure, (p) => p - mean) },
    volume: air * dx ** 3,
  };
}

function* cellsIn(b: { min: readonly number[]; max: readonly number[] }, g: VoxelGrid) {
  const lo = b.min.map((v, a) => Math.max(0, Math.round((v - g.origin[a]) / g.voxelSize)));
  const hi = b.max.map((v, a) => Math.min(g.size[a], Math.max(Math.round((v - g.origin[a]) / g.voxelSize), lo[a] + 1)));
  for (let k = lo[2]; k < hi[2]; k++)
    for (let j = lo[1]; j < hi[1]; j++) for (let i = lo[0]; i < hi[0]; i++) yield i + g.size[0] * (j + g.size[1] * k);
}

/** 室內每個表面的溫度：牆溫，加上從窗戶照進來的日照。 */
function roomSurfaces(scene: Scene, indoor: Indoor, g: VoxelGrid, solid: Uint8Array): HeatedSurfaces {
  const [nx, ny, nz] = g.size;
  const sun = sunDirection(scene.thermal);
  const direct = scene.thermal?.enabled ? sunlight(sun[1]).direct * (scene.thermal.sunFactor ?? 1) * GLASS : 0;
  const glass = new Uint8Array(solid.length);
  for (const w of indoor.glazing) for (const c of cellsIn(w, g)) glass[c] = 1;
  const lit = (x: number, y: number, z: number) => {
    for (let s = 0.6; s < nx + ny + nz; s += 0.5) {
      const i = Math.floor(x + sun[0] * s);
      const j = Math.floor(y + sun[1] * s);
      const k = Math.floor(z + sun[2] * s);
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return false;
      const c = i + nx * (j + ny * k);
      if (glass[c]) return true;
      if (solid[c]) return false;
    }
    return false;
  };
  const cell: number[] = [];
  const temp: number[] = [];
  const position: number[] = [];
  const normal: number[] = [];
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const c = i + nx * (j + ny * k);
        if (solid[c]) continue;
        for (const [a, b, d] of FACES) {
          const code = g.occupancy[i + a + nx * (j + b + ny * (k + d))];
          if (!code) continue;
          const x = i + 0.5 + a * 0.5;
          const y = j + 0.5 + b * 0.5;
          const z = k + 0.5 + d * 0.5;
          const cos = -(a * sun[0] + b * sun[1] + d * sun[2]);
          const beam = direct > 0 && cos > 0 && lit(x - a * 0.05, y - b * 0.05, z - d * 0.05) ? direct * cos : 0;
          cell.push(c);
          temp.push(indoor.wallTempC + ((1 - (g.materials[code]?.albedo ?? 0.5)) * beam) / ROOM_H);
          position.push(x, y, z);
          normal.push(-a, -b, -d);
        }
      }
  return {
    cell: Int32Array.from(cell),
    temp: Float32Array.from(temp),
    position: Float32Array.from(position),
    normal: Float32Array.from(normal),
  };
}
