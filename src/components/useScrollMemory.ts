// Remembers the scroll position of the sidebar per view (tab, open tour, editor) for this browser tab, so a reload or
// switching back to a tab lands where you were. Content that loads later (weather, checks) is followed for a few
// seconds; positions clamped by still-short content are never saved over the remembered one.

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

const KEY = 'firno:scroll';
const read = (): Record<string, number> => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '{}'); } catch { return {}; } };

export function useScrollMemory(ref: RefObject<HTMLElement | null>, view: string) {
  const restoring = useRef(false);

  // Save while scrolling (not while restoring)
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      if (restoring.current) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { try { sessionStorage.setItem(KEY, JSON.stringify({ ...read(), [view]: Math.round(el.scrollTop) })); } catch { /* ignore */ } });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => { el.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  }, [ref, view]);

  // Restore when the view changes (and on start-up)
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target = read()[view] ?? 0;
    el.scrollTop = target;
    if (!target || el.scrollTop >= target - 2) return;
    restoring.current = true;
    const evs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
    const t0 = Date.now();
    // Content is replaced while it loads (tour geometry, weather, checks): keep setting the position until it fits
    const poll = setInterval(() => { el.scrollTop = target; if (el.scrollTop >= target - 2 || Date.now() - t0 > 20000) done(); }, 120);
    const done = () => {
      restoring.current = false;
      clearInterval(poll);
      evs.forEach((e) => el.removeEventListener(e, done));
    };
    evs.forEach((e) => el.addEventListener(e, done, { passive: true })); // the user takes over
    return done;
  }, [ref, view]);
}
