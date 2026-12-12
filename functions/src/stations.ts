// Snow measuring stations as one compact document: /api/stations
//
// In the browser the layer needs five requests to three services, one after another for GeoSphere (metadata → current
// values → values 24 h ago), ≈ 2–3 s. Here the same code (src/lib/stations.ts) runs server-side; the result stays in
// memory, the keepWarm schedule (index.ts) refreshes it every few minutes and the Hosting CDN caches it, so the app gets
// ≈ 15 KB (brotli) in one request. All sources are open data that may be passed on with attribution (avalanche.report stations,
// GeoSphere Austria CC BY 4.0, MeteoSwiss OGD); the app shows the operator of each station.
import { onRequest } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';
import { collectStations, packStations, type FetchJSON } from './stations.gen.js';

const FRESH = 4 * 60_000, MAX_AGE = 60 * 60_000;
const UA = { 'User-Agent': 'firno.de (alpine tour planner)' };

// GeoSphere's station list changes rarely: keep it for its ttl (24 h); live values are always fetched anew.
const longLived = new Map<string, { t: number; v: unknown }>();
const get: FetchJSON = async <T>(url: string, o: { ttl: number; source: string }): Promise<T> => {
  const hit = longLived.get(url);
  if (hit && Date.now() - hit.t < o.ttl) return hit.v as T;
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`${o.source}: HTTP ${r.status}`);
  const v = (await r.json()) as T;
  if (o.ttl >= 3600_000) longLived.set(url, { t: Date.now(), v });
  return v;
};

// compressed once per refresh: neither Cloud Run nor the Hosting CDN compress function responses
let doc: { t: number; body: string; br: Buffer; gz: Buffer } | null = null;
let loading: Promise<void> | null = null;
function refresh(): Promise<void> {
  return (loading ??= (async () => {
    try {
      const { stations, failed } = await collectStations(get);
      if (failed.length) logger.warn('stations: sources failed', failed);
      const body = JSON.stringify(packStations(stations, failed));
      doc = { t: Date.now(), body, br: brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }), gz: gzipSync(body, { level: 9 }) };
    } catch (e) { logger.warn('stations: all sources failed', String(e)); }
    finally { loading = null; }
  })());
}

export const stations = onRequest({ region: 'europe-west1', cors: [/^http:\/\/localhost(:\d+)?$/, 'https://firno.de', 'https://firno-de.web.app'] }, async (req, res) => {
  const age = doc ? Date.now() - doc.t : Infinity;
  const warm = req.query.warm != null;
  if (age > FRESH) {
    const p = refresh();
    // requests only wait when there is nothing usable; the schedule waits so the refresh gets CPU time
    if (warm || age > MAX_AGE) await p;
  }
  if (warm) { res.set('Cache-Control', 'no-store').status(204).end(); return; }
  if (!doc || Date.now() - doc.t > MAX_AGE) { res.set('Cache-Control', 'no-store').status(503).json({ error: 'stations unavailable' }); return; }
  res.set('Cache-Control', 'public, max-age=120, s-maxage=300').vary('Accept-Encoding').type('application/json');
  const acc = String(req.headers['accept-encoding'] ?? '');
  if (/\bbr\b/.test(acc)) res.set('Content-Encoding', 'br').send(doc.br);
  else if (/\bgzip\b/.test(acc)) res.set('Content-Encoding', 'gzip').send(doc.gz);
  else res.send(doc.body);
});
