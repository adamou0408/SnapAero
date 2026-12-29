import type { VoxelGrid } from '@snapaero/schema';

export interface VoxelMesh {
  /** Metres, relative to the grid's corner. */
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

/**
 * Greedy meshing: merge coplanar exposed voxel faces into rectangles. A tower becomes a handful of
 * quads instead of thousands. Faces on the ground (y = 0, looking down) are dropped.
 */
export function meshVoxels(grid: Pick<VoxelGrid, 'occupancy' | 'size' | 'voxelSize'>): VoxelMesh {
  const { occupancy, size, voxelSize } = grid;
  const [nx, ny, nz] = size;
  if (occupancy.length !== nx * ny * nz) {
    throw new Error(`occupancy: expected ${nx * ny * nz} voxels, got ${occupancy.length}`);
  }
  const filled = (x: number, y: number, z: number) =>
    x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz && occupancy[x + nx * (y + ny * z)] !== 0;

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;
    const mask = new Uint8Array(size[u] * size[v]);
    for (const sign of [1, -1]) {
      for (let layer = 0; layer < size[d]; layer++) {
        if (d === 1 && sign === -1 && layer === 0) continue;
        const c: [number, number, number] = [0, 0, 0];
        c[d] = layer;
        for (let j = 0; j < size[v]; j++) {
          for (let i = 0; i < size[u]; i++) {
            c[u] = i;
            c[v] = j;
            const n: [number, number, number] = [...c];
            n[d] += sign;
            mask[i + j * size[u]] = filled(...c) && !filled(...n) ? 1 : 0;
          }
        }
        for (let j = 0; j < size[v]; j++) {
          for (let i = 0; i < size[u]; ) {
            if (!mask[i + j * size[u]]) {
              i++;
              continue;
            }
            let w = 1;
            while (i + w < size[u] && mask[i + w + j * size[u]]) w++;
            let h = 1;
            grow: while (j + h < size[v]) {
              for (let k = 0; k < w; k++) if (!mask[i + k + (j + h) * size[u]]) break grow;
              h++;
            }
            for (let b = 0; b < h; b++) mask.fill(0, i + (j + b) * size[u], i + w + (j + b) * size[u]);

            const base = positions.length / 3;
            for (const [du, dv] of [
              [0, 0],
              [w, 0],
              [w, h],
              [0, h],
            ]) {
              const p = [0, 0, 0];
              p[d] = layer + (sign > 0 ? 1 : 0);
              p[u] = i + du;
              p[v] = j + dv;
              positions.push(p[0] * voxelSize, p[1] * voxelSize, p[2] * voxelSize);
              const n = [0, 0, 0];
              n[d] = sign;
              normals.push(n[0], n[1], n[2]);
            }
            const order = sign > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
            for (const k of order) indices.push(base + k);
            i += w;
          }
        }
      }
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
  };
}
