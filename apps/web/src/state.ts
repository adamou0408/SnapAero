import type { Season } from '@snapaero/analysis';
import type { Silhouette } from '@snapaero/schema';
import { create } from 'zustand';

export type { Season };
export type Mode = 'section' | 'building';
export type SectionLayer = 'wake' | 'speed' | 'pressure';

export interface AppState {
  mode: Mode;
  capturing: boolean;
  /** 使用者拍的照片；null 表示用示範圖。 */
  object: Silhouette | null;
  facade: Silhouette | null;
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
  section: { speedKmh: 110, compare: false, reversed: false, layer: 'wake' },
  building: {
    windMs: 2,
    windFromDeg: 0,
    airC: 32,
    hour: 14,
    season: 'summer',
    facingDeg: 180,
    depthM: 12,
    layer: 'temperature',
  },
  set: (patch) => set(patch),
  setSection: (patch) => set((s) => ({ section: { ...s.section, ...patch } })),
  setBuilding: (patch) => set((s) => ({ building: { ...s.building, ...patch } })),
}));
