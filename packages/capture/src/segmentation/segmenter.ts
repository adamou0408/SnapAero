import type { Point, Size } from '../core/geometry.ts';
import type { SoftMask } from '../core/mask.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

/**
 * Google's MagicTouch, 6.2 MB. The newer 30 MB `interactive_segmenter_v2`
 * has slightly cleaner edges but took about 7 s per tap on CPU in our test,
 * against about 0.3 s for this one.
 */
export const DEFAULT_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite';

/** Anything that turns a tap into a mask. Swap in a cloud model behind this. */
export interface Segmenter {
  load(onProgress?: (fraction: number) => void): Promise<void>;
  setImage(source: ImageBitmapSource & Size): Promise<void>;
  /** `point` is in image pixels. The mask has the image's size. */
  segment(point: Point): Promise<SoftMask>;
  dispose(): void;
}

export class MediaPipeSegmenter implements Segmenter {
  #worker: Worker;
  #modelUrl: string;
  #size: Size | null = null;
  #nextId = 0;
  #pending = new Map<number, { resolve(m: SoftMask): void; reject(e: Error): void }>();
  #loading: Promise<void> | null = null;
  #settleLoad: { resolve(): void; reject(e: Error): void } | null = null;
  #onProgress: ((fraction: number) => void) | undefined;

  constructor(modelUrl: string = DEFAULT_MODEL_URL) {
    this.#modelUrl = modelUrl;
    this.#worker = new Worker(new URL('./segmenter.worker.ts', import.meta.url), { type: 'module' });
    this.#worker.onmessage = (e: MessageEvent<WorkerResponse>) => this.#receive(e.data);
    this.#worker.onerror = (e) => this.#failAll(new Error(e.message || 'segmentation worker failed'));
  }

  load(onProgress?: (fraction: number) => void): Promise<void> {
    this.#onProgress = onProgress;
    this.#loading ??= new Promise<void>((resolve, reject) => {
      this.#settleLoad = { resolve, reject };
      this.#send({ type: 'load', modelUrl: this.#modelUrl });
    }).catch((e) => {
      this.#loading = null; // allow a retry
      throw e;
    });
    return this.#loading;
  }

  async setImage(source: ImageBitmapSource & Size): Promise<void> {
    const bitmap = await createImageBitmap(source);
    this.#size = { width: source.width, height: source.height };
    this.#send({ type: 'image', bitmap }, [bitmap]);
  }

  segment(point: Point): Promise<SoftMask> {
    const size = this.#size;
    if (!size) return Promise.reject(new Error('setImage must be called first'));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#send({ type: 'segment', id, x: point.x / size.width, y: point.y / size.height });
    });
  }

  dispose(): void {
    this.#worker.terminate();
    this.#failAll(new Error('segmenter disposed'));
  }

  #send(m: WorkerRequest, transfer: Transferable[] = []): void {
    this.#worker.postMessage(m, transfer);
  }

  #failAll(error: Error): void {
    this.#settleLoad?.reject(error);
    for (const p of this.#pending.values()) p.reject(error);
    this.#pending.clear();
  }

  #receive(m: WorkerResponse): void {
    switch (m.type) {
      case 'progress':
        this.#onProgress?.(m.total ? m.loaded / m.total : 0);
        break;
      case 'ready':
        this.#settleLoad?.resolve();
        break;
      case 'load-error':
        this.#settleLoad?.reject(new Error(m.message));
        break;
      case 'mask':
        this.#pending.get(m.id)?.resolve({ width: m.width, height: m.height, data: m.data });
        this.#pending.delete(m.id);
        break;
      case 'segment-error':
        this.#pending.get(m.id)?.reject(new Error(m.message));
        this.#pending.delete(m.id);
        break;
    }
  }
}
