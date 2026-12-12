// Derives public/data/winter-trails.json from public/data/pistes.geojson: only groomed winter hiking trails
// (piste:type=hike), as compact integer polylines for matching planned routes against them.
// Why: BRouter's lookup table does not know the OSM value "hike" (it reports piste:type=unknown), and trails that are
// only mapped as route relations carry no piste tag on the way at all. Runs after `npm run data:pistes`.
import { readFileSync, writeFileSync } from 'node:fs';

const src = JSON.parse(readFileSync(new URL('../public/data/pistes.geojson', import.meta.url), 'utf8'));
const lines = [];
let w = 180, s = 90, e = -180, n = -90;
for (const f of src.features) {
  if (f.properties.t !== 'hike' || f.properties.a) continue; // areas are no trails
  const g = f.geometry;
  const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
  for (const l of parts) {
    if (l.length < 2) continue;
    const flat = [];
    for (const [x, y] of l) {
      flat.push(Math.round(x * 1e5), Math.round(y * 1e5));
      if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y;
    }
    lines.push(flat);
  }
}
// Coverage = the area pistes.geojson was fetched for (see fetch-pistes.mjs); outside it nothing is known
const out = { v: 1, generated: src.generated ?? new Date().toISOString(), cover: [9.6, 47.15, 13.2, 47.95], bbox: [w, s, e, n], lines };
writeFileSync(new URL('../public/data/winter-trails.json', import.meta.url), JSON.stringify(out));
console.log(`Winter hiking trails: ${lines.length} lines`);
