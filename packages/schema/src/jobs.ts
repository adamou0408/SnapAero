import { z } from 'zod';
import type { AssetRef } from './contracts';

/** city-voxels 的輸入。位置屬於個人資料：送出前必須取得使用者同意，伺服器不寫入紀錄或資料庫。 */
export const CityVoxelsInput = z.strictObject({
  lat: z.number().min(-85).max(85),
  lon: z.number().min(-180).max(180),
  /** 方形街區邊長的一半，公尺。 */
  radius: z.number().min(50).max(1000).default(250),
  voxelSize: z.number().min(1).max(20).default(4),
  /** 氣象慣例的風向：270 為西風。回傳的格子會轉到讓風沿 +x 吹。 */
  windFromDeg: z.number().min(0).max(360).default(270),
  /** 相機面對的羅盤方位，用來找出照片裡的那棟建築。 */
  headingDeg: z.number().min(0).max(360).optional(),
  /** 樹木會帶 porosity，sim-core 支援前請維持 false。 */
  trees: z.boolean().default(false),
});
export type CityVoxelsInput = z.infer<typeof CityVoxelsInput>;

/** 第一階段只有 city-voxels；image-to-3d 與 solve-3d 在第二階段加入。 */
export const JobRequest = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('city-voxels'), input: CityVoxelsInput }),
]);
export type JobRequest = z.infer<typeof JobRequest>;

export interface Job {
  id: string;
  type: JobRequest['type'];
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  /** 0–1。 */
  progress: number;
  result?: AssetRef;
  error?: string;
}
