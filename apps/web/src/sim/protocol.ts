import type { RawMetrics, Scene, SolverInfo, SurfaceField } from '@snapaero/schema';

export type ToWorker =
  | { type: 'init'; id: number; scene: Scene; aspect?: number }
  /** budgetMs：這次最多花多少時間推進模擬。 */
  | { type: 'step'; id: number; budgetMs: number; recycle?: FieldBuffers };

export interface FieldBuffers {
  velocity: Float32Array;
  pressure: Float32Array;
  temperature?: Float32Array;
}
export interface FrameMessage extends FieldBuffers {
  time: number;
  metrics: RawMetrics;
}
export type FromWorker =
  | {
      type: 'ready';
      id: number;
      info: SolverInfo;
      dims: 2 | 3;
      origin: [number, number, number];
      solid: Float32Array;
      surface?: SurfaceField;
    }
  | ({ type: 'frame'; id: number } & FrameMessage)
  | { type: 'error'; id: number; message: string };
