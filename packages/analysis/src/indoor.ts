import type { FieldFrame } from '@snapaero/schema';

interface Room {
  id: string;
  outdoor: boolean;
  boxes: { min: readonly number[]; max: readonly number[] }[];
}
export interface RoomSummary {
  id: string;
  temperatureC: number;
  /** 平均風速 (m/s)。 */
  speed: number;
}

/** 人活動的高度範圍（公尺）。 */
const LOW = 0.1;
const HIGH = 1.8;

/** 每個房間在人活動高度內的平均氣溫與風速。 */
export function summarizeRooms(f: FieldFrame, rooms: readonly Room[]): RoomSummary[] {
  if (f.velocity.kind !== 'cpu' || f.solid.kind !== 'cpu' || f.temperature?.kind !== 'cpu')
    throw new Error('需要 CPU 流場');
  const v = f.velocity.data;
  const t = f.temperature.data;
  const solid = f.solid.data;
  const [nx, ny] = f.size;
  const at = (m: number, a: number) => Math.round((m - f.origin[a]) / f.cellSize);
  return rooms
    .filter((r) => !r.outdoor)
    .map(({ id, boxes }) => {
      let n = 0;
      let heat = 0;
      let speed = 0;
      for (const { min, max } of boxes)
        for (let k = at(min[2], 2); k < at(max[2], 2); k++)
          for (let j = at(LOW, 1); j < at(HIGH, 1); j++)
            for (let i = at(min[0], 0); i < at(max[0], 0); i++) {
              const c = i + nx * (j + ny * k);
              if (solid[c]) continue;
              n++;
              heat += t[c];
              speed += Math.hypot(v[3 * c], v[3 * c + 1], v[3 * c + 2]);
            }
      return { id, temperatureC: n ? heat / n : Number.NaN, speed: n ? speed / n : 0 };
    });
}
