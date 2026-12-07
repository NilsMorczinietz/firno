// Bottom-Sheet für das Handy: folgt dem Finger, rastet mit Schwung in drei Stufen ein.
// Ziehen geht an der Kopfzeile (Griff + Reiter) und am Inhalt: nach oben vergrößert es das Sheet,
// nach unten verkleinert es, sobald der Inhalt ganz oben steht (wie in Karten-Apps üblich).

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type MouseEvent as RMouseEvent } from 'react';
import { useApp } from '../store/app';
import { useIsMobile } from '../hooks';
import { setSheetGeometry, sheetVisible, SHEET_STATES, type SheetState } from '../lib/sheet';

interface Drag { y0: number; off0: number; last: number; t: number; v: number; active: boolean }

export interface SheetHeadProps {
  ref: (el: HTMLDivElement | null) => void;
  className: string;
  onPointerDown: (e: RPointerEvent) => void;
  onPointerMove: (e: RPointerEvent) => void;
  onPointerUp: (e: RPointerEvent) => void;
  onPointerCancel: () => void;
  onClickCapture: (e: RMouseEvent) => void;
}

const NEXT: Record<SheetState, SheetState> = { peek: 'half', half: 'full', full: 'peek' };

export function useBottomSheet() {
  const mobile = useIsMobile();
  const sheet = useApp((s) => s.sheet);
  const aside = useRef<HTMLElement | null>(null);
  const [head, setHead] = useState<HTMLDivElement | null>(null);
  const [geo, setGeo] = useState({ H: 0, peek: 66 });
  const geoRef = useRef(geo);
  geoRef.current = geo;
  const off = useRef(0);
  const drag = useRef<Drag | null>(null);
  const pid = useRef<number | null>(null);
  const suppress = useRef(false);

  /** Position setzen (y = Verschiebung nach unten in px). `live` = während des Ziehens. */
  const apply = useCallback((y: number, live = false) => {
    const el = aside.current;
    if (!el) return;
    const g = geoRef.current;
    off.current = y;
    el.style.transform = `translate3d(0, ${Math.round(y)}px, 0)`;
    const vis = Math.max(0, g.H - y);
    const main = el.parentElement;
    main?.style.setProperty('--sheet-vis', `${Math.round(vis)}px`);
    main?.style.setProperty('--ctrl-off', `${Math.round(Math.min(vis, g.H * 0.56))}px`);
    if (!live) el.style.setProperty('--sheet-hidden', `${Math.max(0, Math.round(y))}px`);
  }, []);

  // Höhe der Karte und der Kopfzeile messen (Drehen, Tastatur, Reiter ↔ Ortsinfo).
  useLayoutEffect(() => {
    const el = aside.current;
    if (!el) return;
    const main = el.parentElement!;
    if (!mobile) {
      el.style.transform = '';
      el.style.removeProperty('--sheet-hidden');
      main.style.removeProperty('--sheet-vis');
      main.style.removeProperty('--ctrl-off');
      return;
    }
    const measure = () => {
      const H = main.clientHeight;
      const safe = parseFloat(getComputedStyle(el).paddingBottom) || 0;
      const peek = Math.round((head?.offsetHeight ?? 64) + safe);
      setGeo((g) => (g.H === H && g.peek === peek ? g : { H, peek }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(main);
    if (head) ro.observe(head);
    return () => ro.disconnect();
  }, [mobile, head]);

  useLayoutEffect(() => {
    if (!mobile || !geo.H) return;
    setSheetGeometry(geo.H, geo.peek);
    if (!drag.current?.active) apply(geo.H - sheetVisible(sheet, geo));
  }, [mobile, geo, sheet, apply]);

  const start = useCallback((y: number) => { drag.current = { y0: y, off0: off.current, last: y, t: performance.now(), v: 0, active: false }; }, []);
  const activate = useCallback(() => { if (drag.current) drag.current.active = true; aside.current?.classList.add('dragging'); }, []);
  const move = useCallback((y: number) => {
    const d = drag.current;
    if (!d) return;
    const g = geoRef.current;
    const max = g.H - g.peek;
    let o = d.off0 + (y - d.y0);
    if (o < 0) o /= 3; else if (o > max) o = max + (o - max) / 3; // Gummiband an den Enden
    const now = performance.now(), dt = now - d.t;
    if (dt > 0) d.v = 0.7 * ((y - d.last) / dt) + 0.3 * d.v;
    d.t = now; d.last = y;
    apply(o, true);
  }, [apply]);
  const finish = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    aside.current?.classList.remove('dragging');
    if (!d) return;
    const g = geoRef.current;
    const v = performance.now() - d.t > 90 ? 0 : d.v; // Finger zuletzt still → kein Schwung
    const cur = off.current;
    const snaps = SHEET_STATES.map((st) => ({ st, o: g.H - sheetVisible(st, g) }));
    // Position mit Schwung hochrechnen, dann nächste Stufe; ein deutliches Wischen wechselt mindestens eine Stufe
    const proj = cur + v * 200;
    let best = [...snaps].sort((a, b) => Math.abs(a.o - proj) - Math.abs(b.o - proj))[0];
    const from = useApp.getState().sheet;
    if (best.st === from && Math.abs(v) > 0.5) {
      const ahead = snaps.filter((s) => (s.o - cur) * Math.sign(v) > 6).sort((a, b) => Math.abs(a.o - cur) - Math.abs(b.o - cur));
      if (ahead.length) best = ahead[0];
    }
    useApp.getState().setSheet(best.st);
    apply(best.o);
  }, [apply]);

  // Ziehen am Inhalt (Touch, damit Scrollen und Ziehen sauber getrennt werden)
  useEffect(() => {
    const el = aside.current;
    if (!mobile || !el) return;
    let st: { x: number; y: number; mode: 'sheet' | 'none' | null; body: HTMLElement } | null = null;
    const ts = (e: TouchEvent) => {
      st = null;
      if (e.touches.length !== 1 || drag.current) return;
      const t = e.target as Element;
      const body = t.closest<HTMLElement>('.side-body');
      if (!body || t.closest('input[type="range"], textarea, select, .no-sheet-drag')) return;
      st = { x: e.touches[0].clientX, y: e.touches[0].clientY, mode: null, body };
    };
    const tm = (e: TouchEvent) => {
      if (!st || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - st.x, dy = t.clientY - st.y;
      if (st.mode === null) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        const sheetNow = useApp.getState().sheet;
        const atTop = st.body.scrollTop <= 0;
        st.mode = Math.abs(dx) > Math.abs(dy) ? 'none' : (dy < 0 && sheetNow !== 'full') || (dy > 0 && atTop) ? 'sheet' : 'none';
        if (st.mode === 'sheet') { start(st.y); activate(); }
      }
      if (st.mode === 'sheet') { if (e.cancelable) e.preventDefault(); move(t.clientY); }
    };
    const te = () => { if (st?.mode === 'sheet') finish(); st = null; };
    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', te);
    el.addEventListener('touchcancel', te);
    return () => {
      el.removeEventListener('touchstart', ts);
      el.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', te);
      el.removeEventListener('touchcancel', te);
    };
  }, [mobile, start, activate, move, finish]);

  const headProps: SheetHeadProps = {
    ref: setHead,
    className: 'sheet-head',
    onPointerDown: (e) => {
      if (!mobile || (e.pointerType === 'mouse' && e.button !== 0)) return;
      pid.current = e.pointerId;
      start(e.clientY);
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d || e.pointerId !== pid.current) return;
      if (!d.active) {
        if (Math.abs(e.clientY - d.y0) < 6) return;
        activate();
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      }
      move(e.clientY);
    },
    onPointerUp: (e) => {
      const d = drag.current;
      if (!d || e.pointerId !== pid.current) return;
      if (d.active) {
        suppress.current = true;
        setTimeout(() => { suppress.current = false; }, 400);
        finish();
      } else {
        drag.current = null;
        if ((e.target as Element).closest('.grabber')) useApp.getState().setSheet(NEXT[useApp.getState().sheet]);
      }
    },
    onPointerCancel: () => { if (drag.current?.active) finish(); drag.current = null; },
    onClickCapture: (e) => { if (suppress.current) { e.stopPropagation(); e.preventDefault(); suppress.current = false; } },
  };

  return { aside, headProps, mobile };
}
