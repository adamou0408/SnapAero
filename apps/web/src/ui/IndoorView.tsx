import { type RoomSummary, summarizeRooms } from '@snapaero/analysis';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isOpen, readHome, sampleHome } from '../scene/indoor';
import { type Home, type Season, useApp } from '../state';
import { Field, Figure, Segmented, Slider, Toggle } from './controls';
import { IndoorStage } from './IndoorStage';

export function IndoorView() {
  const { t } = useTranslation();
  const { home: mine, indoor: s, set, setIndoor } = useApp();
  const [sample, setSample] = useState<Home | null>(null);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [run, setRun] = useState({ seconds: 0, changes: 0 });
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    sampleHome().then(setSample, (e) => setError(String(e)));
  }, []);
  const home = mine ?? sample;
  const words = (key: 'indoor.from' | 'building.seasons') => t(key, { returnObjects: true }) as Record<string, string>;
  const pick = <T extends string>(key: Parameters<typeof words>[0], values: readonly T[]) =>
    values.map((v) => [v, words(key)[v]] as const);
  const open = async (file: File | undefined) => {
    if (!file) return;
    try {
      const next = await readHome(file);
      setError(null);
      setRooms([]);
      set({ home: next });
      setIndoor({ open: {}, room: null });
    } catch {
      setError(t('indoor.badModel'));
    }
  };
  const inside = home?.model.rooms.filter((r) => !r.outdoor) ?? [];
  const nameOf = (id: string | undefined) => inside.find((r) => r.id === id)?.name ?? '…';
  const known = rooms.filter((r) => Number.isFinite(r.temperatureC));
  const hottest = known.reduce<RoomSummary | null>((a, b) => (!a || b.temperatureC > a.temperatureC ? b : a), null);
  const stillest = known.reduce<RoomSummary | null>((a, b) => (!a || b.speed < a.speed ? b : a), null);

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <section className="relative h-[52dvh] shrink-0 lg:h-auto lg:flex-1" aria-label={t('mode.indoor')}>
        {home && (
          <IndoorStage
            home={home}
            settings={s}
            rooms={rooms}
            onFrame={(f, m) => {
              setRooms(summarizeRooms(f, home.model.rooms));
              setRun({ seconds: f.time, changes: m?.airChangesPerHour ?? 0 });
            }}
            onRoom={(room) => setIndoor({ room })}
            onError={(message) => setError(t('error', { message }))}
          />
        )}
        <p className="pointer-events-none absolute top-3 left-4 m-0 text-[15px] tabular-nums drop-shadow-[0_1px_4px_#000]">
          {t('indoor.elapsed', { m: Math.floor(run.seconds / 60), s: Math.floor(run.seconds % 60) })}
        </p>
      </section>
      <section className="flex flex-col gap-4 bg-panel px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:w-96 lg:overflow-y-auto">
        {error && <p className="m-0 text-a">{error}</p>}
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4">
          {[{ id: null, name: t('indoor.whole') }, ...inside].map((r) => (
            <button
              key={r.id ?? 'all'}
              type="button"
              aria-pressed={s.room === r.id}
              onClick={() => setIndoor({ room: r.id })}
              className="min-h-11 shrink-0 rounded-full bg-ground px-4 text-[15px] text-dim aria-pressed:bg-key aria-pressed:font-semibold aria-pressed:text-ground"
            >
              {r.name}
            </button>
          ))}
        </div>
        <Segmented
          label={t('building.layer')}
          value={s.layer}
          options={[
            ['temperature', t('building.temperature')],
            ['wind', t('building.speed')],
          ]}
          onChange={(layer) => setIndoor({ layer })}
        />
        <dl className="m-0 grid grid-cols-3 gap-3">
          <Figure name={t('indoor.changes')} value={t('indoor.perHour', { n: run.changes.toFixed(1) })} />
          <Figure name={t('indoor.hottest')} value={nameOf(hottest?.id)} />
          <Figure name={t('indoor.stillest')} value={nameOf(stillest?.id)} />
        </dl>
        <Field label={t('indoor.openings')}>
          <div className="flex flex-col">
            {home?.model.openings.map((o) => (
              <Toggle
                key={o.id}
                id={`open-${o.id}`}
                label={o.name}
                on={isOpen(o, s.open)}
                onChange={(on) => setIndoor({ open: { ...s.open, [o.id]: on } })}
              />
            ))}
          </div>
        </Field>
        <Slider
          id="outsideWind"
          label={t('indoor.wind')}
          value={s.windMs}
          text={`${s.windMs} m/s`}
          min={0}
          max={8}
          step={0.5}
          onChange={(windMs) => setIndoor({ windMs })}
        />
        <Field label={t('building.windFrom')}>
          <Segmented
            label={t('building.windFrom')}
            value={String(s.windFromDeg)}
            options={pick('indoor.from', ['0', '90', '180', '270'])}
            onChange={(v) => setIndoor({ windFromDeg: Number(v) })}
          />
        </Field>
        <Slider
          id="outsideC"
          label={t('indoor.outside')}
          value={s.outsideC}
          text={`${s.outsideC}°C`}
          min={5}
          max={40}
          step={1}
          onChange={(outsideC) => setIndoor({ outsideC })}
        />
        <Slider
          id="insideC"
          label={t('indoor.inside')}
          value={s.insideC}
          text={`${s.insideC}°C`}
          min={10}
          max={40}
          step={1}
          onChange={(insideC) => setIndoor({ insideC })}
        />
        <Slider
          id="indoorHour"
          label={t('building.hour')}
          value={s.hour}
          text={t('building.hourText', { h: s.hour })}
          min={5}
          max={20}
          step={1}
          onChange={(hour) => setIndoor({ hour })}
        />
        <Field label={t('building.season')}>
          <Segmented
            label={t('building.season')}
            value={s.season}
            options={pick<Season>('building.seasons', ['summer', 'equinox', 'winter'])}
            onChange={(season) => setIndoor({ season })}
          />
        </Field>
        <button
          type="button"
          onClick={() => picker.current?.click()}
          className="min-h-13 w-full rounded-xl bg-key px-5 font-bold text-ground text-lg active:brightness-90"
        >
          {t('indoor.upload')}
        </button>
        <input
          ref={picker}
          type="file"
          hidden
          data-testid="home"
          onChange={(e) => {
            open(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <p className="-mt-2 m-0 text-center text-dim text-sm">{home?.model.name}</p>
        <p className="m-0 text-dim text-sm">{t('indoor.note')}</p>
      </section>
    </div>
  );
}
