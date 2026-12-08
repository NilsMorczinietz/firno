#!/usr/bin/env python3
"""Firno brand: generates all logo files from a single source.

  Wordmark     lowercase "firno" in Gabarito Black (Naipe Foundry, SIL OFL 1.1), the f's crossbar redrawn as a small
               ridge; as outlines, no web font needed
  Mark         "Doppelgrat": a front ridge with a fore-summit and a thinner ridge behind it, round strokes.
               App icon: paper white on fir green (with fine grain); browser tab: white on near-black grey;
               in the header: white on the header gradient, no tile.
  Share image  calm paper white, real contour lines (Höfats/Oytal, from public/data/contours) and the wordmark

Generates:
  src/lib/brand.ts                      Geometry for the React logo, splash screen (vite.config.ts) and PDF export
  public/favicon.svg, favicon.ico       Browser tab
  public/icon-192.png, icon-512.png     App icon (PWA)
  public/icon-maskable-512.png          App icon with safe zone (Android)
  public/apple-touch-icon.png           iOS home screen (180 px, full-bleed, iOS rounds it itself)
  public/og-image.jpg                   Link preview image (1200 × 630)
  scripts/fonts/Gabarito-ExtraBold.ttf  Static font for the preview images of shared tours (functions/)

Usage:    python3 scripts/brand_assets.py
Requires: fonttools + brotli (pip install --user fonttools brotli), inkscape, ImageMagick (magick), node
          (contour lines for the share image; run `npm run data:contours` once beforehand).
"""

import json
import math
import os
import re
import subprocess
import tempfile
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
PUB = ROOT / 'public'
FONTSRC = ROOT / 'node_modules' / '@fontsource-variable'

GREEN = '#17322b'   # Fir green: icon tile, theme color
PAPER = '#f4f0e6'   # Paper white: share image background
INK = '#17322b'
MUTED = '#5d6b64'
WORD = 'firno'


# ---------- Text as outlines ----------
def ligatures(font):
    """Two-glyph ligatures from GSUB ('liga' only), e.g. f+i → fi. Other substitutions are deliberately
    left out."""
    out = {}
    if 'GSUB' not in font:
        return out
    t = font['GSUB'].table
    lookups = set()
    for fr in t.FeatureList.FeatureRecord:
        if fr.FeatureTag == 'liga':
            lookups.update(fr.Feature.LookupListIndex)
    for i in lookups:
        for st in t.LookupList.Lookup[i].SubTable:
            st = getattr(st, 'ExtSubTable', st)
            if getattr(st, 'LookupType', 0) == 4:
                for first, ligs in st.ligatures.items():
                    for lg in ligs:
                        if len(lg.Component) == 1:
                            out[(first, lg.Component[0])] = lg.LigGlyph
    return out


def pair_kerning(font):
    """Simple pair kerning from GPOS (formats 1 and 2), good enough for headings."""
    out = {}
    if 'GPOS' not in font:
        return out
    for li in font['GPOS'].table.LookupList.Lookup:
        subs = [s.ExtSubTable for s in li.SubTable] if li.LookupType == 9 else li.SubTable
        for st in subs:
            if getattr(st, 'LookupType', 2) != 2:
                continue
            cov = st.Coverage.glyphs
            if st.Format == 1:
                for i, first in enumerate(cov):
                    for pvr in st.PairSet[i].PairValueRecord:
                        v = getattr(pvr.Value1, 'XAdvance', 0) if pvr.Value1 else 0
                        if v:
                            out.setdefault((first, pvr.SecondGlyph), v)
            elif st.Format == 2:
                c1 = st.ClassDef1.classDefs if st.ClassDef1 else {}
                c2 = st.ClassDef2.classDefs if st.ClassDef2 else {}
                seconds = {}
                for g, c in c2.items():
                    seconds.setdefault(c, []).append(g)
                for first in cov:
                    rec = st.Class1Record[c1.get(first, 0)]
                    for ci, r2 in enumerate(rec.Class2Record):
                        v = getattr(r2.Value1, 'XAdvance', 0) if r2.Value1 else 0
                        if v and ci in seconds:
                            for second in seconds[ci]:
                                out.setdefault((first, second), v)
    return out


def short(path):
    return re.sub(r'-?\d+\.\d+', lambda m: f'{float(m.group()):.1f}'.rstrip('0').rstrip('.'), path)


def outline(font, text, size, x=0.0, baseline=0.0, track=0.0, liga=True):
    """Text as an SVG path (absolute coordinates). Returns (path, width, bounds)."""
    upm = font['head'].unitsPerEm
    k = size / upm
    cmap, gs, hmtx = font.getBestCmap(), font.getGlyphSet(), font['hmtx']
    kern, lig = pair_kerning(font), (ligatures(font) if liga else {})
    glyphs = [cmap[ord(c)] for c in text if ord(c) in cmap]
    seq, i = [], 0
    while i < len(glyphs):
        if i + 1 < len(glyphs) and (glyphs[i], glyphs[i + 1]) in lig:
            seq.append(lig[(glyphs[i], glyphs[i + 1])]); i += 2
        else:
            seq.append(glyphs[i]); i += 1
    pen, bp = SVGPathPen(gs), BoundsPen(gs)
    cx, prev = 0.0, None
    for g in seq:
        if prev:
            cx += kern.get((prev, g), 0)
        t = (k, 0, 0, -k, x + cx * k, baseline)
        gs[g].draw(TransformPen(pen, t))
        gs[g].draw(TransformPen(bp, t))
        cx += hmtx[g][0] + track * upm
        prev = g
    return short(pen.getCommands()), (cx - track * upm) * k, bp.bounds


# ---------- Wordmark detail: the "f" crossbar as a small ridge ----------
# In font units of the wordmark (baseline y = upm, y down), stroked with round joins and caps.
F_RIDGE = [(35, 650), (130, 575), (175, 615), (318, 560)]
F_RIDGE_W = 95
_K = 0.5523  # cubic Bézier circle constant


def _area(pts):
    return sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1])) / 2


def _poly(pts, sign):
    pts = pts if (_area(pts) > 0) == (sign > 0) else pts[::-1]
    return 'M' + 'L'.join(f'{x:.1f} {y:.1f}' for x, y in pts) + 'Z'


def _circle(cx, cy, r, sign):
    """Circle as four cubic arcs, wound like `sign` (screen coordinates)."""
    q = [(cx + r, cy), (cx, cy + r), (cx - r, cy), (cx, cy - r)]  # positive area order in y-down coordinates
    if sign < 0:
        q = q[::-1]
    d = f'M{q[0][0]:.1f} {q[0][1]:.1f}'
    for (x0, y0), (x1, y1) in zip(q, q[1:] + q[:1]):
        # tangent handles: perpendicular to the radius, pointing along the direction of travel
        t0 = (-(y0 - cy) * _K, (x0 - cx) * _K) if sign > 0 else ((y0 - cy) * _K, -(x0 - cx) * _K)
        t1 = (-(y1 - cy) * _K, (x1 - cx) * _K) if sign > 0 else ((y1 - cy) * _K, -(x1 - cx) * _K)
        d += f'C{x0 + t0[0]:.1f} {y0 + t0[1]:.1f} {x1 - t1[0]:.1f} {y1 - t1[1]:.1f} {x1:.1f} {y1:.1f}'
    return d + 'Z'


def stroke_outline(pts, w, sign):
    """Round-joined, round-capped polyline as overlapping filled shapes, all wound the same way, so the
    nonzero fill rule draws their union (also together with a glyph wound the same way)."""
    r, out = w / 2, ''
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        L = math.hypot(x1 - x0, y1 - y0); nx, ny = -(y1 - y0) / L * r, (x1 - x0) / L * r
        out += _poly([(x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny), (x0 - nx, y0 - ny)], sign)
    return out + ''.join(_circle(x, y, r, sign) for x, y in pts)


def wordmark_outline(font, upm, track):
    """"firno" as one fill path: the font's outlines, but the f's crossbar replaced by a small ridge.
    Returns (path, bounds) in font units, baseline at y = upm."""
    cmap, gs, hmtx = font.getBestCmap(), font.getGlyphSet(), font['hmtx']
    kern = pair_kerning(font)
    path, bounds, cx, prev = '', [1e9, 1e9, -1e9, -1e9], 0.0, None
    for ch in WORD:
        g = cmap[ord(ch)]
        if prev:
            cx += kern.get((prev, g), 0)
        rec = DecomposingRecordingPen(gs); gs[g].draw(rec)
        contours, cur = [], []
        for op, args in rec.value:
            cur.append((op, args))
            if op in ('closePath', 'endPath'):
                contours.append(cur); cur = []
        t = (1, 0, 0, -1, cx, upm)
        parts = []
        for c in contours:
            sp, bp = SVGPathPen(gs), BoundsPen(gs)
            for pen in (TransformPen(sp, t), TransformPen(bp, t)):
                for op, args in c:
                    getattr(pen, op)(*args)
            on = [tuple(a[-1]) for op, a in c if a]  # on-curve points (font coordinates) for the winding
            parts.append((short(sp.getCommands()), bp.bounds, _area([(x, -y) for x, y in on])))
        if ch == 'f':
            # the crossbar is the flattest contour; the ridge takes its place, wound like the stem
            bar = min(parts, key=lambda q: q[1][3] - q[1][1])
            stem = max(parts, key=lambda q: q[1][3] - q[1][1])
            parts.remove(bar)
            ridge = stroke_outline([(x + cx, y) for x, y in F_RIDGE], F_RIDGE_W, 1 if stem[2] > 0 else -1)
            r = F_RIDGE_W / 2
            xs, ys = [x + cx for x, _ in F_RIDGE], [y for _, y in F_RIDGE]
            parts.append((ridge, (min(xs) - r, min(ys) - r, max(xs) + r, max(ys) + r), stem[2]))
        for d, b, _ in parts:
            path += d
            bounds = [min(bounds[0], b[0]), min(bounds[1], b[1]), max(bounds[2], b[2]), max(bounds[3], b[3])]
        cx += hmtx[g][0] + track * upm
        prev = g
    return path, bounds


# ---------- Mark: "Doppelgrat", two ridge lines on a 64-unit grid ----------
# A front ridge with a fore-summit and, behind it, a thinner, higher ridge. Round caps and joins; one colour.
RIDGE_BACK = 'M21.57 34.81L33.57 21.61L46.97 35.41'  # left leg parallel to the front ridge with an even gap (1.0); right end shows as a small bump
RIDGE_FRONT = 'M11 48L23 35L28 40L38 29L52 47'
BACK_W, FRONT_W = 6, 8.5
TILE_BG = GREEN                  # app icon: fir green, mark in paper white
TAB_BG, TAB_INK = '#1c1f1e', '#ffffff'  # browser tab: near-black grey, mark in white (same in light and dark mode)
GRAIN_OPACITY = .16


def mark_svg(color):
    """The mark's two strokes (64-unit grid) in one colour."""
    line = 'fill="none" stroke-linecap="round" stroke-linejoin="round"'
    return (f'<path d="{RIDGE_BACK}" {line} stroke="{color}" stroke-width="{BACK_W}"/>'
            f'<path d="{RIDGE_FRONT}" {line} stroke="{color}" stroke-width="{FRONT_W}"/>')


def grain_defs(uid, freq):
    """Fine film grain: grey noise with full alpha, contrast stretched around mid grey (laid over at low opacity)."""
    return (f'<filter id="{uid}n" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">'
            f'<feTurbulence type="fractalNoise" baseFrequency="{freq}" numOctaves="3" seed="11" stitchTiles="stitch"/>'
            '<feColorMatrix type="matrix" values=".33 .33 .33 0 0 .33 .33 .33 0 0 .33 .33 .33 0 0 0 0 0 0 1"/>'
            '<feComponentTransfer><feFuncR type="linear" slope="3" intercept="-1"/><feFuncG type="linear" slope="3" intercept="-1"/>'
            '<feFuncB type="linear" slope="3" intercept="-1"/></feComponentTransfer></filter>')


def tile_svg(bg=TILE_BG, ink=PAPER, inset=0.0, rx=14.0, size=64, grain=0.0, uid='t'):
    """Icon tile: solid background, the mark centred. inset = safe margin in units (maskable icons);
    grain = noise frequency per unit for large raster icons (about one speckle per 1.5 px)."""
    sc = (64 - 2 * inset) / 64
    defs = f'<clipPath id="{uid}c"><rect width="64" height="64" rx="{rx}"/></clipPath>'
    noise = ''
    if grain:
        defs += grain_defs(uid, grain)
        noise = f'<rect width="64" height="64" filter="url(#{uid}n)" opacity="{GRAIN_OPACITY}"/>'
    bg_el = f'<g clip-path="url(#{uid}c)"><rect width="64" height="64" fill="{bg}"/>{noise}</g>'
    m = f'<g transform="translate({inset} {inset}) scale({sc:.4f})">{mark_svg(ink)}</g>' if inset else mark_svg(ink)
    return svg(f'<defs>{defs}</defs>{bg_el}{m}', w=size, h=size)


def tab_svg(rx=14.0, size=64):
    """Favicon: white mark on the near-black grey tile."""
    return tile_svg(TAB_BG, TAB_INK, rx=rx, size=size, uid='f')


def svg(content, vb='0 0 64 64', w=None, h=None):
    size = f' width="{w}" height="{h}"' if w else ''
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}"{size}>{content}</svg>'


def run(*cmd):
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def png(svg_text, out, w, h):
    with tempfile.NamedTemporaryFile('w', suffix='.svg', delete=False) as f:
        f.write(svg_text)
    try:
        run('inkscape', f.name, '--export-type=png', f'--export-filename={out}', f'--export-width={w}', f'--export-height={h}')
        run('magick', str(out), '-strip', '-define', 'png:compression-level=9', str(out))
    finally:
        os.unlink(f.name)


# ---------- real contour lines for the share image ----------
CONTOUR_JS = r"""
const { readFileSync } = require('fs');
const { VectorTile } = require('@mapbox/vector-tile');
const { PbfReader } = require('pbf');
const [dir, z, x0, y0, nx, ny] = process.argv.slice(1).map((v, i) => i ? Number(v) : v);
const out = [];
for (let dx = 0; dx < nx; dx++) for (let dy = 0; dy < ny; dy++) {
  const buf = readFileSync(`${dir}/${z}/${x0 + dx}/${y0 + dy}.pbf`);
  if (!buf.length) continue;
  const l = new VectorTile(new PbfReader(buf)).layers.contours;
  for (let i = 0; i < l.length; i++) {
    const f = l.feature(i);
    for (const ring of f.loadGeometry()) out.push({ major: f.properties.level > 0, pts: ring.map((p) => [dx * 4096 + p.x, dy * 4096 + p.y]) });
  }
}
process.stdout.write(JSON.stringify(out));
"""


def contour_paths(z, x0, y0, nx, ny, scale, ox, oy):
    """Contour lines from nx × ny tiles as two SVG paths (minor, index lines), in image coordinates."""
    d = ROOT / 'public' / 'data' / 'contours'
    res = subprocess.run(['node', '-e', CONTOUR_JS, str(d), str(z), str(x0), str(y0), str(nx), str(ny)],
                         check=True, capture_output=True, text=True, cwd=ROOT,
                         env={**os.environ, 'NODE_PATH': str(ROOT / 'node_modules')})
    minor, major = [], []
    for line in json.loads(res.stdout):
        pts = line['pts'][::2] + ([line['pts'][-1]] if len(line['pts']) % 2 == 0 else [])  # half the points is enough
        if len(pts) < 2:
            continue
        seg = 'M' + ' '.join(f'{ox + px * scale:.1f} {oy + py * scale:.1f}' for px, py in pts)
        (major if line['major'] else minor).append(seg)
    return ''.join(minor), ''.join(major)


def main():
    gabarito = instantiateVariableFont(TTFont(ROOT / 'scripts' / 'fonts' / 'Gabarito-Variable.ttf'), {'wght': 900})
    inter = lambda w: instantiateVariableFont(TTFont(FONTSRC / 'inter' / 'files' / 'inter-latin-wght-normal.woff2'), {'wght': w})
    inter_sb, inter_m = inter(600), inter(500)

    upm, xh = gabarito['head'].unitsPerEm, gabarito['OS/2'].sxHeight
    # Wordmark in font units, baseline at y = upm: viewBox = outline bounds (including the f's ascender)
    wm_path, b = wordmark_outline(gabarito, upm, track=-0.02)
    wm_vb = f'{b[0]:.0f} {b[1]:.0f} {b[2] - b[0]:.0f} {b[3] - b[1]:.0f}'

    # ---- src/lib/brand.ts ----
    ts = f"""// Generated by scripts/brand_assets.py – do not edit by hand.
/** Brand colours: fir green (tile, theme colour) and paper white. */
export const BRAND = {{ green: '{GREEN}', paper: '{PAPER}' }};
/** Mark "Doppelgrat" on a 64-unit grid: a front ridge with a fore-summit and a thinner ridge behind it (round strokes). */
export const MARK = {{ viewBox: '0 0 64 64', back: '{RIDGE_BACK}', front: '{RIDGE_FRONT}', backWidth: {BACK_W}, frontWidth: {FRONT_W} }};
/** Wordmark "firno" (Gabarito Black, SIL OFL 1.1; the f\'s crossbar drawn as a small ridge) as an outline. xHeight in viewBox units → size via the x-height. */
export const WORDMARK = {{ path: '{wm_path}', viewBox: '{wm_vb}', xHeight: {xh} }};
"""
    (ROOT / 'src' / 'lib' / 'brand.ts').write_text(ts)

    # ---- Favicon & app icons ----
    (PUB / 'favicon.svg').write_text(tab_svg())
    # Grain only in the raster icons: frequency per unit = speckle size in px for that output size
    grain = lambda px: round(px / 64 / 1.5, 3)
    png(tile_svg(grain=grain(512)), PUB / 'icon-512.png', 512, 512)
    png(tile_svg(grain=grain(192)), PUB / 'icon-192.png', 192, 192)
    png(tile_svg(rx=0, grain=grain(180)), PUB / 'apple-touch-icon.png', 180, 180)
    png(tile_svg(inset=9, rx=0, grain=grain(512)), PUB / 'icon-maskable-512.png', 512, 512)
    with tempfile.TemporaryDirectory() as d:
        for s in (16, 32, 48):
            png(tab_svg(rx=10 if s == 16 else 14), Path(d) / f'{s}.png', s, s)
        run('magick', *(str(Path(d) / f'{s}.png') for s in (16, 32, 48)), str(PUB / 'favicon.ico'))

    # ---- Link preview image (1200 × 630) ----
    W, H, L = 1200, 630, 88
    # Allgäu main ridge around Oberstdorf (one z11 tile: 100 m lines, 500 m index lines), cropped on the right
    s = 840 / 4096
    minor, major = contour_paths(11, 1082, 717, 1, 1, s, 400, -110)
    # Only the logo (mark + wordmark) and contour lines (owner request 2026-12-07: no tagline, detail text or domain)
    wm_x = 96  # x-height of the wordmark in px
    k = wm_x / xh
    wm_w = (b[2] - b[0]) * k
    unit = 182 * k / FRONT_W               # px per mark unit: front ridge as thick as the wordmark's stems
    mx, my, mw, mh = 6.5, 18, 50, 34.5     # mark content box in its 64 grid
    gap = 0.16 * (b[3] - b[1]) * k
    ty = H / 2 - (b[1] + b[3]) / 2 * k     # wordmark vertically centred
    base = ty + upm * k                    # baseline in px
    mark = (f'<g transform="translate({L - mx * unit:.1f} {base + 0.02 * (b[3] - b[1]) * k - (my + mh) * unit:.1f}) scale({unit:.4f})">'
            f'{mark_svg(INK)}</g>')
    wm_left = L + mw * unit + gap
    og = svg(
        '<defs><linearGradient id="fade" x1="0" x2="1"><stop offset=".50" stop-color="#fff" stop-opacity="0"/><stop offset=".85" stop-color="#fff"/></linearGradient>'
        f'<mask id="m"><rect width="{W}" height="{H}" fill="url(#fade)"/></mask></defs>'
        f'<rect width="{W}" height="{H}" fill="{PAPER}"/>'
        f'<g mask="url(#m)" fill="none" stroke="{GREEN}" stroke-linejoin="round" stroke-linecap="round">'
        f'<path d="{minor}" stroke-width="1.2" stroke-opacity=".26"/><path d="{major}" stroke-width="2.2" stroke-opacity=".42"/></g>'
        f'{mark}<path transform="translate({wm_left - b[0] * k:.1f} {ty:.1f}) scale({k:.5f})" d="{wm_path}" fill="{INK}"/>',
        vb=f'0 0 {W} {H}', w=W, h=H)
    with tempfile.TemporaryDirectory() as d:
        png(og, Path(d) / 'og.png', W, H)
        run('magick', str(Path(d) / 'og.png'), '-sampling-factor', '4:4:4', '-quality', '88', '-strip', str(PUB / 'og-image.jpg'))

    # Static Gabarito instance for the server-rendered previews of shared tours (resvg, functions/)
    title_font = instantiateVariableFont(TTFont(ROOT / 'scripts' / 'fonts' / 'Gabarito-Variable.ttf'), {'wght': 800}, updateFontNames=True)
    title_font.save(ROOT / 'scripts' / 'fonts' / 'Gabarito-ExtraBold.ttf')

    print(f'Logo {wm_left + wm_w - L:.0f} px wide in share image · files written to public/, src/lib/brand.ts, scripts/fonts/')


if __name__ == '__main__':
    main()
