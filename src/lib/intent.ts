// Prefetch on intent: start loading what a control needs before it is clicked.
//
// Any element with `data-intent="kind:arg"` (e.g. "layer:pistes", "auth") triggers the handler registered for its
// kind when the user is about to use it:
//  - the pointer enters it, it gets keyboard focus, or a finger touches it (≈ 100–300 ms before the click),
//  - or the mouse is heading for it: the pointer path is extrapolated ≈ 120 ms and ≈ 280 ms ahead and the element
//    under the predicted points counts as intended (the cursor usually decelerates onto its target, so the short
//    horizon catches the end of the movement, the long one the start).
// Handlers must be idempotent and cheap to call twice; each key fires at most once per minute.

type Handler = (arg: string) => void;
const handlers = new Map<string, Handler>();
const fired = new Map<string, number>();
const REARM_MS = 60_000;

export function registerIntent(kind: string, fn: Handler) { handlers.set(kind, fn); }

export function fireIntent(key: string) {
  const now = Date.now();
  const t = fired.get(key);
  if (t && now - t < REARM_MS) return;
  const i = key.indexOf(':');
  const fn = handlers.get(i < 0 ? key : key.slice(0, i));
  if (!fn) return;
  fired.set(key, now);
  try { fn(i < 0 ? '' : key.slice(i + 1)); } catch { /* prefetching must never break the UI */ }
}

function fromTarget(t: EventTarget | null) {
  const el = t instanceof Element ? t.closest<HTMLElement>('[data-intent]') : null;
  if (el?.dataset.intent) fireIntent(el.dataset.intent);
}

// ---------- Pointer path prediction ----------
const N = 6;
const xs = new Float64Array(N), ys = new Float64Array(N), ts = new Float64Array(N);
let head = 0, count = 0, lastProbe = 0;

/** Position predicted `ahead` ms from now from the recent movement (null = not moving purposefully). */
export function predict(ahead: number, now: number, s = { xs, ys, ts, head, count }): [number, number] | null {
  if (s.count < 3) return null;
  const last = (s.head - 1 + N) % N;
  // velocity over the last ≈ 80 ms
  let k = last, steps = 0;
  while (steps < s.count - 1 && now - s.ts[(k - 1 + N) % N] < 90) { k = (k - 1 + N) % N; steps++; }
  if (!steps) return null;
  const dt = s.ts[last] - s.ts[k];
  if (dt <= 0) return null;
  const vx = (s.xs[last] - s.xs[k]) / dt, vy = (s.ys[last] - s.ys[k]) / dt;
  const speed = Math.hypot(vx, vy);
  if (speed < 0.25) return null; // < 250 px/s: hovering around, the target is where the pointer is
  // cap the jump: far predictions are guesses
  const d = Math.min(speed * ahead, 420) / speed;
  return [s.xs[last] + vx * d, s.ys[last] + vy * d];
}

function onMove(e: PointerEvent) {
  if (e.pointerType !== 'mouse' || e.buttons) return; // dragging the map is not aiming
  xs[head] = e.clientX; ys[head] = e.clientY; ts[head] = e.timeStamp;
  head = (head + 1) % N; count = Math.min(N, count + 1);
  // hit-test at most every 50 ms
  if (e.timeStamp - lastProbe < 50) return;
  lastProbe = e.timeStamp;
  for (const ahead of [120, 280]) {
    const p = predict(ahead, e.timeStamp);
    if (!p) return;
    const [x, y] = p;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    fromTarget(document.elementFromPoint(x, y));
  }
}

let installed = false;
export function installIntent() {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const opts = { passive: true, capture: true } as const;
  document.addEventListener('pointerover', (e) => fromTarget(e.target), opts);
  document.addEventListener('focusin', (e) => fromTarget(e.target), opts);
  document.addEventListener('touchstart', (e) => fromTarget(e.target), opts);
  document.addEventListener('pointermove', onMove, opts);
}

// ---------- Helpers for handlers ----------
const connected = new Set<string>();
/** Opens the connection (DNS, TCP, TLS) to an origin ahead of the first request. */
export function preconnect(origin: string) {
  if (connected.has(origin) || typeof document === 'undefined') return;
  connected.add(origin);
  const l = document.createElement('link');
  l.rel = 'preconnect'; l.href = origin; l.crossOrigin = 'anonymous';
  document.head.appendChild(l);
}
