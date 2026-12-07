// Generates static data files in public/data/:
//  - avalanche-regions.geojson  (EAWS micro-regions Bavaria, Austria, Switzerland, South Tyrol – simplified, with German names)
//  - countries.geojson          (national borders in the Alps, Natural Earth 10m, simplified – emergency numbers outside the avalanche regions)
//  - emergency.geojson          (mountain rescue, fire brigade, hospitals, helipads, defibrillators, police – OpenStreetMap)
// Usage: npm run data:emergency   (run about once per season; only one part: … -- regions | emergency)

import { writeFileSync, mkdirSync } from 'node:fs';

const OUT = new URL('../public/data/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const UA = { 'User-Agent': 'firno-build/1.0 (data refresh script)' };

async function json(url, init = {}) {
  const r = await fetch(url, { ...init, headers: { ...UA, ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
}

// ---------- Douglas-Peucker for rings (degrees) ----------
function simplifyRing(ring, tol) {
  if (ring.length < 5) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = ring[a], [bx, by] = ring[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let max = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      let t = len2 ? ((ring[i][0] - ax) * dx + (ring[i][1] - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = ax + t * dx - ring[i][0], py = ay + t * dy - ring[i][1];
      const d = px * px + py * py;
      if (d > max) { max = d; idx = i; }
    }
    if (idx >= 0 && max > tol * tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out = ring.filter((_, i) => keep[i]).map(([x, y]) => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]);
  return out.length >= 4 ? out : ring.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
}
function simplifyGeom(g, tol) {
  if (g.type === 'Polygon') return { type: 'Polygon', coordinates: g.coordinates.map((r) => simplifyRing(r, tol)) };
  if (g.type === 'MultiPolygon') return { type: 'MultiPolygon', coordinates: g.coordinates.map((p) => p.map((r) => simplifyRing(r, tol))) };
  return g;
}

// Avalanche warning services as in src/services/avalanche.ts (PROVIDERS)
const REGION_PROVIDERS = ['DE-BY', 'AT-02', 'AT-03', 'AT-04', 'AT-05', 'AT-06', 'AT-07', 'AT-08', 'CH', 'IT-32-BZ'];

async function regions() {
  const names = await json('https://regions.avalanches.org/micro-regions_names/de.json');
  const features = [];
  for (const r of REGION_PROVIDERS) {
    const fc = await json(`https://regions.avalanches.org/micro-regions/${r}_micro-regions.geojson.json`);
    for (const f of fc.features) {
      if (f.properties.end_date) continue;
      const id = f.properties.id;
      features.push({ type: 'Feature', id: features.length + 1, properties: { id, name: names[id] ?? id, region: r }, geometry: simplifyGeom(f.geometry, 0.0008) });
    }
  }
  const out = JSON.stringify({ type: 'FeatureCollection', features });
  writeFileSync(new URL('avalanche-regions.geojson', OUT), out);
  console.log(`Avalanche regions: ${features.length} (${Math.round(out.length / 1024)} KB)`);
}

// Countries around the Alps; Natural Earth (public domain). Inside the avalanche regions their more precise borders apply.
async function countries() {
  const ne = await json('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson');
  const keep = { DEU: 'DE', AUT: 'AT', CHE: 'CH', LIE: 'LI', ITA: 'IT', FRA: 'FR', SVN: 'SI', CZE: 'CZ' };
  const [W, S, E, N] = [5.0, 44.5, 17.5, 50.5];
  const inBox = (ring) => ring.some(([x, y]) => x >= W && x <= E && y >= S && y <= N);
  const features = [];
  for (const f of ne.features) {
    const c = keep[f.properties.ADM0_A3];
    if (!c) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const near = polys.filter((p) => inBox(p[0]));
    if (!near.length) continue;
    features.push({ type: 'Feature', properties: { c }, geometry: simplifyGeom({ type: 'MultiPolygon', coordinates: near }, 0.003) });
  }
  const out = JSON.stringify({ type: 'FeatureCollection', features });
  writeFileSync(new URL('countries.geojson', OUT), out);
  console.log(`Countries: ${features.map((f) => f.properties.c).join(', ')} (${Math.round(out.length / 1024)} KB)`);
}

async function emergency() {
  const bbox = '47.15,9.6,47.95,13.2';
  // Alps in Bavaria, Austria, Switzerland and South Tyrol: only the essentials for mountain emergencies
  const wide = '45.8,5.9,48.4,17.2';
  const q = `[out:json][timeout:240];(
    nwr["emergency"="mountain_rescue"](${wide});
    nwr["amenity"="hospital"]["emergency"="yes"](${wide});
    nwr["aeroway"="helipad"](${wide});
    nwr["emergency"="mountain_rescue"](${bbox});
    nwr["amenity"="fire_station"](${bbox});
    nwr["amenity"="hospital"](${bbox});
    nwr["aeroway"="helipad"](${bbox});
    nwr["emergency"="defibrillator"](${bbox});
    nwr["amenity"="police"](${bbox});
  );out center tags;`;
  let d;
  for (const url of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']) {
    try { d = await json(url, { method: 'POST', body: new URLSearchParams({ data: q }) }); break; } catch (e) { console.warn(`${url}: ${e.message}`); }
  }
  if (!d) throw new Error('Overpass unreachable');
  const features = [];
  for (const e of d.elements) {
    const t = e.tags ?? {};
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (lat == null || lon == null) continue;
    const kind = t.emergency === 'mountain_rescue' ? 'bergwacht'
      : t.emergency === 'defibrillator' ? 'aed'
      : t.amenity === 'fire_station' ? 'feuerwehr'
      : t.amenity === 'hospital' ? 'klinik'
      : t.aeroway === 'helipad' ? 'heli'
      : t.amenity === 'police' ? 'polizei' : null;
    if (!kind) continue;
    if (kind === 'klinik' && t.emergency === 'no') continue;
    const props = { k: kind };
    const name = t.name ?? t.operator;
    if (name) props.n = name;
    const phone = t['emergency:phone'] ?? t.phone ?? t['contact:phone'];
    if (phone) props.p = phone;
    if (kind === 'aed') {
      if (t['defibrillator:location']) props.l = t['defibrillator:location'];
      if (t.opening_hours) props.o = t.opening_hours;
      if (t.indoor === 'yes') props.i = 1;
    }
    if (kind === 'klinik' && t.emergency === 'yes') props.e = 1;
    features.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5] } });
  }
  const out = JSON.stringify({ type: 'FeatureCollection', generated: new Date().toISOString(), features });
  writeFileSync(new URL('emergency.geojson', OUT), out);
  const c = {};
  for (const f of features) c[f.properties.k] = (c[f.properties.k] ?? 0) + 1;
  console.log(`Emergency locations: ${features.length} (${Math.round(out.length / 1024)} KB)`, c);
}

const only = process.argv[2];
if (!only || only === 'regions') await regions();
if (!only || only === 'countries') await countries();
if (!only || only === 'emergency') await emergency();
