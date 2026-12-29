import { sunPosition } from '@snapaero/analysis';
import { type IndoorModel, indoorGrid, loadIndoor, type Opening } from '@snapaero/geometry';
import { airViscosity, type Scene } from '@snapaero/schema';
import type { AppState, Home } from '../state';

export async function readHome(file: Blob): Promise<Home> {
  const glb = new Uint8Array(await file.arrayBuffer());
  return { model: await loadIndoor(glb), glb };
}

/** 示範屋：cad2render 內建的虛構兩房一衛。 */
export async function sampleHome() {
  const r = await fetch(new URL('samples/two-bedroom.glb', document.baseURI));
  if (!r.ok) throw new Error(`示範屋下載失敗（${r.status}）`);
  return readHome(await r.blob());
}

export const isOpen = (o: Opening, changed: Record<string, boolean>) => changed[o.id] ?? o.open;

/** 模型的 +x 為東、-z 為北，所以場景角度 = 羅盤方位 - 90。 */
export function indoorScene(home: IndoorModel, s: AppState['indoor']): Scene {
  const { grid, vents, glazing } = indoorGrid(home, (o) => isOpen(o, s.open));
  const sun = sunPosition(s.hour, s.season);
  return {
    kind: '3d-indoor',
    geometry: grid,
    // 從北邊來的風吹向 +z
    wind: { speed: Math.max(s.windMs, 0.01), directionDeg: (s.windFromDeg + 90) % 360, profile: 'uniform' },
    air: { temperatureC: s.outsideC, kinematicViscosity: airViscosity(s.outsideC) },
    thermal: { enabled: true, sunElevationDeg: sun.elevationDeg, sunAzimuthDeg: sun.compassDeg - 90 },
    indoor: { vents, glazing, startTempC: s.insideC, wallTempC: s.insideC },
    quality: 'standard',
  };
}
