import type { FieldFrame, RawMetrics, Silhouette } from '@snapaero/schema';
import { useEffect, useRef } from 'react';
import { buildingScene } from '../scene/building';
import { SimSession } from '../sim/session';
import type { AppState } from '../state';

/** 建築 3D 舞台：在 worker 裡跑風場，畫面由 @snapaero/viz 負責。 */
export function UrbanStage(p: {
  facade: Silhouette;
  settings: AppState['building'];
  onFrame: (f: FieldFrame, m: RawMetrics | null) => void;
  onError: (message: string) => void;
}) {
  const report = useRef(p);
  report.current = p;
  const { layer: _layer, ...physics } = p.settings;
  const key = JSON.stringify(physics);

  // biome-ignore lint/correctness/useExhaustiveDependencies: key 代表所有會改變物理條件的設定
  useEffect(() => {
    const sim = new SimSession();
    sim.onError = (m) => report.current.onError(m);
    // 拖動滑桿時等停下來再重算
    const wait = setTimeout(() => sim.start(buildingScene(p.facade, report.current.settings)), 200);
    let raf = 0;
    let seen = 0;
    let told = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      sim.pump(20);
      if (!sim.frame || sim.version === seen) return;
      seen = sim.version;
      if (now - told > 700) {
        told = now;
        report.current.onFrame(sim.frame, sim.metrics);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      clearTimeout(wait);
      cancelAnimationFrame(raf);
      sim.dispose();
    };
  }, [p.facade, key]);

  return <div className="h-full w-full bg-[#2b1f44]" />;
}
