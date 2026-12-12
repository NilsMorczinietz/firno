// Official avalanche data for the share of the Alps covered by firno → public/data/avalanche/{source}/… (see
// src/lib/avalancheData.ts and scripts/lib/avalanche-store.mjs). Every source is written on its own; a source that fails
// keeps its previous files.
//
//   wlv  Austria, Wildbach- und Lawinenverbauung (BMLUK): decreed avalanche catchments (paths), hazard zones red/yellow
//        and documented avalanche events. INSPIRE downloads, "no conditions apply"; attribution "WLV / BMLUK".
//   lfu  Bavaria, Landesamt für Umwelt: Lawinenkataster (monitored and not monitored avalanche paths). CC BY 4.0 per the
//        download service; required credit „Datenquelle: Bayerisches Landesamt für Umwelt, www.lfu.bayern.de“, mark changes.
//   bz   South Tyrol, Agentur für Bevölkerungsschutz: avalanche protection structures, avalanche cadastre (areas) and
//        documented events (WFS, CC0).
//   tlm  Switzerland, swisstopo swissTLM3D: protective structures (TLM_VERBAUUNG "Schutzverbauung" – avalanche and
//        rockfall barriers, swisstopo does not tell them apart). Only that layer is pulled out of the 4.8 GB archive
//        with HTTP range requests. OGD, attribution "© swisstopo".
//
// Usage: npm run data:avalanche-official [-- wlv lfu bz tlm]   (default: all; downloads cached in node_modules/.cache)

import { mkdirSync, existsSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import { readGpkg, projector, mapCoords, simplifyGeometry, explode } from './lib/geo-ingest.mjs';
import { writeSource, roundGeometry } from './lib/avalanche-store.mjs';

const CACHE = new URL('../node_modules/.cache/firno-avalanche-official/', import.meta.url);
mkdirSync(CACHE, { recursive: true });
const UA = { 'User-Agent': 'firno-build/1.0 (data refresh script)' };
const MAX_AGE = 30 * 86400_000;
const fresh = (f) => existsSync(f) && Date.now() - statSync(f).mtimeMs < MAX_AGE;

async function download(url, name) {
  const file = new URL(name, CACHE);
  if (fresh(file)) return file;
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(900_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      writeFileSync(file, new Uint8Array(await r.arrayBuffer()));
      console.log(`  downloaded ${name} (${Math.round(statSync(file).size / 1e6)} MB)`);
      return file;
    } catch (e) {
      if (i >= 3) throw new Error(`${url}: ${e.message}`);
      await new Promise((res) => setTimeout(res, 5000 * (i + 1)));
    }
  }
}
/** Unzips into a folder next to the archive and returns the path of the first file matching `re`. */
function unzipFind(zipFile, re) {
  const dir = new URL(`${zipFile.pathname.split('/').pop().replace(/\.zip$/, '')}/`, CACHE);
  if (!existsSync(dir) || statSync(dir).mtimeMs < statSync(zipFile).mtimeMs) execFileSync('unzip', ['-q', '-o', zipFile.pathname, '-d', dir.pathname]);
  const list = execFileSync('find', [dir.pathname, '-type', 'f']).toString().split('\n').filter((f) => re.test(f));
  if (!list.length) throw new Error(`${zipFile.pathname}: no file matching ${re}`);
  return list[0];
}

/** Plausibility: WGS84 coordinates inside the Alpine area (catches swapped axes and wrong projections). */
function assertAlps(features, source) {
  let bad = 0;
  for (const f of features) {
    const g = f.geometry;
    const c = g.type === 'Point' ? g.coordinates : g.type === 'LineString' ? g.coordinates[0] : g.type === 'Polygon' || g.type === 'MultiLineString' ? g.coordinates[0][0] : g.coordinates[0][0][0];
    if (!(c[0] > 5.5 && c[0] < 17.5 && c[1] > 45.5 && c[1] < 49.2)) bad++;
  }
  if (bad > features.length * 0.01) throw new Error(`${source}: ${bad} of ${features.length} features outside the Alps – projection/axis order wrong?`);
}

const tidy = (s) => (s == null ? '' : String(s).replace(/\s+/g, ' ').trim());
const feature = (props, geometry, tol) => {
  const g = tol ? simplifyGeometry(geometry, tol) : geometry;
  if (!g) return null;
  for (const k of Object.keys(props)) if (props[k] === '' || props[k] == null) delete props[k];
  return { type: 'Feature', properties: props, geometry: roundGeometry(g) };
};

// ---------------------------------------------------------------- Austria (WLV)
async function wlv() {
  const base = 'https://inspire.lfrz.gv.at/000901/ds/';
  const out = [];
  // Avalanche catchments ("Einzugsgebiet Lawine"): decreed, i.e. known avalanche paths with release, track and runout
  const VERB = { Unverbaut: 'unverbaut', Teilverbaut: 'teilweise verbaut', Vollverbaut: 'verbaut', Lokale: 'lokale Schutzmaßnahmen' };
  const ezg = unzipFind(await download(`${base}WLV_EZG_LA_GPKG.zip`, 'WLV_EZG_LA_GPKG.zip'), /\.gpkg$/);
  let n = 0;
  for (const { props: p, geometry } of readGpkg(ezg)) {
    const v = tidy(p.Verbauungsgrad);
    const verb = v ? Object.entries(VERB).find(([k]) => v.startsWith(k))?.[1] ?? '' : '';
    const name = tidy(p.Name) || tidy(p.Vulgoname);
    const f = feature({ i: `e${tidy(p['WLK-ID']) || p.id}`, k: 'path', s: 'wlv', n: name.slice(0, 80), x: ['Lawineneinzugsgebiet (WLV)', verb, tidy(p.Hauptgemeindename)].filter(Boolean).join(' · ') }, geometry, 4);
    if (f) { out.push(f); n++; }
  }
  console.log(`  WLV catchments: ${n}`);
  // Hazard zone plans, avalanche sum zones red/yellow
  const gzp = unzipFind(await download(`${base}WLV_GZP_GPKG.zip`, 'WLV_GZP_GPKG.zip'), /\.gpkg$/);
  n = 0;
  for (const { props: p, geometry } of readGpkg(gzp, 'WLV_GZP_SZ_LA')) {
    const art = tidy(p.Objektart);
    const v = /Rote/i.test(art) ? 'red' : /Gelbe/i.test(art) ? 'yellow' : '';
    if (!v) continue;
    const desc = tidy(p.Beschreibung);
    const f = feature({ i: `z${p.id}`, k: 'zone', v, s: 'wlv', n: desc.slice(0, 80), x: [`Gefahrenzonenplan ${tidy(p.Hauptgemeindename)}`.trim(), tidy(p.Revisionsjahr) ? `Stand ${tidy(p.Revisionsjahr)}` : '', tidy(p.Status) !== 'Ministeriell genehmigt' ? tidy(p.Status) : ''].filter(Boolean).join(' · ') }, geometry, 3);
    if (f) { out.push(f); n++; }
  }
  console.log(`  WLV hazard zones: ${n}`);
  // Documented avalanches: many per location → one point per location with a summary
  const ev = unzipFind(await download(`${base}WLV_Ereignisse_INSPIRE_GPKG.zip`, 'WLV_Ereignisse_INSPIRE_GPKG.zip'), /\.gpkg$/);
  const KIND = [[/Stiebend/i, 'Staublawine'], [/Gleit/i, 'Gleitschneelawine'], [/Nasser|Freie Flüssigkeit/i, 'Nassschneelawine'], [/Fließend/i, 'Fließlawine']];
  const byLoc = new Map();
  for (const { props: p, geometry } of readGpkg(ev)) {
    const what = tidy(p.nameOfEvent);
    if (!/^Lawine/i.test(what) || geometry.type !== 'Point') continue;
    const key = geometry.coordinates.map((c) => c.toFixed(5)).join(',');
    const date = tidy(p.validFrom).slice(0, 10);
    const kind = KIND.find(([re]) => re.test(what))?.[1] ?? 'Lawine';
    const intensity = /Intensität:\s*(\w+)/.exec(what)?.[1] ?? '';
    const place = /Einzugsgebiet:\s*([^,]+)/.exec(tidy(p.locationString))?.[1]?.trim() ?? '';
    let e = byLoc.get(key);
    if (!e) byLoc.set(key, (e = { geometry, place, list: [] }));
    e.list.push({ date, kind, intensity: intensity === 'unbekannt' ? '' : intensity });
  }
  n = 0;
  const de = (d) => (/^\d{4}-\d\d-\d\d$/.test(d) ? `${Number(d.slice(8))}.${Number(d.slice(5, 7))}.${d.slice(0, 4)}` : '');
  for (const [key, e] of byLoc) {
    const dated = e.list.filter((x) => /^\d{4}/.test(x.date)).sort((a, b) => a.date.localeCompare(b.date));
    const last = dated[dated.length - 1] ?? e.list[0];
    const years = dated.length ? `${dated[0].date.slice(0, 4)}${dated.length > 1 ? `–${last.date.slice(0, 4)}` : ''}` : '';
    const count = e.list.length === 1 ? '1 dokumentierte Lawine' : `${e.list.length} dokumentierte Lawinen`;
    const lastText = [de(last.date), last.kind, last.intensity ? `Intensität ${last.intensity}` : ''].filter(Boolean).join(', ');
    const f = feature({ i: `v${key}`, k: 'event', v: last.date.slice(0, 4), s: 'wlv', n: e.place.slice(0, 80), x: `${count}${years ? ` (${years})` : ''}${lastText ? `; zuletzt: ${lastText}` : ''}. Lage: Ereignisort laut WLV.` }, e.geometry, 0);
    if (f) { out.push(f); n++; }
  }
  console.log(`  WLV avalanche events: ${[...byLoc.values()].reduce((m, e) => m + e.list.length, 0)} at ${n} locations`);
  return out;
}

// ---------------------------------------------------------------- Bavaria (LfU)
async function lfu() {
  const base = 'https://www.lfu.bayern.de/gdi/daten/Wasser/lawinenkataster/';
  const FREQ = { regelmaessig: 'Lawinen regelmäßig', selten: 'Lawinen selten', 'bisher kein Ereignis': 'bisher kein Ereignis erfasst', 'durch Massnahmen geschuetzt': 'durch Maßnahmen geschützt', Staub: 'Staublawinen' };
  const out = [];
  for (const [name, monitored] of [['ueberwachte_lawinenstriche', true], ['nicht_ueberwachte_lawinenstriche', false]]) {
    const gpkg = unzipFind(await download(`${base}${name}_gpkg.zip`, `${name}_gpkg.zip`), /\.gpkg$/);
    let n = 0;
    for (const { props: p, geometry } of readGpkg(gpkg)) {
      const freq = FREQ[tidy(p.hfk_neu)] ?? '';
      const f = feature({ i: `${monitored ? 'u' : 'n'}${tidy(p.lawine_nr) || p.id}`, k: 'path', s: 'lfu', n: tidy(p.lname).slice(0, 80), x: ['Lawinenkataster Bayern', monitored ? 'überwachter Lawinenstrich' : 'nicht überwachter Lawinenstrich', freq].filter(Boolean).join(' · ') }, geometry, 3);
      if (f) { out.push(f); n++; }
    }
    console.log(`  LfU ${name}: ${n}`);
  }
  return out;
}

// ---------------------------------------------------------------- South Tyrol
async function bz() {
  const wfs = (type) => `https://geoservices2.civis.bz.it/geoserver/pczs-Hazards/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=pczs-Hazards:${type}&outputFormat=application/json&srsName=EPSG:4326`;
  const load = async (type) => {
    const file = await download(wfs(type), `bz_${type}.json`);
    const j = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(j.features) || !j.features.length) throw new Error(`bz ${type}: empty answer`);
    // GeoServer may answer EPSG:4326 in lat/lon order – detect and swap
    const c0 = JSON.stringify(j.features[0].geometry.coordinates).match(/-?\d+\.\d+/g).map(Number);
    const swap = c0[0] > 40 && c0[1] < 20;
    return { features: j.features, fix: swap ? (g) => mapCoords(g, (c) => [c[1], c[0]]) : (g) => g };
  };
  const out = [];
  // Structures: type → kind/variant
  const TYPE = [
    [/Stahlschneebr/i, 'support', 'steel'], [/Holzschnee|Holzlawinen/i, 'support', 'wood'], [/Schneenetz/i, 'support', 'net'],
    [/Verwehung|Schneezäun|Kolktafel|Schneedüse/i, 'support', 'drift'], [/Terass|Terrass/i, 'support', ''],
    [/damm|Bremshöcker|Saukopf/i, 'dam', ''], [/Galerie/i, 'shed', ''],
  ];
  const aw = await load('ProtectionStructures-AvalanchesWorks');
  let n = 0;
  for (const f0 of aw.features) {
    const p = f0.properties ?? {};
    const t = tidy(p.TYPE_DE);
    const m = TYPE.find(([re]) => re.test(t));
    if (!m) { console.log(`  bz: unknown structure type "${t}" – stored as support`); }
    const [, k, v] = m ?? [null, 'support', ''];
    const x = [t, p.CONST_YEAR ? `Baujahr ${p.CONST_YEAR}` : '', p.HEIGHT ? `Höhe ${String(p.HEIGHT).replace('.', ',')} m` : '', tidy(p.STATUS_DE) ? `Zustand ${tidy(p.STATUS_DE)}` : ''].filter(Boolean).join(' · ');
    const f = feature({ i: `w${p.ID ?? f0.id}`, k, v, s: 'bz', x }, aw.fix(f0.geometry), 0.5);
    if (f) { out.push(f); n++; }
  }
  console.log(`  BZ structures: ${n}`);
  const ar = await load('EventsRegister-Avalanches-Areas');
  n = 0;
  for (const f0 of ar.features) {
    const p = f0.properties ?? {};
    const f = feature({ i: `a${p.ID ?? f0.id}`, k: 'path', s: 'bz', n: tidy(p.NAME_DE || p.NAME_IT).slice(0, 80), x: ['Lawinenkataster Südtirol', p.CODE ? `Nr. ${p.CODE}` : ''].filter(Boolean).join(' · ') }, ar.fix(f0.geometry), 3);
    if (f) { out.push(f); n++; }
  }
  console.log(`  BZ avalanche areas: ${n}`);
  const ev = await load('EventsRegister-Avalanches-Events');
  n = 0;
  for (const f0 of ev.features) {
    const p = f0.properties ?? {};
    const date = /(\d{4})(\d{2})(\d{2})/.exec(tidy(p.EVENT_CODE).slice(5));
    const when = date ? `${Number(date[3])}.${Number(date[2])}.${date[1]}` : p.YEAR ? `${p.YEAR}` : '';
    const f = feature({ i: `e${p.ID ?? f0.id}`, k: 'event', v: p.YEAR ? String(p.YEAR) : '', s: 'bz', n: tidy(p.NAME_DE || p.NAME_IT).slice(0, 80), x: `Dokumentierte Lawine${when ? ` vom ${when}` : ''} (Lawinenkataster Südtirol): Umriss der Ablagerung bzw. Sturzbahn.` }, ev.fix(f0.geometry), 2);
    if (f) { out.push(f); n++; }
  }
  console.log(`  BZ avalanche events: ${n}`);
  return out;
}

// ---------------------------------------------------------------- Switzerland (swissTLM3D)
/** Reads chosen entries from a remote ZIP (also ZIP64) with HTTP range requests. */
async function remoteZip(url, wanted) {
  const range = async (a, b) => {
    for (let i = 0; ; i++) {
      const r = await fetch(url, { headers: { ...UA, Range: `bytes=${a}-${b}` }, signal: AbortSignal.timeout(600_000) }).catch((e) => ({ ok: false, status: e.message }));
      if (r.status === 206) return new Uint8Array(await r.arrayBuffer());
      if (i >= 3) throw new Error(`range ${a}-${b}: HTTP ${r.status}`);
      await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
    }
  };
  const head = await fetch(url, { method: 'HEAD', headers: UA });
  const size = Number(head.headers.get('content-length'));
  if (!size) throw new Error(`${url}: no content-length`);
  const tailLen = Math.min(size, 70000);
  const tail = await range(size - tailLen, size - 1);
  const dv = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('no end of central directory');
  let cdSize = dv.getUint32(eocd + 12, true), cdOff = dv.getUint32(eocd + 16, true);
  if (cdOff === 0xffffffff || cdSize === 0xffffffff) {
    const loc = eocd - 20;
    if (dv.getUint32(loc, true) !== 0x07064b50) throw new Error('ZIP64 locator missing');
    const z64 = Number(dv.getBigUint64(loc + 8, true));
    const rec = await range(z64, z64 + 55);
    const rv = new DataView(rec.buffer);
    cdSize = Number(rv.getBigUint64(40, true)); cdOff = Number(rv.getBigUint64(48, true));
  }
  const cd = await range(cdOff, cdOff + cdSize - 1);
  const cv = new DataView(cd.buffer);
  const out = {};
  for (let o = 0; o < cd.length && cv.getUint32(o, true) === 0x02014b50;) {
    const method = cv.getUint16(o + 10, true);
    let csize = cv.getUint32(o + 20, true), usize = cv.getUint32(o + 24, true);
    const nl = cv.getUint16(o + 28, true), xl = cv.getUint16(o + 30, true), cl = cv.getUint16(o + 32, true);
    let lho = cv.getUint32(o + 42, true);
    const name = new TextDecoder().decode(cd.subarray(o + 46, o + 46 + nl));
    // ZIP64 extra field
    for (let e = o + 46 + nl; e < o + 46 + nl + xl;) {
      const id = cv.getUint16(e, true), len = cv.getUint16(e + 2, true);
      if (id === 1) {
        let p = e + 4;
        if (usize === 0xffffffff) { usize = Number(cv.getBigUint64(p, true)); p += 8; }
        if (csize === 0xffffffff) { csize = Number(cv.getBigUint64(p, true)); p += 8; }
        if (lho === 0xffffffff) { lho = Number(cv.getBigUint64(p, true)); }
      }
      e += 4 + len;
    }
    const key = wanted.find((w) => w.test(name));
    if (key) {
      const lh = await range(lho, lho + 29);
      const lv = new DataView(lh.buffer);
      const start = lho + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
      const raw = await range(start, start + csize - 1);
      const data = method === 8 ? inflateRawSync(raw) : method === 0 ? raw : null;
      if (!data) throw new Error(`${name}: compression ${method} not supported`);
      if (data.length !== usize) throw new Error(`${name}: size mismatch`);
      out[key.source] = data;
      console.log(`  extracted ${name} (${Math.round(usize / 1e6)} MB)`);
    }
    o += 46 + nl + xl + cl;
  }
  return out;
}

/** Shapefile (PolyLine / PolyLineZ) + dBase → [{ props, geometry }] in the source CRS. */
function readShapefile(shp, dbf) {
  const sv = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  const geoms = [];
  for (let o = 100; o + 8 <= shp.length;) {
    const len = sv.getInt32(o + 4, false) * 2;
    const c = o + 8;
    const type = sv.getInt32(c, true);
    if (type === 3 || type === 13 || type === 23) {
      const np = sv.getInt32(c + 36, true), n = sv.getInt32(c + 40, true);
      const parts = []; for (let i = 0; i < np; i++) parts.push(sv.getInt32(c + 44 + i * 4, true));
      const p0 = c + 44 + np * 4;
      const pts = []; for (let i = 0; i < n; i++) pts.push([sv.getFloat64(p0 + i * 16, true), sv.getFloat64(p0 + i * 16 + 8, true)]);
      const lines = parts.map((s, i) => pts.slice(s, i + 1 < np ? parts[i + 1] : n)).filter((l) => l.length >= 2);
      geoms.push(lines.length === 1 ? { type: 'LineString', coordinates: lines[0] } : lines.length ? { type: 'MultiLineString', coordinates: lines } : null);
    } else geoms.push(null);
    o = c + len;
  }
  const dv = new DataView(dbf.buffer, dbf.byteOffset, dbf.byteLength);
  const nrec = dv.getUint32(4, true), hl = dv.getUint16(8, true), rl = dv.getUint16(10, true);
  const fields = [];
  for (let o = 32; dbf[o] !== 0x0d; o += 32) fields.push({ name: new TextDecoder().decode(dbf.subarray(o, o + 11)).replace(/\0.*$/, ''), len: dbf[o + 16] });
  if (nrec !== geoms.length) throw new Error(`shapefile: ${geoms.length} shapes but ${nrec} records`);
  const dec = new TextDecoder('utf-8');
  const rows = [];
  for (let r = 0; r < nrec; r++) {
    let o = hl + r * rl + 1;
    const props = {};
    for (const f of fields) { props[f.name] = dec.decode(dbf.subarray(o, o + f.len)).trim(); o += f.len; }
    rows.push({ props, geometry: geoms[r] });
  }
  return rows;
}

async function tlm() {
  const items = await (await fetch('https://data.geo.admin.ch/api/stac/v1/collections/ch.swisstopo.swisstlm3d/items?limit=100', { headers: UA })).json();
  const latest = items.features.map((f) => f.id).sort().pop();
  const asset = Object.values(items.features.find((f) => f.id === latest).assets).find((a) => /\.shp\.zip$/.test(a.href));
  if (!asset) throw new Error('swissTLM3D: no shapefile asset');
  console.log(`  swissTLM3D ${latest}`);
  const cache = new URL(`tlm_${latest}_verbauung.json`, CACHE);
  let rows;
  if (fresh(cache)) rows = JSON.parse(readFileSync(cache, 'utf8'));
  else {
    const shp = /TLM_VERBAUUNG\.shp$/i, dbf = /TLM_VERBAUUNG\.dbf$/i;
    const files = await remoteZip(asset.href, [shp, dbf]);
    if (!files[shp.source] || !files[dbf.source]) throw new Error('swissTLM3D: TLM_VERBAUUNG not found in archive');
    const to84 = projector(2056);
    rows = readShapefile(files[shp.source], files[dbf.source])
      .filter((r) => r.geometry && r.props.OBJEKTART === 'Schutzverbauung')
      .map((r) => ({ id: r.props.UUID, geometry: mapCoords(r.geometry, to84) }));
    writeFileSync(cache, JSON.stringify(rows));
  }
  const out = [];
  for (const r of rows) {
    const f = feature({ i: `t${r.id.replace(/[{}-]/g, '').slice(0, 16)}`, k: 'support', v: 'protect', s: 'tlm' }, r.geometry, 0.5);
    if (f) out.push(f);
  }
  console.log(`  swissTLM3D Schutzverbauung: ${out.length}`);
  return out;
}

// ---------------------------------------------------------------- main
const SOURCES = {
  wlv: { run: wlv, min: 10000, meta: { label: 'WLV Österreich', attribution: 'Lawinenstriche Österreich: WLV / BMLUK', url: 'https://www.data.gv.at/datasets/?q=WLV', license: 'frei, ohne Bedingungen (INSPIRE)' } },
  lfu: { run: lfu, min: 500, meta: { label: 'LfU Bayern', attribution: 'Lawinenkataster Bayern: Bayerisches Landesamt für Umwelt, www.lfu.bayern.de (CC BY 4.0, von firno vereinfacht)', url: 'https://www.lfu.bayern.de/umweltdaten/geodatendienste/index_detail.htm?id=799b93a0-e137-43d7-8b59-aebae11d43a4&profil=Download', license: 'CC BY 4.0' } },
  bz: { run: bz, min: 5000, meta: { label: 'Südtirol', attribution: 'Lawinenkataster & Verbauungen Südtirol: Agentur für Bevölkerungsschutz (CC0)', url: 'https://geoservices2.civis.bz.it', license: 'CC0' } },
  tlm: { run: tlm, min: 20000, meta: { label: 'swisstopo', attribution: 'Schutzverbauungen Schweiz: © swisstopo (swissTLM3D)', url: 'https://www.swisstopo.admin.ch', license: 'OGD swisstopo' } },
};
const pick = process.argv.slice(2).filter((a) => !a.startsWith('-'));
let failed = 0;
for (const [id, src] of Object.entries(SOURCES)) {
  if (pick.length && !pick.includes(id)) continue;
  console.log(`== ${id}`);
  try {
    // MultiPoints become Points; each part needs its own id (the app deduplicates by id)
    const feats = (await src.run()).flatMap((f) => { const gs = explode(f.geometry); return gs.map((g, k) => ({ ...f, properties: gs.length > 1 ? { ...f.properties, i: `${f.properties.i}_${k}` } : f.properties, geometry: g })); });
    if (feats.length < src.min) throw new Error(`only ${feats.length} features (expected ≥ ${src.min}) – nothing written`);
    assertAlps(feats, id);
    writeSource(id, src.meta, feats);
  } catch (e) {
    failed++;
    console.error(`  ${id} FAILED: ${e.message}`);
  }
}
if (failed) process.exitCode = 1;
