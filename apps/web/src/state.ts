import type { Season } from '@snapaero/analysis';
import type { IndoorModel, TriangleMesh } from '@snapaero/geometry';
import type { Silhouette } from '@snapaero/schema';
import { create } from 'zustand';

export type { Season };
export type Mode = 'indoor' | 'section' | 'building';
export type SectionLayer = 'wake' | 'speed' | 'pressure';

export interface BuildingModel {
  name: string;
  mesh: TriangleMesh;
}

export interface Home {
  model: IndoorModel;
  /** 原始 GLB，畫面用。 */
  glb: Uint8Array;
}

export interface AppState {
  mode: Mode;
  capturing: boolean;
  /** 使用者拍的照片；null 表示用示範圖。 */
  object: Silhouette | null;
  facade: Silhouette | null;
  /** 使用者上傳的 GLB；有值時取代照片。 */
  model: BuildingModel | null;
  /** 使用者開啟的室內模型；null 表示用示範屋。 */
  home: Home | null;
  indoor: {
    /** 窗外風速。 */
    windMs: number;
    /** 風從哪個羅盤方位來，0 = 北。 */
    windFromDeg: number;
    outsideC: number;
    /** 開窗前的室內氣溫，也是牆與地板的溫度。 */
    insideC: number;
    hour: number;
    season: Season;
    /** 使用者改過的門窗開關，其餘依模型預設。 */
    open: Record<string, boolean>;
    layer: 'temperature' | 'wind';
    /** 站在哪個房間裡看；null 為從上方看全屋。 */
    room: string | null;
  };
  section: { speedKmh: number; compare: boolean; reversed: boolean; layer: SectionLayer };
  building: {
    windMs: number;
    /** 0 = 吹向建築正面，順時針（由上往下看）。 */
    windFromDeg: number;
    airC: number;
    hour: number;
    season: Season;
    facingDeg: number;
    depthM: number;
    /** 上傳的 3D 模型實際有多高。 */
    modelHeightM: number;
    layer: 'temperature' | 'speed' | 'surface';
  };
  set: (patch: Partial<Omit<AppState, 'set' | 'setSection' | 'setBuilding' | 'setIndoor'>>) => void;
  setSection: (patch: Partial<AppState['section']>) => void;
  setIndoor: (patch: Partial<AppState['indoor']>) => void;
  setBuilding: (patch: Partial<AppState['building']>) => void;
}

export const useApp = create<AppState>((set) => ({
  mode: 'indoor',
  capturing: false,
  object: null,
  facade: null,
  model: null,
  home: null,
  indoor: {
    windMs: 2,
    windFromDeg: 0,
    outsideC: 27,
    insideC: 32,
    hour: 16,
    season: 'summer',
    open: {},
    layer: 'temperature',
    room: null,
  },
  section: { speedKmh: 110, compare: false, reversed: false, layer: 'wake' },
  building: {
    windMs: 2,
    windFromDeg: 0,
    airC: 32,
    hour: 14,
    season: 'summer',
    facingDeg: 180,
    depthM: 12,
    modelHeightM: 20,
    layer: 'temperature',
  },
  set: (patch) => set(patch),
  setSection: (patch) => set((s) => ({ section: { ...s.section, ...patch } })),
  setIndoor: (patch) => set((s) => ({ indoor: { ...s.indoor, ...patch } })),
  setBuilding: (patch) => set((s) => ({ building: { ...s.building, ...patch } })),
}));
