import type { Camera, Scene, WebGPURenderer } from 'three/webgpu';
import { createRenderer } from './renderer.ts';

/** What SectionView and UrbanView have in common. */
export interface StageView {
  readonly scene: Scene;
  readonly camera: Camera;
  resize(aspect: number): void;
  update(renderer: WebGPURenderer, seconds: number): void;
  dispose(): void;
}

/** Owns the canvas: renderer, size and the animation loop. Mount one per canvas. */
export class Stage {
  readonly renderer: WebGPURenderer;
  /** Runs before each drawn frame; hand new solver output to the view here. */
  onFrame?: (seconds: number) => void;
  private readonly canvas: HTMLCanvasElement;
  private readonly observer: ResizeObserver;
  private view: StageView | null = null;
  private last = 0;

  /** Rejects with WebGPUUnavailableError when the device cannot run it. */
  static async create(
    canvas: HTMLCanvasElement,
    options: { device?: GPUDevice; pixelRatio?: number } = {},
  ): Promise<Stage> {
    return new Stage(canvas, await createRenderer({ canvas, ...options }));
  }

  private constructor(canvas: HTMLCanvasElement, renderer: WebGPURenderer) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(canvas);
  }

  /** Show a view, disposing the previous one. */
  show(view: StageView): void {
    this.view?.dispose();
    this.view = view;
    this.fit();
  }

  start(): void {
    this.last = 0;
    this.renderer.setAnimationLoop((now: number) => {
      const seconds = this.last ? (now - this.last) / 1000 : 0;
      this.last = now;
      this.draw(seconds);
    });
  }

  stop(): void {
    this.renderer.setAnimationLoop(null);
  }

  /** Draw one frame now; `start` calls this for you. */
  draw(seconds: number): void {
    this.advance(seconds);
    if (!this.view) return;
    this.renderer.render(this.view.scene, this.view.camera);
  }

  /** Move the flow on without drawing, for example to pre-fill the trails. */
  advance(seconds: number): void {
    this.onFrame?.(seconds);
    this.view?.update(this.renderer, seconds);
  }

  dispose(): void {
    this.stop();
    this.observer.disconnect();
    this.view?.dispose();
    this.view = null;
    this.renderer.dispose();
  }

  private fit(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.view?.resize(w / h);
  }
}
