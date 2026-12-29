import { ClampToEdgeWrapping, DataTexture, LinearFilter, RGBAFormat, SRGBColorSpace } from 'three/webgpu';

export type ColormapName = 'inferno' | 'thermal' | 'wind';
type Rgb = readonly [number, number, number];

/** Evenly spaced sRGB stops. */
const STOPS: Record<ColormapName, readonly Rgb[]> = {
  // Dark to bright, for wake loss and vorticity on the dark tunnel background.
  inferno: [
    [0, 0, 4],
    [31, 12, 72],
    [85, 15, 109],
    [136, 34, 106],
    [186, 54, 85],
    [227, 89, 51],
    [249, 140, 10],
    [249, 201, 50],
    [252, 255, 164],
  ],
  // Cool to hot with monotonic hue, so "bluer is cooler" holds everywhere on the scale.
  thermal: [
    [38, 84, 200],
    [40, 146, 226],
    [79, 199, 214],
    [160, 224, 170],
    [250, 226, 120],
    [252, 164, 66],
    [238, 92, 50],
    [190, 26, 58],
  ],
  // Slow to fast.
  wind: [
    [52, 74, 140],
    [58, 118, 190],
    [84, 170, 222],
    [150, 214, 238],
    [236, 250, 255],
  ],
};

/** Colour at t in 0..1 as sRGB bytes. Values outside the range clamp; NaN maps to the low end. */
export function sampleColormap(name: ColormapName, t: number): [number, number, number] {
  const stops = STOPS[name];
  const x = (Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : t > 0 ? 1 : 0) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const mix = (k: 0 | 1 | 2) => Math.round(stops[i][k] + (stops[i + 1][k] - stops[i][k]) * f);
  return [mix(0), mix(1), mix(2)];
}

/** CSS gradient for a legend that matches what the shaders draw. */
export function colormapCss(name: ColormapName, direction = 'to right'): string {
  return `linear-gradient(${direction}, ${STOPS[name].map((c) => `rgb(${c.join(' ')})`).join(', ')})`;
}

export function colormapTexture(name: ColormapName): DataTexture {
  const n = 256;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) data.set([...sampleColormap(name, i / (n - 1)), 255], i * 4);
  const tex = new DataTexture(data, n, 1, RGBAFormat);
  tex.colorSpace = SRGBColorSpace;
  tex.magFilter = tex.minFilter = LinearFilter;
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export interface Legend {
  label: string;
  unit: string;
  range: [number, number];
  css: string;
}
