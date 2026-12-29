import type { Material, VoxelGrid } from './contracts.ts';
import { bounds, type TriangleMesh } from './mesh.ts';

export interface VoxelizeOptions {
  /** Metres. */
  voxelSize: number;
  /** Air cells added on every side. Below the model none are added when it rests on y = 0. */
  padding?: number;
  material?: Material;
  /** Refuses grids larger than this, to protect phone memory. Default 16 million. */
  maxCells?: number;
}

export const DEFAULT_OBJECT_MATERIAL: Material = { name: 'object', albedo: 0.4, emissivity: 0.9 };

/**
 * Solid voxelization that tolerates the open, overlapping meshes that
 * photo-to-3D models produce. A cell is solid when any of these hold:
 *
 * 1. Its centre is inside along at least two of the three axes (signed
 *    crossings, or parity when the mesh has inconsistent winding). A model with
 *    no underside is still filled, because only the vertical axis is fooled.
 * 2. It cannot be reached from outside without crossing the surface.
 * 3. A surface passes through it and nothing around it is solid. This keeps
 *    parts thinner than a cell, such as spoilers and mirrors.
 */
export function voxelizeMesh(mesh: TriangleMesh, options: VoxelizeOptions): VoxelGrid {
  const h = options.voxelSize;
  if (!(h > 0)) throw new RangeError('voxelSize must be positive.');
  const pad = options.padding ?? 1;
  const { min, max } = bounds(mesh.positions, mesh.indices);
  if (min[0] === Infinity) throw new RangeError('The mesh has no triangles.');

  // Snap to multiples of h so that the ground (y = 0) is always a cell face.
  const lo = min.map((v) => Math.floor(v / h + 1e-9) - pad);
  if (min[1] >= -1e-9 * h) lo[1] = Math.max(lo[1], 0);
  const hi = max.map((v) => Math.ceil(v / h - 1e-9) + pad);
  const size = hi.map((v, a) => Math.max(1, v - lo[a])) as [number, number, number];
  const cells = size[0] * size[1] * size[2];
  const limit = options.maxCells ?? 16_000_000;
  if (cells > limit) {
    throw new RangeError(`The grid needs ${cells} cells, over the limit of ${limit}. Use a larger voxelSize.`);
  }

  // Work in cell units, where the centre of cell i is at i + 0.5.
  const p = new Float64Array(mesh.positions.length);
  for (let i = 0; i < p.length; i++) p[i] = mesh.positions[i] / h - lo[i % 3];

  const signed = hasConsistentWinding(mesh);
  const votes = new Uint8Array(cells);
  const shell = new Uint8Array(cells);
  for (let axis = 0; axis < 3; axis++) castAxis(p, mesh.indices, size, axis, signed, votes, shell);

  const occupancy = new Uint8Array(cells);
  const outside = floodOutside(shell, size);
  for (let i = 0; i < cells; i++) {
    if (votes[i] >= 2 || (!outside[i] && !shell[i])) occupancy[i] = 1;
  }
  keepThinParts(occupancy, shell, size);

  return {
    occupancy,
    size,
    voxelSize: h,
    origin: [lo[0] * h, lo[1] * h, lo[2] * h],
    materials: { 1: options.material ?? DEFAULT_OBJECT_MATERIAL },
  };
}

/** True when every edge shared by two triangles is traversed in opposite directions. */
function hasConsistentWinding({ positions, indices }: TriangleMesh): boolean {
  // Weld by position first: exporters split vertices at UV seams.
  const ids = new Map<string, number>();
  const weld = new Uint32Array(positions.length / 3);
  for (let i = 0; i < weld.length; i++) {
    const key = `${positions[i * 3]},${positions[i * 3 + 1]},${positions[i * 3 + 2]}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    weld[i] = id;
  }
  const n = ids.size;
  const directed = new Map<number, number>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = weld[indices[t + e]];
      const b = weld[indices[t + ((e + 1) % 3)]];
      if (a !== b) directed.set(a * n + b, (directed.get(a * n + b) ?? 0) + 1);
    }
  }
  let clash = 0;
  let total = 0;
  for (const [key, count] of directed) {
    const reverse = directed.get((key % n) * n + Math.floor(key / n)) ?? 0;
    total++;
    // Same direction twice with nothing opposite: two neighbours disagree.
    if (count > 1 && reverse === 0) clash++;
  }
  return clash <= total * 0.001;
}

/**
 * Casts one ray through each column of cell centres along `axis`, adding a vote
 * to cells inside the mesh and marking the shell cells nearest each crossing.
 */
function castAxis(
  p: Float64Array,
  indices: Uint32Array,
  size: [number, number, number],
  axis: number,
  signed: boolean,
  votes: Uint8Array,
  shell: Uint8Array,
): void {
  const u = (axis + 1) % 3;
  const v = (axis + 2) % 3;
  const stride = [1, size[0], size[0] * size[1]];
  const [sa, su, sv] = [stride[axis], stride[u], stride[v]];
  const [na, nu, nv] = [size[axis], size[u], size[v]];
  const change = new Int16Array(votes.length);

  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const [au, av, bu, bv, cu, cv] = [p[a + u], p[a + v], p[b + u], p[b + v], p[c + u], p[c + v]];
    const area = (bu - au) * (cv - av) - (bv - av) * (cu - au);
    if (area === 0) continue;
    const u0 = Math.max(0, Math.ceil(Math.min(au, bu, cu) - 0.5));
    const u1 = Math.min(nu - 1, Math.floor(Math.max(au, bu, cu) - 0.5));
    const v0 = Math.max(0, Math.ceil(Math.min(av, bv, cv) - 0.5));
    const v1 = Math.min(nv - 1, Math.floor(Math.max(av, bv, cv) - 0.5));
    const positive = area > 0;
    for (let j = v0; j <= v1; j++) {
      for (let i = u0; i <= u1; i++) {
        const x = i + 0.5;
        const y = j + 0.5;
        if (
          leftOf(au, av, bu, bv, x, y) !== positive ||
          leftOf(bu, bv, cu, cv, x, y) !== positive ||
          leftOf(cu, cv, au, av, x, y) !== positive
        ) {
          continue;
        }
        const wb = ((x - au) * (cv - av) - (y - av) * (cu - au)) / area;
        const wc = ((bu - au) * (y - av) - (bv - av) * (x - au)) / area;
        const depth = p[a + axis] * (1 - wb - wc) + p[b + axis] * wb + p[c + axis] * wc;
        const column = i * su + j * sv;
        const first = Math.max(0, Math.ceil(depth - 0.5));
        if (first < na) change[column + first * sa] += signed ? (positive ? 1 : -1) : 1;
        shell[column + Math.min(na - 1, Math.max(0, Math.floor(depth))) * sa] = 1;
      }
    }
  }

  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      let sum = 0;
      for (let k = 0, at = i * su + j * sv; k < na; k++, at += sa) {
        sum += change[at];
        if (signed ? sum !== 0 : sum % 2 !== 0) votes[at]++;
      }
    }
  }
}

/**
 * Side test that gives neighbouring triangles exact, opposite answers on their
 * shared edge, so a ray through an edge is counted once. The end points are
 * ordered first to make rounding identical, and ties are broken as if the
 * sample point were moved by an infinitesimal (e, e^2).
 */
function leftOf(ax: number, ay: number, bx: number, by: number, x: number, y: number): boolean {
  const swap = ax > bx || (ax === bx && ay > by);
  const [px, py, qx, qy] = swap ? [bx, by, ax, ay] : [ax, ay, bx, by];
  let side = (qx - px) * (y - py) - (qy - py) * (x - px);
  if (side === 0) side = -(qy - py);
  if (side === 0) side = qx - px;
  return swap ? side < 0 : side > 0;
}

/** Marks every non-shell cell connected to the grid boundary through cell faces. */
function floodOutside(shell: Uint8Array, [nx, ny, nz]: [number, number, number]): Uint8Array {
  const outside = new Uint8Array(shell.length);
  const queue = new Uint32Array(shell.length);
  let tail = 0;
  const visit = (i: number) => {
    if (!shell[i] && !outside[i]) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  const nxy = nx * ny;
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      // The bottom layer is not a source: a hollow standing on the ground is sealed by it.
      const face = z === 0 || z === nz - 1 || y === ny - 1;
      for (let x = 0; x < nx; x += face || nx === 1 ? 1 : nx - 1) visit(x + nx * y + nxy * z);
    }
  }
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    const x = i % nx;
    const y = Math.floor(i / nx) % ny;
    if (x > 0) visit(i - 1);
    if (x < nx - 1) visit(i + 1);
    if (y > 0) visit(i - nx);
    if (y < ny - 1) visit(i + nx);
    if (i >= nxy) visit(i - nxy);
    if (i < shell.length - nxy) visit(i + nxy);
  }
  return outside;
}

/** Adds shell cells with no solid cell among their 26 neighbours. */
function keepThinParts(solid: Uint8Array, shell: Uint8Array, [nx, ny, nz]: [number, number, number]): void {
  const add: number[] = [];
  for (let z = 0, i = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++, i++) {
        if (!shell[i] || solid[i]) continue;
        let near = false;
        for (let c = Math.max(0, z - 1); c <= Math.min(nz - 1, z + 1) && !near; c++) {
          for (let b = Math.max(0, y - 1); b <= Math.min(ny - 1, y + 1) && !near; b++) {
            for (let a = Math.max(0, x - 1); a <= Math.min(nx - 1, x + 1); a++) {
              if (solid[a + nx * (b + ny * c)]) {
                near = true;
                break;
              }
            }
          }
        }
        if (!near) add.push(i);
      }
    }
  }
  for (const i of add) solid[i] = 1;
}
