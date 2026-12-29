import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { decodeSvox } from '../src';

describe('decodeSvox', () => {
  it('reads a file written by services/ml', async () => {
    // Made by services/ml/tests/make_svox_fixture.py: one 20 x 20 x 24 m building, 20 m east and 10 m north.
    const file = await readFile(new URL('./fixtures/one-building.svox', import.meta.url));
    const { grid, focus, attribution } = await decodeSvox(file);
    const [nx, ny] = grid.size;
    const at = (x: number, y: number, z: number) => {
      const [i, j, k] = [x, y, z].map((v, a) => Math.floor((v - grid.origin[a]) / grid.voxelSize));
      return grid.materials[grid.occupancy[i + nx * (j + ny * k)]]?.name;
    };
    expect(at(30, 1, -20)).toBe('focus-building');
    expect(at(30, 1, 20)).toBeUndefined();
    expect(at(30, -1, 20)).toBe('asphalt');
    expect(focus).toEqual({ name: '測試樓', heightM: 24, heightGuessed: false });
    expect(attribution[0]).toContain('OpenStreetMap');
  });

  it('rejects other files', async () => {
    await expect(decodeSvox(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });
});
