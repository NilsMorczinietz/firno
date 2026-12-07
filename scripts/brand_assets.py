#!/usr/bin/env python3
"""Firno brand: generates all logo files from a single source.

  Wordmark     lowercase "firno" in Gloock (Duarte Pires, SIL OFL 1.1) with fi ligature, as outlines, no web font needed
  Monogram     the "f" from the same face in paper white on the header gradient (petrol → mint → gold, softly blurred)
  Share image  calm paper white, real contour lines (Höfats/Oytal, from public/data/contours) and the wordmark

Generates:
  src/lib/brand.ts                      Geometry for the React logo, splash screen (vite.config.ts) and PDF export
  public/favicon.svg, favicon.ico       Browser tab
  public/icon-192.png, icon-512.png     App icon (PWA)
  public/icon-maskable-512.png          App icon with safe zone (Android)
  public/apple-touch-icon.png           iOS home screen (180 px, full-bleed, iOS rounds it itself)
  public/og-image.jpg                   Link preview image (1200 × 630)

Usage:    python3 scripts/brand_assets.py
Requires: fonttools + brotli (pip install --user fonttools brotli), inkscape, ImageMagick (magick), node
          (contour lines for the share image; run `npm run data:contours` once beforehand).
"""

import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
PUB = ROOT / 'public'
FONTSRC = ROOT / 'node_modules' / '@fontsource-variable'

GREEN = '#17322b'   # Fir green: icon tile, theme color
PAPER = '#f4f0e6'   # Paper white: monogram on green, share image background
INK = '#17322b'
MUTED = '#5d6b64'
WORD = 'firno'


# ---------- Text as outlines ----------
def ligatures(font):
    """Two-glyph ligatures from GSUB ('liga' only), e.g. f+i → fi. Other substitutions (Gloock: none,
    Newsreader e.g. "No" → №) are deliberately left out."""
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


# ---------- Monogram: "f" on a 64-unit grid ----------
def monogram(font, box=64.0, fill_h=0.70):
    """Centered "f": height = fill_h × box, horizontally by the glyph center, vertically optically a little above center."""
    gs = font.getGlyphSet()
    g = font.getBestCmap()[ord('f')]
    bp = BoundsPen(gs); gs[g].draw(bp)
    x0, y0, x1, y1 = bp.bounds
    k = box * fill_h / (y1 - y0)
    tx = box / 2 - (x0 + x1) / 2 * k
    ty = box / 2 + (y1 - y0) * k / 2 - 0.01 * box  # baseline (glyph sits on y0 = 0)
    pen = SVGPathPen(gs)
    gs[g].draw(TransformPen(pen, (k, 0, 0, -k, tx, ty + y0 * k)))
    return short(pen.getCommands())


# Background like the app header (app.css: .top-bg): dark petrol top left, mint and gold softly
# blurred toward the bottom right. The "f" sits in the dark part so it stays legible.
TILE_STOPS = [(0, '#142a24'), (.40, '#1d4f43'), (.62, '#2a6656'), (.80, '#5f9d80'), (1, '#c9b878')]
BLOBS = [  # (cx, cy, rx, ry, color, opacity), like the three blurred blobs in the header
    (60, 62, 17, 14, '#cfa65a', .80),   # Gold
    (66, 24, 10, 24, '#86cfa9', .70),   # Mint
    (2, 0, 28, 30, '#1f5f50', .55),     # Petrol
]


def tile_bg(uid, rx):
    stops = ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in TILE_STOPS)
    clip = f'<clipPath id="{uid}c"><rect width="64" height="64" rx="{rx}"/></clipPath>' if rx else f'<clipPath id="{uid}c"><rect width="64" height="64"/></clipPath>'
    defs = (f'<linearGradient id="{uid}g" x1="0" y1="0" x2="1" y2="1">{stops}</linearGradient>'
            f'<filter id="{uid}b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7"/></filter>{clip}')
    blobs = ''.join(f'<ellipse cx="{cx}" cy="{cy}" rx="{rx_}" ry="{ry}" fill="{c}" opacity="{o}"/>' for cx, cy, rx_, ry, c, o in BLOBS)
    return defs, f'<g clip-path="url(#{uid}c)"><rect width="64" height="64" fill="url(#{uid}g)"/><g filter="url(#{uid}b)">{blobs}</g></g>'


def tile_svg(f_path, inset=0.0, rx=14.0, size=64, bold=0.0, uid='t'):
    """Tile: gradient like the header, "f" in paper white. inset = safe margin in units (maskable icons)."""
    s = (64 - 2 * inset) / 64
    defs, bg = tile_bg(uid, rx)
    stroke = f' stroke="{PAPER}" stroke-width="{bold}" stroke-linejoin="round"' if bold else ''
    g = f'<path transform="translate({inset} {inset}) scale({s:.4f})" d="{f_path}" fill="{PAPER}"/>' if inset else f'<path d="{f_path}" fill="{PAPER}"{stroke}/>'
    return svg(f'<defs>{defs}</defs>{bg}{g}', w=size, h=size)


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
    gloock = TTFont(ROOT / 'scripts' / 'fonts' / 'Gloock-Regular.ttf')
    inter = lambda w: instantiateVariableFont(TTFont(FONTSRC / 'inter' / 'files' / 'inter-latin-wght-normal.woff2'), {'wght': w})
    inter_sb, inter_m = inter(600), inter(500)

    upm, xh = gloock['head'].unitsPerEm, gloock['OS/2'].sxHeight
    # Wordmark in font units, baseline at y = upm: viewBox = outline bounds (including the f's ascender)
    wm_path, _, b = outline(gloock, WORD, upm, baseline=upm, track=-0.005)
    wm_vb = f'{b[0]:.0f} {b[1]:.0f} {b[2] - b[0]:.0f} {b[3] - b[1]:.0f}'
    f_path = monogram(gloock)

    # ---- src/lib/brand.ts ----
    ts = f"""// Generated by scripts/brand_assets.py – do not edit by hand.
/** Brand colours: fir green (tile, theme colour) and paper white. */
export const BRAND = {{ green: '{GREEN}', paper: '{PAPER}' }};
/** Mark: "f" from Gloock on a 64-unit grid, in paper white on a fir-green tile (rx 14). */
export const MONOGRAM = '{f_path}';
/** Wordmark "firno" (Gloock, SIL OFL 1.1, fi ligature) as an outline. xHeight in viewBox units → size via the x-height. */
export const WORDMARK = {{ path: '{wm_path}', viewBox: '{wm_vb}', xHeight: {xh} }};
"""
    (ROOT / 'src' / 'lib' / 'brand.ts').write_text(ts)

    # ---- Favicon & app icons ----
    rounded = tile_svg(f_path)
    (PUB / 'favicon.svg').write_text(rounded)
    png(rounded, PUB / 'icon-512.png', 512, 512)
    png(rounded, PUB / 'icon-192.png', 192, 192)
    png(tile_svg(f_path, rx=0), PUB / 'apple-touch-icon.png', 180, 180)
    png(tile_svg(f_path, inset=9, rx=0), PUB / 'icon-maskable-512.png', 512, 512)
    with tempfile.TemporaryDirectory() as d:
        # Small sizes: slightly larger "f" so it doesn't blur at 16 px
        small = tile_svg(monogram(gloock, fill_h=0.80), rx=10, bold=3.2)  # thicken hairlines
        for s in (16, 32, 48):
            png(small if s < 48 else rounded, Path(d) / f'{s}.png', s, s)
        run('magick', *(str(Path(d) / f'{s}.png') for s in (16, 32, 48)), str(PUB / 'favicon.ico'))

    # ---- Link preview image (1200 × 630) ----
    W, H, L = 1200, 630, 88
    # Allgäu main ridge around Oberstdorf (one z11 tile: 100 m lines, 500 m index lines), cropped on the right
    s = 840 / 4096
    minor, major = contour_paths(11, 1082, 717, 1, 1, s, 400, -110)
    # Only wordmark + contour lines (owner request 2026-12-07: no tagline, detail text or domain)
    wm_x = 120  # x-height of the wordmark in px
    k = wm_x / xh
    wm_w = (b[2] - b[0]) * k
    ty = H / 2 - (b[1] + b[3]) / 2 * k  # outline vertically centered
    og = svg(
        '<defs><linearGradient id="fade" x1="0" x2="1"><stop offset=".40" stop-color="#fff" stop-opacity="0"/><stop offset=".78" stop-color="#fff"/></linearGradient>'
        f'<mask id="m"><rect width="{W}" height="{H}" fill="url(#fade)"/></mask></defs>'
        f'<rect width="{W}" height="{H}" fill="{PAPER}"/>'
        f'<g mask="url(#m)" fill="none" stroke="{GREEN}" stroke-linejoin="round" stroke-linecap="round">'
        f'<path d="{minor}" stroke-width="1.2" stroke-opacity=".26"/><path d="{major}" stroke-width="2.2" stroke-opacity=".42"/></g>'
        f'<path transform="translate({L - b[0] * k:.1f} {ty:.1f}) scale({k:.5f})" d="{wm_path}" fill="{INK}"/>',
        vb=f'0 0 {W} {H}', w=W, h=H)
    with tempfile.TemporaryDirectory() as d:
        png(og, Path(d) / 'og.png', W, H)
        run('magick', str(Path(d) / 'og.png'), '-sampling-factor', '4:4:4', '-quality', '88', '-strip', str(PUB / 'og-image.jpg'))

    print(f'Wordmark {wm_w:.0f} px wide in share image · files written to public/ and src/lib/brand.ts')


if __name__ == '__main__':
    main()
