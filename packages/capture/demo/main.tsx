// Development page for this package only. The product shell is apps/web.

import type { Silhouette } from '@snapaero/schema';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CaptureFlow } from '../src/react/index.ts';

const mode = new URLSearchParams(location.search).get('mode') === 'facade' ? 'facade' : 'object';

function Demo() {
  const [result, setResult] = useState<Silhouette | null>(null);
  if (!result) return <CaptureFlow mode={mode} onComplete={setResult} />;
  return <Result s={result} onReset={() => setResult(null)} />;
}

function Result({ s, onReset }: { s: Silhouette; onReset: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!;
    const d = ctx.createImageData(s.width, s.height);
    for (let i = 0; i < s.mask.length; i++) d.data.set(s.mask[i] ? [61, 220, 151, 255] : [23, 30, 56, 255], i * 4);
    ctx.putImageData(d, 0, 0);
  }, [s]);
  const { width, height, metersPerPixel, groundY } = s;
  return (
    <main
      style={{
        padding: 20,
        color: '#eef1fb',
        font: '16px/1.6 -apple-system, "PingFang TC", "Noto Sans TC", sans-serif',
      }}
    >
      <h1 style={{ fontSize: 22 }}>輸出的 Silhouette</h1>
      <img src={s.sourceImage!.uri} alt="去背後的照片" style={{ width: '100%' }} />
      <canvas ref={ref} width={width} height={height} style={{ width: '100%' }} />
      <pre data-testid="result">{JSON.stringify({ width, height, metersPerPixel, groundY }, null, 2)}</pre>
      <button type="button" onClick={onReset} style={{ minHeight: 48, padding: '0 20px' }}>
        重來
      </button>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
