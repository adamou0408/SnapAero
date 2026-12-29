/**
 * Local copy of the section 6 types from docs/ARCHITECTURE.md.
 * Temporary: replace with `@snapaero/schema` once that package is merged.
 */
export interface Material {
  name: string;
  /** Shortwave reflectance, 0..1. */
  albedo: number;
  /** Longwave emissivity, 0..1. */
  emissivity?: number;
  surfaceTempC?: number;
  heatFluxWm2?: number;
  /** 0..1. Absent means fully solid. Used for tree canopies. */
  porosity?: number;
}

export interface VoxelGrid {
  /** 0 is air, anything else is a material code. Index = x + nx * (y + ny * z). */
  occupancy: Uint8Array;
  size: [nx: number, ny: number, nz: number];
  /** Metres. */
  voxelSize: number;
  /** Minimum corner of cell (0, 0, 0), metres. The ground surface is y = 0. */
  origin: [number, number, number];
  materials: Record<number, Material>;
  /** Position of x = z = 0. northAngleDeg is the compass bearing of +x. */
  geo?: { lat: number; lon: number; northAngleDeg: number };
}

export interface Silhouette {
  mask: Uint8Array;
  width: number;
  height: number;
  metersPerPixel: number;
  groundY: number | null;
}
