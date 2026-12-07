// Generates public/data/webcams.geojson: webcam locations within the app area
//  - foto-webcam.eu (Allgäu, Bavarian Prealps, Vorarlberg, Tyrol, western Salzburg)
//  - Panomax (panorama cameras, many 360°; Bavaria, Austria, Switzerland, South Tyrol/Trentino)
// The images themselves are only loaded from the provider on tap (source is shown and linked).
// Usage: npm run data:webcams   (run occasionally; new cameras are rarely added)

import { writeFileSync, mkdirSync } from 'node:fs';

const OUT = new URL('../public/data/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const AREA = { w: 9.5, e: 13.3, s: 46.85, n: 47.95 };

const res = await fetch('https://www.foto-webcam.eu/webcam/include/metadata.php', { headers: { 'User-Agent': 'firno-build/1.0 (data refresh script)' } });
if (!res.ok) throw new Error(`foto-webcam.eu → HTTP ${res.status}`);
const { cams } = await res.json();

const fotoWebcam = cams
  .filter((c) => !c.hidden && Number.isFinite(c.latitude) && Number.isFinite(c.longitude))
  .filter((c) => c.longitude > AREA.w && c.longitude < AREA.e && c.latitude > AREA.s && c.latitude < AREA.n)
  .map((c) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [Math.round(c.longitude * 1e5) / 1e5, Math.round(c.latitude * 1e5) / 1e5] },
    properties: {
      id: c.id, n: c.title || c.name, ele: c.elevation ?? null, dir: c.direction ?? null, fov: c.sector ?? null, r: c.radius_km ?? null,
      img: c.imgurl, link: c.link, off: c.offline ? 1 : 0, src: 'fwc',
    },
  }));

// Panomax: public list of all cameras (api.panomax.com, CORS open)
const PMX_AREA = { w: 5.9, e: 17.2, s: 46.2, n: 48.0 };
const pmxRes = await fetch('https://api.panomax.com/1.0/instances/lists/public', { headers: { 'User-Agent': 'firno-build/1.0 (data refresh script)' } });
if (!pmxRes.ok) throw new Error(`panomax.com → HTTP ${pmxRes.status}`);
const pmxList = await pmxRes.json();
/** Image for the popup: panorama strip ~450 px tall (scrollable), otherwise the next smaller one */
const pmxImage = (imgs) => {
  const sorted = [...(imgs ?? [])].sort((a, b) => Number(a.height) - Number(b.height));
  return (sorted.find((i) => Number(i.height) >= 400) ?? sorted.at(-1))?.url ?? null;
};
const panomax = pmxList
  .filter((c) => !c.tourCam && c.webcamUrl && ['de', 'at', 'ch', 'it'].includes(c.country))
  .map((c) => ({ ...c, lat: Number(c.latitude), lon: Number(c.longitude) }))
  .filter((c) => c.lon > PMX_AREA.w && c.lon < PMX_AREA.e && c.lat > PMX_AREA.s && c.lat < PMX_AREA.n)
  .map((c) => {
    const fov = Number(c.viewAngleDegree) || null;
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Math.round(c.lon * 1e5) / 1e5, Math.round(c.lat * 1e5) / 1e5] },
      properties: {
        id: `pmx-${c.id}`, n: c.name, ele: Number(c.elevation) || null,
        // Panomax gives no clear view direction for partial panoramas → field of view only for 360°
        dir: fov && fov >= 360 ? 0 : null, fov: fov && fov >= 360 ? 360 : fov, r: fov && fov >= 360 ? 3 : null,
        img: pmxImage(c.images), link: c.webcamUrl, off: 0, src: 'pmx',
      },
    };
  })
  .filter((f) => f.properties.img);

const features = [...fotoWebcam, ...panomax];

writeFileSync(new URL('webcams.geojson', OUT), JSON.stringify({ type: 'FeatureCollection', features }));
console.log(`webcams.geojson: ${fotoWebcam.length} foto-webcam.eu + ${panomax.length} Panomax = ${features.length} cameras`);
