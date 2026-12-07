import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles/app.css';
import { App } from './App';
import { toast } from './store/app';

performance.mark('firno:main'); // all modules loaded and executed

// Offline support (build only; the dev server has no service worker)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const sw = navigator.serviceWorker;
    const hadController = !!sw.controller; // false on the very first visit
    sw.register('/sw.js').then((reg) => {
      // An app left open (home-screen app, background tab) never navigates again, so the browser
      // would not look for a new version: check when it comes back to the foreground (at most every 30 min).
      let lastCheck = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 30 * 60_000) return;
        lastCheck = Date.now();
        reg.update().catch(() => {});
      });
    }).catch(() => {});
    // The new worker takes over at once (skipWaiting + clients.claim), but this page still runs the old code.
    let notified = false;
    sw.addEventListener('controllerchange', () => {
      if (!hadController || notified) return;
      notified = true;
      toast({ kind: 'info', text: 'Eine neue Version von firno ist da.', ttl: 0, action: { label: 'Neu laden', run: () => location.reload() } });
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
