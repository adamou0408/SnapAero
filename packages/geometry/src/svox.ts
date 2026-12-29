import { VoxelGrid } from '@snapaero/schema';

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
  /** The photographed building, when one was found. heightGuessed must be shown to the person. */
  focus: { name: string | null; heightM: number; heightGuessed: boolean } | null;
  /** Codes such as 'no-buildings' or 'land-cover-unavailable'. */
  warnings: string[];
}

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
  const { size, voxelSize, origin, materials, geo, attribution, stats, focus, warnings } = header;
  const grid = VoxelGrid.parse({ occupancy, size, voxelSize, origin, materials, geo });
  return { grid, attribution, stats, focus, warnings };
}
