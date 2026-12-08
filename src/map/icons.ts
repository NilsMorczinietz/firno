// Map icons, drawn at runtime (sharp on all displays, no image files).
import type { Map as MLMap } from 'maplibre-gl';

const PR = 2;

// One shared CPU-backed canvas: a GPU canvas per icon would force a GPU readback (getImageData) for every icon,
// which measured ~1.5 s of main-thread time at startup on weak devices.
let cv: HTMLCanvasElement | null = null;
function make(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  cv ??= document.createElement('canvas');
  cv.width = w * PR; cv.height = h * PR; // also resets the context state
  const c = cv.getContext('2d', { willReadFrequently: true })!;
  c.setTransform(PR, 0, 0, PR, 0, 0);
  draw(c);
  return c.getImageData(0, 0, w * PR, h * PR);
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath(); c.roundRect(x, y, w, h, r);
}

function badge(bg: string, glyph: (c: CanvasRenderingContext2D) => void, shape: 'circle' | 'square' = 'circle') {
  return make(26, 26, (c) => {
    c.fillStyle = '#ffffff';
    if (shape === 'circle') { c.beginPath(); c.arc(13, 13, 12.5, 0, Math.PI * 2); c.fill(); c.fillStyle = bg; c.beginPath(); c.arc(13, 13, 10.5, 0, Math.PI * 2); c.fill(); }
    else { roundRect(c, 0.5, 0.5, 25, 25, 6); c.fill(); c.fillStyle = bg; roundRect(c, 2.5, 2.5, 21, 21, 4.5); c.fill(); }
    c.fillStyle = '#ffffff'; c.strokeStyle = '#ffffff';
    glyph(c);
  });
}

function letter(t: string, size = 13) {
  return (c: CanvasRenderingContext2D) => { c.font = `700 ${size}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, 13, 13.8); };
}

/** All icons: drawn only when first needed and then reused (also after style changes). */
const ICONS: Record<string, { draw: () => ImageData; sdf?: boolean }> = {};
const add = (name: string, draw: () => ImageData, sdf = false) => { ICONS[name] = { draw, sdf }; };
{

  // SDF icons (color set by the style)
  add('tri', () => make(20, 18, (c) => { c.fillStyle = '#000'; c.beginPath(); c.moveTo(10, 2); c.lineTo(18.5, 16); c.lineTo(1.5, 16); c.closePath(); c.fill(); }), true);
  add('hut', () => make(20, 20, (c) => {
    c.fillStyle = '#000'; c.beginPath(); c.moveTo(10, 2); c.lineTo(19, 10); c.lineTo(16.5, 10); c.lineTo(16.5, 18); c.lineTo(3.5, 18); c.lineTo(3.5, 10); c.lineTo(1, 10); c.closePath(); c.fill();
  }), true);
  add('station', () => make(14, 14, (c) => { c.fillStyle = '#000'; c.fillRect(2, 2, 10, 10); }), true);
  add('viewpoint', () => make(18, 18, (c) => {
    c.fillStyle = '#000'; c.beginPath();
    for (let i = 0; i < 10; i++) { const r = i % 2 ? 3.6 : 8; const a = -Math.PI / 2 + (i * Math.PI) / 5; c.lineTo(9 + r * Math.cos(a), 9 + r * Math.sin(a)); }
    c.closePath(); c.fill();
  }), true);

  // Colored icons
  add('guidepost', () => make(16, 20, (c) => {
    c.fillStyle = '#4a3b2a'; c.fillRect(7, 6, 2, 13);
    c.fillStyle = '#ffd43b'; c.strokeStyle = '#1b1b1b'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(1, 2); c.lineTo(12, 2); c.lineTo(15, 5); c.lineTo(12, 8); c.lineTo(1, 8); c.closePath(); c.fill(); c.stroke();
  }));
  add('parking', () => make(18, 18, (c) => { c.fillStyle = '#fff'; roundRect(c, 0, 0, 18, 18, 4); c.fill(); c.fillStyle = '#1c64c8'; roundRect(c, 1.5, 1.5, 15, 15, 3); c.fill(); c.fillStyle = '#fff'; c.font = '700 12px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('P', 9, 9.8); }));
  add('bus', () => make(18, 18, (c) => { c.fillStyle = '#fff'; c.beginPath(); c.arc(9, 9, 8.5, 0, Math.PI * 2); c.fill(); c.fillStyle = '#2b8a3e'; c.beginPath(); c.arc(9, 9, 7, 0, Math.PI * 2); c.fill(); c.fillStyle = '#ffd43b'; c.font = '700 9px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('H', 9, 9.5); }));
  // Line symbols: cross = via ferrata, cross bar = secured path (steel cable) – as on Alpine Club maps
  add('vf-cross', () => make(12, 12, (c) => {
    c.lineCap = 'round';
    for (const [col, w] of [['#ffffff', 4], ['#16191c', 2]] as const) { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(3, 3); c.lineTo(9, 9); c.moveTo(9, 3); c.lineTo(3, 9); c.stroke(); }
  }));
  add('vf-rung', () => make(6, 12, (c) => {
    c.lineCap = 'round';
    for (const [col, w] of [['#ffffff', 3.6], ['#16191c', 1.8]] as const) { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(3, 2); c.lineTo(3, 10); c.stroke(); }
  }));
  add('tick', () => make(12, 12, (c) => { c.fillStyle = '#fff'; c.beginPath(); c.arc(6, 6, 5.5, 0, Math.PI * 2); c.fill(); c.fillStyle = '#0d9488'; c.beginPath(); c.arc(6, 6, 3.8, 0, Math.PI * 2); c.fill(); }));

  // Observations: avalanche event (slope with snow blocks), snow profile (layers)
  add('obs-aval', () => badge('#c92a2a', (c) => {
    c.beginPath(); c.moveTo(5, 19); c.lineTo(13, 6); c.lineTo(15.5, 10); c.lineTo(12, 19); c.closePath(); c.fill();
    for (const [x, y, r] of [[16, 15, 2.1], [19.5, 18.3, 1.8], [15.2, 19.4, 1.4]] as const) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
  }));
  const layersGlyph = (c: CanvasRenderingContext2D) => { for (const [w, y] of [[12, 7], [8, 11], [14, 15], [10, 19]] as const) { roundRect(c, 6, y - 1.4, w, 2.8, 1.2); c.fill(); } };
  add('obs-prof', () => badge('#1971c2', layersGlyph, 'square'));
  add('obs-prof-crit', () => badge('#e8590c', layersGlyph, 'square'));
  add('water-tap', () => make(18, 18, (c) => {
    c.fillStyle = '#fff'; c.beginPath(); c.arc(9, 9, 8.5, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#1c7ed6'; c.beginPath(); c.arc(9, 9, 7, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.moveTo(9, 3.8); c.bezierCurveTo(11.5, 7.2, 12.6, 8.8, 12.6, 10.4); c.arc(9, 10.4, 3.6, 0, Math.PI); c.bezierCurveTo(5.4, 8.8, 6.5, 7.2, 9, 3.8); c.fill();
  }));
  add('cam', () => badge('#343a40', (c) => {
    roundRect(c, 6, 9, 14, 10, 2); c.fill(); roundRect(c, 10, 7, 6, 3, 1); c.fill();
    c.fillStyle = '#343a40'; c.beginPath(); c.arc(13, 14, 3.2, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ffffff'; c.beginPath(); c.arc(13, 14, 1.6, 0, Math.PI * 2); c.fill();
  }));
  add('cam-off', () => badge('#adb5bd', (c) => { roundRect(c, 6, 9, 14, 10, 2); c.fill(); roundRect(c, 10, 7, 6, 3, 1); c.fill(); }));
  add('em-bergwacht', () => badge('#d6122a', (c) => { c.fillRect(11, 6, 4, 14); c.fillRect(6, 11, 14, 4); }));
  add('em-feuerwehr', () => badge('#e8590c', (c) => {
    c.beginPath(); c.moveTo(13, 5); c.bezierCurveTo(18, 10, 19, 13, 18, 16); c.bezierCurveTo(17, 20, 9, 20, 8, 16); c.bezierCurveTo(7.5, 13, 10, 12, 10, 9); c.bezierCurveTo(12, 11, 12.5, 12, 12.5, 13.5); c.bezierCurveTo(14, 11, 14, 8, 13, 5); c.fill();
  }));
  add('em-klinik', () => badge('#1864ab', letter('H', 15), 'square'));
  add('em-heli', () => badge('#2b8a3e', (c) => { c.lineWidth = 1.6; c.beginPath(); c.arc(13, 13, 7.5, 0, Math.PI * 2); c.stroke(); letter('H', 10)(c); }));
  add('em-polizei', () => badge('#364fc7', letter('P', 13)));
  add('em-aed', () => badge('#0b7a3e', (c) => {
    c.beginPath(); c.moveTo(13, 20); c.bezierCurveTo(4, 14, 5, 7, 9.5, 7); c.bezierCurveTo(11.5, 7, 12.5, 8.5, 13, 9.5); c.bezierCurveTo(13.5, 8.5, 14.5, 7, 16.5, 7); c.bezierCurveTo(21, 7, 22, 14, 13, 20); c.fill();
    c.fillStyle = '#0b7a3e'; c.beginPath(); c.moveTo(14, 9); c.lineTo(11, 14); c.lineTo(13, 14); c.lineTo(12, 18); c.lineTo(15.5, 12.5); c.lineTo(13.5, 12.5); c.closePath(); c.fill();
  }, 'square'));
}

const cache = new Map<string, ImageData>();
function image(name: string) {
  let img = cache.get(name);
  if (!img) { img = ICONS[name].draw(); cache.set(name, img); }
  return img;
}

/** Add one icon (on `styleimagemissing`) or all icons to the map. */
export function addIcons(map: MLMap, only?: string) {
  for (const name of only ? [only] : Object.keys(ICONS)) {
    if (!ICONS[name] || map.hasImage(name)) continue;
    map.addImage(name, image(name), { pixelRatio: PR, sdf: !!ICONS[name].sdf });
  }
}
