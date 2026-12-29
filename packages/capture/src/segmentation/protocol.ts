export type WorkerRequest =
  | { type: 'load'; modelUrl: string }
  | { type: 'image'; bitmap: ImageBitmap }
  | { type: 'segment'; id: number; x: number; y: number };

export type WorkerResponse =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready' }
  | { type: 'load-error'; message: string }
  | { type: 'mask'; id: number; width: number; height: number; data: Uint8Array<ArrayBuffer> }
  | { type: 'segment-error'; id: number; message: string };
