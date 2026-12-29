import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { indoorGrid, loadGlb, loadIndoor, outwardOf } from '../src/index';

const bytes = new Uint8Array(
  readFileSync(new URL('../../../apps/web/public/samples/two-bedroom.glb', import.meta.url)),
);

/** Air cells reachable from the first air cell. */
function connected({ occupancy, size: [nx, ny] }: ReturnType<typeof indoorGrid>['grid'], from: number) {
  const seen = new Uint8Array(occupancy.length);
  const stack = [from];
  seen[from] = 1;
  for (let c = stack.pop(); c !== undefined; c = stack.pop())
    for (const d of [1, -1, nx, -nx, nx * ny, -nx * ny]) {
      if (occupancy[c + d] || seen[c + d]) continue;
      seen[c + d] = 1;
      stack.push(c + d);
    }
  return seen;
}

test('reads rooms, openings and columns, and still opens as a plain GLB', async () => {
  const home = await loadIndoor(bytes);
  expect(home.rooms.filter((r) => !r.outdoor)).toHaveLength(7);
  expect(home.parts.filter((p) => p.part === 'column')).toHaveLength(3);
  const [living, , kid] = home.openings;
  expect(outwardOf(home, living)).toEqual([0, -1]); // onto the balcony
  expect(outwardOf(home, kid)).toEqual([1, 0]);
  expect(outwardOf(home, home.openings.find((o) => o.id === 'd-master')!)).toBeNull();
  expect((await loadGlb(bytes)).indices.length).toBeGreaterThan(0);
});

test('columns and the ceiling are solid, and doors join or part the rooms', async () => {
  const home = await loadIndoor(bytes);
  const { grid, vents, glazing } = indoorGrid(home, (o) => o.type === 'door' && o.id !== 'd-main');
  const at = (x: number, y: number, z: number) => {
    const [i, j, k] = [x, y, z].map((v, a) => Math.floor((v - grid.origin[a]) / grid.voxelSize));
    return i + grid.size[0] * (j + grid.size[1] * k);
  };
  expect(grid.occupancy[at(1.8, 2, 2.6)]).toBe(0);
  expect(grid.occupancy[at(1.8, 3.45, 2.6)]).toBe(1);
  for (const y of [0.1, 1.7, 3.3]) expect(grid.occupancy[at(3.5, y, 2.6)]).toBe(1);
  expect(vents).toHaveLength(0);
  expect(glazing).toHaveLength(4);
  const joined = connected(grid, at(1.8, 2, 2.6));
  expect(joined[at(5, 2.6, 1.3)]).toBe(1);
  const shut = indoorGrid(home, () => false).grid;
  expect(connected(shut, at(1.8, 2, 2.6))[at(5, 2.6, 1.3)]).toBe(0);
});
