import type { Season } from '@snapaero/analysis';
import type { TriangleMesh } from '@snapaero/geometry';
import type { Silhouette } from '@snapaero/schema';
import { create } from 'zustand';

export type { Season };
export type Mode = 'section' | 'building';
export type SectionLayer = 'wake' | 'speed' | 'pressure';

export interface BuildingModel {
  name: string;
  mesh: TriangleMesh;
}

export interface AppState {
  mode: Mode;
  capturing: boolean;
  /** 使用者拍的照片；null 表示用示範圖。 */
  object: Silhouette | null;
  facade: Silhouette | null;
  /** 使用者上傳的 GLB；有值時取代照片。 */
  model: BuildingModel | null;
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
  set: (patch: Partial<Omit<AppState, 'set' | 'setSection' | 'setBuilding'>>) => void;
  setSection: (patch: Partial<AppState['section']>) => void;
  setBuilding: (patch: Partial<AppState['building']>) => void;
}

export const useApp = create<AppState>((set) => ({
  mode: 'section',
  capturing: false,
  object: null,
  facade: null,
  model: null,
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
  setBuilding: (patch) => set((s) => ({ building: { ...s.building, ...patch } })),
}));
