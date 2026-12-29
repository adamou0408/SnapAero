import type { RoomSummary } from '@snapaero/analysis';
import type { FieldFrame, RawMetrics } from '@snapaero/schema';
import { type IndoorHome, IndoorView, type Legend } from '@snapaero/viz';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Object3D } from 'three/webgpu';
import { indoorScene, isOpen } from '../scene/indoor';
import { SimSession } from '../sim/session';
import type { AppState, Home } from '../state';
import { LegendBar } from './LegendBar';
import { useStage } from './useStage';

type Settings = AppState['indoor'];
const ranges = (s: Settings): [[number, number], [number, number]] => {
  const low = Math.min(s.outsideC, s.insideC);
  return [
    [low, Math.max(s.outsideC, s.insideC, low + 1) + 1],
    [0, Math.max(0.5, Math.round(s.windMs * 5) / 10)],
  ];
};

/** 室內舞台：worker 裡算空氣流動，畫面用模型本身的外觀。 */
export function IndoorStage(p: {
  home: Home;
  settings: Settings;
  rooms: RoomSummary[];
  onFrame: (f: FieldFrame, m: RawMetrics | null) => void;
  onRoom: (id: string) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const latest = useRef(p);
  latest.current = p;
  const view = useRef<IndoorView | null>(null);
  const [legend, setLegend] = useState<Legend | null>(null);
  const [model, setModel] = useState<Object3D | null>(null);
  const { stage, unsupported } = useStage(canvas, p.onError);
  const { layer, room, ...physics } = p.settings;
  const key = JSON.stringify(physics);

  // 模型歸畫面所有，舞台重建時要重新讀取
  useEffect(() => {
    if (!stage) return;
    let alive = true;
    new GLTFLoader().parseAsync(p.home.glb.slice().buffer, '').then(
      (g) => alive && setModel(g.scene),
      (e) => latest.current.onError(String(e)),
    );
    return () => {
      alive = false;
      view.current = null;
      setModel(null);
    };
  }, [p.home, stage]);

  useEffect(() => {
    if (!stage || !model) return;
    const settings = { ...latest.current.settings, ...(JSON.parse(key) as typeof physics) };
    const home = p.home.model;
    const scene = indoorScene(home, settings);
    const open = new Set(home.openings.filter((o) => isOpen(o, settings.open)).map((o) => o.id));
    const [temperatureRange, windRange] = ranges(settings);
    const sim = new SimSession();
    sim.onError = (m) => latest.current.onError(m);
    const wait = setTimeout(() => sim.start(scene), 200);
    let raf = 0;
    let seen = 0;
    let told = 0;
    let last = 0;
    let fresh = true;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      // 畫面更新得慢時就多算一點，模擬速度才不會被繪圖拖住
      sim.pump(Math.min(400, Math.max(40, now - last)));
      last = now;
      const v = view.current;
      if (v && labels.current && canvas.current) placeLabels(labels.current, v, home);
      if (!sim.frame || sim.version === seen) return;
      seen = sim.version;
      if (!v) {
        const made = new IndoorView({
          frame: sim.frame,
          home: home as IndoorHome,
          model,
          open,
          mode: latest.current.settings.layer,
          temperatureRange,
          windRange,
          sunElevationDeg: scene.thermal?.sunElevationDeg,
          sunAzimuthDeg: scene.thermal?.sunAzimuthDeg,
          controlsElement: canvas.current!,
        });
        view.current = made;
        if (latest.current.settings.room) made.setRoom(latest.current.settings.room);
        stage.show(made);
        stage.start();
        setLegend(made.legend);
      } else {
        v.setFrame(sim.frame);
        if (fresh) {
          // 同一間房子換了條件：保留視角，只更新門窗與色階
          v.setRanges(temperatureRange, windRange);
          v.setOpen(open);
          setLegend(v.legend);
        }
      }
      fresh = false;
      if (now - told > 500) {
        told = now;
        latest.current.onFrame(sim.frame, sim.metrics);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      clearTimeout(wait);
      cancelAnimationFrame(raf);
      sim.dispose();
    };
  }, [p.home, key, stage, model]);

  useEffect(() => {
    if (!view.current) return;
    view.current.setMode(layer);
    setLegend(view.current.legend);
  }, [layer]);
  useEffect(() => {
    view.current?.setRoom(room);
  }, [room]);

  const byId = useMemo(() => new Map(p.rooms.map((r) => [r.id, r])), [p.rooms]);
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#141a2b]">
      <canvas ref={canvas} className="block h-full w-full touch-none" />
      {unsupported && (
        <p className="absolute inset-0 m-0 grid place-content-center px-8 text-center">{t('building.unsupported')}</p>
      )}
      <div ref={labels} hidden={room !== null}>
        {p.home.model.rooms
          .filter((r) => !r.outdoor)
          .map((r) => {
            const s = byId.get(r.id);
            return (
              <button
                key={r.id}
                type="button"
                data-room={r.id}
                onClick={() => p.onRoom(r.id)}
                className="absolute top-0 left-0 rounded-lg bg-ground/80 px-2 py-0.5 text-center text-[13px] text-ink leading-tight will-change-transform"
              >
                {r.name}
                {s && (
                  <b className="block tabular-nums">
                    {layer === 'temperature' ? `${s.temperatureC.toFixed(1)}°` : `${s.speed.toFixed(2)} m/s`}
                  </b>
                )}
              </button>
            );
          })}
      </div>
      {legend && <LegendBar legend={legend} />}
    </div>
  );
}

/** 房間名稱跟著畫面移動；直接改樣式，不經過 React。 */
function placeLabels(host: HTMLDivElement, view: IndoorView, home: Home['model']) {
  const { clientWidth: w, clientHeight: h } = host.parentElement!;
  for (const el of host.children as HTMLCollectionOf<HTMLElement>) {
    const room = home.rooms.find((r) => r.id === el.dataset.room);
    if (!room) continue;
    const area = (b: (typeof room.boxes)[number]) => (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]);
    const { min, max } = room.boxes.reduce((a, b) => (area(b) > area(a) ? b : a));
    const at = view.screen((min[0] + max[0]) / 2, 1.2, (min[2] + max[2]) / 2);
    el.style.visibility = at ? 'visible' : 'hidden';
    if (at) el.style.transform = `translate(${at[0] * w}px, ${at[1] * h}px) translate(-50%, -50%)`;
  }
}
