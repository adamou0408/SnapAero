import type { VoxelGrid } from './contracts.ts';

/**
 * .svox: how services/ml sends a VoxelGrid. The whole file is gzip. Inside:
 * "SVOX", uint32 LE header length, UTF-8 JSON header, then raw occupancy bytes.
 * The writer is services/ml/src/snapaero_ml/city_voxels/svox.py.
 */
export interface VoxelFile {
  grid: VoxelGrid;
  /** Credits that must be shown with the model. */
  attribution: string[];
  stats: Record<string, number>;
}

const MAX_CELLS = 64_000_000;

export async function decodeSvox(file: Uint8Array): Promise<VoxelFile> {
  const stream = new Blob([file as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  if (bytes.length < 8 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'SVOX') {
    throw new Error('Not an SVOX file.');
  }
  const length = new DataView(bytes.buffer).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length)));
  if (header.version !== 1) throw new Error(`Unsupported SVOX version ${header.version}.`);
  const occupancy = bytes.slice(8 + length);
  const [nx, ny, nz] = header.size;
  if (nx * ny * nz !== occupancy.length || occupancy.length > MAX_CELLS) {
    throw new Error('The SVOX file is damaged: its size does not match its header.');
  }
  const { size, voxelSize, origin, materials, geo, attribution, stats } = header;
  return { grid: { occupancy, size, voxelSize, origin, materials, geo }, attribution, stats };
}
