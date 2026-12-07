// Swiss national coordinates LV95 (EPSG:2056) ⇄ WGS84 – approximation formulas by swisstopo
// ("Näherungslösungen für die direkte Transformation CH1903 ⇔ WGS84"), accuracy ~1 m: good enough for emergency calls and stations.

/** WGS84 → LV95 (E, N) in metres. */
export function toLV95(lat: number, lon: number): { e: number; n: number } {
  const p = (lat * 3600 - 169028.66) / 10000;
  const l = (lon * 3600 - 26782.5) / 10000;
  const e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3;
  const n = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p ** 3;
  return { e, n };
}

/** LV95 (E, N) → WGS84. */
export function fromLV95(e: number, n: number): { lat: number; lon: number } {
  const y = (e - 2600000) / 1e6, x = (n - 1200000) / 1e6;
  const lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3;
  const lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.014 * x ** 3;
  return { lat: (lat * 100) / 36, lon: (lon * 100) / 36 };
}

/** Display as on Swiss maps: "2 600 000 / 1 200 000". */
export function formatLV95(lat: number, lon: number): string {
  const { e, n } = toLV95(lat, lon);
  const f = (v: number) => Math.round(v).toLocaleString('de-CH').replace(/[’']/g, ' ');
  return `${f(e)} / ${f(n)}`;
}
