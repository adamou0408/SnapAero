import { sunPosition } from '@snapaero/analysis';
import { bounds, extrudeSilhouette, loadGlb, placeInWindFrame, voxelizeMesh } from '@snapaero/geometry';
import { airViscosity, type Scene, type Silhouette } from '@snapaero/schema';
import type { AppState, BuildingModel } from '../state';

const material = { name: '外牆', albedo: 0.35 };

function photoGrid(facade: Silhouette, depth: number) {
  const voxelSize = Math.min(facadeHeight(facade) / 24, depth / 6);
  return extrudeSilhouette(facade, { voxelSize, depth, material });
}

function modelGrid({ mesh }: BuildingModel, meters: number) {
  // placeInWindFrame 讓模型正面朝 -x，再轉 90 度成為這裡的 +z
  const placed = placeInWindFrame(mesh, { realSize: { axis: 'height', meters }, yawDeg: 90 });
  const { min, max } = bounds(placed.positions, placed.indices);
  const widest = Math.max(max[0] - min[0], max[2] - min[2]);
  return voxelizeMesh(placed, { voxelSize: Math.max(meters / 32, widest / 96), material });
}

/** 讀取 GLB，並判斷檔案裡的尺寸能不能直接當成公尺。 */
export async function readModel(file: File) {
  const mesh = await loadGlb(new Uint8Array(await file.arrayBuffer()));
  const { min, max } = bounds(mesh.positions, mesh.indices);
  const tall = max[1] - min[1];
  return { model: { name: file.name, mesh }, heightM: tall >= 3 && tall <= 300 ? Math.round(tall) : 20 };
}

/** 建築正面朝 +z，面對建築時的右手邊是 +x。照片會拉出深度，3D 模型直接使用。 */
export function buildingScene(source: Silhouette | BuildingModel, b: AppState['building']): Scene {
  const sun = sunPosition(b.hour, b.season);
  return {
    kind: '3d-urban',
    geometry: 'mesh' in source ? modelGrid(source, b.modelHeightM) : photoGrid(source, b.depthM),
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
