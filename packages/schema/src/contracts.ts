/// <reference types="@webgpu/types" />
import { z } from 'zod';

// 座標：x 為順風（directionDeg = 0 時）、y 向上、z 為側向，右手系，因此 +z 是面向下風時的右手邊。

export const AssetRef = z.object({
  /** 上傳前是 blob: 網址，上傳後是 API 回傳的網址。 */
  uri: z.string(),
  mimeType: z.string(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});
export type AssetRef = z.infer<typeof AssetRef>;

/**
 * 2D 側面輪廓。mask[x + width * y]，第 0 列是影像「最上方」，1 為實體。
 * 風由左邊進入；groundY 是第一個地面列，該列以下不含實體，null 表示懸空。
 */
export const Silhouette = z
  .object({
    mask: z.instanceof(Uint8Array),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    metersPerPixel: z.number().positive(),
    groundY: z.number().int().nonnegative().nullable(),
    /** 去背後的透明 PNG，尺寸與 mask 完全相同。 */
    sourceImage: AssetRef.optional(),
  })
  .refine((s) => s.mask.length === s.width * s.height, 'mask 長度必須等於 width × height');
export type Silhouette = z.infer<typeof Silhouette>;

export const Material = z.object({
  name: z.string(),
  /** 日照反射率 0–1。 */
  albedo: z.number().min(0).max(1),
  emissivity: z.number().min(0).max(1).optional(),
  /** 指定時直接採用，不再由日照估算。 */
  surfaceTempC: z.number().optional(),
  heatFluxWm2: z.number().optional(),
  /** 0–1，未指定為實體。保留給樹木等透風材質，sim-core 尚未支援，會拒絕大於 0 的值。 */
  porosity: z.number().min(0).max(1).optional(),
});
export type Material = z.infer<typeof Material>;

/**
 * 3D 實體。occupancy 用 cellIndex()：x 最快、再 y、再 z；0 為空氣，其餘為材質代碼。
 * origin 是格子 (0,0,0) 的最小角，地表為 y = 0，地表以下可以有實體地面層。
 */
export const VoxelGrid = z
  .object({
    occupancy: z.instanceof(Uint8Array),
    size: z.tuple([z.number().int().positive(), z.number().int().positive(), z.number().int().positive()]),
    voxelSize: z.number().positive(),
    origin: z.tuple([z.number(), z.number(), z.number()]),
    materials: z.record(z.coerce.number(), Material),
    /** 位於 x = z = 0 的經緯度；northAngleDeg 是 +x 軸的羅盤方位（正北起順時針，90 = 朝東）。 */
    geo: z.object({ lat: z.number(), lon: z.number(), northAngleDeg: z.number() }).optional(),
  })
  .refine((v) => v.occupancy.length === v.size[0] * v.size[1] * v.size[2], 'occupancy 長度與 size 不符');
export type VoxelGrid = z.infer<typeof VoxelGrid>;

export const Thermal = z.object({
  enabled: z.boolean(),
  /** 指定時整片地表固定為此溫度；未指定則由日照、陰影與材質估算。 */
  groundTempC: z.number().optional(),
  sunElevationDeg: z.number().optional(),
  /** 太陽所在方向：由 +x 軸轉向 +z 軸的角度。 */
  sunAzimuthDeg: z.number().optional(),
  /** 日照強度比例，1 = 晴空，0 = 無日照。 */
  sunFactor: z.number().min(0).max(1).optional(),
});
export type Thermal = z.infer<typeof Thermal>;

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);

/**
 * 室內通風。geometry 裡牆外全部是實體，只有開著的對外門窗是空氣；
 * 風壓由窗外風速、風向與開口朝向換算，air.temperatureC 是室外氣溫。
 */
export const Indoor = z.object({
  /** 開著的對外開口，outward 是朝外的水平單位方向 [x, z]。 */
  vents: z.array(z.object({ min: Vec3, max: Vec3, outward: z.tuple([z.number(), z.number()]) })),
  /** 對外玻璃的範圍（不論開關），日照由此進入。 */
  glazing: z.array(z.object({ min: Vec3, max: Vec3 })),
  startTempC: z.number(),
  /** 牆、地板、天花板沒有曬到太陽時的溫度。 */
  wallTempC: z.number(),
});
export type Indoor = z.infer<typeof Indoor>;

export const Scene = z.object({
  kind: z.enum(['2d-section', '3d-object', '3d-urban', '3d-indoor']),
  /** kind 為 3d-indoor 時必填。 */
  indoor: Indoor.optional(),
  geometry: z.union([Silhouette, VoxelGrid]),
  wind: z.object({
    /** 公尺每秒；log-law 時為離地 10 公尺的風速。 */
    speed: z.number().positive(),
    /** 風吹「去」的方向：由 +x 軸轉向 +z 軸的角度，0 = 沿 +x。2D 固定為 0。 */
    directionDeg: z.number(),
    profile: z.enum(['uniform', 'log-law']),
  }),
  air: z.object({ temperatureC: z.number(), kinematicViscosity: z.number().positive() }),
  /** 2D 專用：地面是否隨風移動（模擬車子在路上行駛）。預設 true。 */
  movingGround: z.boolean().optional(),
  thermal: Thermal.optional(),
  quality: z.enum(['preview', 'standard', 'high']),
});
export type Scene = z.infer<typeof Scene>;

// 以下是執行期物件，帶有 GPU 資源或函式，因此只有型別、沒有 Zod 驗證。

export type FieldHandle =
  | { kind: 'gpu'; texture: GPUTexture; format: GPUTextureFormat }
  | { kind: 'cpu'; data: Float32Array; components: 1 | 2 | 3 };

/** 受熱表面，每筆是一個面，供畫外牆與地表溫度。position 為面中心（公尺，世界座標），normal 指向空氣。 */
export interface SurfaceField {
  count: number;
  position: Float32Array;
  normal: Float32Array;
  temperatureC: Float32Array;
}

/**
 * 流場快照。cpu 資料用 cellIndex()，y = 0 是最下面一格（2D 也一樣，與影像上下相反）。
 * step() 之後內容可能被覆寫，需要保留請自行複製。
 */
export interface FieldFrame {
  dims: 2 | 3;
  size: [number, number, number];
  cellSize: number;
  /** 格子 (0,0,0) 最小角的世界座標（公尺）。2D 以物體左下角為原點。 */
  origin: [number, number, number];
  time: number;
  velocity: FieldHandle;
  /** 相對於自由流的壓力 (Pa)。 */
  pressure: FieldHandle;
  temperature?: FieldHandle;
  /** 1 為實體。 */
  solid: FieldHandle;
  surface?: SurfaceField;
}

export interface SolverInfo {
  backend: 'webgpu' | 'cpu';
  size: [number, number, number];
  cellSize: number;
  /** 每個 step 代表的模擬秒數；時間步會變動時為目前估計值。 */
  secondsPerStep: number;
}

export interface RawMetrics {
  /** 0–1，風走過整個計算範圍後為 1，之後的平均值才有意義。 */
  warmup: number;
  stable: boolean;
  /** 2D：每單位深度的受力係數，以物體迎風高度為基準的時間平均。 */
  dragCoefficient?: number;
  liftCoefficient?: number;
  /** 2D：物體後方 1.5 倍物高範圍內平均少掉的風速比例。 */
  wakeLossPct?: number;
  /** 室內：每小時換氣次數（室外空氣流入量 ÷ 室內體積）。 */
  airChangesPerHour?: number;
}

export interface SolverBackend {
  init(scene: Scene, device?: GPUDevice): Promise<SolverInfo>;
  step(substeps: number): void;
  /** 最新的流場。GPU 解算器的 cpu 資料是最近一次 probe() 讀回的內容。 */
  fields(): FieldFrame;
  probe(): Promise<RawMetrics>;
  dispose(): void;
}

export const Metrics = z.object({
  settled: z.boolean(),
  dragCoefficient: z.number().optional(),
  liftCoefficient: z.number().optional(),
  wakeLossPct: z.number().optional(),
  comfortClass: z.enum(['A', 'B', 'C', 'D', 'E']).optional(),
  temperatureRangeC: z.tuple([z.number(), z.number()]).optional(),
  disclaimer: z.enum(['2d-section', '3d-coarse', '3d-high']),
});
export type Metrics = z.infer<typeof Metrics>;

export const JobType = z.enum(['segment-hq', 'image-to-3d', 'city-voxels', 'solve-3d']);
export type JobType = z.infer<typeof JobType>;
