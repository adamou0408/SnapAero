import type { RawMetrics, Silhouette } from '@snapaero/schema';
import { useEffect, useRef } from 'react';
import { loadImage } from '../scene/samples';
import { sectionScene } from '../scene/section';
import { SimSession } from '../sim/session';
import type { SectionLayer } from '../state';
import { SectionPainter } from './section-painter';

/** 一條側面風洞：自己的 worker、自己的畫布。流場不經過 React。 */
export function SectionLane(p: {
  shape: Silhouette;
  layer: SectionLayer;
  compact: boolean;
  onMetrics: (m: RawMetrics | null) => void;
  onError: (message: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef(p.layer);
  layer.current = p.layer;
  const report = useRef(p);
  report.current = p;
  const { shape, compact } = p;

  useEffect(() => {
    const cv = canvas.current!;
    const painter = new SectionPainter(cv);
    const sim = new SimSession();
    sim.onError = (m) => report.current.onError(m);
    let raf = 0;
    let seen = 0;
    let told = 0;
    let size = '';
    let alive = true;
    if (shape.sourceImage)
      loadImage(shape.sourceImage.uri).then(
        (img) => alive && painter.setPhoto(img, shape),
        () => {},
      );
    const start = () => {
      const { clientWidth: w, clientHeight: h } = cv;
      if (!w || !h || size === `${w}x${h}`) return;
      size = `${w}x${h}`;
      painter.reset();
      seen = 0;
      report.current.onMetrics(null);
      // 係數與相對流場不隨風速改變，所以用固定風速計算，風速滑桿只換算顯示數字
      sim.start(sectionScene(shape, 100, compact), w / h);
    };
    const watch = new ResizeObserver(start);
    watch.observe(cv);
    start();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      sim.pump(compact ? 11 : 13);
      if (!sim.frame || sim.version === seen) return;
      seen = sim.version;
      painter.draw(sim.frame, layer.current);
      if (now - told > 400) {
        told = now;
        report.current.onMetrics(sim.metrics);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      watch.disconnect();
      sim.dispose();
    };
  }, [shape, compact]);

  return <canvas ref={canvas} className="block h-full w-full" />;
}
