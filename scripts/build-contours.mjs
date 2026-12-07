// Erzeugt public/data/contours/{z}/{x}/{y}.pbf: vorberechnete Höhenlinien (Vektorkacheln) für das Kerngebiet.
//
// Warum: Ohne diese Kacheln rechnet die App die Höhenlinien auf dem Gerät aus dem Höhenmodell (maplibre-contour).
// Dafür lädt sie je Bildschirm ~6 Höhenkacheln (~800 KB) samt Nachbarn und rechnet im Worker – langsam auf schwachen
// Handys und im Mobilfunk. Die fertigen Linien sind ein Bruchteil davon und brauchen keine Rechenzeit.
// Qualität: gleiche Berechnung wie in der App (maplibre-contour), aber aus feineren Höhendaten als dort
// (z10–12 aus dem Höhenmodell derselben Zoomstufe statt einer Stufe gröber); danach nur unsichtbar vereinfacht.
// Ab Zoom 14 und außerhalb des Gebiets rechnet weiterhin die App (src/map/controller.ts).
//
// Aufruf: npm run data:contours   (Höhendaten: Mapterhorn, © Mapterhorn-Mitwirkende; einmalig ~150 MB Download,
// zwischengespeichert in node_modules/.cache/firno-dem). Mit LIMIT=<n> nur n Kacheln je Zoomstufe (zum Testen).

import { mkdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import mlcontour from 'maplibre-contour';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import vtpbf from 'vt-pbf';

const BOUNDS = [9.6, 47.15, 13.2, 47.95]; // wie die Wanderwege (src/map/style.ts: CORE_BOUNDS)
const DEM_URL = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';
const CACHE = new URL('../node_modules/.cache/firno-dem/', import.meta.url);
const OUT = new URL('../public/data/contours/', import.meta.url);
// Abstände [Linie, Zähllinie] je Zoomstufe – wie in der App (controller.ts, thresholds)
const LEVELS = { 10: [200, 1000], 11: [100, 500], 12: [50, 250], 13: [20, 100] };
// Höhenmodell-Zoom = Kachel-Zoom − overzoom. 0 = volle Auflösung (App: 1). z13 nutzt das z12-Modell (wie die App).
const OVERZOOM = { 10: 0, 11: 0, 12: 0, 13: 1 };
const LIMIT = Number(process.env.LIMIT || 0);
const TOL = 2; // Vereinfachung in Kacheleinheiten (4096 je Kachel ≈ 8 je Bildpunkt) → unsichtbar

mkdirSync(CACHE, { recursive: true });

const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); };
const tilesFor = (z) => {
  const out = [];
  for (let x = lon2x(BOUNDS[0], z); x <= lon2x(BOUNDS[2], z); x++) for (let y = lat2y(BOUNDS[3], z); y <= lat2y(BOUNDS[1], z); y++) out.push([x, y]);
  return out;
};

// ---- Höhenkacheln laden (mit Zwischenspeicher) und dekodieren ----
let downloaded = 0, dlBytes = 0;
async function demWebp(z, x, y) {
  const webp = new URL(`${z}-${x}-${y}.webp`, CACHE);
  if (!existsSync(webp)) {
    for (let i = 0; ; i++) {
      const r = await fetch(DEM_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y), { headers: { 'User-Agent': 'firno-build/1.0 (contour tiles)' } }).catch((e) => ({ ok: false, status: e.message }));
      if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); writeFileSync(webp, b); downloaded++; dlBytes += b.length; break; }
      if (i >= 4) throw new Error(`Höhenkachel ${z}/${x}/${y}: ${r.status}`);
      await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
    }
  }
  return webp;
}
/** Dekodiert (ImageMagick) – nicht auf Platte zwischengespeichert (1 MB je Kachel); der Manager hält sie im Speicher. */
async function demRGBA(z, x, y) {
  const webp = await demWebp(z, x, y);
  return execFileSync('magick', [`webp:${webp.pathname}`, '-depth', '8', 'rgba:-'], { maxBuffer: 64 << 20 });
}

/** Alle benötigten Höhenkacheln vorab laden (parallel, höflich begrenzt). */
async function prefetch(list) {
  const todo = [...new Set(list.map((t) => t.join('/')))].map((s) => s.split('/').map(Number));
  let i = 0;
  const worker = async () => { while (i < todo.length) { const [z, x, y] = todo[i++]; await demWebp(z, x, y); } };
  await Promise.all(Array.from({ length: 6 }, worker));
  return todo.length;
}

const manager = new mlcontour.LocalDemManager({
  demUrlPattern: '{z}/{x}/{y}', cacheSize: 160, encoding: 'terrarium', maxzoom: 14, timeoutMs: 120000,
  getTile: async (url) => {
    const [z, x, y] = url.split('/').map(Number);
    return { data: new Blob([await demRGBA(z, x, y)]) };
  },
  decodeImage: async (blob) => {
    const buf = new Uint8ClampedArray(await blob.arrayBuffer());
    const size = Math.round(Math.sqrt(buf.length / 4));
    return mlcontour.decodeParsedImage(size, size, 'terrarium', buf);
  },
});

// ---- Linien vereinfachen (Douglas-Peucker) und neu kodieren ----
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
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
      const d = px * px + py * py;
      if (d > max) { max = d; idx = i; }
    }
    if (idx >= 0 && max > tol * tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function recode(buf) {
  if (!buf.byteLength) return null;
  const vt = new VectorTile(new PbfReader(new Uint8Array(buf)));
  const layer = vt.layers.contours;
  if (!layer || !layer.length) return null;
  const features = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const geometry = f.loadGeometry().map((ring) => simplify(ring.map((p) => [p.x, p.y]), TOL)).filter((r) => r.length >= 2);
    if (geometry.length) features.push({ type: 2, geometry, tags: f.properties });
  }
  if (!features.length) return null;
  return Buffer.from(vtpbf.fromGeojsonVt({ contours: { features } }, { version: 2, extent: 4096 }));
}

// ---- Erzeugen ----
if (!LIMIT) rmSync(OUT, { recursive: true, force: true });
let files = 0, bytes = 0, rawBytes = 0, empty = 0, biggest = 0;
const t0 = Date.now();
for (const z of [10, 11, 12, 13]) {
  let tiles = tilesFor(z);
  if (LIMIT) { // Probe: Kacheln aus der Mitte des Allgäus (Oberstdorf)
    const cx = lon2x(10.28, z), cy = lat2y(47.40, z);
    tiles = tiles.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy)).slice(0, LIMIT);
  }
  // Benötigte Höhenkacheln: unter jeder Kachel samt Nachbarn
  const dz = z - OVERZOOM[z], need = [];
  for (const [x, y] of tiles) for (let ix = -1; ix <= 1; ix++) for (let iy = -1; iy <= 1; iy++) need.push([dz, (x + ix) >> (z - dz), (y + iy) >> (z - dz)]);
  const n = await prefetch(need);
  console.log(`z${z}: ${tiles.length} Kacheln, ${n} Höhenkacheln (z${dz}) – neu geladen bisher ${downloaded} (${Math.round(dlBytes / 1048576)} MB)`);
  const [minor, major] = LEVELS[z];
  for (const [x, y] of tiles) {
    const ct = await manager.fetchContourTile(z, x, y, { levels: [minor, major], overzoom: OVERZOOM[z], elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours', extent: 4096, buffer: 1 }, new AbortController());
    rawBytes += ct.arrayBuffer.byteLength;
    const out = recode(ct.arrayBuffer);
    mkdirSync(new URL(`${z}/${x}/`, OUT), { recursive: true });
    // Leere Kacheln (z. B. flaches Land) trotzdem schreiben – sonst liefert das Hosting (SPA-Rewrite) index.html
    writeFileSync(new URL(`${z}/${x}/${y}.pbf`, OUT), out ?? new Uint8Array(0));
    if (!out) empty++;
    files++; bytes += out?.length ?? 0; biggest = Math.max(biggest, out?.length ?? 0);
  }
}
writeFileSync(new URL('meta.json', OUT), JSON.stringify({ generated: new Date().toISOString(), minzoom: 10, maxzoom: 13, bounds: BOUNDS, levels: LEVELS, overzoom: OVERZOOM }));
console.log(`Fertig in ${Math.round((Date.now() - t0) / 1000)} s: ${files} Kacheln (${empty} leer), ${Math.round(bytes / 1048576)} MB (vor Vereinfachung ${Math.round(rawBytes / 1048576)} MB), größte ${Math.round(biggest / 1024)} KB`);
