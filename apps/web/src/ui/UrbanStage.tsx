import type { FieldFrame, RawMetrics, Silhouette } from '@snapaero/schema';
import { airDensity } from '@snapaero/schema';
import { type Legend, Stage, UrbanView, WebGPUUnavailableError } from '@snapaero/viz';
import i18n from 'i18next';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SRGBColorSpace, Texture } from 'three/webgpu';
import { buildingScene, facadeRect } from '../scene/building';
import { loadImage } from '../scene/samples';
import { SimSession } from '../sim/session';
import type { AppState, BuildingModel } from '../state';

const MODE = { temperature: 'temperature', speed: 'wind', surface: 'surface' } as const;

/** 建築 3D 舞台：在 worker 裡跑風場，畫面由 @snapaero/viz 負責。 */
export function UrbanStage(p: {
  source: Silhouette | BuildingModel;
  settings: AppState['building'];
  onFrame: (f: FieldFrame, m: RawMetrics | null) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const report = useRef(p);
  report.current = p;
  const view = useRef<UrbanView | null>(null);
  const viewed = useRef<unknown>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [unsupported, setUnsupported] = useState(false);
  const [legend, setLegend] = useState<Legend | null>(null);
  const { layer, ...physics } = p.settings;
  const key = JSON.stringify(physics);

  useEffect(() => {
    let alive = true;
    let made: Stage | null = null;
    Stage.create(canvas.current!).then(
      (s) => {
        if (!alive) return s.dispose();
        made = s;
        // 手機切到背景或 GPU 重置後畫布會失效，重建一次；連續失敗就交給使用者重開
        const lost = s.renderer.onDeviceLost.bind(s.renderer);
        s.renderer.onDeviceLost = (info) => {
          lost(info);
          if (!alive) return;
          if (attempt < 3) setAttempt(attempt + 1);
          else report.current.onError(i18n.t('building.lost'));
        };
        setStage(s);
      },
      (e) => (e instanceof WebGPUUnavailableError ? setUnsupported(true) : report.current.onError(String(e))),
    );
    return () => {
      alive = false;
      view.current = null;
      setStage(null);
      made?.dispose();
    };
  }, [attempt]);

  useEffect(() => {
    const scene = buildingScene(p.source, { ...(JSON.parse(key) as typeof physics), layer: 'temperature' });
    const sim = new SimSession();
    sim.onError = (m) => report.current.onError(m);
    // 拖動滑桿時等停下來再重算
    const wait = setTimeout(() => sim.start(scene), 200);
    let texture: Texture | null = null;
    let ready = false;
    const photo = 'mesh' in p.source ? null : p.source;
    if (photo?.sourceImage)
      loadImage(photo.sourceImage.uri)
        .then((img) => {
          texture = new Texture(img);
          texture.colorSpace = SRGBColorSpace;
          texture.needsUpdate = true;
        })
        .finally(() => {
          ready = true;
        });
    else ready = true;
    let mine: UrbanView | null = null;
    let raf = 0;
    let seen = 0;
    let drawn = 0;
    let told = 0;
    const show = (frame: FieldFrame) => {
      if (!stage || 'mask' in scene.geometry) return;
      const { temperatureC } = scene.air;
      const hottest = frame.surface?.temperatureC.reduce((a, b) => Math.max(a, b), temperatureC) ?? temperatureC;
      const old = view.current;
      drawn = frame.cellSize;
      mine = new UrbanView({
        frame,
        buildings: scene.geometry,
        reference: { windSpeed: scene.wind.speed, airDensity: airDensity(temperatureC) },
        facade: photo && texture ? { texture, rect: facadeRect(photo, scene) } : undefined,
        mode: MODE[report.current.settings.layer],
        temperatureRange: [temperatureC, temperatureC + 4],
        surfaceRange: [temperatureC, Math.max(temperatureC + 5, Math.ceil(hottest))],
        windRange: [0, Math.ceil(scene.wind.speed * 1.8)],
        windDirectionDeg: scene.wind.directionDeg,
        sunElevationDeg: scene.thermal?.sunElevationDeg,
        sunAzimuthDeg: scene.thermal?.sunAzimuthDeg,
        controlsElement: canvas.current!,
      });
      // 只調天氣時保留使用者轉好的視角
      if (old?.controls && mine.controls && viewed.current === p.source) {
        mine.camera.position.copy(old.camera.position);
        mine.controls.target.copy(old.controls.target);
        mine.controls.update();
      }
      stage.show(mine);
      stage.start();
      view.current = mine;
      viewed.current = p.source;
      setLegend(mine.legend);
    };
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      sim.pump(14);
      if (!sim.frame || !ready || sim.version === seen) return;
      seen = sim.version;
      // GPU 失效改用 CPU 時格子大小會變，要重建畫面
      if (!mine || sim.frame.cellSize !== drawn) show(sim.frame);
      else mine.setFrame(sim.frame);
      if (now - told > 700) {
        told = now;
        report.current.onFrame(sim.frame, sim.metrics);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      clearTimeout(wait);
      cancelAnimationFrame(raf);
      sim.dispose();
      texture?.dispose();
    };
  }, [p.source, key, stage]);

  useEffect(() => {
    if (!view.current) return;
    view.current.setMode(MODE[layer]);
    setLegend(view.current.legend);
  }, [layer]);

  return (
    <div className="relative h-full w-full bg-[#0d1426]">
      <canvas ref={canvas} className="block h-full w-full touch-none" />
      {unsupported && (
        <p className="absolute inset-0 m-0 grid place-content-center px-8 text-center">{t('building.unsupported')}</p>
      )}
      {legend && (
        <div className="pointer-events-none absolute right-4 bottom-3 left-4 text-sm drop-shadow-[0_1px_3px_#000]">
          <div className="h-2 rounded-full" style={{ background: legend.css }} />
          <div className="mt-1 flex justify-between tabular-nums">
            <span>
              {legend.range[0]} {legend.unit}
            </span>
            <span>{legend.label}</span>
            <span>
              {legend.range[1]} {legend.unit}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
