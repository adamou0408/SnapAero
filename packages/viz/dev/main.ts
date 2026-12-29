import { type Legend, SectionView, Stage, suggestTemperatureRange, type UrbanMode, UrbanView } from '../src/index.ts';
import { carTexture, facadeTexture } from './art.ts';
import { toGpuFrame } from './gpu-frame.ts';
import { loadRecorded } from './recorded.ts';
import { CAR_WIND, HEIGHT, WIDTH } from './scenes/car.ts';
import { CITY_AIR, CITY_SUN, CITY_WIND, cityVoxels, towerVoxels } from './scenes/city.ts';

const query = new URLSearchParams(location.search);
const main = document.querySelector('main')!;
const footer = document.querySelector('footer')!;
const stages: Stage[] = [];
// ?gpu hands fields over as raw GPU textures on a shared device instead of CPU arrays.
const adapter = query.has('gpu') ? await navigator.gpu.requestAdapter() : null;
const device = await adapter?.requestDevice();
const load = async (name: string) => {
  const frames = await loadRecorded(name);
  return device ? frames.map((f) => toGpuFrame(device, f)) : frames;
};

async function pane(tag?: string): Promise<Stage> {
  const el = document.createElement('div');
  el.className = 'pane';
  const canvas = document.createElement('canvas');
  el.append(canvas);
  if (tag) {
    const t = document.createElement('div');
    t.className = 'tag';
    t.textContent = tag;
    el.append(t);
  }
  main.append(el);
  const stage = await Stage.create(canvas, { device });
  stages.push(stage);
  return stage;
}

const legendHtml = (l: Legend) => `<div class="legend"><div class="row"><b>${l.label}</b></div>
  <div class="bar" style="background:${l.css}"></div>
  <div class="row"><span>${l.range[0].toFixed(0)} ${l.unit}</span><span>${l.range[1].toFixed(0)} ${l.unit}</span></div></div>`;
const NOTE = '<p class="note">示範場景，由 SnapAero 運算。僅供示意，非工程分析。</p>';

async function car() {
  let legend: Legend | undefined;
  for (const [name, tag] of [
    ['car-a', 'A　尖頭朝前'],
    ['car-b', 'B　尖頭朝後'],
  ] as const) {
    const stage = await pane(tag);
    const frames = await load(name);
    const view = new SectionView({
      frame: frames[0],
      reference: { windSpeed: CAR_WIND, airDensity: 1.2 },
      subject: { texture: carTexture(name === 'car-b'), rect: { x: 0, y: 0, width: WIDTH, height: HEIGHT } },
      visible: { x: -0.7, y: 0, width: 10.2, height: 4.4 },
    });
    legend = view.legend;
    stage.show(view);
    let t = 0;
    let shown = 0;
    const span = frames.at(-1)!.time - frames[0].time;
    stage.onFrame = (s) => {
      t += Math.min(s, 0.05) * view.timeScale;
      // Play back and forth: a jump from the last frame to the first would flash.
      const phase = (t / span) % 2;
      const i = Math.round((phase < 1 ? phase : 2 - phase) * (frames.length - 1));
      if (i !== shown) view.setFrame(frames[(shown = i)]);
    };
  }
  footer.innerHTML = legendHtml(legend!) + NOTE;
}

async function city() {
  const stage = await pane();
  const tower = query.get('scene') === 'tower';
  const [frame] = await load(tower ? 'tower' : 'city');
  const view = new UrbanView({
    frame,
    buildings: tower ? towerVoxels() : cityVoxels(),
    facade: tower ? { texture: facadeTexture(), rect: { x: -10, y: 0, width: 20, height: 22, z: 7 } } : undefined,
    reference: { windSpeed: CITY_WIND, airDensity: 1.15 },
    mode: (query.get('mode') as UrbanMode) ?? 'temperature',
    temperatureRange: device ? [32, 40] : suggestTemperatureRange(frame),
    surfaceRange: [CITY_AIR, 58],
    windRange: [0, 6],
    sunElevationDeg: CITY_SUN,
    controlsElement: stage.renderer.domElement,
  });
  for (const l of query.get('off')?.split(',') ?? []) view.setLayer(l as never, false);
  if (query.has('section')) view.setLayer('section', true);
  stage.show(view);
  const render = () => {
    const modes: [UrbanMode, string][] = [
      ['temperature', '氣溫'],
      ['wind', '風速'],
      ['surface', '表面溫度'],
    ];
    footer.innerHTML = `${legendHtml(view.legend)}<nav>${modes
      .map(([m, label]) => `<button data-mode="${m}" aria-pressed="${m === view.mode}">${label}</button>`)
      .join('')}</nav>${NOTE}`;
    for (const b of footer.querySelectorAll('button'))
      b.onclick = () => {
        view.setMode(b.dataset.mode as UrbanMode);
        render();
      };
  };
  render();
}

await (query.get('scene') === 'car' ? car() : city());
if (query.has('manual')) {
  // scripts/shots.mjs drives the clock itself, so a slow machine draws the same picture.
  const settled = () =>
    Promise.all(
      stages.map((s) => (s.renderer.backend as unknown as { device: GPUDevice }).device.queue.onSubmittedWorkDone()),
    );
  Object.assign(window, {
    advance: async (n: number) => {
      for (let i = 0; i < n; i++) for (const s of stages) s.advance(1 / 60);
      await settled();
    },
    draw: async () => {
      await new Promise((r) => requestAnimationFrame(r));
      for (const s of stages) s.draw(1 / 60);
      await settled();
      await new Promise((r) => requestAnimationFrame(r));
    },
  });
} else for (const s of stages) s.start();
document.body.dataset.ready = 'true';
