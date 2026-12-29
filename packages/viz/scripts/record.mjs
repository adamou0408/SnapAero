// Runs the real solver on the demo scenes and stores the fields in dev/public/recorded (git-ignored).
// Usage: node scripts/record.mjs car-a|car-b|city|tower
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const name = process.argv[2];
const urban = name === 'city' || name === 'tower';
const root = fileURLToPath(new URL('..', import.meta.url));
const vite = await createServer({
  root,
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true, ws: false },
  appType: 'custom',
});
const { createBackend } = await vite.ssrLoadModule('@snapaero/sim-core');
const scene =
  name === 'city'
    ? (await vite.ssrLoadModule('/dev/scenes/city.ts')).cityScene()
    : name === 'tower'
      ? (await vite.ssrLoadModule('/dev/scenes/city.ts')).towerScene()
      : (await vite.ssrLoadModule('/dev/scenes/car.ts')).carScene(name === 'car-b');
const backend = createBackend(scene, { aspect: 2.4 });
const started = Date.now();
await backend.init(scene);
let steps = 0;
while (Date.now() - started < 50_000) {
  backend.step(5);
  steps += 5;
  const { warmup } = await backend.probe();
  if (warmup >= 1 && urban) break;
  if (warmup >= 1 && steps >= 4500) break;
}
const count = urban ? 1 : 60;
const chunks = [];
const times = [];
let frame;
for (let n = 0; n < count; n++) {
  if (n) backend.step(12);
  frame = backend.fields();
  times.push(frame.time);
  if (!n) chunks.push(frame.solid.data.slice());
  for (const f of [frame.velocity, frame.pressure, frame.temperature]) if (f) chunks.push(f.data.slice());
}
const s = frame.surface;
if (s) chunks.push(s.position, s.normal, s.temperatureC);
const out = new URL('../dev/public/recorded/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(
  new URL(`${name}.bin`, out),
  Buffer.concat(chunks.map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))),
);
writeFileSync(
  new URL(`${name}.json`, out),
  JSON.stringify({
    dims: frame.dims,
    size: frame.size,
    cellSize: frame.cellSize,
    origin: frame.origin,
    times,
    thermal: !!frame.temperature,
    faces: s?.count ?? 0,
  }),
);
const pct = (a, stride = 1) => {
  const v = [];
  for (let i = 0; i < a.length; i += stride) if (!frame.solid.data[i / stride]) v.push(a[i]);
  v.sort((x, y) => x - y);
  return [0.01, 0.5, 0.9, 0.99, 1].map((q) => v[Math.min(v.length - 1, Math.floor(q * v.length))].toFixed(2)).join(' ');
};
console.log(
  name,
  frame.size,
  frame.cellSize.toFixed(3),
  'steps',
  steps,
  'warmup',
  (await backend.probe()).warmup,
  'ms',
  Date.now() - started,
  '\n u',
  pct(frame.velocity.data, frame.velocity.components),
  '\n p',
  pct(frame.pressure.data),
  frame.temperature
    ? `\n T ${pct(frame.temperature.data)}\n surf ${Math.min(...s.temperatureC)}..${Math.max(...s.temperatureC)}`
    : '',
);
await vite.close();
