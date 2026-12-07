import { defineConfig, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import react from '@vitejs/plugin-react';
import { WORDMARK } from './src/lib/brand';

/** Startbild direkt im HTML: Kopfleiste mit Schriftzug, sichtbar, bevor das JavaScript geladen ist (React ersetzt es dann).
 *  Aus denselben Logo-Daten wie die App erzeugt (src/lib/brand.ts) – Größen wie in Topbar.tsx. */
function bootShell(): Plugin {
  const [, , w, h] = WORDMARK.viewBox.split(' ').map(Number);
  const wm = (xh: number, cls: string) => {
    const k = xh / WORDMARK.xHeight;
    return `<svg class="${cls}" width="${(w * k).toFixed(1)}" height="${(h * k).toFixed(1)}" viewBox="${WORDMARK.viewBox}"><path fill="currentColor" d="${WORDMARK.path}"/></svg>`;
  };
  const html = `<div class="app boot" aria-hidden="true"><header class="top"><div class="top-bg"><i></i><i></i><i></i></div>`
    + `<span class="brand">${wm(14, 'wm')}${wm(12, 'wm sm')}</span></header><div class="main"></div></div>`;
  return { name: 'firno-boot-shell', transformIndexHtml: (src) => src.replace('<!--boot-shell-->', html) };
}

/** Service Worker für den Offline-Betrieb: Vorlage scripts/sw.template.js + Liste der Dateien dieses Builds.
 *  Nur im Build (im Entwicklungsserver gibt es keinen Service Worker). */
function serviceWorker(): Plugin {
  const STATIC = ['/', '/manifest.webmanifest', '/favicon.svg', '/icon-192.png', '/apple-touch-icon.png',
    '/data/countries.geojson', '/data/avalanche-regions.geojson', '/data/emergency.geojson', '/brouter/firno-winter.brf'];
  return {
    name: 'firno-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => /\.(js|css)$/.test(f) || (/\.woff2$/.test(f) && /latin/.test(f)) || /\.(svg|png|webp)$/.test(f))
        .map((f) => `/${f}`).sort();
      const list = [...STATIC, ...files];
      const version = createHash('sha1').update(list.join('\n')).digest('hex').slice(0, 10);
      const src = readFileSync(new URL('./scripts/sw.template.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(list));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  plugins: [react(), bootShell(), serviceWorker()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('maplibre-gl') || id.includes('maplibre-contour')) return 'maplibre';
          if (id.includes('firebase')) return 'firebase';
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
  },
});
