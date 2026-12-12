// Popup contents for observations (avalanche events, snow profiles) – plain DOM, no React.

import { PROBLEMS } from '../services/avalanche';
import { ASPECT_DE } from '../lib/risk';
import { avText, avTitle, AV_LABEL, type AvKind } from '../lib/avalancheData';
import { avSourceInfo } from '../services/avalancheData';
import { SIZE_DE, TYPE_DE, TRIGGER_DE, ACTIVITY_DE, GRAIN_DE, hardnessIndex, isWeak, type Incident, type SnowProfile } from '../services/observations';

function el(tag: string, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const nf = new Intl.NumberFormat('de-DE');
const day = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
export function ageText(iso: string): string {
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86400_000);
  return d <= 0 ? 'heute' : d === 1 ? 'gestern' : `vor ${d} Tagen`;
}
const asp = (a?: string) => (a ? ASPECT_DE[a] ?? a : null);

function dl(rows: [string, string | null | undefined][]) {
  const d = el('dl', 'pop-dl');
  for (const [k, v] of rows) if (v) d.append(el('dt', '', k), el('dd', '', v));
  return d;
}

/** Show longer text truncated, with "mehr". */
function longText(text: string, max = 220) {
  const p = el('div', 'pop-text');
  if (text.length <= max) { p.textContent = text; return p; }
  p.textContent = text.slice(0, max).replace(/\s+\S*$/, '') + ' … ';
  const more = el('button', 'pop-more', 'mehr') as HTMLButtonElement;
  more.type = 'button';
  more.onclick = () => { p.textContent = text; };
  p.append(more);
  return p;
}

export function incidentPopup(i: Incident): HTMLElement {
  const box = el('div', 'pop');
  box.append(el('div', 'pop-kicker', `Lawinenabgang · ${day(i.time)} · ${ageText(i.time)}`), el('div', 'pop-title', i.location));
  const kind = [i.type ? TYPE_DE[i.type] ?? i.type : null, i.size ? SIZE_DE[i.size] ?? i.size : null].filter(Boolean).join(', ');
  const start = [asp(i.aspect), i.elevation != null ? `${nf.format(i.elevation)} m` : null, i.incline != null ? `${i.incline}°` : null].filter(Boolean).join(' · ');
  const dims = [i.length != null ? `${nf.format(i.length)} m lang` : null, i.width != null ? `${nf.format(i.width)} m breit` : null, i.depth != null ? `Anriss ${i.depth} cm` : null].filter(Boolean).join(', ');
  const people = i.involved ? [`${i.involved} ${i.involved === 1 ? 'Person' : 'Personen'}`, i.injured ? `${i.injured} verletzt` : null, i.fatalities ? `${i.fatalities} tot` : null].filter(Boolean).join(' · ') : null;
  box.append(dl([
    ['Art', kind || null],
    ['Auslösung', i.trigger ? TRIGGER_DE[i.trigger] ?? i.trigger : null],
    ['Anriss', start || null],
    ['Problem', i.problem ? PROBLEMS[i.problem]?.label ?? i.problem : null],
    ['Ausmaß', dims || null],
    ['Beteiligt', people],
    ['Aktivität', i.activity?.map((a) => ACTIVITY_DE[a] ?? a).join(', ')],
  ]));
  if (i.text) box.append(longText(i.text));
  box.append(el('div', 'pop-note', `Quelle: ${i.service === 'AT-02' ? 'Lawinenwarndienst Kärnten, Amt der Kärntner Landesregierung' : 'Lawinenwarndienst des Landes Tirol'} · lawinen.report (CC BY 4.0)`));
  return box;
}

const SVG = 'http://www.w3.org/2000/svg';
function svg(tag: string, attrs: Record<string, string | number>) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function grainColor(g?: string) {
  if (isWeak(g)) return '#e8590c';
  if (!g) return '#ced4da';
  if (g.startsWith('PP') || g.startsWith('DF')) return '#a5d8ff';
  if (g.startsWith('MF') || g.startsWith('IF')) return '#4c6ef5';
  return '#adb5bd'; // rounded grains etc.
}

/** Hand hardness profile: bars from the right, length = hardness, color = grain form; test fractures dashed. */
function profileChart(p: SnowProfile): SVGElement | null {
  if (!p.layers.length) return null;
  const W = 264, H = 150, L = 34, R = 6, T = 6, B = 16;
  const hs = Math.max(p.hs ?? 0, ...p.layers.map((l) => l.top + l.thick)) || 1;
  const y = (cm: number) => T + (cm / hs) * (H - T - B);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', class: 'prof-svg', role: 'img', 'aria-label': `Schichtprofil, ${hs} cm Schneehöhe` });
  // Left axis: depth
  for (let cm = 0; cm <= hs; cm += hs > 150 ? 50 : 25) {
    s.append(svg('line', { x1: L, x2: W - R, y1: y(cm), y2: y(cm), class: 'prof-grid' }));
    const t = svg('text', { x: L - 4, y: y(cm) + 3.5, 'text-anchor': 'end', class: 'prof-ax' }); t.textContent = `${cm}`; s.append(t);
  }
  const unit = svg('text', { x: L - 4, y: H - 3, 'text-anchor': 'end', class: 'prof-ax' }); unit.textContent = 'cm'; s.append(unit);
  const span = W - R - L;
  for (const l of p.layers) {
    const w = (hardnessIndex(l.hardness) / 6) * span;
    const r = svg('rect', { x: W - R - w, y: y(l.top), width: w, height: Math.max(1, y(l.top + l.thick) - y(l.top)), fill: grainColor(l.grain), class: 'prof-layer' });
    const tt = svg('title', {}); tt.textContent = `${l.top}–${l.top + l.thick} cm · ${GRAIN_DE[l.grain ?? ''] ?? l.grain ?? '?'} · Härte ${l.hardness ?? '?'}`; r.append(tt);
    s.append(r);
  }
  // Hardness scale at the bottom
  ['F', '4F', '1F', 'P', 'K', 'I'].forEach((h, i) => { const t = svg('text', { x: W - R - ((i + 1) / 6) * span + 3, y: H - 3, class: 'prof-ax' }); t.textContent = h; s.append(t); });
  for (const t of [...new Map(p.tests.map((x) => [`${x.score}|${x.depth ?? ''}`, x])).values()]) if (t.depth != null) {
    s.append(svg('line', { x1: L, x2: W - R, y1: y(t.depth), y2: y(t.depth), class: t.propagates ? 'prof-fail crit' : 'prof-fail' }));
    const tx = svg('text', { x: L + 3, y: y(t.depth) - 2.5, class: t.propagates ? 'prof-tl crit' : 'prof-tl' }); tx.textContent = t.score; s.append(tx);
  }
  return s;
}

export function profilePopup(p: SnowProfile): HTMLElement {
  const box = el('div', 'pop pop-wide');
  box.append(el('div', 'pop-kicker', `Schneeprofil · ${day(p.time)} · ${ageText(p.time)}`), el('div', 'pop-title', p.name));
  const meta = [p.elevation != null ? `${nf.format(p.elevation)} m` : null, asp(p.aspect), p.slope != null ? `${p.slope}°` : null, p.hs != null ? `Schneehöhe ${p.hs} cm` : null].filter(Boolean).join(' · ');
  if (meta) box.append(el('div', 'pop-text', meta));
  const uniq = (list: SnowProfile['tests']) => [...new Map(list.map((t) => [`${t.score}|${t.depth ?? ''}`, t])).values()];
  const crit = uniq(p.tests.filter((t) => t.propagates));
  if (crit.length) box.append(el('div', 'pop-flag crit', `Bruchausbreitung im Test: ${crit.map((t) => `${t.score}${t.depth != null ? ` in ${t.depth} cm` : ''}`).join(', ')}. Hinweis auf eine störanfällige Schneedecke.`));
  else if (p.tests.length) box.append(el('div', 'pop-flag', `Tests ohne Bruchausbreitung: ${uniq(p.tests).map((t) => t.score).join(', ')}`));
  const ch = profileChart(p);
  if (ch) {
    box.append(ch);
    const lg = el('div', 'prof-legend');
    for (const [c, l] of [['#a5d8ff', 'Neuschnee/filzig'], ['#adb5bd', 'rundkörnig'], ['#e8590c', 'kantig/Reif (schwach)'], ['#4c6ef5', 'Schmelzform']]) {
      const i = el('span'); const sw = el('i'); sw.style.background = c; i.append(sw, document.createTextNode(l)); lg.append(i);
    }
    box.append(lg);
  }
  if (p.comment) box.append(longText(p.comment, 180));
  box.append(el('div', 'pop-note', `Profil${p.observer ? ` von ${p.observer}` : ''}, über avalanche.report. Rechte bei den Urhebern bzw. dem Lawinenwarndienst.`));
  return box;
}

const DIRS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];

/** Webcam: current image (only loaded on tap), viewing direction, link to the source.
 *  Panomax cameras deliver wide panoramas (often 360°) → horizontally scrollable image strip. */
export function webcamPopup(pr: Record<string, unknown>): HTMLElement {
  const box = el('div', 'pop pop-wide');
  const pmx = pr.src === 'pmx';
  const fov = Number(pr.fov) || 0;
  const dir = !pmx && pr.dir != null && pr.dir !== '' ? DIRS[Math.round(Number(pr.dir) / 45) % 8] : null;
  const kind = pmx ? (fov >= 360 ? '360°-Panorama' : fov ? `Panorama ${fov}°` : 'Panorama') : 'Webcam';
  box.append(el('div', 'pop-kicker', [kind, pr.ele ? `${nf.format(Number(pr.ele))} m` : null, dir ? `Blick nach ${dir}` : null].filter(Boolean).join(' · ')), el('div', 'pop-title', String(pr.n ?? 'Webcam')));
  const link = String(pr.link ?? '');
  if (Number(pr.off) === 1) box.append(el('div', 'pop-flag', 'Diese Kamera ist derzeit offline.'));
  else if (pr.img) {
    const frame = el(pmx ? 'div' : 'a', pmx ? 'cam-img cam-pano' : 'cam-img');
    if (!pmx) { const a = frame as HTMLAnchorElement; a.href = link; a.target = '_blank'; a.rel = 'noopener'; }
    const img = document.createElement('img');
    img.alt = `Aktuelles Bild der Webcam ${String(pr.n ?? '')}`;
    img.decoding = 'async';
    img.draggable = false;
    img.onload = () => {
      frame.classList.add('loaded');
      if (pmx) frame.scrollLeft = (frame.scrollWidth - frame.clientWidth) / 2; // show the middle of the panorama
    };
    img.onerror = () => { frame.classList.add('loaded'); frame.replaceChildren(el('span', 'muted small', 'Bild gerade nicht verfügbar')); };
    img.src = `${String(pr.img)}?t=${Math.floor(Date.now() / 600_000)}`; // refresh every 10 min
    frame.append(img);
    if (pmx) dragScroll(frame);
    box.append(frame);
    if (pmx) box.append(el('div', 'pop-note', 'Zum Umschauen waagerecht ziehen'));
  }
  if (link) {
    const l = el('a', 'pop-link-sm', pmx ? 'Panorama mit Zeitraffer auf panomax.com ↗' : 'Bilderverlauf auf foto-webcam.eu ↗') as HTMLAnchorElement;
    l.href = link; l.target = '_blank'; l.rel = 'noopener';
    box.append(l);
  }
  box.append(el('div', 'pop-note', `Bild: ${pmx ? 'Panomax' : 'foto-webcam.eu'}, Rechte bei den Kamerabetreibern`));
  return box;
}

/** Dragging with the mouse = horizontal scrolling (touch scrolls natively anyway). */
function dragScroll(node: HTMLElement) {
  let x0 = 0, s0 = 0, on = false;
  node.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') return; on = true; x0 = e.clientX; s0 = node.scrollLeft; node.setPointerCapture(e.pointerId); node.classList.add('dragging'); });
  node.addEventListener('pointermove', (e) => { if (on) node.scrollLeft = s0 - (e.clientX - x0); });
  const end = () => { on = false; node.classList.remove('dragging'); };
  node.addEventListener('pointerup', end);
  node.addEventListener('pointercancel', end);
}

/** Avalanche structure / known avalanche path (src/lib/avalancheData.ts). */
export function avalanchePopup(pr: Record<string, string | number>, _at: { lat: number; lon: number }): HTMLElement {
  const k = (String(pr.k) in AV_LABEL ? String(pr.k) : 'support') as AvKind;
  const v = pr.v != null ? String(pr.v) : '';
  const box = el('div', 'pop');
  const src = avSourceInfo(String(pr.s ?? ''));
  box.append(el('div', 'pop-kicker', k === 'path' || k === 'zone' || k === 'event' ? 'Bekanntes Lawinengelände' : 'Lawinenschutz'));
  box.append(el('div', 'pop-title', pr.n ? `${pr.n}` : avTitle({ k, v })));
  if (pr.n) box.append(el('div', 'pop-text', avTitle({ k, v })));
  if (pr.x) box.append(el('div', 'pop-text', String(pr.x)));
  box.append(el('div', 'pop-text', avText({ k, v })));
  const note = el('div', 'pop-note', `Datenquelle: ${src?.attribution.replace(/^[^:]*:\s*/, '') ?? 'unbekannt'}. Nicht vollständig: ${k === 'path' || k === 'zone' || k === 'event' ? 'auch außerhalb erfasster Lawinenstriche gehen Lawinen ab' : 'fehlt eine Verbauung auf der Karte, heißt das nicht, dass dort keine steht'}.`);
  box.append(note);
  return box;
}
