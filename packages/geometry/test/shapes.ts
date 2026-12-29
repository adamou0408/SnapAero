import { Document, WebIO } from '@gltf-transform/core';
import type { TriangleMesh } from '../src/index.ts';

type V3 = [number, number, number];

export function box(min: V3, max: V3, skip: ('bottom' | 'top')[] = []): TriangleMesh {
  const positions = Float64Array.from(
    [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [
      i & 1 ? max[0] : min[0],
      i & 2 ? max[1] : min[1],
      i & 4 ? max[2] : min[2],
    ]),
  );
  const faces: [string, number[]][] = [
    ['left', [0, 4, 6, 0, 6, 2]],
    ['right', [1, 3, 7, 1, 7, 5]],
    ['bottom', [0, 1, 5, 0, 5, 4]],
    ['top', [2, 6, 7, 2, 7, 3]],
    ['back', [0, 2, 3, 0, 3, 1]],
    ['front', [4, 5, 7, 4, 7, 6]],
  ];
  const indices = faces.filter(([n]) => !skip.includes(n as 'top')).flatMap(([, f]) => f);
  return { positions, indices: Uint32Array.from(indices) };
}

export function sphere(center: V3, r: number, n = 48): TriangleMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j < 2 * n; j++) {
      const t = (Math.PI * i) / n;
      const f = (Math.PI * j) / n;
      positions.push(
        center[0] + r * Math.sin(t) * Math.cos(f),
        center[1] + r * Math.cos(t),
        center[2] + r * Math.sin(t) * Math.sin(f),
      );
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 2 * n; j++) {
      const a = i * 2 * n + j;
      const b = i * 2 * n + ((j + 1) % (2 * n));
      indices.push(a, b, b + 2 * n, a, b + 2 * n, a + 2 * n);
    }
  }
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

export function merge(...meshes: TriangleMesh[]): TriangleMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const m of meshes) {
    const base = positions.length / 3;
    for (const v of m.positions) positions.push(v);
    for (const i of m.indices) indices.push(base + i);
  }
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

export async function toGlb(
  mesh: TriangleMesh,
  node: { translation?: V3; scale?: V3 } = {},
): Promise<Uint8Array> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const prim = doc
    .createPrimitive()
    .setAttribute(
      'POSITION',
      doc.createAccessor().setType('VEC3').setArray(Float32Array.from(mesh.positions)).setBuffer(buffer),
    )
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from(mesh.indices)).setBuffer(buffer));
  const n = doc.createNode().setMesh(doc.createMesh().addPrimitive(prim));
  if (node.translation) n.setTranslation(node.translation);
  if (node.scale) n.setScale(node.scale);
  doc.createScene().addChild(n);
  return new WebIO().writeBinary(doc);
}
