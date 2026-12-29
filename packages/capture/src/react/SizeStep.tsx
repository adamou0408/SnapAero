import { useMemo, useState } from 'react';
import { distance, type Point } from '../core/geometry.ts';
import { binaryBounds, type Rectified } from '../core/rectify.ts';
import type { CaptureMode } from './CaptureFlow.tsx';
import { toCanvas } from './canvas.ts';
import type { CaptureMessages } from './messages.ts';
import { Handle, Stage } from './Stage.tsx';

type Mode = 'length' | 'height' | 'custom';

export function SizeStep(props: {
  t: CaptureMessages;
  mode: CaptureMode;
  rectified: Rectified;
  onFlip: () => void;
  onBack: () => void;
  onDone: (metersPerPixel: number) => Promise<void>;
}) {
  const { t, mode: captureMode, rectified: r, onFlip, onBack, onDone } = props;
  const canvas = useMemo(() => toCanvas(r.image), [r]);
  const b = useMemo(() => binaryBounds(r.mask, r.width, r.height)!, [r]);
  const lengthPx = b.maxX - b.minX + 1;
  const heightPx = b.maxY - b.minY + 1;
  const [mode, setMode] = useState<Mode>(captureMode === 'facade' ? 'height' : 'length');
  const [custom, setCustom] = useState<[Point, Point]>([
    { x: b.minX + lengthPx * 0.25, y: b.minY + heightPx / 2 },
    { x: b.minX + lengthPx * 0.75, y: b.minY + heightPx / 2 },
  ]);
  const [text, setText] = useState(
    r.metersPerPixel ? (r.metersPerPixel * (captureMode === 'facade' ? heightPx : lengthPx)).toFixed(2) : '',
  );
  const [saving, setSaving] = useState(false);

  const span = mode === 'length' ? lengthPx : mode === 'height' ? heightPx : distance(custom[0], custom[1]);
  const meters = Number(text.replace(',', '.'));
  const metersPerPixel = meters > 0 && Number.isFinite(meters) && span > 4 ? meters / span : null;

  // Keep the scale when switching what is being measured.
  const change = (next: Mode, nextSpan: number) => {
    setMode(next);
    if (metersPerPixel) setText((metersPerPixel * nextSpan).toFixed(2));
  };

  return (
    <div className="sac-step">
      <Stage label={t.steps.size} size={r} layers={[canvas]} inset={44}>
        {(toScreen, view) => {
          const c = (x: number, y: number) => toScreen({ x, y });
          let a: Point;
          let z: Point;
          if (mode === 'length') {
            a = c(b.minX, b.minY);
            z = c(b.maxX + 1, b.minY);
            a.y = z.y = a.y - 22;
          } else if (mode === 'height') {
            a = c(b.minX, b.minY);
            z = c(b.minX, b.maxY + 1);
            a.x = z.x = a.x - 20;
          } else {
            a = toScreen(custom[0]);
            z = toScreen(custom[1]);
          }
          const ground = r.groundY === null ? null : c(0, r.groundY).y;
          const angle = (Math.atan2(z.y - a.y, z.x - a.x) * 180) / Math.PI;
          return (
            <>
              <svg className="sac-lines" aria-hidden="true">
                {ground !== null && <line className="sac-ground" x1="0" x2="100%" y1={ground} y2={ground} />}
                <line className="sac-measure" x1={a.x} y1={a.y} x2={z.x} y2={z.y} />
                {mode !== 'custom' &&
                  [a, z].map((p) => (
                    <line
                      key={`${p.x},${p.y}`}
                      className="sac-measure"
                      x1={p.x}
                      x2={p.x}
                      y1={p.y - 7}
                      y2={p.y + 7}
                      transform={`rotate(${angle} ${p.x} ${p.y})`}
                    />
                  ))}
              </svg>
              {captureMode === 'object' && <WindMark label={t.size.wind} />}
              {mode === 'custom' &&
                custom.map((p, i) => (
                  <Handle
                    key={i === 0 ? 'a' : 'b'}
                    at={p}
                    view={view}
                    toScreen={toScreen}
                    bounds={r}
                    magnify={canvas}
                    label={i === 0 ? t.size.pointA : t.size.pointB}
                    onMove={(to) => setCustom((l) => (i === 0 ? [to, l[1]] : [l[0], to]))}
                  />
                ))}
            </>
          );
        }}
      </Stage>
      <div className="sac-panel">
        {captureMode === 'object' && (
          <div className="sac-row">
            <span className="sac-status">{t.size.front}</span>
            <button
              type="button"
              className="sac-button sac-small"
              onClick={() => {
                const flip = (p: Point): Point => ({ x: r.width - p.x, y: p.y });
                setCustom((l) => [flip(l[0]), flip(l[1])]);
                onFlip();
              }}
            >
              {t.size.flip}
            </button>
          </div>
        )}
        <fieldset className="sac-segmented" aria-label={t.steps.size}>
          {(['length', 'height', 'custom'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={mode === k}
              onClick={() =>
                change(k, k === 'length' ? lengthPx : k === 'height' ? heightPx : distance(custom[0], custom[1]))
              }
            >
              {t.size[k]}
            </button>
          ))}
        </fieldset>
        <label className="sac-meters">
          <span>{t.size.hint}</span>
          <span className="sac-meters-field">
            <input
              inputMode="decimal"
              value={text}
              placeholder="0.00"
              onChange={(e) => setText(e.target.value)}
              data-testid="meters"
            />
            m
          </span>
        </label>
        <fieldset className="sac-chips" aria-label={t.size.presets}>
          {t.size.presetItems[captureMode].map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setMode(p.axis);
                setText(String(p.meters));
              }}
            >
              {p.label} {p.meters} m
            </button>
          ))}
        </fieldset>
        <output className="sac-result">
          {metersPerPixel
            ? t.size.result((metersPerPixel * lengthPx).toFixed(2), (metersPerPixel * heightPx).toFixed(2))
            : t.size.needed}
        </output>
        <div className="sac-actions">
          <button type="button" className="sac-button sac-quiet" onClick={onBack}>
            {t.back}
          </button>
          <button
            type="button"
            className="sac-button sac-primary"
            disabled={!metersPerPixel || saving}
            onClick={async () => {
              setSaving(true);
              try {
                await onDone(metersPerPixel!);
              } finally {
                setSaving(false);
              }
            }}
          >
            {t.done}
          </button>
        </div>
      </div>
    </div>
  );
}

function WindMark({ label }: { label: string }) {
  return (
    <div className="sac-wind" aria-hidden="true">
      <span>{label}</span>
      <svg viewBox="0 0 44 24" aria-hidden="true">
        <path d="M2 6 H34 M28 1.500 L34 6 L28 10.500 M2 18 H42 M36 13.500 L42 18 L36 22.500" />
      </svg>
    </div>
  );
}
