import type { FieldFrame, VoxelGrid } from '@snapaero/schema';
import { DataUtils } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { aboveGround, solidBounds } from '../src/buildings.ts';
import { colormapCss, sampleColormap } from '../src/colormaps.ts';
import { packHalf } from '../src/field-source.ts';
import { suggestTemperatureRange, wakeLossPct } from '../src/scalars.ts';
import { inletSeeds } from '../src/streamlines.ts';
import { splatSurface } from '../src/surface-temperature.ts';
import { meshVoxels } from '../src/voxel-mesh.ts';

function grid(size: [number, number, number], filled: (x: number, y: number, z: number) => boolean): VoxelGrid {
  const [nx, ny, nz] = size;
  const occupancy = new Uint8Array(nx * ny * nz);
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (filled(x, y, z)) occupancy[x + nx * (y + ny * z)] = 1;
  return { occupancy, size, voxelSize: 2, origin: [0, 0, 0], materials: { 1: { name: 'wall', albedo: 0.3 } } };
}

/** Area and outward-ness from the triangles themselves, not from the stored normals. */
function measure(m: ReturnType<typeof meshVoxels>) {
  let area = 0;
  let volume = 0;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) =>
      Array.from(m.positions.slice(m.indices[t + k] * 3, m.indices[t + k] * 3 + 3)),
    );
    const u = b.map((v, i) => v - a[i]);
    const w = c.map((v, i) => v - a[i]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    area += Math.hypot(...n) / 2;
    volume += (n[0] * a[0] + n[1] * a[1] + n[2] * a[2]) / 6;
    const stored = m.normals.slice(m.indices[t] * 3, m.indices[t] * 3 + 3);
    expect(n[0] * stored[0] + n[1] * stored[1] + n[2] * stored[2]).toBeGreaterThan(0);
  }
  return { area, volume, quads: m.indices.length / 6 };
}

describe('meshVoxels', () => {
  it('turns a box into five faces: the one on the ground is never seen', () => {
    const m = measure(meshVoxels(grid([5, 4, 5], (x, y, z) => x >= 1 && x < 4 && y < 3 && z >= 1 && z < 3)));
    // 6 x 6 x 4 m
    expect(m.quads).toBe(5);
    expect(m.area).toBeCloseTo(2 * 6 * 6 + 2 * 4 * 6 + 6 * 4);
    // The missing face lies in y = 0, so the signed volume is still exact.
    expect(m.volume).toBeCloseTo(6 * 6 * 4);
  });
  it('keeps every exposed face of an irregular shape', () => {
    const shape = (x: number, y: number, z: number) => (x * 7 + y * 13 + z * 5) % 3 === 0;
    const g = grid([5, 5, 5], shape);
    let faces = 0;
    for (let z = 0; z < 5; z++)
      for (let y = 0; y < 5; y++)
        for (let x = 0; x < 5; x++) {
          if (!shape(x, y, z)) continue;
          for (const [a, b, c] of [
            [1, 0, 0],
            [-1, 0, 0],
            [0, 1, 0],
            [0, -1, 0],
            [0, 0, 1],
            [0, 0, -1],
          ]) {
            const [i, j, k] = [x + a, y + b, z + c];
            const outside = i < 0 || j < 0 || k < 0 || i > 4 || j > 4 || k > 4;
            if ((outside || !shape(i, j, k)) && !(b === -1 && y === 0)) faces++;
          }
        }
    expect(measure(meshVoxels(g)).area).toBeCloseTo(faces * 4);
  });
  it('rejects a grid whose data does not match its size', () => {
    expect(() => meshVoxels({ occupancy: new Uint8Array(3), size: [2, 2, 2], voxelSize: 1 })).toThrow('expected 8');
  });
});

describe('buildings', () => {
  it('drops ground layers below y = 0', () => {
    const g = {
      ...grid([4, 5, 4], (x, y) => y < 2 || (x === 1 && y < 4)),
      origin: [10, -4, 0] as [number, number, number],
    };
    const cut = aboveGround(g);
    expect(cut.size).toEqual([4, 3, 4]);
    expect(cut.origin).toEqual([10, 0, 0]);
    expect(solidBounds(cut)).toEqual({ min: [12, 0, 0], max: [14, 4, 8] });
  });
  it('says so when there is nothing to draw', () => {
    expect(() => solidBounds(grid([2, 2, 2], () => false))).toThrow('no buildings');
  });
});

describe('fields', () => {
  it('pads vectors to four channels and survives bad numbers', () => {
    const half = packHalf(new Float32Array([1, -2, 0.5, Number.NaN, 1e9, 3]), 3);
    expect(Array.from(half, DataUtils.fromHalfFloat)).toEqual([1, -2, 0.5, 0, 0, 65504, 3, 0]);
  });
  it('spreads surface temperature into the air next to a wall, not into the wall', () => {
    const at = (x: number, y: number, z: number) => x + 6 * (y + 3 * z);
    // A face at x = 2 m looking towards +x, in cell (1, 1, 1) of a grid that starts at x = 1 m.
    const t = splatSurface(
      { size: [6, 3, 3], cellSize: 1, origin: [1, 0, 0] },
      {
        count: 1,
        position: new Float32Array([2, 1.5, 1.5]),
        normal: new Float32Array([1, 0, 0]),
        temperatureC: new Float32Array([50]),
      },
    );
    expect(t[at(1, 1, 1)]).toBe(50);
    expect(t[at(3, 1, 1)]).toBe(50);
    expect(Array.from(t).every((v) => v === 50)).toBe(true);
    const two = splatSurface(
      { size: [6, 3, 3], cellSize: 1, origin: [1, 0, 0] },
      {
        count: 2,
        position: new Float32Array([2, 1.5, 1.5, 6, 1.5, 1.5]),
        normal: new Float32Array([1, 0, 0, -1, 0, 0]),
        temperatureC: new Float32Array([50, 30]),
      },
    );
    expect(two[at(1, 1, 1)]).toBe(50);
    expect(two[at(4, 1, 1)]).toBe(30);
    expect(two[at(2, 1, 1)]).toBe(50);
  });
  it('picks a temperature scale that ignores solids and rare hot cells', () => {
    const n = 1000;
    const temperature = new Float32Array(n).fill(30);
    const solid = new Float32Array(n);
    temperature.fill(35.4, 0, 100);
    temperature[500] = 90;
    temperature.fill(-50, 900);
    solid.fill(1, 900);
    const cpu = (data: Float32Array) => ({ kind: 'cpu' as const, data, components: 1 as const });
    const frame: FieldFrame = {
      dims: 3,
      size: [10, 10, 10],
      cellSize: 1,
      origin: [0, 0, 0],
      time: 0,
      velocity: { kind: 'cpu', data: new Float32Array(n * 3), components: 3 },
      pressure: cpu(solid),
      temperature: cpu(temperature),
      solid: cpu(solid),
    };
    expect(suggestTemperatureRange(frame)).toEqual([30, 36]);
  });
  it('counts reversed flow as more than a full loss', () => {
    const ref = { windSpeed: 10, airDensity: 1.2 };
    expect([10, 0, -5].map((u) => wakeLossPct(u, ref))).toEqual([0, 100, 150]);
  });
});

describe('colour and seeds', () => {
  it('clamps and handles missing values', () => {
    expect(sampleColormap('thermal', -1)).toEqual(sampleColormap('thermal', 0));
    expect(sampleColormap('thermal', Number.POSITIVE_INFINITY)).toEqual(sampleColormap('thermal', 1));
    expect(sampleColormap('thermal', Number.NaN)).toEqual(sampleColormap('thermal', 0));
    expect(colormapCss('wind')).toMatch(/^linear-gradient\(to right, rgb\(/);
  });
  it('gets brighter all the way up for wake loss', () => {
    const luma = Array.from({ length: 33 }, (_, i) => {
      const [r, g, b] = sampleColormap('inferno', i / 32);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    });
    expect(luma.every((v, i) => i === 0 || v > luma[i - 1])).toBe(true);
  });
  it('starts streamlines inside a domain that is not at zero', () => {
    const seeds = inletSeeds({ extent: [100, 40, 60], origin: [-20, 0, -30] }, 3, 4, { maxHeight: 20 });
    expect(seeds).toHaveLength(12);
    for (const [x, y, z] of seeds) {
      expect(x).toBeCloseTo(-19);
      expect(y > 0 && y < 20).toBe(true);
      expect(z > -30 && z < 30).toBe(true);
    }
  });
});
