import { WebIO } from '@gltf-transform/core';
import type { Indoor, Material, VoxelGrid } from '@snapaero/schema';
import { z } from 'zod';
import { UnsupportedModelError } from './mesh';

const Vec3 = z.tuple([z.number(), z.number(), z.number()]);
const Box = z.object({ min: Vec3, max: Vec3 });
export type Box = z.infer<typeof Box>;

/** Scene extras written by cad2render. Metres, y up, north = -z, east = +x, floor top at y = 0. */
const IndoorExtras = z.object({
  format: z.literal('snapaero-indoor'),
  version: z.literal(1),
  name: z.string(),
  height: z.number().positive(),
  bounds: Box,
  rooms: z.array(z.object({ id: z.string(), name: z.string(), outdoor: z.boolean(), boxes: z.array(Box) })).min(1),
  openings: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      type: z.enum(['window', 'door']),
      axis: z.enum(['x', 'z']),
      /** The hole through the wall, and the part of it that is air when open. */
      box: Box,
      clear: Box,
      open: z.boolean(),
      /** Room ids on the low and high side along `axis`; null is outside air. */
      between: z.tuple([z.string().nullable(), z.string().nullable()]),
    }),
  ),
});
const PartName = z.enum(['floor', 'ceiling', 'wall', 'column', 'shaft', 'pane', 'item']);
export type IndoorPart = Box & { part: z.infer<typeof PartName> };
export type IndoorModel = Omit<z.infer<typeof IndoorExtras>, 'format' | 'version'> & { parts: IndoorPart[] };
export type Opening = IndoorModel['openings'][number];

/** Reads a home exported for indoor airflow. */
export async function loadIndoor(bytes: Uint8Array): Promise<IndoorModel> {
  const doc = await new WebIO().readBinary(bytes).catch((cause) => {
    throw new UnsupportedModelError('The file is not a valid GLB.', { cause });
  });
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const extras = IndoorExtras.safeParse(scene?.getExtras().indoor);
  if (!extras.success) {
    throw new UnsupportedModelError('The GLB has no indoor data (extras.indoor).', { cause: extras.error });
  }
  const parts: IndoorPart[] = [];
  scene.traverse((node) => {
    const part = PartName.safeParse(node.getExtras().part);
    const mesh = node.getMesh();
    if (!part.success || !mesh) return;
    const m = node.getWorldMatrix();
    const min: Box['min'] = [Infinity, Infinity, Infinity];
    const max: Box['max'] = [-Infinity, -Infinity, -Infinity];
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      const v = [0, 0, 0];
      for (let i = 0; pos && i < pos.getCount(); i++) {
        pos.getElement(i, v);
        for (let a = 0; a < 3; a++) {
          const p = m[a] * v[0] + m[4 + a] * v[1] + m[8 + a] * v[2] + m[12 + a];
          min[a] = Math.min(min[a], p);
          max[a] = Math.max(max[a], p);
        }
      }
    }
    if (max[0] > -Infinity) parts.push({ part: part.data, min, max });
  });
  const { format: _f, version: _v, ...rest } = extras.data;
  return { ...rest, parts };
}

/** Which way is outside through this opening: a horizontal unit vector, or null between rooms. */
export function outwardOf(home: IndoorModel, o: Opening): [number, number] | null {
  const outside = o.between.map((id) => id === null || home.rooms.find((r) => r.id === id)?.outdoor === true);
  if (outside[0] === outside[1]) return null;
  const sign = outside[0] ? -1 : 1;
  return o.axis === 'x' ? [sign, 0] : [0, sign];
}

const MATERIALS: Record<number, Material> = {
  1: { name: 'shell', albedo: 0.6 },
  2: { name: 'item', albedo: 0.5 },
};

/**
 * Turns a home into solver cells. Everything is solid except rooms and open openings, so the
 * outside never needs cells. Walls are always at least one cell thick: neighbours that share an
 * edge round to the same cell face, which leaves no gaps.
 */
export function indoorGrid(
  home: IndoorModel,
  isOpen: (o: Opening) => boolean,
  cell = 0.1,
): { grid: VoxelGrid; vents: Indoor['vents']; glazing: Indoor['glazing'] } {
  const lo = home.bounds.min.map((v) => Math.floor(v / cell) - 1);
  const hi = home.bounds.max.map((v) => Math.ceil(v / cell) + 1);
  const size = lo.map((v, a) => hi[a] - v) as [number, number, number];
  const occupancy = new Uint8Array(size[0] * size[1] * size[2]).fill(1);
  const fill = (b: Box, value: number) => {
    const from = b.min.map((v, a) => Math.max(0, Math.round(v / cell) - lo[a]));
    const to = b.max.map((v, a) => Math.min(size[a], Math.max(Math.round(v / cell) - lo[a], from[a] + 1)));
    for (let k = from[2]; k < to[2]; k++)
      for (let j = from[1]; j < to[1]; j++)
        for (let i = from[0]; i < to[0]; i++) occupancy[i + size[0] * (j + size[1] * k)] = value;
  };

  for (const r of home.rooms) if (!r.outdoor) for (const b of r.boxes) fill(b, 0);
  for (const p of home.parts) if (p.part === 'item' && blocksAir(p)) fill(p, 2);
  for (const p of home.parts) if (p.part === 'wall' || p.part === 'column' || p.part === 'shaft') fill(p, 1);
  for (const o of home.openings) {
    fill(o.box, 1);
    if (isOpen(o)) fill(o.clear, 0);
  }
  // A column in front of an opening still blocks it.
  for (const p of home.parts) if (p.part === 'column') fill(p, 1);

  const vents: Indoor['vents'] = [];
  const glazing: Indoor['glazing'] = [];
  for (const o of home.openings) {
    const outward = outwardOf(home, o);
    if (!outward) continue;
    if (o.type === 'window') glazing.push(o.box);
    if (isOpen(o)) vents.push({ ...o.clear, outward });
  }
  return {
    grid: {
      occupancy,
      size,
      voxelSize: cell,
      origin: lo.map((v) => v * cell) as [number, number, number],
      materials: MATERIALS,
    },
    vents,
    glazing,
  };
}

/** Small parts such as handles and rugs are dropped; thin sheets stay when they are large enough to steer air. */
function blocksAir({ min, max }: Box): boolean {
  const s = min.map((v, a) => max[a] - v);
  const thin = s.filter((v) => v < 0.05).length;
  if (thin > 1) return false;
  if (thin === 0) return true;
  if (s[1] < 0.05) return min[1] > 0.1 && Math.min(s[0], s[2]) > 0.3;
  return s[1] > 0.5 && Math.max(s[0], s[2]) > 0.3;
}
