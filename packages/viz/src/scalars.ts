import type { FieldFrame } from '@snapaero/schema';
import { clamp, float, length } from 'three/tsl';
import type { ColormapName } from './colormaps.ts';
import type { FieldSource, N } from './field-source.ts';

export type ScalarKind = 'speed' | 'wake-loss' | 'vorticity' | 'pressure' | 'temperature';

export interface ScalarStyle {
  kind: ScalarKind;
  /** Physical values mapped to the two ends of the colour scale. */
  range: [number, number];
  colormap: ColormapName;
}

export interface FlowReference {
  /** Undisturbed wind speed, m/s. */
  windSpeed: number;
  /** kg/m3. */
  airDensity: number;
}

export const SCALAR_INFO: Record<ScalarKind, { label: string; unit: string; colormap: ColormapName }> = {
  speed: { label: '風速', unit: 'm/s', colormap: 'wind' },
  'wake-loss': { label: '尾流減速', unit: '%', colormap: 'inferno' },
  vorticity: { label: '渦度', unit: '1/s', colormap: 'inferno' },
  pressure: { label: '壓力', unit: 'Pa', colormap: 'thermal' },
  temperature: { label: '氣溫', unit: '°C', colormap: 'thermal' },
};

/** Wind lost along the flow direction, in percent; above 100 the air runs backwards. CPU twin of the shader below. */
export const wakeLossPct = (downwind: number, ref: FlowReference): number => (1 - downwind / ref.windSpeed) * 100;

/** Physical value of a scalar at a position, before mapping to colour. */
export function scalarNode(source: FieldSource, kind: ScalarKind, ref: FlowReference, pos: N): N {
  switch (kind) {
    case 'speed':
      return length(source.velocity(pos));
    case 'vorticity':
      return source.vorticityZ(pos).abs();
    case 'pressure':
      return source.pressure(pos);
    case 'temperature':
      return source.temperature(pos);
    case 'wake-loss':
      return float(1).sub(source.velocity(pos).x.div(ref.windSpeed)).mul(100);
  }
}

/** Colour scale ends that suit a frame: background air to the warmest few percent, in whole degrees. */
export function suggestTemperatureRange(frame: FieldFrame): [number, number] {
  if (frame.temperature?.kind !== 'cpu' || frame.solid.kind !== 'cpu')
    throw new Error('Needs a temperature field on the CPU');
  const { data } = frame.temperature;
  const solid = frame.solid.data;
  const air: number[] = [];
  // A sample is enough for a colour scale, and sorting every cell would stall a phone.
  const n = frame.size[0] * frame.size[1] * frame.size[2];
  const step = Math.max(1, Math.floor(n / 40_000));
  for (let i = 0; i < n; i += step) if (!solid[i]) air.push(data[i]);
  if (!air.length) throw new Error('The frame has no air cells');
  air.sort((a, b) => a - b);
  const lo = Math.round(air[Math.floor(air.length * 0.02)]);
  return [lo, Math.max(lo + 2, Math.ceil(air[Math.floor(air.length * 0.99)]))];
}

export const normalizeNode = (value: N, lo: N, hi: N): N => clamp(value.sub(lo).div(hi.sub(lo)), 0, 1);
