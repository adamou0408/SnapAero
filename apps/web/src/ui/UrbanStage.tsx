import type { FieldFrame, RawMetrics, Silhouette } from '@snapaero/schema';
import { airDensity } from '@snapaero/schema';
import { type Legend, UrbanView } from '@snapaero/viz';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SRGBColorSpace, Texture } from 'three/webgpu';
import { buildingScene, facadeRect } from '../scene/building';
import { loadImage } from '../scene/samples';
import { SimSession } from '../sim/session';
import type { AppState, BuildingModel } from '../state';
import { LegendBar } from './LegendBar';
import { useStage } from './useStage';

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
  const { stage, unsupported } = useStage(canvas, p.onError);
  const [legend, setLegend] = useState<Legend | null>(null);
  const { layer, ...physics } = p.settings;
  const key = JSON.stringify(physics);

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
      {legend && <LegendBar legend={legend} />}
    </div>
  );
}
