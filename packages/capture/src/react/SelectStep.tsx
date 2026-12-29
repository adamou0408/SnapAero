import { useMemo, useRef, useState } from 'react';
import { composeEdits, type Edit, removalHitsSubject } from '../core/edits.ts';
import type { Point } from '../core/geometry.ts';
import { cleanMask, maskArea, type SoftMask, THRESHOLD } from '../core/mask.ts';
import type { Photo } from '../core/photo.ts';
import type { LoadState } from './CaptureFlow.tsx';
import { selectionOverlay } from './canvas.ts';
import type { CaptureMessages } from './messages.ts';
import { Stage } from './Stage.tsx';

type Tool = 'add' | 'remove' | 'paint' | 'erase';
const TOOLS: Tool[] = ['add', 'remove', 'paint', 'erase'];

export function SelectStep(props: {
  t: CaptureMessages;
  hidden: boolean;
  photo: Photo;
  load: LoadState;
  segment: (p: Point) => Promise<SoftMask>;
  onRetryLoad: () => void;
  onBack: () => void;
  onNext: (mask: SoftMask) => void;
}) {
  const { t, hidden, photo, load, segment, onRetryLoad, onBack, onNext } = props;
  const [edits, setEdits] = useState<Edit[]>([]);
  const [tool, setTool] = useState<Tool>('add');
  const [brush, setBrush] = useState(18); // CSS-independent: image pixels at 1600 px
  const [busyAt, setBusyAt] = useState<Point | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);

  const mask = useMemo(() => composeEdits(photo, edits), [photo, edits]);
  const area = useMemo(() => maskArea(mask), [mask]);
  const overlay = useMemo(() => (area ? selectionOverlay(mask) : null), [mask, area]);
  const painting = tool === 'paint' || tool === 'erase';
  const radius = (brush * Math.max(photo.width, photo.height)) / 1600;

  const tap = async (p: Point) => {
    if (painting || busy.current || load.status === 'failed') return;
    const mode = tool === 'remove' ? 'remove' : 'add';
    busy.current = true;
    setBusyAt(p);
    setNotice(null);
    try {
      const result = await segment(p);
      const hit = result.data[Math.floor(p.y) * result.width + Math.floor(p.x)]! >= THRESHOLD;
      if (!hit && maskArea(result) < 50) setNotice(t.select.nothing);
      else if (mode === 'remove' && removalHitsSubject(mask, result, edits)) setNotice(t.select.hitsSubject);
      else setEdits((list) => [...list, { kind: 'ai', mode, seed: p, mask: result }]);
    } catch {
      setNotice(t.select.failed);
    } finally {
      busy.current = false;
      setBusyAt(null);
    }
  };

  let status = area ? t.select.more : t.select.start;
  if (painting) status = t.select[tool];
  if (load.status === 'failed' && !painting) status = t.select.loadFailed;
  else if (notice) status = notice;
  else if (load.status === 'loading' && !painting && (busyAt || !area))
    status = t.select.loading(Math.round(load.progress * 100));
  else if (busyAt) status = t.select.working;

  return (
    <div className="sac-step" hidden={hidden}>
      <Stage
        label={t.steps.select}
        size={photo}
        layers={[photo.canvas, overlay]}
        onTap={tap}
        brushRadius={painting ? radius : null}
        brushColor={tool === 'erase' ? '#ff6b81' : '#3ddc97'}
        onStroke={(points) => {
          setNotice(null);
          setEdits((list) => [...list, { kind: 'brush', mode: tool === 'erase' ? 'remove' : 'add', points, radius }]);
        }}
      >
        {(toScreen) => {
          if (!busyAt) return null;
          const s = toScreen(busyAt);
          return <span className="sac-pulse" style={{ transform: `translate(${s.x}px, ${s.y}px)` }} />;
        }}
      </Stage>
      <div className="sac-panel">
        <div className="sac-status" role="status">
          <span>{status}</span>
          {load.status === 'failed' && (
            <button type="button" className="sac-link" onClick={onRetryLoad}>
              {t.retry}
            </button>
          )}
        </div>
        <fieldset className="sac-segmented" aria-label={t.steps.select}>
          {TOOLS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={tool === k}
              onClick={() => {
                setTool(k);
                setNotice(null);
              }}
            >
              {t.select.tools[k]}
            </button>
          ))}
        </fieldset>
        {painting && (
          <label className="sac-slider">
            <span>{t.select.brush}</span>
            <input type="range" min={4} max={60} value={brush} onChange={(e) => setBrush(Number(e.target.value))} />
          </label>
        )}
        <div className="sac-actions">
          <button type="button" className="sac-button sac-quiet" onClick={onBack}>
            {t.back}
          </button>
          <button
            type="button"
            className="sac-button sac-quiet"
            disabled={!edits.length}
            onClick={() => {
              setEdits((l) => l.slice(0, -1));
              setNotice(null);
            }}
          >
            {t.undo}
          </button>
          <button
            type="button"
            className="sac-button sac-primary"
            disabled={!area || !!busyAt}
            onClick={() => onNext(cleanMask(mask))}
          >
            {t.next}
          </button>
        </div>
      </div>
    </div>
  );
}
