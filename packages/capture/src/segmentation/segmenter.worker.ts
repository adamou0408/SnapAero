/// <reference lib="webworker" />
import { InteractiveSegmenter } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

declare const self: DedicatedWorkerGlobalScope;

const CACHE = 'snapaero-models-v1';
const SIZE_HEADER = 'x-snapaero-size';
const post = (m: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(m, transfer);

let segmenter: InteractiveSegmenter | null = null;
let image: ImageBitmap | null = null;

/** Downloads once, then serves from Cache Storage so the app works offline. */
async function fetchModel(url: string): Promise<Uint8Array<ArrayBuffer>> {
  // Cache Storage is missing on plain http and in some private windows.
  const cache = await self.caches?.open(CACHE).catch(() => null);
  const hit = await cache?.match(url);
  if (hit) {
    // A worker stopped halfway through `put` can leave a truncated entry behind.
    const bytes = new Uint8Array(await hit.arrayBuffer());
    if (bytes.length > 0 && bytes.length === Number(hit.headers.get(SIZE_HEADER))) return bytes;
    await cache?.delete(url);
  }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`model download failed: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  const reader = res.body.getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    chunks.push(r.value);
    loaded += r.value.length;
    post({ type: 'progress', loaded, total });
  }
  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  const headers = { [SIZE_HEADER]: String(bytes.length) };
  await cache?.put(url, new Response(bytes, { headers })).catch(() => undefined);
  return bytes;
}

async function handle(msg: WorkerRequest): Promise<void> {
  if (msg.type === 'load') {
    try {
      const bytes = await fetchModel(msg.modelUrl);
      // tasks-vision 0.10.35 loses the model when given `modelAssetBuffer` here.
      const modelAssetPath = URL.createObjectURL(new Blob([bytes]));
      segmenter = await InteractiveSegmenter.createFromOptions(
        { wasmLoaderPath, wasmBinaryPath },
        { baseOptions: { modelAssetPath, delegate: 'CPU' }, outputConfidenceMasks: true, outputCategoryMask: false },
      );
      URL.revokeObjectURL(modelAssetPath);
      post({ type: 'ready' });
    } catch (e) {
      post({ type: 'load-error', message: String(e) });
    }
  } else if (msg.type === 'image') {
    image?.close();
    image = msg.bitmap;
  } else {
    try {
      if (!segmenter || !image) throw new Error('segmenter is not ready');
      const result = segmenter.segment(image, { keypoint: { x: msg.x, y: msg.y } });
      const mask = result.confidenceMasks?.[0];
      if (!mask) throw new Error('model returned no mask');
      const soft = mask.getAsFloat32Array();
      const data = new Uint8Array(soft.length);
      for (let i = 0; i < soft.length; i++) data[i] = Math.round(soft[i]! * 255);
      const { width, height } = mask;
      result.close();
      post({ type: 'mask', id: msg.id, width, height, data }, [data.buffer]);
    } catch (e) {
      post({ type: 'segment-error', id: msg.id, message: String(e) });
    }
  }
}

// One message at a time, in order.
let queue = Promise.resolve();
self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  queue = queue.then(() => handle(e.data));
};
