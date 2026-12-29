// Drives the built demo on an emulated iPhone with the real model and a real
// photo, and leaves screenshots in .shots/. Run `build:demo` first.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));

// Not committed: fetched on first run. The photo is from the Apache-2.0 segment-anything repo.
const cached = async (name, url) => {
  const path = `${root}.cache/${name}`;
  if (!existsSync(path)) {
    mkdirSync(`${root}.cache`, { recursive: true });
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    writeFileSync(path, Buffer.from(await res.arrayBuffer()));
  }
  return path;
};
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite';
const photo = await cached(
  'truck.jpg',
  'https://raw.githubusercontent.com/facebookresearch/segment-anything/main/notebooks/images/truck.jpg',
);
const model = await cached('magic_touch.tflite', MODEL);

/** Runs in the page. Projects a 20 x 12 m wall with windows through a pinhole camera. */
function drawFacade() {
  const c = document.createElement('canvas');
  c.width = 1600;
  c.height = 1200;
  const ctx = c.getContext('2d');
  const yaw = 0.5;
  const at = (X, Y) => {
    const z = X * Math.sin(yaw) + 22;
    return [800 + (1200 * X * Math.cos(yaw)) / z, 640 + (1200 * Y) / z];
  };
  const quad = (x, y, w, h, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    for (const p of [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)]) ctx.lineTo(...p);
    ctx.fill();
  };
  const sky = ctx.createLinearGradient(0, 0, 0, 900);
  sky.addColorStop(0, '#6fa8dc');
  sky.addColorStop(1, '#dcebf7');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1600, 1200);
  ctx.fillStyle = '#77796f';
  ctx.fillRect(0, 880, 1600, 320);
  quad(-10, -6, 20, 12, '#c9805a');
  for (let r = 0; r < 4; r++) for (let k = 0; k < 7; k++) quad(-9 + k * 2.7, -5.2 + r * 2.9, 1.7, 1.6, '#2c3e50');
  return { png: c.toDataURL('image/png').split(',')[1], corners: [at(-10, -6), at(10, -6), at(10, 6), at(-10, 6)] };
}

const server = await preview({ root: `${root}demo`, preview: { port: 0 }, logLevel: 'error' });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ ...devices['iPhone 15 Pro'], locale: 'zh-TW' });
  page.setDefaultTimeout(12_000);
  const errors = [];
  const outside = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.context().on('request', (r) => {
    if (!/^(blob:|data:|http:\/\/localhost)/.test(r.url())) outside.push(r.url());
  });
  await page.context().route(MODEL, (r) => r.fulfill({ path: model, headers: { 'access-control-allow-origin': '*' } }));
  if (process.env.DEBUG) page.on('console', (m) => console.log('[page]', m.text().slice(0, 300)));
  let n = 0;
  const shot = (name) => page.screenshot({ path: `${root}.shots/${++n}-${name}.png` });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tapPhoto = async (fx, fy) => {
    const box = await page.getByRole('application').filter({ visible: true }).boundingBox();
    const scale = Math.min((box.width - 32) / 1600, (box.height - 32) / 1067);
    await page.touchscreen.tap(
      box.x + box.width / 2 + (fx - 0.5) * 1600 * scale,
      box.y + box.height / 2 + (fy - 0.5) * 1067 * scale,
    );
  };
  const idle = () => page.waitForFunction(() => !document.querySelector('.sac-pulse'));

  await page.goto(server.resolvedUrls.local[0]);
  await shot('pick');
  await page.getByTestId('library').setInputFiles(photo);
  await page.getByText('點一下你要模擬的物體').waitFor();
  await shot('select-start');
  assert(await button('下一步').isDisabled());
  const t0 = Date.now();
  await tapPhoto(0.35, 0.5);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some((b) => b.textContent === '下一步' && !b.disabled),
  );
  console.log('first tap to mask:', Date.now() - t0, 'ms');
  await shot('selected');

  // Removing something joined to the subject must not wipe the selection.
  await button('排除').tap();
  await tapPhoto(0.6, 0.5);
  await idle();
  await page.getByText('請改用「擦掉」').waitFor();
  await button('擦掉').tap();
  await shot('erase');

  await button('下一步').tap();
  await shot('level');
  await page.getByRole('switch', { name: '四角校正' }).tap();
  const corner = await page.getByRole('button', { name: '右上角' }).boundingBox();
  await page.mouse.move(corner.x + 24, corner.y + 24);
  await page.mouse.down();
  await page.mouse.move(corner.x + 40, corner.y + 12, { steps: 4 });
  await shot('corners');
  await page.mouse.up();
  await page.getByRole('switch', { name: '四角校正' }).tap();
  await button('下一步').tap();
  await shot('size-empty');
  assert(await button('開始模擬').isDisabled());
  await button('左右翻轉').tap();
  await page.getByTestId('meters').fill('4.9');
  await shot('size');
  await button('總高').tap();
  const heightM = Number(await page.getByTestId('meters').inputValue());
  assert(heightM > 1.4 && heightM < 2.1, `height ${heightM}`);
  await button('開始模擬').tap();
  const result = JSON.parse(await page.getByTestId('result').textContent());
  await page.waitForTimeout(300);
  await shot('result');
  console.log(result, 'height', heightM);
  assert(result.groundY < result.height);
  assert(Math.abs(result.metersPerPixel * (result.width - 12) - 4.9) < 0.1);

  // Facade: a 20 x 12 m wall seen at an angle, drawn so the right answer is known.
  await page.goto(`${server.resolvedUrls.local[0]}?mode=facade`);
  const facade = await page.evaluate(drawFacade);
  await page
    .getByTestId('library')
    .setInputFiles({ name: 'facade.png', mimeType: 'image/png', buffer: Buffer.from(facade.png, 'base64') });
  await page.getByText('點一下你要模擬的物體').waitFor();
  const place = async (p) => {
    const box = await page.getByRole('application').filter({ visible: true }).boundingBox();
    const scale = Math.min((box.width - 48) / 1600, (box.height - 48) / 1200);
    return [box.x + box.width / 2 + (p[0] - 800) * scale, box.y + box.height / 2 + (p[1] - 600) * scale];
  };
  await page.touchscreen.tap(...(await place([830, 640])));
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some((b) => b.textContent === '下一步' && !b.disabled),
  );
  await button('下一步').tap();
  for (const [i, name] of ['左上角', '右上角', '右下角', '左下角'].entries()) {
    const b = await button(name).boundingBox();
    await page.mouse.move(b.x + 24, b.y + 24);
    await page.mouse.down();
    await page.mouse.move(...(await place(facade.corners[i])), { steps: 3 });
    if (i === 1) await shot('facade-corner');
    await page.mouse.up();
  }
  await shot('facade-corners');
  await button('下一步').tap();
  await page.getByTestId('meters').fill('12');
  await shot('facade-size');
  const [, facadeLength] = (await page.locator('output').textContent()).match(/長 ([\d.]+) m/);
  console.log('facade length', facadeLength, '(true 20)');
  assert(Math.abs(Number(facadeLength) - 20) < 0.5);
  await page.setViewportSize({ width: 852, height: 393 });
  await page.waitForTimeout(200);
  await shot('landscape');

  assert.deepEqual(errors, []);
  assert.deepEqual([...new Set(outside)], [MODEL], 'only the model may be fetched from outside');
  console.log('ok');
} catch (e) {
  await browser
    .contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: `${root}.shots/failure.png` });
  throw e;
} finally {
  await browser.close();
  await server.close();
}
