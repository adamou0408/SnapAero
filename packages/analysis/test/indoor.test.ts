import type { FieldFrame } from '@snapaero/schema';
import { expect, test } from 'vitest';
import { summarizeRooms } from '../src';

test('房間摘要只算該房間、人活動高度內的空氣', () => {
  // 2 × 4 × 1 格、每格 1 公尺：左右各一間房，最上面兩層高過頭頂
  const n = 8;
  const t = Float32Array.from({ length: n }, (_, c) => (c % 2 ? 30 : 26) + (c >= 4 ? 50 : 0));
  const velocity = new Float32Array(3 * n);
  velocity[0] = 0.4;
  const solid = new Float32Array(n);
  solid[3] = 1;
  t[3] = 99;
  const f: FieldFrame = {
    dims: 3,
    size: [2, 4, 1],
    cellSize: 1,
    origin: [0, 0, 0],
    time: 0,
    velocity: { kind: 'cpu', data: velocity, components: 3 },
    pressure: { kind: 'cpu', data: new Float32Array(n), components: 1 },
    temperature: { kind: 'cpu', data: t, components: 1 },
    solid: { kind: 'cpu', data: solid, components: 1 },
  };
  const room = (id: string, x: number, outdoor = false) => ({
    id,
    outdoor,
    boxes: [{ min: [x, 0, 0], max: [x + 1, 4, 1] }],
  });
  const [a, b, ...rest] = summarizeRooms(f, [room('a', 0), room('b', 1), room('balcony', 1, true)]);
  expect(rest).toHaveLength(0);
  expect(a.temperatureC).toBe(26);
  expect(a.speed).toBeCloseTo(0.2);
  expect(b.temperatureC).toBe(30);
});
