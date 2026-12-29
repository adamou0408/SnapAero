import { dynamicPressure, kmhToMs, type RawMetrics, type Silhouette } from '@snapaero/schema';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { mirror, sampleCar } from '../scene/samples';
import { useApp } from '../state';
import { PrimaryButton, Segmented, Slider, Toggle } from './controls';
import { SectionLane } from './SectionLane';
import { rampCss } from './section-painter';

export function SectionView() {
  const { t } = useTranslation();
  const { object, section: s, set, setSection } = useApp();
  const [pair, setPair] = useState<[Silhouette, Silhouette] | null>(null);
  const [metrics, setMetrics] = useState<Record<string, RawMetrics | null>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const a = object ?? (await sampleCar());
      const b = await mirror(a);
      if (alive) setPair([a, b]);
    })();
    return () => {
      alive = false;
    };
  }, [object]);

  const lanes = useMemo(
    () => (s.compare ? (['normal', 'reversed'] as const) : ([s.reversed ? 'reversed' : 'normal'] as const)),
    [s.compare, s.reversed],
  );
  const onError = useCallback((m: string) => setError(m), []);
  const loss = (k: string) => (metrics[k]?.warmup === 1 ? metrics[k]?.wakeLossPct : undefined);
  const a = loss('normal');
  const b = loss('reversed');
  const verdict =
    s.compare && a !== undefined && b !== undefined
      ? Math.abs(a - b) < 1.5
        ? t('section.tie')
        : t('section.better', { name: t(a < b ? 'section.normal' : 'section.reversed') })
      : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <section
        className={`flex shrink-0 flex-col gap-1.5 lg:h-auto lg:flex-1 ${s.compare ? 'h-[56dvh]' : 'h-[36dvh]'}`}
        aria-label={t('mode.section')}
      >
        {pair &&
          lanes.map((k) => (
            <div key={k} className="relative min-h-0 flex-1 overflow-hidden bg-[#241a3f]">
              <SectionLane
                shape={pair[k === 'normal' ? 0 : 1]}
                layer={s.layer}
                compact={s.compare}
                onMetrics={(m) => setMetrics((all) => ({ ...all, [k]: m }))}
                onError={onError}
              />
              <div className="pointer-events-none absolute top-3 left-4 drop-shadow-[0_1px_4px_#000]">
                {s.compare && (
                  <p className={`m-0 font-bold ${k === 'normal' ? 'text-a' : 'text-b'}`}>{t(`section.${k}`)}</p>
                )}
                {loss(k) !== undefined ? (
                  <p className="m-0 flex items-baseline gap-2">
                    <span className="font-bold text-4xl tabular-nums">{Math.round(loss(k)!)}%</span>
                    <span className="text-[15px]">{t('section.loss')}</span>
                  </p>
                ) : (
                  <p className="m-0 text-[15px]">
                    {t('section.warming', { pct: Math.floor((metrics[k]?.warmup ?? 0) * 100) })}
                  </p>
                )}
              </div>
            </div>
          ))}
      </section>
      <section className="flex flex-col gap-3 bg-panel px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:w-96 lg:overflow-y-auto">
        {error && <p className="m-0 text-a">{t('error', { message: error })}</p>}
        {verdict && <p className="m-0 font-semibold text-key text-lg">{verdict}</p>}
        <PrimaryButton onClick={() => set({ capturing: true })}>
          {t(object ? 'photo.again' : 'photo.take')}
        </PrimaryButton>
        {!object && <p className="-mt-1 m-0 text-center text-dim text-sm">{t('photo.sample')}</p>}
        <Slider
          id="speed"
          label={t('section.speed')}
          value={s.speedKmh}
          text={`${s.speedKmh} km/h`}
          min={10}
          max={200}
          step={5}
          onChange={(speedKmh) => setSection({ speedKmh })}
        />
        <dl className="m-0 grid grid-cols-2 gap-3">
          <Figure name={t('section.windPressure')} value={`${Math.round(dynamicPressure(kmhToMs(s.speedKmh)))} Pa`} />
          <Figure
            name={t('section.cd')}
            value={lanes
              .map((k) => (metrics[k]?.warmup === 1 ? metrics[k]?.dragCoefficient?.toFixed(2) : undefined) ?? '…')
              .join(' / ')}
          />
        </dl>
        <Segmented
          label={t('section.layer')}
          value={s.layer}
          options={[
            ['wake', t('section.wake')],
            ['speed', t('section.speedLayer')],
            ['pressure', t('section.pressure')],
          ]}
          onChange={(layer) => setSection({ layer })}
        />
        <div aria-hidden="true" className="h-2 rounded-full" style={{ background: rampCss(s.layer) }} />
        <Toggle
          id="compare"
          label={t('section.compare')}
          on={s.compare}
          onChange={(compare) => setSection({ compare })}
        />
        {!s.compare && (
          <Toggle
            id="reverse"
            label={t('section.reverse')}
            on={s.reversed}
            onChange={(reversed) => setSection({ reversed })}
          />
        )}
        <p className="m-0 text-dim text-sm">{t('section.note')}</p>
      </section>
    </div>
  );
}

function Figure(p: { name: string; value: string }) {
  return (
    <div>
      <dt className="text-dim text-sm">{p.name}</dt>
      <dd className="m-0 font-semibold text-xl tabular-nums">{p.value}</dd>
    </div>
  );
}
