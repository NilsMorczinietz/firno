// Shared routes (/s/{id}): messengers and social networks only read the HTML without running JavaScript.
// So this function serves the app page with matching preview metadata (title, description, image) and
// renders a preview image at /s/{id}/vorschau.png with the route line, name, key stats and elevation profile.
// The app itself runs unchanged (same index.html, same files).
import { onRequest } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { getFirestore } from 'firebase-admin/firestore';
import { Resvg } from '@resvg/resvg-js';
import { decodeTrack, type TrackPoint } from './codec.gen.js';
import { WORDMARK, MARK, BRAND } from './brand.gen.js';

const SITE = 'https://firno-de.web.app'; // template: the app's current index.html
const W = 1200, H = 630, L = 88;
const INK = '#14201c', MUTED = '#5b6661', TEAL = '#1f6f5c';

interface Share {
  name: string; date: string; kind: 'track' | 'plan'; activity?: string; condition?: string; points?: string; updatedAt?: number; createdAt?: number;
  stats?: { distance?: number; ascent?: number; descent?: number; totalTime?: number | null; dinTime?: number };
  plan?: { startTime?: string; predicted?: { total?: number } | null };
}

// ---------- Helpers ----------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const nf = (v: number, d = 0) => new Intl.NumberFormat('de-DE', { maximumFractionDigits: d, minimumFractionDigits: d }).format(v);
const km = (m: number) => (m < 1000 ? `${nf(m)} m` : `${nf(m / 1000, m < 100_000 ? 1 : 0)} km`);
const dur = (s: number) => { const m = Math.round(s / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} h`; };
const dateDE = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Berlin' });
const ACT: Record<string, string> = { wandern: 'Winterwanderung', schneeschuh: 'Schneeschuhtour', skitour: 'Skitour' };

function facts(s: Share) {
  const st = s.stats ?? {};
  const time = s.kind === 'plan' ? s.plan?.predicted?.total : st.totalTime ?? st.dinTime;
  const parts = [st.distance ? km(st.distance) : null, st.ascent ? `${nf(Math.round(st.ascent))} Hm` : null, time ? `${s.kind === 'plan' ? 'ca. ' : ''}${dur(time)}` : null].filter(Boolean) as string[];
  const act = s.activity === 'wandern' && s.condition === 'schneefrei' ? 'Wanderung' : ACT[s.activity ?? ''] ?? 'Tour';
  const kind = s.kind === 'plan' ? `Geplante ${act}` : act;
  const when = s.date ? `${dateDE(s.date)}${s.kind === 'plan' && s.plan?.startTime ? ` · Start ${s.plan.startTime} Uhr` : ''}` : '';
  return { parts, kind, when };
}

let tpl: { html: string; t: number } | null = null;
async function template(): Promise<string> {
  if (!tpl || Date.now() - tpl.t > 5 * 60_000) {
    try {
      const r = await fetch(`${SITE}/`);
      if (r.ok) tpl = { html: await r.text(), t: Date.now() };
    } catch (e) { logger.warn('Template not loaded', e); }
  }
  return tpl?.html ?? '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>firno</title></head><body><div id="root"></div></body></html>';
}

/** Replace the content of a <meta> tag (property= or name=). */
function setMeta(html: string, key: string, value: string) {
  const re = new RegExp(`(<meta\\s+(?:property|name)="${key.replace(/[:.]/g, '\\$&')}"\\s+content=")[^"]*(")`);
  // Replacer functions, never replacement strings: "$'", "$1" … in user text would otherwise be expanded (HTML injection)
  return re.test(html) ? html.replace(re, (_, a: string, b: string) => a + esc(value) + b) : html.replace('</head>', () => `<meta property="${key}" content="${esc(value)}" />\n</head>`);
}

// ---------- Preview image ----------
let fonts: string[] | null = null;
const fontFiles = () => (fonts ??= ['Gabarito-ExtraBold.ttf', 'InterLatin-SemiBold.ttf', 'InterLatin-Medium.ttf', 'InterLatinExt-SemiBold.ttf', 'InterLatinExt-Medium.ttf']
  .map((f) => new URL(`./fonts/${f}`, import.meta.url).pathname));

/** Line wrapping by estimated character width (Gabarito ExtraBold ≈ 0.56 em). */
function wrap(text: string, size: number, width: number, maxLines: number): string[] {
  const per = Math.max(6, Math.floor(width / (size * 0.56)));
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= per) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const keep = lines.slice(0, maxLines);
    keep[maxLines - 1] = keep[maxLines - 1].slice(0, per - 1).replace(/\s+\S*$/, '') + ' …';
    return keep;
  }
  return lines.map((l) => (l.length > per ? l.slice(0, per - 1) + '…' : l));
}

function routeSvg(pts: TrackPoint[], box: { x: number; y: number; w: number; h: number }) {
  if (pts.length < 2) return '';
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111_320, ky = 110_540; // meters per degree
  const xs = pts.map((p) => p.lon * kx), ys = pts.map((p) => -p.lat * ky);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < xs.length; i++) { minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i]); minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i]); }
  const span = Math.max(maxX - minX, maxY - minY, 300);
  const sc = Math.min(box.w / Math.max(maxX - minX, 1), box.h / Math.max(maxY - minY, 1), box.w / 300);
  const ox = box.x + (box.w - (maxX - minX) * sc) / 2, oy = box.y + (box.h - (maxY - minY) * sc) / 2;
  const P = (i: number) => [ox + (xs[i] - minX) * sc, oy + (ys[i] - minY) * sc];
  // draw at most ~800 points
  const step = Math.max(1, Math.floor(pts.length / 800));
  const d: string[] = [];
  for (let i = 0; i < pts.length; i += step) { const [x, y] = P(i); d.push(`${d.length ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`); }
  const [ex, ey] = P(pts.length - 1); d.push(`L${ex.toFixed(1)} ${ey.toFixed(1)}`);
  // kilometer grid at true scale (1, 2, 5, 10 km …), subtle
  const stepM = [500, 1000, 2000, 5000, 10_000, 20_000, 50_000].find((s) => span / s <= 7) ?? Math.ceil(span / 7 / 100_000) * 100_000; // ≤ ~8 lines per axis
  const grid: string[] = [];
  const gx0 = Math.ceil(minX / stepM) * stepM, gy0 = Math.ceil(minY / stepM) * stepM;
  const gxStart = gx0 - Math.ceil((ox - box.x + 40) / (stepM * sc)) * stepM, gyStart = gy0 - Math.ceil((oy - box.y + 40) / (stepM * sc)) * stepM;
  for (let gx = gxStart; ox + (gx - minX) * sc <= box.x + box.w + 40; gx += stepM) { const x = ox + (gx - minX) * sc; if (x >= box.x - 40) grid.push(`M${x.toFixed(1)} ${box.y - 40}V${box.y + box.h + 40}`); }
  for (let gy = gyStart; oy + (gy - minY) * sc <= box.y + box.h + 40; gy += stepM) { const y = oy + (gy - minY) * sc; if (y >= box.y - 40) grid.push(`M${box.x - 40} ${y.toFixed(1)}H${box.x + box.w + 40}`); }
  const [sx, sy] = P(0);
  const loop = Math.hypot(ex - sx, ey - sy) < 12;
  const scaleLabel = stepM >= 1000 ? `${stepM / 1000} km` : `${stepM} m`;
  return `<path d="${grid.join('')}" stroke="${BRAND.green}" stroke-opacity=".09" stroke-width="1.5" fill="none"/>`
    + `<text x="${box.x + box.w + 40}" y="${box.y + box.h + 62}" text-anchor="end" font-family="Inter" font-weight="500" font-size="18" fill="${MUTED}">Gitter ${scaleLabel}</text>`
    + `<path d="${d.join('')}" fill="none" stroke="${BRAND.paper}" stroke-width="16" stroke-linejoin="round" stroke-linecap="round"/>`
    + `<path d="${d.join('')}" fill="none" stroke="${TEAL}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>`
    + (loop ? '' : `<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="11" fill="${BRAND.paper}" stroke="${INK}" stroke-width="5"/>`)
    + `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="11" fill="${TEAL}" stroke="${BRAND.paper}" stroke-width="4"/>`;
}

function profileSvg(pts: TrackPoint[]) {
  const e = pts.filter((p) => p.ele != null);
  if (e.length < 2) return '';
  // distance along the route
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180) * 111_320, dy = (b.lat - a.lat) * 110_540;
    cum.push(cum[i - 1] + Math.hypot(dx, dy));
  }
  const tot = cum[cum.length - 1] || 1;
  const eles = pts.map((p) => p.ele ?? NaN);
  const lo = Math.min(...e.map((p) => p.ele!)), hi = Math.max(...e.map((p) => p.ele!));
  const top = H - 150, bot = H;
  const y = (v: number) => bot - 18 - ((v - lo) / Math.max(hi - lo, 150)) * (bot - top - 30);
  const step = Math.max(1, Math.floor(pts.length / 600));
  let d = `M0 ${H}`;
  let last = eles.find((v) => !Number.isNaN(v))!;
  for (let i = 0; i < pts.length; i += step) { if (!Number.isNaN(eles[i])) last = eles[i]; d += `L${((cum[i] / tot) * W).toFixed(1)} ${y(last).toFixed(1)}`; }
  d += `L${W} ${y(last).toFixed(1)}L${W} ${H}Z`;
  return `<path d="${d}" fill="${BRAND.green}" fill-opacity=".07"/>`;
}

export function previewPng(s: Share): Buffer {
  // Only plausible points, at most 50 000 (crafted coordinates would otherwise make the grid loop explode)
  const pts = (s.points && s.points.length < 4_000_000 ? decodeTrack(s.points) : [])
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 85 && Math.abs(p.lon) <= 180).slice(0, 50_000);
  const f = facts(s);
  const [vx, vy, , vh] = WORDMARK.viewBox.split(' ').map(Number);
  const k = 22 / WORDMARK.xHeight; // x-height 22 px
  // Logo: mark (front ridge as thick as the wordmark's stems; content box 6.5 18 50 34.5 of its 64 grid) + wordmark
  const unit = (182 * k) / MARK.frontWidth;
  const base = 76 - vy * k + 1000 * k; // wordmark baseline
  const markSvg = `<g transform="translate(${(L - 6.5 * unit).toFixed(1)} ${(base + 0.02 * vh * k - 52.5 * unit).toFixed(1)}) scale(${unit.toFixed(4)})" fill="none" stroke="${INK}" stroke-linecap="round" stroke-linejoin="round">`
    + `<path d="${MARK.back}" stroke-width="${MARK.backWidth}"/><path d="${MARK.front}" stroke-width="${MARK.frontWidth}"/></g>`;
  const wmLeft = L + 50 * unit + 0.16 * vh * k;
  const titleSize = s.name.length > 34 ? 46 : s.name.length > 20 ? 54 : 62;
  const lines = wrap(s.name || 'Tour', titleSize, 540, 3);
  const titleTop = 214;
  const lh = titleSize * 1.08;
  const title = lines.map((l, i) => `<text x="${L}" y="${(titleTop + titleSize + i * lh).toFixed(0)}" font-family="Gabarito ExtraBold, Gabarito" font-weight="800" font-size="${titleSize}" letter-spacing="-0.5" fill="${INK}">${esc(l)}</text>`).join('');
  const after = titleTop + titleSize + (lines.length - 1) * lh;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
    + `<rect width="${W}" height="${H}" fill="${BRAND.paper}"/>`
    + profileSvg(pts)
    + routeSvg(pts, { x: 700, y: 70, w: 420, h: 380 })
    + markSvg
    + `<path transform="translate(${wmLeft - vx * k} ${76 - vy * k}) scale(${k.toFixed(5)})" d="${WORDMARK.path}" fill="${INK}"/>`
    + `<text x="${L}" y="${titleTop - 18}" font-family="Inter" font-weight="600" font-size="21" letter-spacing="2.4" fill="${TEAL}">${esc(f.kind.toUpperCase())}</text>`
    + title
    + (f.parts.length ? `<text x="${L}" y="${(after + 62).toFixed(0)}" font-family="Inter" font-weight="600" font-size="31" fill="${INK}">${esc(f.parts.join('  ·  '))}</text>` : '')
    + (f.when ? `<text x="${L}" y="${(after + 104).toFixed(0)}" font-family="Inter" font-weight="500" font-size="24" fill="${MUTED}">${esc(f.when)}</text>` : '')
    + `</svg>`;
  const r = new Resvg(svg, { fitTo: { mode: 'width', value: W }, font: { fontFiles: fontFiles(), loadSystemFonts: false, defaultFontFamily: 'Inter' } });
  return r.render().asPng();
}

// ---------- Request ----------
export const sharePage = onRequest({ region: 'europe-west1', memory: '512MiB', maxInstances: 5 }, async (req, res) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': "frame-ancestors 'self'; object-src 'none'; base-uri 'self'" });
  const m = /^\/s\/([A-Za-z0-9_-]{4,64})(\/vorschau\.png)?\/?$/.exec(req.path);
  const id = m?.[1];
  const snap = id ? await getFirestore().doc(`shares/${id}`).get().catch(() => null) : null;
  const share = snap?.exists ? (snap.data() as Share) : null;

  if (m?.[2]) {
    if (!share) { res.status(404).send('Nicht gefunden'); return; }
    try {
      const png = previewPng(share);
      res.set('Cache-Control', 'public, max-age=600, s-maxage=3600').type('png').send(png);
    } catch (e) {
      logger.error('Preview image', id, e);
      res.redirect(302, '/og-image.jpg');
    }
    return;
  }

  let html = await template();
  if (share) {
    const host = String(req.get('x-forwarded-host') ?? 'firno.de').split(',')[0].trim();
    const origin = /^(firno\.de|www\.firno\.de|firno-de\.web\.app|firno-de\.firebaseapp\.com)$/.test(host) ? `https://${host}` : 'https://firno.de';
    const f = facts(share);
    const title = `${share.name || 'Tour'} | firno`;
    const desc = [f.kind, ...f.parts, f.when].filter(Boolean).join(' · ');
    const v = share.updatedAt ?? share.createdAt ?? 0;
    const img = `${origin}/s/${id}/vorschau.png?v=${v}`;
    html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`);
    // keep shared tours out of search engines
    html = html.replace('</head>', '<meta name="robots" content="noindex" />\n</head>');
    html = html.replace(/(<link rel="canonical" href=")[^"]*(")/, (_, a: string, b: string) => `${a}${origin}/s/${id}${b}`);
    for (const [k, val] of [
      ['description', desc], ['og:title', title], ['og:description', desc], ['og:url', `${origin}/s/${id}`],
      ['og:image', img], ['og:image:type', 'image/png'], ['og:image:alt', `Route „${share.name}“: Verlauf, Eckdaten und Höhenprofil`],
      ['twitter:title', title], ['twitter:description', desc], ['twitter:image', img],
    ] as const) html = setMeta(html, k, val);
  }
  res.status(share || !id ? 200 : 404).set('Cache-Control', 'public, max-age=60, s-maxage=300').type('html').send(html);
});
