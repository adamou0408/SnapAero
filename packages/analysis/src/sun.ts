export type Season = 'summer' | 'equinox' | 'winter';
const DECLINATION: Record<Season, number> = { summer: 23.4, equinox: 0, winter: -23.4 };
const rad = Math.PI / 180;

/** 太陽高度角與羅盤方位（正北起順時針）。solarHour 為太陽時，12 = 太陽最高。 */
export function sunPosition(solarHour: number, season: Season, latitudeDeg = 24) {
  const lat = latitudeDeg * rad;
  const dec = DECLINATION[season] * rad;
  const h = (solarHour - 12) * 15 * rad;
  const up = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h);
  const east = -Math.cos(dec) * Math.sin(h);
  const north = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(h);
  return { elevationDeg: Math.asin(up) / rad, compassDeg: (Math.atan2(east, north) / rad + 360) % 360 };
}
