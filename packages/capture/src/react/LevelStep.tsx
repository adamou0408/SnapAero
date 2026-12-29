import { useMemo, useState } from 'react';
import type { Point, Quad } from '../core/geometry.ts';
import { detectGroundLine, maskBounds, type SoftMask } from '../core/mask.ts';
import type { Photo } from '../core/photo.ts';
import { type Rectified, RectifyError, rectify } from '../core/rectify.ts';
import type { CaptureMode } from './CaptureFlow.tsx';
import { selectionOverlay } from './canvas.ts';
import type { CaptureMessages } from './messages.ts';
import { Handle, Stage } from './Stage.tsx';

const parseMeters = (s: string): number | undefined => {
  const n = Number(s.replace(',', '.'));
  return n > 0 && Number.isFinite(n) ? n : undefined;
};

export function LevelStep(props: {
  t: CaptureMessages;
  mode: CaptureMode;
  hidden: boolean;
  photo: Photo;
  mask: SoftMask;
  onBack: () => void;
  onNext: (r: Rectified) => void;
}) {
  const { t, mode, hidden, photo, mask, onBack, onNext } = props;
  const [line, setLine] = useState<[Point, Point]>(() => detectGroundLine(mask)!);
  const [floating, setFloating] = useState(false);
  const [corners, setCorners] = useState(mode === 'facade');
  const [quad, setQuad] = useState<Quad>(() => {
    const b = maskBounds(mask)!;
    // A facade is itself the rectangle; on an object it is some part of the side.
    const inset = mode === 'facade' ? 0 : 0.2;
    const dx = (b.maxX - b.minX) * inset;
    const dy = (b.maxY - b.minY) * inset;
    return [
      { x: b.minX + dx, y: b.minY + dy },
      { x: b.maxX - dx, y: b.minY + dy },
      { x: b.maxX - dx, y: b.maxY - dy },
      { x: b.minX + dx, y: b.maxY - dy },
    ];
  });
  const [width, setWidth] = useState('');
  const [height, setHeight] = useState('');
  const [error, setError] = useState<string | null>(null);
  const overlay = useMemo(() => selectionOverlay(mask), [mask]);

  const next = () => {
    const widthM = parseMeters(width);
    const heightM = parseMeters(height);
    try {
      onNext(
        rectify({
          image: photo.pixels(),
          mask,
          // On a facade the bottom edge of the rectangle is the ground.
          levelLine: mode === 'facade' && corners ? [quad[3], quad[2]] : line,
          floating,
          perspective: corners ? { quad, focal: photo.focal, ...(widthM && heightM ? { widthM, heightM } : {}) } : null,
        }),
      );
    } catch (e) {
      if (!(e instanceof RectifyError)) throw e;
      setError(t.rectifyError[e.code]);
    }
  };

  const hint = corners
    ? mode === 'facade'
      ? t.level.facade
      : t.level.corners
    : floating
      ? t.level.floating
      : t.level.ground;
  return (
    <div className="sac-step" hidden={hidden}>
      <Stage label={t.steps.level} size={photo} layers={[photo.canvas, overlay]} inset={24}>
        {(toScreen, view) => {
          const [a, b] = [toScreen(line[0]), toScreen(line[1])];
          const len = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
          const ext = { x: ((b.x - a.x) / len) * 1000, y: ((b.y - a.y) / len) * 1000 };
          const common = { view, toScreen, bounds: photo, magnify: photo.canvas };
          return (
            <>
              <svg className="sac-lines" aria-hidden="true">
                {!corners && (
                  <>
                    <line
                      className="sac-ground-ext"
                      x1={a.x - ext.x}
                      y1={a.y - ext.y}
                      x2={b.x + ext.x}
                      y2={b.y + ext.y}
                    />
                    <line className="sac-ground" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                  </>
                )}
                {corners && (
                  <polygon
                    className="sac-quad"
                    points={quad
                      .map(toScreen)
                      .map((p) => `${p.x},${p.y}`)
                      .join(' ')}
                  />
                )}
              </svg>
              {corners
                ? quad.map((p, i) => (
                    <Handle
                      key={t.level.cornerNames[i]}
                      {...common}
                      at={p}
                      label={t.level.cornerNames[i]!}
                      onMove={(to) => {
                        setError(null);
                        setQuad((q) => q.map((c, j) => (j === i ? to : c)) as Quad);
                      }}
                    />
                  ))
                : line.map((p, i) => (
                    <Handle
                      key={i === 0 ? 'left' : 'right'}
                      {...common}
                      at={p}
                      label={i === 0 ? t.level.leftPoint : t.level.rightPoint}
                      onMove={(to) => {
                        setError(null);
                        setLine((l) => (i === 0 ? [to, l[1]] : [l[0], to]));
                      }}
                    />
                  ))}
            </>
          );
        }}
      </Stage>
      <div className="sac-panel">
        <div className={error ? 'sac-status sac-error' : 'sac-status'} role="status">
          {error ?? hint}
        </div>
        <div className="sac-toggles">
          <Toggle
            label={t.level.perspective}
            on={corners}
            set={(v) => {
              setError(null);
              setCorners(v);
            }}
          />
          {mode === 'object' && <Toggle label={t.level.isFloating} on={floating} set={setFloating} />}
        </div>
        {corners && (
          <fieldset className="sac-rect">
            <label>
              {t.level.rectWidth}
              <input inputMode="decimal" value={width} onChange={(e) => setWidth(e.target.value)} /> m
            </label>
            <label>
              {t.level.rectHeight}
              <input inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} /> m
            </label>
            <p className="sac-note">{t.level.optional}</p>
          </fieldset>
        )}
        <div className="sac-actions">
          <button type="button" className="sac-button sac-quiet" onClick={onBack}>
            {t.back}
          </button>
          <button type="button" className="sac-button sac-primary" onClick={next}>
            {t.next}
          </button>
        </div>
      </div>
    </div>
  );
}

function Toggle({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="sac-toggle" onClick={() => set(!on)}>
      <span>{label}</span>
      <i aria-hidden="true" />
    </button>
  );
}
