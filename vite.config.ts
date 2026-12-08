import { defineConfig, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import react from '@vitejs/plugin-react';
import { MARK, WORDMARK } from './src/lib/brand';

/** Boot screen inlined in the HTML: header with mark and wordmark, visible before the JavaScript has loaded (React then replaces it).
 *  Generated from the same logo data as the app (src/lib/brand.ts) – sizes as in Topbar.tsx. */
function bootShell(): Plugin {
  const [, , w, h] = WORDMARK.viewBox.split(' ').map(Number);
  const wm = (xh: number, cls: string) => {
    const k = xh / WORDMARK.xHeight;
    return `<svg class="${cls}" width="${(w * k).toFixed(1)}" height="${(h * k).toFixed(1)}" viewBox="${WORDMARK.viewBox}"><path fill="currentColor" d="${WORDMARK.path}"/></svg>`;
  };
  const mark = `<svg class="mk" width="40" height="40" viewBox="${MARK.viewBox}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">`
    + `<path d="${MARK.back}" stroke-width="${MARK.backWidth}"/><path d="${MARK.front}" stroke-width="${MARK.frontWidth}"/></svg>`;
  const html = `<div class="app boot" aria-hidden="true"><header class="top"><div class="top-bg"><i></i><i></i><i></i></div>`
    + `<span class="brand">${mark}${wm(14, 'wm')}${wm(12, 'wm sm')}</span></header><div class="main"></div></div>`;
  return { name: 'firno-boot-shell', transformIndexHtml: (src) => src.replace('<!--boot-shell-->', html) };
}

/** Service worker for offline use: template scripts/sw.template.js + list of this build's files.
 *  Build only (the dev server has no service worker). */
function serviceWorker(): Plugin {
  const STATIC = ['/', '/manifest.webmanifest', '/favicon.svg', '/icon-192.png', '/apple-touch-icon.png',
    '/data/countries.geojson', '/data/avalanche-regions.geojson', '/data/emergency.geojson', '/brouter/firno-winter.brf'];
  return {
    name: 'firno-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      // jsPDF's optional add-ons (HTML rendering) are never used by firno – don't download them for offline use
      const unused = (f: string) => { const c = bundle[f]; return c.type === 'chunk' && /node_modules\/(html2canvas|canvg|dompurify)\//.test(c.facadeModuleId ?? ''); };
      const files = Object.keys(bundle)
        .filter((f) => /\.(js|css)$/.test(f) || (/\.woff2$/.test(f) && /latin/.test(f)) || /\.(svg|png|webp)$/.test(f))
        .filter((f) => !unused(f))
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
    // local times (tour start, sun, firn timing) as on the users' devices – CI runs in UTC otherwise
    env: { TZ: 'Europe/Berlin' },
  },
});
