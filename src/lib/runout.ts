// Auslaufbereiche von Lawinen: Welche Stellen könnte eine Lawine aus einem kritischen Hang erreichen?
//
// Vereinfachtes Pauschalgefälle-Modell (α-Winkel, „energy line“) wie in Flow-Py/AutoATES:
//  1. Anrissgebiete: Zellen mit 30–60° Neigung, die laut Lawinenbericht (Reduktionsmethode + Kernzonen)
//     heute kritisch sind – nur ab wirksamer Stufe 3, denn erst dann zählt laut Munter der ganze Hang samt Umgebung.
//  2. Von dort hangabwärts ausbreiten. Die Energielinie startet am Anriss und fällt mit tan(α) je Meter
//     zurückgelegter Strecke. Solange sie über dem Gelände liegt, kann die Lawine die Zelle erreichen.
//     Abwärts folgt sie dem Gelände in jede Richtung, eben/aufwärts nur geradeaus (±45°) weiter.
//  3. α = 28° ≈ Reichweite typischer Schneebrettlawinen → „meiden“; α = 22° ≈ große Lawinen → „Grenzbereich“.
//
// Grenzen: Wald (bremst und verhindert Anrisse), Schneedecke und Lawinengröße fließen nicht ein.
// Das Ergebnis ist eine Orientierung, keine Gefahrenkarte.

export const ALPHA_LIKELY = 28;
export const ALPHA_MAX = 22;
const MIN_DROP = 15; // m: kleine Böschungen ignorieren
const REL_MIN = 30, REL_MAX = 60;

export interface DemGrid { h: Float32Array; W: number; H: number; res: number }
/** Bewertung einer möglichen Anrisszelle: 0 = nein, 1 = Grenzbereich-Hang, 2 = Hang zu meiden (jeweils wirksame Stufe ≥ 3). */
export type ReleaseClassifier = (slopeDeg: number, ele: number, aspectDeg: number, i: number) => 0 | 1 | 2;

export interface RunoutResult {
  /** 0 = nicht erreichbar, 1 = Grenzbereich (große Lawinen), 2 = Auslaufbereich eines heute zu meidenden Hangs */
  cls: Uint8Array;
  /** Index der Anrisszelle, aus der die maßgebliche Lawine kommt (−1 = keine) */
  src: Int32Array;
  slope: Float32Array;
  aspect: Float32Array;
}

const DX = [0, 1, 1, 1, 0, -1, -1, -1];
const DY = [-1, -1, 0, 1, 1, 1, 0, -1];

/** Neigung (Grad) und Exposition (Grad, 0 = Nord) je Zelle nach Horn. */
export function slopeAspect(g: DemGrid): { slope: Float32Array; aspect: Float32Array } {
  const { h, W, H, res } = g;
  const slope = new Float32Array(W * H), aspect = new Float32Array(W * H);
  const r8 = 8 * res;
  for (let y = 0; y < H; y++) {
    const y0 = y > 0 ? y - 1 : y, y2 = y < H - 1 ? y + 1 : y;
    for (let x = 0; x < W; x++) {
      const x0 = x > 0 ? x - 1 : x, x2 = x < W - 1 ? x + 1 : x;
      const a = h[y0 * W + x0], b = h[y0 * W + x], c = h[y0 * W + x2];
      const d = h[y * W + x0], f = h[y * W + x2];
      const gg = h[y2 * W + x0], hh = h[y2 * W + x], ii = h[y2 * W + x2];
      const dzdx = (c + 2 * f + ii - (a + 2 * d + gg)) / r8;
      const dzdy = (gg + 2 * hh + ii - (a + 2 * b + c)) / r8;
      const i = y * W + x;
      slope[i] = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
      aspect[i] = ((Math.atan2(-dzdx, dzdy) * 180) / Math.PI + 360) % 360;
    }
  }
  return { slope, aspect };
}

/** Max-Heap über (Energie, Zelle) – kompakt in typisierten Arrays. */
class Heap {
  private k = new Float64Array(1024);
  private v = new Int32Array(1024);
  n = 0;
  push(key: number, val: number) {
    if (this.n === this.k.length) {
      const k = new Float64Array(this.n * 2); k.set(this.k); this.k = k;
      const v = new Int32Array(this.n * 2); v.set(this.v); this.v = v;
    }
    let i = this.n++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] >= key) break;
      this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p;
    }
    this.k[i] = key; this.v[i] = val;
  }
  /** Gibt die Zelle zurück; der Schlüssel liegt danach in `top`. */
  top = 0;
  pop(): number {
    const val = this.v[0];
    this.top = this.k[0];
    const lk = this.k[--this.n], lv = this.v[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && this.k[c + 1] > this.k[c]) c++;
      if (this.k[c] <= lk) break;
      this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c;
    }
    this.k[i] = lk; this.v[i] = lv;
    return val;
  }
}

/** Ausbreitung der Energielinie ab allen Anrisszellen mit Code ≥ minCode. Gibt Energiehöhe je Zelle (−∞ = nicht erreicht) und Quelle zurück. */
function spread(g: DemGrid, release: Uint8Array, minCode: number, alphaDeg: number) {
  const { h, W, H, res } = g;
  const N = W * H;
  const E = new Float64Array(N).fill(-Infinity); // 64 Bit wie die Heap-Schlüssel (sonst Rundungsfehler beim Vergleich)
  const src = new Int32Array(N).fill(-1);
  const dir = new Int8Array(N).fill(-1);
  const t = Math.tan((alphaDeg * Math.PI) / 180);
  const step = [res * t, res * Math.SQRT2 * t];
  const heap = new Heap();
  for (let i = 0; i < N; i++) if (release[i] >= minCode) { E[i] = h[i]; src[i] = i; heap.push(h[i], i); }
  while (heap.n) {
    const i = heap.pop();
    const e = heap.top;
    if (e < E[i]) continue;
    const x = i % W, y = (i / W) | 0, zi = h[i], di = dir[i];
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k], ny = y + DY[k];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      const en = e - step[k & 1];
      if (en <= h[n] || en <= E[n]) continue;
      // Abwärts in jede Richtung; eben oder aufwärts (Gegenhang) nur in Fließrichtung weiter
      if (h[n] >= zi) { if (di < 0) continue; const dd = Math.abs(k - di); if (Math.min(dd, 8 - dd) > 1) continue; }
      E[n] = en; src[n] = src[i]; dir[n] = k;
      heap.push(en, n);
    }
  }
  return { E, src };
}

export function computeRunout(g: DemGrid, classify: ReleaseClassifier): RunoutResult {
  const { h, W, H } = g;
  const N = W * H;
  const { slope, aspect } = slopeAspect(g);
  // Anrisszellen bestimmen; einzelne steile Pixel (Böschungen, Messrauschen) zählen nicht
  const steep = new Uint8Array(N);
  for (let i = 0; i < N; i++) steep[i] = slope[i] >= REL_MIN && slope[i] <= REL_MAX ? 1 : 0;
  const release = new Uint8Array(N);
  let any = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    if (!steep[i]) continue;
    let nb = 0;
    for (let k = 0; k < 8; k++) nb += steep[i + DY[k] * W + DX[k]];
    if (nb < 3) continue;
    const c = classify(slope[i], h[i], aspect[i], i);
    if (c) { release[i] = c; any |= c; }
  }
  const cls = new Uint8Array(N);
  const src = new Int32Array(N).fill(-1);
  if (!any) return { cls, src, slope, aspect };
  const mark = (r: { E: Float64Array; src: Int32Array }, value: 1 | 2) => {
    for (let i = 0; i < N; i++) {
      if (cls[i] >= value || r.src[i] < 0) continue;
      if (h[r.src[i]] - h[i] < MIN_DROP && r.src[i] !== i) continue;
      cls[i] = value; src[i] = r.src[i];
    }
  };
  if (any & 2) mark(spread(g, release, 2, ALPHA_LIKELY), 2);
  mark(spread(g, release, 1, ALPHA_MAX), 1);
  return { cls, src, slope, aspect };
}
