import { type Node, WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

/** Plain triangle soup in metres, y up. */
export interface TriangleMesh {
  positions: Float64Array;
  indices: Uint32Array;
}

export class UnsupportedModelError extends Error {
  override name = 'UnsupportedModelError';
}

const TRIANGLES = 4;
const TRIANGLE_STRIP = 5;
const TRIANGLE_FAN = 6;

/** Reads every triangle of the default scene, with node transforms applied. */
export async function loadGlb(bytes: Uint8Array): Promise<TriangleMesh> {
  await MeshoptDecoder.ready;
  const io = new WebIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

  const json = await io.binaryToJSON(bytes).catch((cause) => {
    throw new UnsupportedModelError('The file is not a valid GLB.', { cause });
  });
  if (json.json.extensionsUsed?.includes('KHR_draco_mesh_compression')) {
    throw new UnsupportedModelError('Draco-compressed GLB files are not supported.');
  }
  const root = (await io.readJSON(json)).getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) throw new UnsupportedModelError('The GLB has no scene.');

  const positions: number[] = [];
  const indices: number[] = [];
  scene.traverse((node) => appendNode(node, positions, indices));
  if (indices.length === 0) throw new UnsupportedModelError('The GLB has no triangles.');
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

function appendNode(node: Node, positions: number[], indices: number[]): void {
  const mesh = node.getMesh();
  if (!mesh) return;
  const m = node.getWorldMatrix();
  // A mirrored node reverses winding, so swap two corners to keep normals outward.
  const mirrored =
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
      m[4] * (m[1] * m[10] - m[2] * m[9]) +
      m[8] * (m[1] * m[6] - m[2] * m[5]) <
    0;

  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const mode = prim.getMode();
    if (!pos || mode < TRIANGLES) continue;
    const base = positions.length / 3;
    const v = [0, 0, 0];
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, v);
      for (let r = 0; r < 3; r++) {
        positions.push(m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r]);
      }
    }
    const index = prim.getIndices();
    const count = index ? index.getCount() : pos.getCount();
    const at = (i: number) => base + (index ? index.getScalar(i) : i);
    const push = (a: number, b: number, c: number) =>
      mirrored ? indices.push(a, c, b) : indices.push(a, b, c);

    if (mode === TRIANGLES) {
      for (let i = 0; i + 2 < count; i += 3) push(at(i), at(i + 1), at(i + 2));
    } else if (mode === TRIANGLE_STRIP) {
      for (let i = 0; i + 2 < count; i++) {
        if (i % 2 === 0) push(at(i), at(i + 1), at(i + 2));
        else push(at(i + 1), at(i), at(i + 2));
      }
    } else if (mode === TRIANGLE_FAN) {
      for (let i = 1; i + 1 < count; i++) push(at(0), at(i), at(i + 1));
    }
  }
}

export interface PlacementOptions {
  /** Real size used to rescale the model. AI-generated models have no true scale. */
  realSize?: { axis: 'length' | 'height' | 'width'; meters: number };
  /** Extra turn about the vertical axis, degrees, counter-clockwise seen from above. */
  yawDeg?: number;
  /** Gap between the lowest point and the ground, metres. */
  groundClearance?: number;
}

/**
 * Puts a glTF model into the wind frame: the glTF front (+z) faces the
 * oncoming wind (-x), the base sits on y = 0, and x = z = 0 is the centre.
 */
export function placeInWindFrame(mesh: TriangleMesh, options: PlacementOptions = {}): TriangleMesh {
  const yaw = ((options.yawDeg ?? 0) * Math.PI) / 180;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const out = new Float64Array(mesh.positions.length);
  for (let i = 0; i < out.length; i += 3) {
    const x = -mesh.positions[i + 2];
    const z = mesh.positions[i];
    out[i] = c * x + s * z;
    out[i + 1] = mesh.positions[i + 1];
    out[i + 2] = -s * x + c * z;
  }

  const before = bounds(out, mesh.indices);
  let scale = 1;
  if (options.realSize) {
    const axis = { length: 0, height: 1, width: 2 }[options.realSize.axis];
    const extent = before.max[axis] - before.min[axis];
    if (!(options.realSize.meters > 0)) throw new RangeError('realSize.meters must be positive.');
    if (!(extent > 0)) throw new RangeError(`The model has no ${options.realSize.axis}.`);
    scale = options.realSize.meters / extent;
  }
  const cx = (before.min[0] + before.max[0]) / 2;
  const cz = (before.min[2] + before.max[2]) / 2;
  const lift = options.groundClearance ?? 0;
  for (let i = 0; i < out.length; i += 3) {
    out[i] = (out[i] - cx) * scale;
    out[i + 1] = (out[i + 1] - before.min[1]) * scale + lift;
    out[i + 2] = (out[i + 2] - cz) * scale;
  }
  return { positions: out, indices: mesh.indices };
}

export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

/** Bounds of the vertices that triangles use; stray vertices are ignored. */
export function bounds(positions: Float64Array, indices: Uint32Array): Bounds {
  const min: Bounds['min'] = [Infinity, Infinity, Infinity];
  const max: Bounds['max'] = [-Infinity, -Infinity, -Infinity];
  for (const i of indices) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i * 3 + a];
      if (!Number.isFinite(v)) throw new RangeError('The mesh has non-finite coordinates.');
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  return { min, max };
}
