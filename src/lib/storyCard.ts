// Share image of a tour ("Story-Bild") for Instagram/WhatsApp stories and posts: route, name, key figures, elevation
// profile and the firno signature, drawn with the 2D canvas API on top of one of several backgrounds:
//   map      – the route area on the light winter map (rendered by src/map/storyMap.ts)
//   aerial   – the same on satellite imagery
//   profile  – an alpenglow sky with the tour's own elevation profile as the mountain ridge
//   photo    – a photo chosen by the user (never uploaded)
//   clear    – transparent PNG as a sticker on top of an own photo in the story editor
// Layout respects the parts of the screen Instagram covers in stories (top bar, reply field).

import { MARK, WORDMARK } from './brand';

export type StoryFormat = 'story' | 'post' | 'square';
export const STORY_SIZES: Record<StoryFormat, [number, number]> = { story: [1080, 1920], post: [1080, 1350], square: [1080, 1080] };
export type StoryBg = 'map' | 'aerial' | 'profile' | 'photo' | 'clear';

export interface StoryStat { label: string; value: string; unit: string }
export interface StoryData {
  name: string;
  /** e.g. "Sa., 6. Dezember 2026 · Skitour" */
  sub: string;
  /** conditions on the tour day, e.g. "Lawinenstufe 2 · −5 °C · 12 cm Neuschnee" */
  conditions: string | null;
  route: [number, number][]; // lon, lat
  /** elevation profile, resampled: distance (m) and elevation (m) */
  profile: { d: number; e: number }[];
  peak: { lon: number; lat: number; ele: number } | null;
  stats: StoryStat[];
}
export interface StoryShow { route: boolean; profile: boolean; stats: boolean; title: boolean; conditions: boolean }
export interface StoryOpts { format: StoryFormat; bg: StoryBg; show: StoryShow; color: string; /** clear background: dark text for light photos */ darkInk: boolean }
/** Background: a rendered image (map, photo) and, for maps, the route already projected into canvas pixels. */
export interface StoryBackground { image?: CanvasImageSource & { width: number; height: number }; projected?: { route: [number, number][]; peak: [number, number] | null } }

export const STORY_COLORS: { id: string; label: string; color: string }[] = [
  { id: 'orange', label: 'Orange', color: '#ff6b1a' },
  { id: 'white', label: 'Weiß', color: '#ffffff' },
  { id: 'green', label: 'Grün', color: '#2fbf8f' },
  { id: 'blue', label: 'Blau', color: '#3b82f6' },
];
/** Route colour that stands out on each background. */
export const defaultColor = (bg: StoryBg) => (bg === 'map' ? '#ff6b1a' : bg === 'profile' ? '#ffd8a8' : '#ffffff');

const FONT = "'Inter Variable', Inter, system-ui, sans-serif";
const font = (size: number, weight = 400) => `${weight} ${Math.round(size)}px ${FONT}`;

export interface StoryLayout { W: number; H: number; pad: number; top: number; bottom: number; brandH: number; titleY: number; profileBox: [number, number, number, number] | null; statsY: number; routeBox: [number, number, number, number] }

/** Positions of the blocks (pixels). The route gets the space between the signature at the top and the text block. */
export function storyLayout(format: StoryFormat, show: StoryShow, hasConditions: boolean): StoryLayout {
  const [W, H] = STORY_SIZES[format];
  const pad = 72;
  // Instagram covers ~14 % at the top (progress bar, profile) and ~16 % at the bottom (reply field) of stories
  const top = format === 'story' ? 250 : 64, bottom = format === 'story' ? 330 : 64;
  const brandH = 64;
  const compact = format === 'square';
  const statsH = show.stats ? (compact ? 128 : 150) : 0;
  const profileH = show.profile ? (compact ? 110 : format === 'post' ? 140 : 190) : 0;
  const titleH = show.title ? (compact ? 118 : 138) + (show.conditions && hasConditions ? 44 : 0) : 0;
  const gap = compact ? 26 : 36;
  let y = H - bottom;
  const statsY = y - statsH; y = statsY - (statsH ? gap : 0);
  const profileBox: StoryLayout['profileBox'] = profileH ? [pad, y - profileH, W - pad, y] : null;
  if (profileH) y -= profileH + gap;
  const titleY = y - titleH; y = titleY - (titleH ? gap : 0);
  const routeTop = top + brandH + gap;
  const routeBox: [number, number, number, number] = [pad, routeTop, W - pad, Math.max(routeTop + 120, y)];
  return { W, H, pad, top, bottom, brandH, titleY, profileBox, statsY, routeBox };
}

/** Web-Mercator fit of lon/lat points into a box (keeps proportions, centred). */
export function fitRoute(route: [number, number][], box: [number, number, number, number]): (p: [number, number]) => [number, number] {
  const mx = (lon: number) => (lon + 180) / 360;
  const my = (lat: number) => { const s = Math.sin((lat * Math.PI) / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [lon, lat] of route) { const x = mx(lon), y = my(lat); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const bw = box[2] - box[0], bh = box[3] - box[1];
  const k = Math.min(bw / Math.max(x1 - x0, 1e-9), bh / Math.max(y1 - y0, 1e-9));
  const ox = box[0] + (bw - (x1 - x0) * k) / 2, oy = box[1] + (bh - (y1 - y0) * k) / 2;
  return ([lon, lat]) => [ox + (mx(lon) - x0) * k, oy + (my(lat) - y0) * k];
}

/** Draws the complete image. `ctx` belongs to a canvas of the format's size. */
export function drawStory(ctx: CanvasRenderingContext2D, data: StoryData, o: StoryOpts, bg: StoryBackground): void {
  const L = storyLayout(o.format, o.show, !!data.conditions);
  const { W, H } = L;
  ctx.clearRect(0, 0, W, H);
  const light = o.bg === 'map' || (o.bg === 'clear' && o.darkInk); // dark text on a light background
  const ink = light ? '#13201c' : '#ffffff', soft = light ? 'rgba(19,32,28,.72)' : 'rgba(255,255,255,.82)';

  // ---------- background ----------
  if (o.bg === 'profile') drawAlpenglow(ctx, L, data);
  else if (bg.image && (o.bg === 'map' || o.bg === 'aerial' || o.bg === 'photo')) {
    const img = bg.image, k = Math.max(W / img.width, H / img.height);
    ctx.drawImage(img, (W - img.width * k) / 2, (H - img.height * k) / 2, img.width * k, img.height * k);
  } else if (o.bg !== 'clear') { ctx.fillStyle = '#17322b'; ctx.fillRect(0, 0, W, H); }
  // legibility: soft veil behind the signature and the text block
  if (o.bg !== 'clear' && o.bg !== 'profile') {
    const c0 = light ? '244,240,230' : '6,14,12';
    const y0 = L.titleY - 150;
    const g = ctx.createLinearGradient(0, y0, 0, H);
    g.addColorStop(0, `rgba(${c0},0)`); g.addColorStop(0.14, `rgba(${c0},${light ? 0.9 : 0.74})`); g.addColorStop(1, `rgba(${c0},${light ? 0.98 : 0.9})`);
    ctx.fillStyle = g; ctx.fillRect(0, y0, W, H - y0);
    const h0 = L.top + L.brandH + 110;
    const t = ctx.createLinearGradient(0, 0, 0, h0);
    t.addColorStop(0, `rgba(${c0},${light ? 0.92 : 0.82})`); t.addColorStop(0.7, `rgba(${c0},${light ? 0.8 : 0.62})`); t.addColorStop(1, `rgba(${c0},0)`);
    ctx.fillStyle = t; ctx.fillRect(0, 0, W, h0);
  }
  const shadow = (on: boolean) => { ctx.shadowColor = on && !light ? 'rgba(0,0,0,.45)' : 'transparent'; ctx.shadowBlur = on ? 14 : 0; ctx.shadowOffsetY = on ? 2 : 0; };

  // ---------- signature ----------
  shadow(o.bg === 'clear' || o.bg === 'photo' || o.bg === 'aerial');
  drawBrand(ctx, L.pad, L.top, L.brandH, ink);
  ctx.font = font(30, 600); ctx.fillStyle = soft; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  ctx.fillText('firno.de', W - L.pad, L.top + L.brandH / 2);
  shadow(false);

  // ---------- route ----------
  if (o.show.route && data.route.length > 1) {
    const proj = bg.projected && (o.bg === 'map' || o.bg === 'aerial') ? null : fitRoute(data.route, L.routeBox);
    const pts = bg.projected && !proj ? bg.projected.route : data.route.map((p) => proj!(p));
    const peak = bg.projected && !proj ? bg.projected.peak : data.peak ? proj!([data.peak.lon, data.peak.lat]) : null;
    drawRoute(ctx, pts, o.color, light, o.bg === 'map' || o.bg === 'aerial' ? 12 : 14);
    if (peak && data.peak) {
      ctx.font = font(30, 700); ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      const label = `▲ ${new Intl.NumberFormat('de-DE').format(Math.round(data.peak.ele))} m`;
      const w = ctx.measureText(label).width + 28, y = Math.max(L.routeBox[1] + 40, peak[1] - 22);
      ctx.fillStyle = light ? 'rgba(255,255,255,.92)' : 'rgba(10,20,18,.62)';
      roundRect(ctx, peak[0] - w / 2, y - 46, w, 46, 23); ctx.fill();
      ctx.fillStyle = ink; ctx.fillText(label, peak[0], y - 7);
    }
  }

  // ---------- title ----------
  if (o.show.title) {
    shadow(o.bg !== 'map');
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = ink;
    let size = o.format === 'square' ? 60 : 70;
    ctx.font = font(size, 800);
    const maxW = W - 2 * L.pad;
    while (ctx.measureText(data.name).width > maxW && size > 40) { size -= 2; ctx.font = font(size, 800); }
    ctx.fillText(ellipsize(ctx, data.name, maxW), L.pad, L.titleY + size);
    ctx.font = font(32, 500); ctx.fillStyle = soft;
    ctx.fillText(ellipsize(ctx, data.sub, maxW), L.pad, L.titleY + size + 52);
    if (o.show.conditions && data.conditions) {
      ctx.font = font(30, 600);
      ctx.fillText(ellipsize(ctx, data.conditions, maxW), L.pad, L.titleY + size + 98);
    }
    shadow(false);
  }

  // ---------- elevation profile ----------
  if (L.profileBox && data.profile.length > 1) drawProfile(ctx, L.profileBox, data.profile, o.color, ink, soft, light);

  // ---------- figures ----------
  if (o.show.stats && data.stats.length) {
    shadow(o.bg !== 'map');
    const n = data.stats.length, colW = (W - 2 * L.pad) / n;
    data.stats.forEach((s, k) => {
      const x = L.pad + k * colW;
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = font(26, 600); ctx.fillStyle = soft;
      ctx.fillText(s.label.toUpperCase(), x, L.statsY + 30);
      let vs = n > 3 ? 62 : 72;
      ctx.font = font(vs, 800);
      const fit = () => ctx.measureText(s.value).width + (s.unit ? 10 + (ctx.font = font(vs * 0.5, 700), ctx.measureText(s.unit).width) : 0);
      while ((ctx.font = font(vs, 800), fit()) > colW - 16 && vs > 36) vs -= 2;
      ctx.font = font(vs, 800); ctx.fillStyle = ink;
      ctx.fillText(s.value, x, L.statsY + 30 + vs + 10);
      if (s.unit) {
        const w = ctx.measureText(s.value).width;
        ctx.font = font(vs * 0.5, 700); ctx.fillStyle = soft;
        ctx.fillText(s.unit, x + w + 8, L.statsY + 30 + vs + 10);
      }
    });
    shadow(false);
  }
}

function drawBrand(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, color: string) {
  // mark: two ridge lines (64-unit grid), then the wordmark
  ctx.save();
  ctx.translate(x - h * 0.12, y);
  const k = h / 64;
  ctx.scale(k, k);
  ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.lineWidth = MARK.backWidth; ctx.stroke(new Path2D(MARK.back));
  ctx.lineWidth = MARK.frontWidth; ctx.stroke(new Path2D(MARK.front));
  ctx.restore();
  // wordmark: its outline has the baseline at y = 1000; x-height centred on the ridges of the mark
  const vx = Number(WORDMARK.viewBox.split(' ')[0]);
  const xh = h * 0.42, kw = xh / WORDMARK.xHeight;
  ctx.save();
  ctx.translate(x + h * 0.92, y + h * 0.56 + xh / 2);
  ctx.scale(kw, kw);
  ctx.translate(-vx, -1000);
  ctx.fillStyle = color; ctx.fill(new Path2D(WORDMARK.path));
  ctx.restore();
}

function drawRoute(ctx: CanvasRenderingContext2D, pts: [number, number][], color: string, light: boolean, width: number) {
  const path = new Path2D();
  pts.forEach(([x, y], k) => (k ? path.lineTo(x, y) : path.moveTo(x, y)));
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  // casing: dark halo on light routes and backgrounds, white halo on the light map
  ctx.strokeStyle = light ? 'rgba(255,255,255,.95)' : 'rgba(0,0,0,.35)';
  ctx.lineWidth = width + 10; ctx.stroke(path);
  ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = light ? 0 : 18;
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(path);
  ctx.shadowBlur = 0;
  const dot = ([x, y]: [number, number], fill: string) => { ctx.beginPath(); ctx.arc(x, y, width * 1.15, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = light ? '#13201c' : '#ffffff'; ctx.stroke(); };
  const a = pts[0], z = pts[pts.length - 1];
  if (Math.hypot(a[0] - z[0], a[1] - z[1]) > width * 3) dot(z, '#13201c');
  dot(a, color);
  ctx.restore();
}

function drawProfile(ctx: CanvasRenderingContext2D, box: [number, number, number, number], prof: { d: number; e: number }[], color: string, ink: string, soft: string, light: boolean) {
  const [x0, y0, x1, y1] = box;
  const dMax = prof[prof.length - 1].d || 1;
  let lo = Infinity, hi = -Infinity;
  for (const p of prof) { lo = Math.min(lo, p.e); hi = Math.max(hi, p.e); }
  const span = Math.max(hi - lo, 150); // flat tours don't become jagged
  const top = y0 + 40, X = (d: number) => x0 + (d / dMax) * (x1 - x0), Y = (e: number) => y1 - ((e - lo) / span) * (y1 - top);
  const line = new Path2D();
  prof.forEach((p, k) => (k ? line.lineTo(X(p.d), Y(p.e)) : line.moveTo(X(p.d), Y(p.e))));
  const area = new Path2D(line); area.lineTo(x1, y1); area.lineTo(x0, y1); area.closePath();
  const g = ctx.createLinearGradient(0, top, 0, y1);
  g.addColorStop(0, hexA(color, light ? 0.45 : 0.5)); g.addColorStop(1, hexA(color, 0.04));
  ctx.fillStyle = g; ctx.fill(area);
  ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.lineJoin = 'round'; ctx.stroke(line);
  ctx.strokeStyle = light ? 'rgba(19,32,28,.25)' : 'rgba(255,255,255,.3)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x0, y1 + 1); ctx.lineTo(x1, y1 + 1); ctx.stroke();
  const nf = new Intl.NumberFormat('de-DE');
  ctx.font = font(24, 600); ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = soft; ctx.textAlign = 'left'; ctx.fillText(`${nf.format(Math.round(lo))} m`, x0, y0 + 24);
  ctx.fillStyle = ink; ctx.textAlign = 'right'; ctx.fillText(`max. ${nf.format(Math.round(hi))} m`, x1, y0 + 24);
}

/** Alpenglow sky with two ridges made from the tour's own elevation profile. */
function drawAlpenglow(ctx: CanvasRenderingContext2D, L: StoryLayout, data: StoryData) {
  const { W, H } = L;
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#0d1b2e'); sky.addColorStop(0.42, '#2c4a6e'); sky.addColorStop(0.62, '#c9826b'); sky.addColorStop(0.72, '#f2b38a'); sky.addColorStop(1, '#f2b38a');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  // stars
  let seed = data.name.length * 9301 + 49297;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  ctx.fillStyle = 'rgba(255,255,255,.7)';
  for (let k = 0; k < 70; k++) { const x = rnd() * W, y = rnd() * H * 0.35, r = rnd() * 2 + 0.6; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  const prof = data.profile;
  if (prof.length < 2) return;
  let lo = Infinity, hi = -Infinity;
  for (const p of prof) { lo = Math.min(lo, p.e); hi = Math.max(hi, p.e); }
  const dMax = prof[prof.length - 1].d || 1, span = Math.max(hi - lo, 200);
  const ridge = (baseY: number, amp: number, shift: number, fill: string) => {
    ctx.beginPath(); ctx.moveTo(0, H);
    for (let k = 0; k <= 120; k++) {
      const t = k / 120, d = ((t + shift) % 1) * dMax;
      let j = prof.findIndex((p) => p.d >= d); if (j < 0) j = prof.length - 1;
      ctx.lineTo(t * W, baseY - ((prof[j].e - lo) / span) * amp);
    }
    ctx.lineTo(W, H); ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  };
  const base = L.titleY + 40;
  ridge(base - 60, H * 0.16, 0.37, 'rgba(58,74,104,.85)');
  ridge(base + 40, H * 0.2, 0, '#14222e');
  ctx.fillStyle = '#14222e'; ctx.fillRect(0, base + 40, W, H - base - 40);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function ellipsize(ctx: CanvasRenderingContext2D, s: string, max: number): string {
  if (ctx.measureText(s).width <= max) return s;
  let t = s;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}
function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
