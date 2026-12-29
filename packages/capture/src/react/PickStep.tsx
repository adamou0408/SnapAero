import { type ChangeEvent, useState } from 'react';
import type { CaptureMode } from './CaptureFlow.tsx';
import type { CaptureMessages } from './messages.ts';

export function PickStep(props: {
  t: CaptureMessages;
  mode: CaptureMode;
  error: string | null;
  onPick: (file: File) => Promise<void>;
  onCancel?: (() => void) | undefined;
}) {
  const { t, mode, error, onPick, onCancel } = props;
  const [busy, setBusy] = useState(false);
  const change = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // picking the same file again must fire again
    if (!file) return;
    setBusy(true);
    await onPick(file);
    setBusy(false);
  };
  return (
    <div className="sac-pick">
      {mode === 'facade' ? <FacadeGuide /> : <SideViewGuide />}
      <h1>{t.pick.title[mode]}</h1>
      <p>{t.pick.hint[mode]}</p>
      {error && (
        <p className="sac-error" role="alert">
          {error}
        </p>
      )}
      <div className="sac-pick-actions" aria-busy={busy}>
        <label className="sac-button sac-primary">
          {t.pick.camera}
          <input type="file" accept="image/*" capture="environment" onChange={change} disabled={busy} />
        </label>
        <label className="sac-button">
          {t.pick.library}
          <input type="file" accept="image/*" onChange={change} disabled={busy} data-testid="library" />
        </label>
        {onCancel && (
          <button type="button" className="sac-button sac-quiet" onClick={onCancel}>
            {t.back}
          </button>
        )}
      </div>
      <p className="sac-note">{t.pick.privacy}</p>
    </div>
  );
}

/** A car framed square-on, with flow lines from the left: how to aim the shot. */
function SideViewGuide() {
  return (
    <svg className="sac-guide" viewBox="0 0 320 180" aria-hidden="true">
      <g className="sac-guide-flow">
        <path d="M0 52 C70 52 90 34 160 34 S250 52 320 52" />
        <path d="M0 74 C60 74 86 50 156 50 S244 72 320 70" />
        <path d="M0 96 C36 96 50 92 66 86" />
        <path d="M262 92 C280 96 300 90 320 94" />
        <path d="M262 112 C284 104 300 118 320 112" />
      </g>
      <path
        className="sac-guide-car"
        d="M62 132 V112 C62 104 70 101 82 99 L108 95 L134 72 C137 69 141 68 146 68 H208 C214 68 218 69 222 73 L246 95 C254 97 258 102 258 110 V132 H240 A18 18 0 0 0 204 132 H122 A18 18 0 0 0 86 132 Z"
      />
      <circle className="sac-guide-car" cx="104" cy="134" r="13" />
      <circle className="sac-guide-car" cx="222" cy="134" r="13" />
      <path className="sac-guide-ground" d="M20 147.500 H300" />
      <path className="sac-guide-frame" d="M20 40 V20 H44 M276 20 H300 V40 M300 146 V166 H276 M44 166 H20 V146" />
    </svg>
  );
}

/** A building front filling the frame, with its four corners marked. */
function FacadeGuide() {
  const windows = [0, 1, 2].flatMap((row) => [0, 1, 2, 3].map((col) => ({ x: 104 + col * 30, y: 38 + row * 28 })));
  return (
    <svg className="sac-guide" viewBox="0 0 320 180" aria-hidden="true">
      <rect className="sac-guide-car" x="90" y="24" width="140" height="124" />
      {windows.map((w) => (
        <rect key={`${w.x},${w.y}`} className="sac-guide-window" x={w.x} y={w.y} width="20" height="16" />
      ))}
      <path className="sac-guide-car" d="M148 148 V124 H172 V148" />
      <path className="sac-guide-ground" d="M20 148 H300" />
      {[
        [90, 24],
        [230, 24],
        [230, 148],
        [90, 148],
      ].map(([x, y]) => (
        <circle key={`${x},${y}`} className="sac-guide-corner" cx={x} cy={y} r="7" />
      ))}
    </svg>
  );
}
