import type { FieldFrame, FieldHandle } from '@snapaero/schema';
import { float, select, smoothstep, texture, texture3D, uniform, vec3 } from 'three/tsl';
import {
  ClampToEdgeWrapping,
  Data3DTexture,
  DataTexture,
  DataUtils,
  ExternalTexture,
  HalfFloatType,
  LinearFilter,
  RedFormat,
  RGBAFormat,
  RGFormat,
  type Texture,
  Vector3,
} from 'three/webgpu';

// biome-ignore lint/suspicious/noExplicitAny: TSL's generics do not survive generic helpers.
export type N = any;

const FILTERABLE = new Set<GPUTextureFormat>(['r16float', 'rg16float', 'rgba16float']);

/**
 * Float32 -> half-float texel data. Half floats because `float32-filterable` is an optional
 * WebGPU feature that phones may lack. Three-component fields pad to RGBA (WebGPU has no RGB16F).
 */
export function packHalf(data: Float32Array, components: 1 | 2 | 3, out?: Uint16Array): Uint16Array {
  const stride = components === 3 ? 4 : components;
  const cells = data.length / components;
  const dst = out ?? new Uint16Array(cells * stride);
  for (let i = 0; i < cells; i++) {
    for (let c = 0; c < components; c++) {
      const v = data[i * components + c];
      dst[i * stride + c] = DataUtils.toHalfFloat(Number.isFinite(v) ? Math.max(-65504, Math.min(65504, v)) : 0);
    }
  }
  return dst;
}

/** One field as a texture node whose texture can be swapped every frame without a recompile. */
class FieldTexture {
  readonly node: N;
  private owned: DataTexture | Data3DTexture | null = null;
  private shared = new WeakMap<GPUTexture, Texture>();
  readonly dims: 2 | 3;
  readonly size: readonly [number, number, number];

  constructor(handle: FieldHandle, dims: 2 | 3, size: readonly [number, number, number], name: string) {
    this.dims = dims;
    this.size = size;
    const tex = this.resolve(handle, name);
    this.node = dims === 3 ? texture3D(tex as Data3DTexture) : texture(tex);
  }

  set(handle: FieldHandle, name: string): void {
    this.node.value = this.resolve(handle, name);
  }

  dispose(): void {
    this.owned?.dispose();
  }

  private resolve(handle: FieldHandle, name: string): Texture {
    const [nx, ny, nz] = this.size;
    if (handle.kind === 'gpu') {
      if (!FILTERABLE.has(handle.format)) {
        throw new Error(`${name}: ${handle.format} cannot be filtered on every device; use a 16-bit float format`);
      }
      let tex = this.shared.get(handle.texture);
      if (!tex) {
        tex = new ExternalTexture(handle.texture as never);
        tex.type = HalfFloatType;
        tex.image = { width: nx, height: ny, depth: nz } as never;
        if (this.dims === 3) (tex as unknown as { isData3DTexture: boolean }).isData3DTexture = true;
        configure(tex);
        this.shared.set(handle.texture, tex);
      }
      return tex;
    }
    const expected = nx * ny * nz * handle.components;
    if (handle.data.length !== expected) {
      throw new Error(
        `${name}: expected ${expected} values for ${nx}x${ny}x${nz}x${handle.components}, got ${handle.data.length}`,
      );
    }
    if (this.owned) {
      packHalf(handle.data, handle.components, this.owned.image.data as unknown as Uint16Array);
    } else {
      const data = packHalf(handle.data, handle.components);
      const tex =
        this.dims === 3 ? new Data3DTexture(data as never, nx, ny, nz) : new DataTexture(data as never, nx, ny);
      tex.format = handle.components === 1 ? RedFormat : handle.components === 2 ? RGFormat : RGBAFormat;
      tex.type = HalfFloatType;
      configure(tex);
      this.owned = tex;
    }
    this.owned.needsUpdate = true;
    return this.owned;
  }
}

function configure(tex: Texture): void {
  tex.magFilter = tex.minFilter = LinearFilter;
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
}

/**
 * A FieldFrame on the GPU, sampled in metres. Every layer reads fields only through this class, so
 * the solver backend (WebGPU textures or arrays from the cloud) makes no difference to them.
 */
export class FieldSource {
  readonly dims: 2 | 3;
  readonly size: readonly [number, number, number];
  readonly cellSize: number;
  /** Domain size in metres. */
  readonly extent: readonly [number, number, number];
  /** World position of the domain's minimum corner; every position below is a world position. */
  readonly origin: readonly [number, number, number];
  readonly hasTemperature: boolean;
  private readonly velocityTex: FieldTexture;
  private readonly pressureTex: FieldTexture;
  private readonly solidTex: FieldTexture;
  private readonly temperatureTex: FieldTexture | null;
  private readonly extentNode: N;
  private readonly originNode: N;

  constructor(frame: FieldFrame) {
    this.dims = frame.dims;
    this.size = [...frame.size];
    this.cellSize = frame.cellSize;
    this.extent = [frame.size[0] * frame.cellSize, frame.size[1] * frame.cellSize, frame.size[2] * frame.cellSize];
    this.origin = [...frame.origin];
    this.extentNode = uniform(new Vector3(...this.extent));
    this.originNode = uniform(new Vector3(...this.origin));
    const make = (h: FieldHandle, name: string) => new FieldTexture(h, frame.dims, this.size, name);
    this.velocityTex = make(frame.velocity, 'velocity');
    this.pressureTex = make(frame.pressure, 'pressure');
    this.solidTex = make(frame.solid, 'solid');
    this.temperatureTex = frame.temperature ? make(frame.temperature, 'temperature') : null;
    this.hasTemperature = this.temperatureTex !== null;
  }

  update(frame: FieldFrame): void {
    if (
      frame.dims !== this.dims ||
      frame.size.some((n, i) => n !== this.size[i]) ||
      frame.cellSize !== this.cellSize ||
      frame.origin.some((n, i) => n !== this.origin[i])
    ) {
      throw new Error('The grid changed; create a new view for a new grid');
    }
    this.velocityTex.set(frame.velocity, 'velocity');
    this.pressureTex.set(frame.pressure, 'pressure');
    this.solidTex.set(frame.solid, 'solid');
    if (this.temperatureTex) {
      if (!frame.temperature) throw new Error('temperature: missing from a frame of a thermal run');
      this.temperatureTex.set(frame.temperature, 'temperature');
    }
  }

  private sample(field: FieldTexture, pos: N): N {
    const uvw = pos.sub(this.originNode).div(this.extentNode);
    return (this.dims === 3 ? field.node.sample(uvw) : field.node.sample(uvw.xy)).level(0);
  }

  /** Air velocity in m/s at a position in metres. */
  velocity(pos: N): N {
    const s = this.sample(this.velocityTex, pos);
    return this.dims === 3 ? s.xyz : vec3(s.xy, 0);
  }

  pressure(pos: N): N {
    return this.sample(this.pressureTex, pos).x;
  }

  /** 0 in air, 1 in solids, with a smooth edge from filtering. */
  solid(pos: N): N {
    return this.sample(this.solidTex, pos).x;
  }

  temperature(pos: N): N {
    return this.temperatureTex ? this.sample(this.temperatureTex, pos).x : float(0);
  }

  /** True when the position lies in the domain. */
  inside(world: N): N {
    const e = this.extentNode;
    const pos = world.sub(this.originNode);
    const xy = pos.x.greaterThan(0).and(pos.x.lessThan(e.x)).and(pos.y.greaterThan(0)).and(pos.y.lessThan(e.y));
    return this.dims === 3 ? xy.and(pos.z.greaterThan(0)).and(pos.z.lessThan(e.z)) : xy;
  }

  /** z-component of curl, 1/s. */
  vorticityZ(pos: N): N {
    const h = this.cellSize;
    const at = (x: number, y: number) => this.velocity(pos.add(vec3(x, y, 0)));
    return at(h, 0)
      .y.sub(at(-h, 0).y)
      .sub(at(0, h).x.sub(at(0, -h).x))
      .div(2 * h);
  }

  dispose(): void {
    for (const t of [this.velocityTex, this.pressureTex, this.solidTex, this.temperatureTex]) t?.dispose();
  }
}

/** Keep `pos` out of solids: 0 inside a solid, 1 in air, with a crisp antialiased edge. */
export function airMask(source: FieldSource, pos: N): N {
  return select(source.inside(pos), smoothstep(0.35, 0.65, source.solid(pos)).oneMinus(), 0);
}
