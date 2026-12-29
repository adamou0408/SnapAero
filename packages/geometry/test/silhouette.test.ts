import type { Silhouette } from '@snapaero/schema';
import { describe, expect, it } from 'vitest';
import { cleanSilhouette, extrudeSilhouette } from '../src';

function draw(width: number, height: number, solid: (x: number, y: number) => boolean): Silhouette {
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) mask[y * width + x] = solid(x, y) ? 1 : 0;
  return { mask, width, height, metersPerPixel: 0.02, groundY: null };
}

describe('silhouette', () => {
  it('removes specks and pinholes but keeps real openings', () => {
    const s = draw(200, 100, (x, y) => {
      if (x === 5 && y === 5) return true; // speck
      if (x === 60 && y === 40) return false; // pinhole
      if (x > 100 && x < 130 && y > 40 && y < 60) return false; // opening
      return x >= 40 && x < 160 && y >= 20 && y < 80;
    });
    const { mask } = cleanSilhouette(s);
    expect(mask[5 * 200 + 5]).toBe(0);
    expect(mask[40 * 200 + 60]).toBe(1);
    expect(mask[50 * 200 + 115]).toBe(0);
  });

  it('extrudes to the right size, upright, above the ground line', () => {
    const s = { ...draw(200, 100, (x, y) => x >= 50 && x < 150 && y >= 30 && y < (x < 100 ? 80 : 55)), groundY: 90 };
    const g = extrudeSilhouette(s, { voxelSize: 0.1, depth: 0.4 });
    expect(g.size).toEqual([20, 12, 4]);
    const at = (i: number, j: number) => g.occupancy[i + 20 * (j + 12)];
    expect(at(2, 1)).toBe(0); // gap under the object
    expect(at(2, 2)).toBe(1);
    expect(at(17, 5)).toBe(0); // the right half is raised
    expect(at(17, 9)).toBe(1);
  });
});
