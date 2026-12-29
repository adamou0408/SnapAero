import type { VoxelGrid } from '@snapaero/schema';
import {
  float,
  fract,
  mix,
  normalWorldGeometry,
  positionWorld,
  smoothstep,
  step,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  EdgesGeometry,
  Group,
  LineBasicNodeMaterial,
  LineSegments,
  Mesh,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  type Texture,
} from 'three/webgpu';
import { colormapTexture } from './colormaps.ts';
import type { FieldSource, N } from './field-source.ts';
import { normalizeNode, type ScalarStyle } from './scalars.ts';
import type { SurfaceTemperature } from './surface-temperature.ts';
import { meshVoxels } from './voxel-mesh.ts';

export interface BuildingOptions {
  grid: VoxelGrid;
  source: FieldSource;
  /** Colour scale for the air touching the walls. */
  air: ScalarStyle;
  surface?: SurfaceTemperature;
  surfaceStyle: ScalarStyle;
  /** The straightened photo, drawn on the side facing +z. */
  facade?: Facade;
}

export interface Facade {
  texture: Texture;
  /** World metres; defaults to the full +z side of the buildings. */
  rect?: { x: number; y: number; width: number; height: number; z: number };
}

/** Drop layers below y = 0: the ground is drawn separately and would flicker against them. */
export function aboveGround(g: VoxelGrid): VoxelGrid {
  const [nx, ny, nz] = g.size;
  const skip = Math.min(ny - 1, Math.max(0, Math.round(-g.origin[1] / g.voxelSize)));
  if (skip === 0) return g;
  const size: [number, number, number] = [nx, ny - skip, nz];
  const occupancy = new Uint8Array(nx * size[1] * nz);
  for (let z = 0; z < nz; z++) {
    const from = nx * (skip + ny * z);
    occupancy.set(g.occupancy.subarray(from, from + nx * size[1]), nx * size[1] * z);
  }
  return { ...g, size, occupancy, origin: [g.origin[0], g.origin[1] + skip * g.voxelSize, g.origin[2]] };
}

/** World bounds of the occupied voxels. */
export function solidBounds(g: VoxelGrid): { min: [number, number, number]; max: [number, number, number] } {
  const lo = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const hi = [-1, -1, -1];
  const [nx, ny] = g.size;
  g.occupancy.forEach((v, o) => {
    if (!v) return;
    [o % nx, Math.floor(o / nx) % ny, Math.floor(o / (nx * ny))].forEach((c, a) => {
      lo[a] = Math.min(lo[a], c);
      hi[a] = Math.max(hi[a], c);
    });
  });
  if (hi[0] < 0) throw new Error('There are no buildings above the ground');
  const at = (c: number, a: number) => g.origin[a] + c * g.voxelSize;
  return {
    min: [at(lo[0], 0), at(lo[1], 1), at(lo[2], 2)],
    max: [at(hi[0] + 1, 0), at(hi[1] + 1, 1), at(hi[2] + 1, 2)],
  };
}

/** Solid buildings from the voxel grid the solver used, so what you see is what was simulated. */
export class Buildings {
  readonly group = new Group();
  /** 0 = plain walls, 1 = coloured by the air touching them. */
  readonly airTint = uniform(0) as N;
  /** 0 = plain walls, 1 = coloured by the wall's own temperature. */
  readonly surfaceTint = uniform(0) as N;
  private readonly disposables: { dispose(): void }[] = [];

  constructor(o: BuildingOptions) {
    const grid = aboveGround(o.grid);
    const mesh = meshVoxels(grid);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
    geometry.setIndex(new BufferAttribute(mesh.indices, 1));

    const material = new MeshStandardNodeMaterial({ roughness: 0.82, metalness: 0.05 });
    const pos = positionWorld as N;
    const normal = normalWorldGeometry as N;
    const roof = step(0.5, normal.y) as N;
    // Storeys and window bays: gives scale without needing façade photos.
    const along = mix(pos.x, pos.z, step(0.5, normal.x.abs())) as N;
    const bay = fract(along.div(3.2)) as N;
    const storey = fract(pos.y.div(3.4)) as N;
    const box = (v: N, a: number, b: number) => (smoothstep(a, a + 0.06, v) as N).mul(smoothstep(b, b - 0.06, v));
    const window = box(bay, 0.18, 0.82)
      .mul(box(storey, 0.28, 0.8))
      .mul(roof.oneMinus());
    const wall = uniform(new Color(0xc9d2e4)) as N;
    const glass = uniform(new Color(0x5c6f96)) as N;
    let base = mix(wall, glass, window.mul(0.75)) as N;
    const pane = mix(vec3(1), vec3(0.72), window) as N;
    if (o.source.hasTemperature) {
      const lut = colormapTexture(o.air.colormap);
      this.disposables.push(lut);
      // One cell out from the wall is the first real air value.
      const air = o.source.temperature(pos.add(normal.mul(o.source.cellSize)));
      const t = normalizeNode(air, float(o.air.range[0]), float(o.air.range[1]));
      base = mix(base, (texture(lut, vec2(t, 0.5)) as N).rgb.mul(pane), this.airTint);
    }
    if (o.surface) {
      const heat = o.surface.color(pos.add(normal.mul(o.source.cellSize * 0.5)), o.surfaceStyle);
      base = mix(base, heat.mul(pane), this.surfaceTint);
    }
    material.colorNode = base;
    const body = new Mesh(geometry, material);
    body.castShadow = body.receiveShadow = true;

    const edgeGeometry = new EdgesGeometry(geometry, 30);
    const edgeMaterial = new LineBasicNodeMaterial({ color: 0xf2f6ff, transparent: true, opacity: 0.35 });
    this.group.add(body, new LineSegments(edgeGeometry, edgeMaterial));
    this.group.position.set(...grid.origin);
    if (o.facade) this.addFacade(o.facade, grid, o);
    this.disposables.push(geometry, material, edgeGeometry, edgeMaterial);
  }

  private addFacade(f: Facade, grid: VoxelGrid, o: BuildingOptions): void {
    const { min, max } = solidBounds(grid);
    const r = f.rect ?? { x: min[0], y: min[1], width: max[0] - min[0], height: max[1] - min[1], z: max[2] };
    const material = new MeshStandardNodeMaterial({ roughness: 0.9, alphaTest: 0.5 });
    // A cut-out photo is see-through around the building.
    const photo = texture(f.texture) as N;
    material.opacityNode = photo.a;
    let color = photo.rgb;
    if (o.surface) {
      const at = (positionWorld as N).add(vec3(0, 0, o.source.cellSize * 0.5));
      // Keep the photo readable under the heat colours.
      color = mix(color, o.surface.color(at, o.surfaceStyle), this.surfaceTint.mul(0.65));
    }
    material.colorNode = color;
    const mesh = new Mesh(new PlaneGeometry(r.width, r.height), material);
    mesh.receiveShadow = true;
    const [ox, oy, oz] = grid.origin;
    mesh.position.set(r.x + r.width / 2 - ox, r.y + r.height / 2 - oy, r.z + 0.03 - oz);
    this.group.add(mesh);
    this.disposables.push(mesh.geometry, material);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
