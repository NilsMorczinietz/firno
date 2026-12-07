// Erzeugt public/data/webcams.geojson: Standorte der Webcams von foto-webcam.eu im App-Gebiet
// (Allgäu, Bayerische Voralpen, Vorarlberg, Tirol, Salzburg-West). Die Bilder selbst werden erst
// beim Antippen direkt von foto-webcam.eu geladen (Quelle wird angezeigt und verlinkt).
// Aufruf: npm run data:webcams   (gelegentlich ausführen – neue Kameras kommen selten hinzu)

import { writeFileSync, mkdirSync } from 'node:fs';

const OUT = new URL('../public/data/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const AREA = { w: 9.5, e: 13.3, s: 46.85, n: 47.95 };

const res = await fetch('https://www.foto-webcam.eu/webcam/include/metadata.php', { headers: { 'User-Agent': 'firno-build/1.0 (data refresh script)' } });
if (!res.ok) throw new Error(`foto-webcam.eu → HTTP ${res.status}`);
const { cams } = await res.json();

const features = cams
  .filter((c) => !c.hidden && Number.isFinite(c.latitude) && Number.isFinite(c.longitude))
  .filter((c) => c.longitude > AREA.w && c.longitude < AREA.e && c.latitude > AREA.s && c.latitude < AREA.n)
  .map((c) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [Math.round(c.longitude * 1e5) / 1e5, Math.round(c.latitude * 1e5) / 1e5] },
    properties: {
      id: c.id, n: c.title || c.name, ele: c.elevation ?? null, dir: c.direction ?? null, fov: c.sector ?? null, r: c.radius_km ?? null,
      img: c.imgurl, link: c.link, off: c.offline ? 1 : 0,
    },
  }));

writeFileSync(new URL('webcams.geojson', OUT), JSON.stringify({ type: 'FeatureCollection', features }));
console.log(`webcams.geojson: ${features.length} Kameras`);
