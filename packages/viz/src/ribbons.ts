import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  Fn,
  float,
  instanceIndex,
  int,
  max,
  min,
  mix,
  screenSize,
  select,
  smoothstep,
  texture,
  uv,
  varying,
  vec2,
  vec4,
} from 'three/tsl';
import type { DataTexture } from 'three/webgpu';
import {
  type Blending,
  BufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  NormalBlending,
} from 'three/webgpu';
import type { N } from './field-source.ts';

export interface RibbonOptions {
  lines: number;
  /** Points per line. */
  points: number;
  /** vec4 (position in metres, colour 0..1) of point `j` of line `i`; j = 0 is the head. */
  pointAt: (i: N, j: N) => N;
  colormap: DataTexture;
  /** Width in CSS pixels, and opacity, both uniforms so they can change live. */
  widthPx: N;
  opacity: N;
  /** Opacity along the line; receives 0 at the head and 1 at the tail. */
  fade: (t: N, line: N) => N;
  /** Opacity of the low and high ends of the colour scale; dims lines that carry no news. */
  shadeOpacity?: readonly [number, number];
  blending?: Blending;
  depthTest?: boolean;
}

/**
 * Lines as camera-facing quads. WebGPU line primitives are always one pixel wide, which vanishes
 * on a phone screen.
 */
export function createRibbons(o: RibbonOptions): Mesh {
  const geometry = new InstancedBufferGeometry();
  // x picks the segment end, y the side.
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0]), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]), 2));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.instanceCount = o.lines * (o.points - 1);

  const material = new MeshBasicNodeMaterial();
  const corner = attribute('position', 'vec3') as N;
  const line = int(instanceIndex as N).div(o.points - 1);
  const j = int(instanceIndex as N)
    .mod(o.points - 1)
    .add(int(corner.x)) as N;
  const toClip = (p: N) => (cameraProjectionMatrix as N).mul((cameraViewMatrix as N).mul(vec4(p.xyz, 1)));

  material.vertexNode = Fn(() => {
    const here = o.pointAt(line, j).toVar();
    const a = toClip(o.pointAt(line, max(j.sub(1), int(0) as N) as N)).toVar();
    const b = toClip(o.pointAt(line, min(j.add(1), int(o.points - 1) as N) as N)).toVar();
    const c = toClip(here).toVar();
    // Direction in pixels, from both neighbours, so adjacent segments share their edge.
    const half = (screenSize as N).mul(0.5);
    const dir = a.xy.div(a.w).sub(b.xy.div(b.w)).mul(half).toVar();
    const len = dir.length().toVar();
    const normal = select(len.greaterThan(1e-3), vec2(dir.y.negate(), dir.x).div(max(len, 1e-3)), vec2(0));
    // A point at or behind the eye has no screen position.
    const visible = select(min(min(a.w, b.w), c.w).greaterThan(1e-3), float(1), float(0));
    const offset = normal.mul(corner.y).mul(o.widthPx).mul(0.5).div(half).mul(c.w).mul(visible);
    return vec4(c.xy.add(offset), c.zw);
  })() as N;

  const t = varying(j.toFloat().div(o.points - 1)) as N;
  const shade = varying(o.pointAt(line, j).w) as N;
  const alongLine = varying(line.toFloat()) as N;
  const side = (uv() as N).y.mul(2).sub(1).abs();
  material.colorNode = texture(o.colormap, vec2(shade, 0.5)).rgb as N;
  const [low, high] = o.shadeOpacity ?? [1, 1];
  material.opacityNode = o
    .fade(t, alongLine)
    .mul(o.opacity)
    .mul(mix(float(low), float(high), smoothstep(0.02, 0.35, shade)))
    .mul(mix(float(1), float(0), side.pow(3))) as N;
  material.transparent = true;
  material.depthWrite = false;
  material.depthTest = o.depthTest ?? true;
  material.blending = o.blending ?? NormalBlending;
  material.toneMapped = false;

  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
