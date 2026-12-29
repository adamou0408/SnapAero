// Screenshots of the dev page. Usage: node scripts/shots.mjs name=query [...]; needs `pnpm record` first.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const shots = args.length
  ? args.map((a) => a.split(/=(.*)/s))
  : [
      ['car', 'scene=car'],
      ['city-temperature', 'mode=temperature'],
      ['city-wind', 'mode=wind'],
      ['city-surface', 'mode=surface'],
    ];
const frames = Number(process.env.FRAMES ?? 90);
const scale = Number(process.env.SCALE ?? 2);
const server = await createServer({
  root,
  publicDir: 'dev/public',
  configFile: false,
  logLevel: 'silent',
  server: { port: 0 },
});
await server.listen();
const browser = await chromium.launch({
  args: [
    '--enable-unsafe-webgpu',
    '--use-webgpu-adapter=swiftshader',
    '--use-angle=swiftshader',
    '--use-vulkan=swiftshader',
    '--enable-features=Vulkan',
    '--disable-gpu-watchdog',
  ],
});
mkdirSync(`${root}/shots`, { recursive: true });
let failed = false;
for (const [name, query] of shots) {
  const page = await browser.newPage({ viewport: { width: 390, height: 760 }, deviceScaleFactor: scale });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') {
      failed ||= m.type() === 'error';
      console.log(name, m.type(), m.text().slice(0, 1500));
    }
  });
  page.on('pageerror', (e) => {
    failed = true;
    console.log(name, 'pageerror', e.message);
  });
  await page.goto(`${server.resolvedUrls.local[0]}?manual&${query}`);
  await page.waitForSelector('body[data-ready]', { timeout: 40_000 });
  const t = Date.now();
  for (let i = 0; i < frames; i += 10) await page.evaluate(() => window.advance(10));
  const computed = Date.now() - t;
  await page.evaluate(() => window.draw());
  await page.screenshot({ path: `${root}/shots/${name}.png` });
  console.log(name, `${frames} updates ${computed} ms, draw ${Date.now() - t - computed} ms`);
  await page.close();
}
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
