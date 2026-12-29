import type { VoxelGrid } from '@snapaero/schema';

/** 決定計算範圍與格子大小，把體素重新取樣進去。 */
export function resample(g: VoxelGrid, dir: readonly [number, number], budget: number) {
  const [gx, gy, gz] = g.size;
  const v = g.voxelSize;
  const at = (i: number, j: number, k: number) => g.occupancy[i + gx * (j + gy * k)];
  const j0 = Math.max(0, Math.round(-g.origin[1] / v)); // 地表以上的第一層
  let x0 = gx;
  let x1 = -1;
  let z0 = gz;
  let z1 = -1;
  let top = -1;
  for (let k = 0; k < gz; k++)
    for (let j = j0; j < gy; j++)
      for (let i = 0; i < gx; i++)
        if (at(i, j, k)) {
          x0 = Math.min(x0, i);
          x1 = Math.max(x1, i);
          z0 = Math.min(z0, k);
          z1 = Math.max(z1, k);
          top = Math.max(top, j);
        }
  if (x1 < 0) throw new Error('地表以上沒有任何建築');
  const H = g.origin[1] + (top + 1) * v;
  const minX = g.origin[0] + x0 * v;
  const maxX = g.origin[0] + (x1 + 1) * v;
  const minZ = g.origin[2] + z0 * v;
  const maxZ = g.origin[2] + (z1 + 1) * v;
  const scale = Math.max(H, 0.5 * Math.min(maxX - minX, maxZ - minZ));
  // 上風處 1.3 倍、側面 1.2 倍、下風處 2.6 倍樓高
  const pad = (d: number) => scale * (1.2 + (d > 0 ? 1.4 * d : 0.1 * -d));
  const lo = [minX - pad(-dir[0]), 0, minZ - pad(-dir[1])];
  const span = [maxX + pad(dir[0]) - lo[0], H * 2.2, maxZ + pad(dir[1]) - lo[2]];
  const dx = Math.cbrt((span[0] * span[1] * span[2]) / budget);
  const size: [number, number, number] = [
    Math.max(8, Math.round(span[0] / dx)),
    Math.max(8, Math.round(span[1] / dx)),
    Math.max(8, Math.round(span[2] / dx)),
  ];
  const [nx, ny, nz] = size;
  const origin: [number, number, number] = [lo[0], 0, lo[2]];
  const material = new Uint8Array(nx * ny * nz);
  const ground = new Uint8Array(nx * nz);
  const n = Math.max(2, Math.min(4, Math.ceil(dx / v)));
  const need = (n * n * n) / 2;
  for (let k = 0; k < nz; k++)
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        let hit = 0;
        let code = 0;
        for (let c = 0; c < n; c++)
          for (let b = 0; b < n; b++)
            for (let a = 0; a < n; a++) {
              const I = Math.floor((lo[0] + (i + (a + 0.5) / n) * dx - g.origin[0]) / v);
              const J = Math.floor(((j + (b + 0.5) / n) * dx - g.origin[1]) / v);
              const K = Math.floor((lo[2] + (k + (c + 0.5) / n) * dx - g.origin[2]) / v);
              if (I < 0 || J < j0 || K < 0 || I >= gx || J >= gy || K >= gz) continue;
              const o = at(I, J, K);
              if (o) {
                hit++;
                code = o;
              }
            }
        if (hit >= need) material[i + nx * (j + ny * k)] = code;
      }
      if (j0 > 0) {
        // 計算範圍超出輸入時，沿用最近的地面材質
        const I = Math.min(gx - 1, Math.max(0, Math.floor((lo[0] + (i + 0.5) * dx - g.origin[0]) / v)));
        const K = Math.min(gz - 1, Math.max(0, Math.floor((lo[2] + (k + 0.5) * dx - g.origin[2]) / v)));
        ground[i + nx * k] = at(I, j0 - 1, K);
      }
    }
  return { size, dx, origin, material, ground, height: H };
}
