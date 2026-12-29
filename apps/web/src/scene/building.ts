import { sunPosition } from '@snapaero/analysis';
import { extrudeSilhouette } from '@snapaero/geometry';
import { airViscosity, type Scene, type Silhouette } from '@snapaero/schema';
import type { AppState } from '../state';

/** 正面照片拉出深度成為建築。正面朝 +z，面對建築時的右手邊是 +x。 */
export function buildingScene(facade: Silhouette, b: AppState['building']): Scene {
  const heightM = facadeHeight(facade);
  const sun = sunPosition(b.hour, b.season);
  return {
    kind: '3d-urban',
    geometry: extrudeSilhouette(facade, {
      voxelSize: Math.min(heightM / 24, b.depthM / 6),
      depth: b.depthM,
      material: { name: '外牆', albedo: 0.35 },
    }),
    // 0 = 由正面 (+z) 吹向建築，也就是往 -z
    wind: { speed: b.windMs, directionDeg: (270 + b.windFromDeg) % 360, profile: 'log-law' },
    air: { temperatureC: b.airC, kinematicViscosity: airViscosity(b.airC) },
    thermal: {
      enabled: true,
      sunElevationDeg: sun.elevationDeg,
      // +z 的羅盤方位是建築朝向，+x 則少 90 度
      sunAzimuthDeg: sun.compassDeg - b.facingDeg + 90,
    },
    quality: 'standard',
  };
}

export function facadeHeight(s: Silhouette) {
  const top = s.mask.indexOf(1);
  return ((s.groundY ?? s.height) - Math.floor(top / s.width)) * s.metersPerPixel;
}

/** 照片在世界座標的位置：extrudeSilhouette 讓輪廓左右置中，正面在 +z。 */
export function facadeRect(s: Silhouette, scene: Scene) {
  if ('mask' in scene.geometry) throw new Error('需要體素建築');
  const { origin, size, voxelSize } = scene.geometry;
  let left = s.width;
  for (let i = 0; i < s.mask.length; i++) if (s.mask[i]) left = Math.min(left, i % s.width);
  const m = s.metersPerPixel;
  return {
    x: origin[0] - left * m,
    y: ((s.groundY ?? s.height) - s.height) * m,
    width: s.width * m,
    height: s.height * m,
    z: origin[2] + size[2] * voxelSize,
  };
}
