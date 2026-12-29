/** 邊界上一律 SI；這裡放介面顯示與格子單位的換算。 */
export const kmhToMs = (v: number) => v / 3.6;
export const msToKmh = (v: number) => v * 3.6;
export const kelvin = (c: number) => c + 273.15;
/** 空氣密度 (kg/m³)，海平面氣壓。 */
export const airDensity = (temperatureC: number) => 101325 / (287.05 * kelvin(temperatureC));
/** 空氣運動黏滯係數 (m²/s)，Sutherland 公式。 */
export function airViscosity(temperatureC: number) {
  const t = kelvin(temperatureC);
  return (1.716e-5 * (t / 273.15) ** 1.5 * (273.15 + 110.4)) / (t + 110.4) / airDensity(temperatureC);
}
/** 風壓 (Pa)。 */
export const dynamicPressure = (speed: number, temperatureC = 20) => 0.5 * airDensity(temperatureC) * speed * speed;
/** 3D 場的索引：x 變化最快，其次 y（向上），再來 z。與 GPU 3D 貼圖上傳順序相同。 */
export const cellIndex = (x: number, y: number, z: number, nx: number, ny: number) => x + nx * (y + ny * z);
