// DWD radar and new-snow forecast for the app: /api/wx?layer=radar|snowFc&caps → time axis (JSON),
// /api/wx?layer=…&t=…&ref=… → overview frame of the Alps (PNG).
//
// The DWD GeoServer renders each WMS image in 1–4 s and sometimes does not answer at all. Here the time axis and the
// frames stay in memory, the Hosting CDN keeps them too (a frame of a model run never changes), and the keepWarm
// schedule renders the default frames ahead. Only frames on the layer's time axis are served (no open WMS proxy).
// Data: Deutscher Wetterdienst, open data (GeoNutzV), the app names the source.
import { onRequest } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { capsUrl, parseCaps, isFrame, defaultTime, wxImageUrl, OVERVIEW_M, OVERVIEW_W, overviewH, type WxCaps, type WxLayer } from './dwdmaps.gen.js';

const UA = { 'User-Agent': 'firno.de (alpine tour planner)' };
const CAPS_TTL: Record<WxLayer, number> = { radar: 60_000, snowFc: 5 * 60_000 };
const isLayer = (x: unknown): x is WxLayer => x === 'radar' || x === 'snowFc';

const caps = new Map<WxLayer, { t: number; v: WxCaps }>();
const capsLoading = new Map<WxLayer, Promise<WxCaps>>();
async function getCaps(id: WxLayer, maxAge = CAPS_TTL[id]): Promise<WxCaps> {
  const hit = caps.get(id);
  if (hit && Date.now() - hit.t < maxAge) return hit.v;
  let p = capsLoading.get(id);
  if (!p) {
    p = (async () => {
      const r = await fetch(capsUrl(id), { headers: UA, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(`DWD caps HTTP ${r.status}`);
      const v = parseCaps(id, await r.text());
      caps.set(id, { t: Date.now(), v });
      return v;
    })().finally(() => capsLoading.delete(id));
    capsLoading.set(id, p);
  }
  try { return await p; } catch (e) { if (hit) return hit.v; throw e; } // an older axis beats none
}

// Frames: key = layer + time (+ model run for forecasts); LRU
const frames = new Map<string, Buffer>();
const framesLoading = new Map<string, Promise<Buffer>>();
const frameKey = (id: WxLayer, t: number, ref: number) => `${id}|${t}|${id === 'radar' && t <= ref ? '' : ref}`;
const cached = (id: WxLayer, t: number, ref: number) => frames.has(frameKey(id, t, ref));
function frame(id: WxLayer, t: number, ref: number): Promise<Buffer> {
  const key = frameKey(id, t, ref);
  const hit = frames.get(key);
  if (hit) { frames.delete(key); frames.set(key, hit); return Promise.resolve(hit); }
  let p = framesLoading.get(key);
  if (!p) {
    p = (async () => {
      const url = wxImageUrl(id, OVERVIEW_M, OVERVIEW_W[id], overviewH(id), t, ref);
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(25_000) });
          if (!r.ok || !(r.headers.get('content-type') ?? '').startsWith('image/png')) throw new Error(`DWD GetMap ${r.status} ${r.headers.get('content-type')}`);
          const buf = Buffer.from(await r.arrayBuffer());
          frames.set(key, buf);
          if (frames.size > 120) frames.delete(frames.keys().next().value!);
          return buf;
        } catch (e) {
          if (attempt >= 1) throw e;
        }
      }
    })().finally(() => framesLoading.delete(key));
    framesLoading.set(key, p);
  }
  return p;
}

export const wx = onRequest({ region: 'europe-west1', memory: '512MiB', timeoutSeconds: 120, cors: [/^http:\/\/localhost(:\d+)?$/, 'https://firno.de', 'https://firno-de.web.app'] }, async (req, res) => {
  try {
    if (req.query.warm != null) {
      // keepWarm: fresh axes and the frames the app shows first; then the radar analyses of the last 2 h (they never
      // change, so after the first run only the newest is missing) and the snow frames next to the default, for the
      // loop and the time slider. One at a time and at most 8 new ones per run, to go easy on the DWD.
      const [r, sn] = await Promise.all([getCaps('radar', 0), getCaps('snowFc', 0)]);
      const d = defaultTime('snowFc', sn);
      const todo: [WxLayer, number, number][] = [['radar', r.ref, r.ref], ['snowFc', d, sn.ref]];
      for (let t = r.ref - r.step; t >= r.start; t -= r.step) todo.push(['radar', t, r.ref]);
      for (const t of [d + sn.step, d - sn.step]) if (t >= sn.start && t <= sn.end) todo.push(['snowFc', t, sn.ref]);
      let fresh = 0;
      for (const [id, t, ref] of todo) {
        if (fresh >= 8) break;
        if (!cached(id, t, ref)) { fresh++; await frame(id, t, ref).catch(() => {}); }
      }
      res.set('Cache-Control', 'no-store').status(204).end();
      return;
    }
    const id = req.query.layer;
    if (!isLayer(id)) { res.status(400).json({ error: 'layer' }); return; }
    if (req.query.caps != null) {
      const c = await getCaps(id);
      const age = Math.round(CAPS_TTL[id] / 1000);
      res.set('Cache-Control', `public, max-age=${age}, s-maxage=${age}`).json(c);
      return;
    }
    const t = Date.parse(String(req.query.t)), ref = Date.parse(String(req.query.ref));
    let c = await getCaps(id);
    // the app may hold a slightly older axis (CDN): accept its model run if the DWD still has it
    if (ref !== c.ref && Number.isFinite(ref) && ref > c.ref) c = await getCaps(id, 0);
    const axis: WxCaps = id === 'snowFc' && ref !== c.ref ? { ...c, ref, start: ref + c.step, end: ref + 120 * 3600_000 }
      : id === 'radar' ? { ...c, start: c.start - 3600_000 } : c;
    if (!Number.isFinite(t) || !Number.isFinite(ref) || !isFrame(axis, t) || (id === 'snowFc' && c.ref - ref > 24 * 3600_000) || (id === 'radar' && Math.abs(c.ref - ref) > 3600_000)) {
      res.set('Cache-Control', 'no-store').status(404).json({ error: 'no such frame' });
      return;
    }
    const png = await frame(id, t, id === 'radar' ? c.ref : ref);
    // a model run's frame never changes; radar analyses neither, its nowcast until the next run (5 min)
    const cc = id === 'snowFc' ? 'public, max-age=86400, s-maxage=86400' : t <= c.ref ? 'public, max-age=3600, s-maxage=3600' : 'public, max-age=120, s-maxage=240';
    res.set('Cache-Control', cc).type('png').send(png);
  } catch (e) {
    logger.warn('wx failed', String(e));
    res.set('Cache-Control', 'no-store').status(502).json({ error: 'DWD unavailable' });
  }
});
