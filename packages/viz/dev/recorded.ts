import type { FieldFrame } from '@snapaero/schema';

/** Load fields written by scripts/record.mjs. */
export async function loadRecorded(name: string): Promise<FieldFrame[]> {
  const res = await fetch(`/recorded/${name}.json`);
  if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error('Run `pnpm record` first');
  const meta = await res.json();
  const buffer = await (await fetch(`/recorded/${name}.bin`)).arrayBuffer();
  let at = 0;
  const take = (n: number) => {
    const a = new Float32Array(buffer, at, n);
    at += n * 4;
    return a;
  };
  const n = meta.size[0] * meta.size[1] * meta.size[2];
  const solid = take(n);
  const frames: FieldFrame[] = meta.times.map((time: number) => ({
    dims: meta.dims,
    size: meta.size,
    cellSize: meta.cellSize,
    origin: meta.origin,
    time,
    velocity: { kind: 'cpu', data: take(n * meta.dims), components: meta.dims },
    pressure: { kind: 'cpu', data: take(n), components: 1 },
    temperature: meta.thermal ? { kind: 'cpu', data: take(n), components: 1 } : undefined,
    solid: { kind: 'cpu', data: solid, components: 1 },
  }));
  if (meta.faces) {
    const surface = {
      count: meta.faces,
      position: take(meta.faces * 3),
      normal: take(meta.faces * 3),
      temperatureC: take(meta.faces),
    };
    for (const f of frames) f.surface = surface;
  }
  return frames;
}
