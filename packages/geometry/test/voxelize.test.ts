import type { VoxelGrid } from '@snapaero/schema';
import { describe, expect, it } from 'vitest';
import { loadGlb, placeInWindFrame, type TriangleMesh, voxelizeMesh } from '../src';
import { box, merge, sphere, toGlb } from './shapes';

const volume = (g: VoxelGrid) => g.occupancy.reduce((n, v) => n + (v ? 1 : 0), 0) * g.voxelSize ** 3;
const at = (g: VoxelGrid, x: number, y: number, z: number) => {
  const [i, j, k] = [x, y, z].map((v, a) => Math.floor((v - g.origin[a]) / g.voxelSize));
  return g.occupancy[i + g.size[0] * (j + g.size[1] * k)];
};

describe('voxelizeMesh', () => {
  it('fills a box exactly, including edges that pass through cell centres', () => {
    expect(volume(voxelizeMesh(box([0, 0, 0], [4, 2, 3]), { voxelSize: 0.5 }))).toBe(24);
    // Faces and diagonals land exactly on centres: each side is counted once.
    expect(volume(voxelizeMesh(box([0.5, 0.5, 0.5], [4.5, 2.5, 3.5]), { voxelSize: 1 }))).toBe(24);
  });

  it('matches the volume of a sphere within 1%', () => {
    const g = voxelizeMesh(sphere([0, 2, 0], 1), { voxelSize: 0.05 });
    expect(Math.abs(volume(g) / ((4 / 3) * Math.PI) - 1)).toBeLessThan(0.01);
  });

  it('fills overlapping shells once and keeps the gap between separate ones', () => {
    const g = voxelizeMesh(merge(box([0, 0, 0], [4, 4, 4]), box([2, 0, 0], [6, 4, 4]), box([8, 0, 0], [9, 4, 4])), {
      voxelSize: 0.5,
    });
    expect(volume(g)).toBe(6 * 16 + 16);
    expect(at(g, 7, 2, 2)).toBe(0);
  });

  it('fills a model with no underside', () => {
    const g = voxelizeMesh(box([0, 1, 0], [4, 3, 4], ['bottom']), { voxelSize: 0.5 });
    expect(volume(g)).toBe(32);
    expect(at(g, 2, 0.6, 2)).toBe(0);
  });

  it('fills a closed model whose triangles face random ways', () => {
    const m = sphere([0, 2, 0], 1, 24);
    for (let t = 0; t < m.indices.length; t += 9) [m.indices[t], m.indices[t + 1]] = [m.indices[t + 1], m.indices[t]];
    const v = volume(voxelizeMesh(m, { voxelSize: 0.05 }));
    expect(Math.abs(v / 4.19 - 1)).toBeLessThan(0.03);
  });

  it('keeps plates thinner than a cell', () => {
    const g = voxelizeMesh(box([0, 2.01, 0], [4, 2.03, 4]), { voxelSize: 0.5 });
    expect(volume(g)).toBeCloseTo(8, 6);
  });

  it('puts y = 0 on a cell face and refuses oversized grids', () => {
    const g = voxelizeMesh(box([0, 0, 0], [1, 1, 1]), { voxelSize: 0.3 });
    expect(g.origin[1]).toBe(0);
    expect(() => voxelizeMesh(box([0, 0, 0], [1, 1, 1]), { voxelSize: 0.001 })).toThrow(/limit/);
  });

  it('handles a 300k-triangle model in under 3 s', () => {
    const m = sphere([0, 2, 0], 1, 280);
    const start = performance.now();
    voxelizeMesh(m, { voxelSize: 2 / 128 });
    const ms = performance.now() - start;
    console.log(`${m.indices.length / 3} triangles at 128^3: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(3000);
  });
});

describe('GLB', () => {
  it('applies node transforms, including mirroring', async () => {
    const glb = await toGlb(box([0, 0, 0], [1, 1, 1]), { translation: [5, 0, 0], scale: [-2, 1, 1] });
    const g = voxelizeMesh(await loadGlb(glb), { voxelSize: 0.25 });
    expect(volume(g)).toBe(2);
    expect(at(g, 4, 0.5, 0.5)).toBe(1);
  });

  it('turns the glTF front into the wind, rests it on the ground and sets real size', () => {
    // 1 wide (x), 1 high, 4 long (z), with a marker on the front (+z) end.
    const m: TriangleMesh = merge(box([0, 3, 0], [1, 3.5, 4]), box([0, 3.5, 3], [1, 4, 4]));
    const g = voxelizeMesh(placeInWindFrame(m, { realSize: { axis: 'length', meters: 8 } }), { voxelSize: 0.5 });
    expect(at(g, -3.5, 1.5, 0)).toBe(1); // marker is upwind
    expect(at(g, 3.5, 1.5, 0)).toBe(0);
    expect(at(g, 3.5, 0.25, 0)).toBe(1);
    expect(volume(g)).toBe(8 * 2 * 1 + 2 * 2 * 1);
  });

  it('rejects files that are not GLB', async () => {
    await expect(loadGlb(new Uint8Array(64))).rejects.toThrow(/valid GLB/);
  });
});
