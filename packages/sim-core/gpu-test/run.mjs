// 用軟體 GPU 跑 test/urban-cases.ts，確認 WebGPU 解算器通過與 CPU 相同的案例。
// CHROME=瀏覽器路徑 可指定瀏覽器；沒有設定時使用系統安裝的 Chrome。
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  configFile: false,
  logLevel: 'error',
  server: { port: 0 },
});
await server.listen();
const browser = await chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }),
  args: [
    '--enable-unsafe-webgpu',
    '--use-webgpu-adapter=swiftshader',
    '--use-angle=swiftshader',
    '--use-vulkan=swiftshader',
    '--enable-features=Vulkan',
    '--disable-gpu-watchdog',
  ],
});
let failed = 0;
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log(e.message));
  await page.goto(`${server.resolvedUrls.local[0]}gpu-test/index.html`);
  await page.waitForFunction(() => globalThis.count, null, { timeout: 30_000 });
  const only = process.argv[2];
  const count = await page.evaluate(() => globalThis.count);
  for (let i = 0; i < count; i++) {
    if (only && Number(only) !== i) continue;
    const r = await page.evaluate((n) => globalThis.run(n), i);
    console.log(`${r.name}（${r.steps} 步，${r.seconds.toFixed(0)} 秒）`);
    for (const e of r.errors) console.log('  GPU 錯誤：', e);
    failed += r.errors.length;
    for (const c of r.checks) {
      const ok = c.value >= c.min && c.value <= c.max;
      if (!ok) failed++;
      console.log(`  ${ok ? '✓' : '✗'} ${c.what} = ${c.value.toFixed(3)}（${c.min} 到 ${c.max}）`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
if (failed) process.exitCode = 1;
