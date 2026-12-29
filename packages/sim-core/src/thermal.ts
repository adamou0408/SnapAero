import type { Material, Scene } from '@snapaero/schema';

/** 晴天直射與散射日照強度 (W/m²)。sinElevation 為太陽高度角的正弦。 */
export function sunlight(sinElevation: number) {
  if (sinElevation <= 0.02) return { direct: 0, diffuse: 0 };
  return { direct: 1353 * 0.7 ** ((1 / sinElevation) ** 0.678), diffuse: 110 * Math.sqrt(sinElevation) };
}

/** 指向太陽的單位向量。 */
export function sunDirection(thermal: Scene['thermal']): [number, number, number] {
  const el = ((thermal?.sunElevationDeg ?? 0) * Math.PI) / 180;
  const az = ((thermal?.sunAzimuthDeg ?? 0) * Math.PI) / 180;
  return [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
}

export interface HeatedSurfaces {
  cell: Int32Array;
  temp: Float32Array;
  /** 面中心（格子座標）與指向空氣的法線。 */
  position: Float32Array;
  normal: Float32Array;
}

export const FACES = [
  [-1, 0, 0],
  [1, 0, 0],
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
] as const;

/**
 * 找出所有「空氣格—固體面」並估算表面溫度：
 * 表面溫度 = 氣溫 + 吸收的日照 ÷ 綜合散熱係數（對流、輻射與導入牆體）。
 */
export function heatSurfaces(c: {
  size: readonly [number, number, number];
  /** 0 空氣，其餘為材質代碼。 */
  material: Uint8Array;
  /** 每一格地表的材質代碼，長度 nx × nz。 */
  ground: Uint8Array;
  materials: Record<number, Material>;
  airTemp: number;
  speed: number;
  thermal: Scene['thermal'];
}): HeatedSurfaces {
  const [nx, ny, nz] = c.size;
  const { material, airTemp } = c;
  const on = c.thermal?.enabled ?? false;
  const sun = sunDirection(c.thermal);
  const factor = on ? (c.thermal?.sunFactor ?? 1) : 0;
  const { direct, diffuse } = sunlight(sun[1]);
  const h = 15.7 + 3.8 * c.speed;
  const cell: number[] = [];
  const temp: number[] = [];
  const position: number[] = [];
  const normal: number[] = [];

  const lit = (x: number, y: number, z: number) => {
    for (let s = 0.6; s < nx + ny + nz; s += 0.5) {
      const i = Math.floor(x + sun[0] * s);
      const j = Math.floor(y + sun[1] * s);
      const k = Math.floor(z + sun[2] * s);
      if (i < 0 || k < 0 || i >= nx || k >= nz || j >= ny) return true;
      if (j >= 0 && material[i + nx * (j + ny * k)]) return false;
    }
    return true;
  };

  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const q = i + nx * (j + ny * k);
        if (material[q]) continue;
        for (const [a, b, d] of FACES) {
          const I = i + a;
          const J = j + b;
          const K = k + d;
          let code: number;
          if (J < 0) code = c.ground[i + nx * k];
          else if (I < 0 || K < 0 || I >= nx || K >= nz || J >= ny) continue;
          else {
            code = material[I + nx * (J + ny * K)];
            if (!code) continue;
          }
          const x = i + 0.5 + a * 0.5;
          const y = j + 0.5 + b * 0.5;
          const z = k + 0.5 + d * 0.5;
          const m = c.materials[code];
          let t = airTemp;
          if (on) {
            const fixed = m?.surfaceTempC ?? (J < 0 ? c.thermal?.groundTempC : undefined);
            if (fixed !== undefined) t = fixed;
            else {
              const cos = Math.max(0, -(a * sun[0] + b * sun[1] + d * sun[2]));
              const beam = cos > 0 && direct > 0 && lit(x - a * 0.05, y - b * 0.05, z - d * 0.05) ? direct * cos : 0;
              const sky = b === -1 ? 1 : b === 1 ? 0.1 : 0.5;
              t +=
                (factor * (1 - (m?.albedo ?? (J < 0 ? 0.2 : 0.35))) * (beam + diffuse * sky) + (m?.heatFluxWm2 ?? 0)) /
                h;
            }
          }
          cell.push(q);
          temp.push(t);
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
