import { type Scene, type SurfaceField, VoxelGrid } from '@snapaero/schema';
import { resample } from './resample';
import { type HeatedSurfaces, heatSurfaces } from './thermal';

export interface UrbanSetup {
  size: [number, number, number];
  dx: number;
  origin: [number, number, number];
  solid: Uint8Array;
  /** 風吹去的單位方向 [x, z]。 */
  dir: [number, number];
  surfaces: HeatedSurfaces;
  /** 面中心，世界座標（公尺）。 */
  surfacePosition: Float32Array;
  /** 風走過計算範圍的距離（公尺），用來判斷暖機。 */
  span: number;
  /** 最高建築的高度（公尺）。 */
  height: number;
}

/** 把 Scene 轉成各種 3D 解算器共用的計算格、受熱表面與風向。 */
export function setupUrban(scene: Scene, budget: number): UrbanSetup {
  const g = VoxelGrid.parse(scene.geometry);
  for (const m of Object.values(g.materials)) if ((m.porosity ?? 0) > 0) throw new Error(`尚未支援透風材質：${m.name}`);
  const a = (scene.wind.directionDeg * Math.PI) / 180;
  const snap = (v: number) => (Math.abs(v) < 1e-6 ? 0 : v);
  const dir: [number, number] = [snap(Math.cos(a)), snap(Math.sin(a))];
  const { size, dx, origin, material, ground, height } = resample(g, dir, budget);
  const surfaces = heatSurfaces({
    size,
    material,
    ground,
    materials: g.materials,
    airTemp: scene.air.temperatureC,
    speed: scene.wind.speed,
    thermal: scene.thermal,
  });
  return {
    size,
    dx,
    origin,
    solid: Uint8Array.from(material, (v) => (v ? 1 : 0)),
    dir,
    surfaces,
    surfacePosition: surfaces.position.map((v, i) => v * dx + origin[i % 3]),
    span: Math.abs(dir[0]) * size[0] * dx + Math.abs(dir[1]) * size[2] * dx,
    height,
  };
}

export const surfaceField = (u: UrbanSetup): SurfaceField => ({
  count: u.surfaces.cell.length,
  position: u.surfacePosition,
  normal: u.surfaces.normal,
  temperatureC: u.surfaces.temp,
});
