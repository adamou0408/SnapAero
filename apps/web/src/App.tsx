import { CaptureFlow } from '@snapaero/capture/react';
import type { Silhouette } from '@snapaero/schema';
import { useTranslation } from 'react-i18next';
import { type Mode, useApp } from './state';
import { Segmented } from './ui/controls';
import { SectionView } from './ui/SectionView';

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
            ['section', t('mode.section')],
            ['building', t('mode.building')],
          ]}
          onChange={(m) => set({ mode: m })}
        />
      </header>
      {mode === 'section' ? <SectionView /> : null}
    </div>
  );
}
