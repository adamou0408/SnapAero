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
  'wake-loss': { label: '尾流能量損失', unit: '%', colormap: 'inferno' },
  vorticity: { label: '渦度', unit: '1/s', colormap: 'inferno' },
  pressure: { label: '壓力', unit: 'Pa', colormap: 'thermal' },
  temperature: { label: '氣溫', unit: '°C', colormap: 'thermal' },
};

/** Total-pressure loss relative to the free stream, in percent. CPU twin of the shader below. */
export function wakeLossPct(speed: number, pressure: number, ref: FlowReference): number {
  const q = 0.5 * ref.airDensity * ref.windSpeed ** 2;
  return (1 - (pressure + 0.5 * ref.airDensity * speed ** 2) / q) * 100;
}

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
    case 'wake-loss': {
      const q = 0.5 * ref.airDensity * ref.windSpeed ** 2;
      const v = source.velocity(pos);
      const total = source.pressure(pos).add(v.dot(v).mul(0.5 * ref.airDensity));
      return float(1).sub(total.div(q)).mul(100);
    }
  }
}

export const normalizeNode = (value: N, lo: N, hi: N): N => clamp(value.sub(lo).div(hi.sub(lo)), 0, 1);
