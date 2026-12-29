import { summarizeUrban, type UrbanSummary } from '@snapaero/analysis';
import type { Silhouette } from '@snapaero/schema';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readModel } from '../scene/building';
import { sampleBuilding } from '../scene/samples';
import { type Season, useApp } from '../state';
import { Figure, PrimaryButton, Segmented, Slider } from './controls';
import { UrbanStage } from './UrbanStage';

export function BuildingView() {
  const { t } = useTranslation();
  const { facade, model, building: b, set, setBuilding } = useApp();
  const [sample, setSample] = useState<Silhouette | null>(null);
  const [stats, setStats] = useState<UrbanSummary | null>(null);
  const [warm, setWarm] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    sampleBuilding().then(setSample);
  }, []);
  const shape = model ?? facade ?? sample;
  const picker = useRef<HTMLInputElement>(null);
  const open = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { model, heightM } = await readModel(file);
      setError(null);
      set({ model });
      setBuilding({ modelHeightM: heightM });
    } catch {
      setError(t('building.badModel'));
    }
  };
  // 選項文字放在物件裡，整組取出再對應
  const words = (key: 'building.from' | 'building.seasons' | 'building.facings') =>
    t(key, { returnObjects: true }) as Record<string, string>;
  const pick = <T extends string>(key: Parameters<typeof words>[0], values: readonly T[]) =>
    values.map((v) => [v, words(key)[v]] as const);
  const deg = (v: number | null | undefined) => (v === null || v === undefined ? '…' : `${v.toFixed(0)}°C`);
  const quarter = ['0', '90', '180', '270'] as const;

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <section className="relative h-[46dvh] shrink-0 lg:h-auto lg:flex-1" aria-label={t('mode.building')}>
        {shape && (
          <UrbanStage
            source={shape}
            settings={b}
            onFrame={(f, m) => {
              setStats(summarizeUrban(f, b.airC));
              setWarm(m?.warmup ?? 0);
            }}
            onError={(message) => setError(t('error', { message }))}
          />
        )}
        {warm < 1 && (
          <p className="pointer-events-none absolute top-3 left-4 m-0 text-[15px] drop-shadow-[0_1px_4px_#000]">
            {t('section.warming', { pct: Math.floor(warm * 100) })}
          </p>
        )}
      </section>
      <section className="flex flex-col gap-3 bg-panel px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:w-96 lg:overflow-y-auto">
        {error && <p className="m-0 text-a">{error}</p>}
        <Segmented
          label={t('building.layer')}
          value={b.layer}
          options={[
            ['temperature', t('building.temperature')],
            ['speed', t('building.speed')],
            ['surface', t('building.surface')],
          ]}
          onChange={(layer) => setBuilding({ layer })}
        />
        <dl className="m-0 grid grid-cols-2 gap-3">
          <Figure name={t('building.peak')} value={stats ? `${stats.peakPedestrianWind.toFixed(1)} m/s` : '…'} />
          <Figure name={t('building.rise')} value={stats ? `+${stats.airRiseC.toFixed(1)}°C` : '…'} />
          <Figure name={t('building.wall')} value={deg(stats?.hottestWallC)} />
          <Figure name={t('building.ground')} value={deg(stats?.hottestGroundC)} />
        </dl>
        <PrimaryButton onClick={() => set({ capturing: true, model: null })}>
          {t(facade ? 'photo.again' : 'building.photo')}
        </PrimaryButton>
        <button
          type="button"
          onClick={() => picker.current?.click()}
          className="min-h-12 w-full rounded-xl bg-ground px-5 text-base active:brightness-90"
        >
          {t('building.upload')}
        </button>
        {/* 不設 accept：iOS 不認得 .glb，設了會變成無法選取 */}
        <input
          ref={picker}
          type="file"
          hidden
          data-testid="model"
          onChange={(e) => {
            open(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <p className="-mt-1 m-0 truncate text-center text-dim text-sm">
          {model ? model.name : t(facade ? 'building.local' : 'photo.sample')}
        </p>
        <Slider
          id="wind"
          label={t('building.wind')}
          value={b.windMs}
          text={`${b.windMs} m/s`}
          min={0.5}
          max={15}
          step={0.5}
          onChange={(windMs) => setBuilding({ windMs })}
        />
        <Field label={t('building.windFrom')}>
          <Segmented
            label={t('building.windFrom')}
            value={String(b.windFromDeg)}
            options={pick('building.from', quarter)}
            onChange={(v) => setBuilding({ windFromDeg: Number(v) })}
          />
        </Field>
        <Slider
          id="air"
          label={t('building.air')}
          value={b.airC}
          text={`${b.airC}°C`}
          min={0}
          max={40}
          step={1}
          onChange={(airC) => setBuilding({ airC })}
        />
        <Slider
          id="hour"
          label={t('building.hour')}
          value={b.hour}
          text={t('building.hourText', { h: b.hour })}
          min={5}
          max={20}
          step={1}
          onChange={(hour) => setBuilding({ hour })}
        />
        <Field label={t('building.season')}>
          <Segmented
            label={t('building.season')}
            value={b.season}
            options={pick<Season>('building.seasons', ['summer', 'equinox', 'winter'])}
            onChange={(season) => setBuilding({ season })}
          />
        </Field>
        <Field label={t('building.facing')}>
          <Segmented
            label={t('building.facing')}
            value={String(b.facingDeg)}
            options={pick('building.facings', quarter)}
            onChange={(v) => setBuilding({ facingDeg: Number(v) })}
          />
        </Field>
        {model ? (
          <Slider
            id="modelHeight"
            label={t('building.modelHeight')}
            value={b.modelHeightM}
            text={`${b.modelHeightM} m`}
            min={3}
            max={300}
            step={1}
            onChange={(modelHeightM) => setBuilding({ modelHeightM })}
          />
        ) : (
          <Slider
            id="depth"
            label={t('building.depth')}
            value={b.depthM}
            text={`${b.depthM} m`}
            min={4}
            max={60}
            step={1}
            onChange={(depthM) => setBuilding({ depthM })}
          />
        )}
        <p className="m-0 text-dim text-sm">{t(model ? 'building.modelNote' : 'building.note')}</p>
      </section>
    </div>
  );
}

function Field(p: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span aria-hidden="true" className="text-[15px] text-dim">
        {p.label}
      </span>
      {p.children}
    </div>
  );
}
