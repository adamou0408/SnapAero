import { MediaPipeSegmenter } from '@snapaero/capture';
import { CaptureFlow } from '@snapaero/capture/react';
import type { Silhouette } from '@snapaero/schema';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { type Mode, useApp } from './state';
import { Segmented } from './ui/controls';
import { SectionView } from './ui/SectionView';

// 3D 引擎較大，切到建築模式才下載
const BuildingView = lazy(() => import('./ui/BuildingView').then((m) => ({ default: m.BuildingView })));

const IndoorView = lazy(() => import('./ui/IndoorView').then((m) => ({ default: m.IndoorView })));

const modelUrl = import.meta.env.VITE_SEGMENTER_MODEL;
const createSegmenter = () => new MediaPipeSegmenter(modelUrl ? new URL(modelUrl, document.baseURI).href : undefined);

export function App() {
  const { t } = useTranslation();
  const { mode, capturing, object, facade, set } = useApp();
  if (capturing) {
    const done = (s: Silhouette) => {
      const old = mode === 'section' ? object : facade;
      if (old?.sourceImage) URL.revokeObjectURL(old.sourceImage.uri);
      set(mode === 'section' ? { object: s, capturing: false } : { facade: s, capturing: false });
    };
    return (
      <div className="h-dvh pt-[env(safe-area-inset-top)]">
        <CaptureFlow
          createSegmenter={createSegmenter}
          mode={mode === 'section' ? 'object' : 'facade'}
          onComplete={done}
          onCancel={() => set({ capturing: false })}
        />
      </div>
    );
  }
  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <header className="flex items-center justify-between gap-4 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
        <h1 className="m-0 font-bold text-xl tracking-tight">SnapAero</h1>
        <Segmented<Mode>
          label="模式"
          value={mode}
          options={[
            ['indoor', t('mode.indoor')],
            ['section', t('mode.section')],
            ['building', t('mode.building')],
          ]}
          onChange={(m) => set({ mode: m })}
        />
      </header>
      {mode === 'section' ? (
        <SectionView />
      ) : (
        <Suspense fallback={<div className="flex-1" />}>
          {mode === 'indoor' ? <IndoorView /> : <BuildingView />}
        </Suspense>
      )}
    </div>
  );
}
