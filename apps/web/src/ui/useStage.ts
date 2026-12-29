import { Stage, WebGPUUnavailableError } from '@snapaero/viz';
import i18n from 'i18next';
import { type RefObject, useEffect, useRef, useState } from 'react';

/** 在 canvas 上建立 WebGPU 舞台；GPU 失效時重建，最多三次。 */
export function useStage(canvas: RefObject<HTMLCanvasElement | null>, onError: (message: string) => void) {
  const report = useRef(onError);
  report.current = onError;
  const [stage, setStage] = useState<Stage | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [unsupported, setUnsupported] = useState(false);
  useEffect(() => {
    let alive = true;
    let made: Stage | null = null;
    Stage.create(canvas.current!).then(
      (s) => {
        if (!alive) return s.dispose();
        made = s;
        // 手機切到背景或 GPU 重置後畫布會失效，重建一次；連續失敗就交給使用者重開
        const lost = s.renderer.onDeviceLost.bind(s.renderer);
        s.renderer.onDeviceLost = (info) => {
          lost(info);
          if (!alive) return;
          if (attempt < 3) setAttempt(attempt + 1);
          else report.current(i18n.t('building.lost'));
        };
        setStage(s);
      },
      (e) => (e instanceof WebGPUUnavailableError ? setUnsupported(true) : report.current(String(e))),
    );
    return () => {
      alive = false;
      setStage(null);
      made?.dispose();
    };
  }, [attempt, canvas]);
  return { stage, unsupported };
}
