// Generates public/data/pistes.geojson: ski pistes, cross-country tracks, ski touring, sledding and winter hiking trails from OpenStreetMap.
// Vector instead of OpenSnowMap raster tiles → sharp at every zoom and colored to match the map style.
// Usage: npm run data:pistes   (run about once per season)

import { writeFileSync, mkdirSync } from 'node:fs';

const OUT = new URL('../public/data/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const BBOX = '47.15,9.6,47.95,13.2'; // same as emergency locations: Allgäu, Bavarian Prealps, Außerfern, Tyrolean Unterland
const TYPES = 'downhill|nordic|skitour|sled|hike|snow_park';
const DIFF = new Set(['novice', 'easy', 'intermediate', 'advanced', 'expert', 'freeride', 'extreme']);

const q = `[out:json][timeout:180];(
  way["piste:type"~"^(${TYPES})$"](${BBOX});
  relation["type"="route"]["route"~"^(piste|ski)$"](${BBOX});
  relation["piste:type"~"^(${TYPES})$"](${BBOX});
);out tags geom;`;

// Overpass is often overloaded (429/502/504) → up to 4 attempts with a pause
async function overpass() {
  for (let i = 1; ; i++) {
    const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', headers: { 'User-Agent': 'firno-build/1.0 (data refresh script)' }, body: new URLSearchParams({ data: q }) });
    if (r.ok) return r.json();
    if (i >= 4) throw new Error(`Overpass → HTTP ${r.status}`);
    console.log(`Overpass HTTP ${r.status}, retrying in ${i * 20} s …`);
    await new Promise((res) => setTimeout(res, i * 20000));
  }
}
const d = await overpass();

const round = (c) => [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5];
// Douglas-Peucker (degrees, ~4 m – good enough up to zoom 16)
function simplify(pts, tol = 0.00004) {
  if (pts.length < 3) return pts.map(round);
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let max = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      let t = len2 ? ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = ax + t * dx - pts[i][0], py = ay + t * dy - pts[i][1];
      const dd = px * px + py * py;
      if (dd > max) { max = dd; idx = i; }
    }
    if (idx >= 0 && max > tol * tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]).map(round);
}

function props(t) {
  const type = t['piste:type'];
  if (!type || !TYPES.split('|').includes(type)) return null;
  const p = { t: type };
  const diff = t['piste:difficulty'];
  if (diff && DIFF.has(diff)) p.d = diff;
  const name = t['piste:name'] ?? t['piste:ref'] ?? t.name ?? t.ref;
  if (name) p.n = String(name).slice(0, 40);
  if (type === 'nordic' && t['piste:grooming']) p.g = t['piste:grooming'];
  return p;
}

const features = [];
const wayIds = new Set();
for (const e of d.elements) {
  if (e.type !== 'way' || !e.geometry) continue;
  const p = props(e.tags ?? {});
  if (!p) continue;
  wayIds.add(e.id);
  const pts = e.geometry.map((g) => [g.lon, g.lat]);
  const closed = pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1];
  if (closed && (e.tags.area === 'yes' || e.tags.landuse)) {
    const ring = simplify(pts);
    if (ring.length >= 4) features.push({ type: 'Feature', properties: { ...p, a: 1 }, geometry: { type: 'Polygon', coordinates: [ring] } });
  } else {
    features.push({ type: 'Feature', properties: p, geometry: { type: 'LineString', coordinates: simplify(pts) } });
  }
}
// Route relations (e.g. cross-country tracks) – only members not already tagged as a piste themselves
for (const e of d.elements) {
  if (e.type !== 'relation') continue;
  const p = props(e.tags ?? {});
  if (!p) continue;
  const lines = [];
  for (const m of e.members ?? []) {
    if (m.type !== 'way' || !m.geometry || wayIds.has(m.ref)) continue;
    const c = simplify(m.geometry.map((g) => [g.lon, g.lat]));
    if (c.length >= 2) lines.push(c);
  }
  if (lines.length) features.push({ type: 'Feature', properties: p, geometry: { type: 'MultiLineString', coordinates: lines } });
}

const out = JSON.stringify({ type: 'FeatureCollection', generated: new Date().toISOString(), features });
writeFileSync(new URL('pistes.geojson', OUT), out);
const c = {};
for (const f of features) c[f.properties.t] = (c[f.properties.t] ?? 0) + 1;
console.log(`Pistes: ${features.length} (${Math.round(out.length / 1024)} KB)`, c);
