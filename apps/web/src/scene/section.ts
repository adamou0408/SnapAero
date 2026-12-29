import { airViscosity, kmhToMs, type Scene, type Silhouette } from '@snapaero/schema';

export function sectionScene(shape: Silhouette, speedKmh: number, compact: boolean): Scene {
  const temperatureC = 20;
  return {
    kind: '2d-section',
    geometry: shape,
    wind: { speed: kmhToMs(speedKmh), directionDeg: 0, profile: 'uniform' },
    air: { temperatureC, kinematicViscosity: airViscosity(temperatureC) },
    quality: compact ? 'preview' : 'standard',
  };
}
