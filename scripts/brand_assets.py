#!/usr/bin/env python3
"""Firno-Marke: erzeugt alle Logo-Dateien aus einer Quelle.

  Schriftzug  „firno“ klein in Gloock (Duarte Pires, SIL OFL 1.1) mit fi-Ligatur – als Umriss, keine Webschrift nötig
  Zeichen     das „f“ desselben Schnitts in Papierweiß auf dem Verlauf der Kopfleiste (Petrol → Mint → Gold, weich verschwommen)
  Teilen-Bild ruhiges Papierweiß, echte Höhenlinien (Höfats/Oytal, aus public/data/contours) und der Schriftzug

Erzeugt:
  src/lib/brand.ts                      Geometrie für React-Logo, Startbild (vite.config.ts) und PDF-Export
  public/favicon.svg, favicon.ico       Browser-Tab
  public/icon-192.png, icon-512.png     App-Symbol (PWA)
  public/icon-maskable-512.png          App-Symbol mit Schutzzone (Android)
  public/apple-touch-icon.png           iOS-Startbildschirm (180 px, randlos – iOS rundet selbst)
  public/og-image.jpg                   Vorschaubild beim Teilen (1200 × 630)

Aufruf:  python3 scripts/brand_assets.py
Braucht: fonttools + brotli (pip install --user fonttools brotli), inkscape, ImageMagick (magick), node
         (Höhenlinien fürs Teilen-Bild; vorher einmal `npm run data:contours`).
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

GREEN = '#17322b'   # Tannengrün: Kachel, Themenfarbe
PAPER = '#f4f0e6'   # Papierweiß: Zeichen auf Grün, Grund des Teilen-Bilds
INK = '#17322b'
MUTED = '#5d6b64'
WORD = 'firno'


# ---------- Schrift als Umriss ----------
def ligatures(font):
    """Zweier-Ligaturen aus GSUB (nur 'liga'), z. B. f+i → fi. Andere Ersetzungen (Gloock: keine,
    Newsreader z. B. „No“ → №) bleiben bewusst außen vor."""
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
    """Einfaches Paar-Kerning aus GPOS (Format 1 und 2) – reicht für Überschriften."""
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
    """Text als SVG-Pfad (absolute Koordinaten). Gibt (pfad, breite, bounds) zurück."""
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


# ---------- Zeichen: „f“ im 64er-Raster ----------
def monogram(font, box=64.0, fill_h=0.70):
    """„f“ zentriert: Höhe = fill_h × box, waagerecht nach der Glyphenmitte, senkrecht optisch etwas über der Mitte."""
    gs = font.getGlyphSet()
    g = font.getBestCmap()[ord('f')]
    bp = BoundsPen(gs); gs[g].draw(bp)
    x0, y0, x1, y1 = bp.bounds
    k = box * fill_h / (y1 - y0)
    tx = box / 2 - (x0 + x1) / 2 * k
    ty = box / 2 + (y1 - y0) * k / 2 - 0.01 * box  # Grundlinie (Glyphe steht auf y0 = 0)
    pen = SVGPathPen(gs)
    gs[g].draw(TransformPen(pen, (k, 0, 0, -k, tx, ty + y0 * k)))
    return short(pen.getCommands())


# Hintergrund wie die Kopfleiste der App (app.css: .top-bg): dunkles Petrol links oben, Mint und Gold weich
# verschwommen nach rechts unten. Das „f“ steht im dunklen Teil, damit es lesbar bleibt.
TILE_STOPS = [(0, '#142a24'), (.40, '#1d4f43'), (.62, '#2a6656'), (.80, '#5f9d80'), (1, '#c9b878')]
BLOBS = [  # (cx, cy, rx, ry, Farbe, Deckkraft) – wie die drei unscharfen Flecken der Kopfleiste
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
    """Kachel: Verlauf wie die Kopfleiste, „f“ in Papierweiß. inset = Schutzrand in Einheiten (maskierbare Symbole)."""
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


# ---------- echte Höhenlinien fürs Teilen-Bild ----------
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
    """Höhenlinien von nx × ny Kacheln als zwei SVG-Pfade (normale, Zähllinien), in Bildkoordinaten."""
    d = ROOT / 'public' / 'data' / 'contours'
    res = subprocess.run(['node', '-e', CONTOUR_JS, str(d), str(z), str(x0), str(y0), str(nx), str(ny)],
                         check=True, capture_output=True, text=True, cwd=ROOT,
                         env={**os.environ, 'NODE_PATH': str(ROOT / 'node_modules')})
    minor, major = [], []
    for line in json.loads(res.stdout):
        pts = line['pts'][::2] + ([line['pts'][-1]] if len(line['pts']) % 2 == 0 else [])  # halbe Punktzahl reicht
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
    # Schriftzug in Schrift-Einheiten, Grundlinie bei y = upm: viewBox = Umriss (mit Oberlänge des f)
    wm_path, _, b = outline(gloock, WORD, upm, baseline=upm, track=-0.005)
    wm_vb = f'{b[0]:.0f} {b[1]:.0f} {b[2] - b[0]:.0f} {b[3] - b[1]:.0f}'
    f_path = monogram(gloock)

    # ---- src/lib/brand.ts ----
    ts = f"""// Erzeugt von scripts/brand_assets.py – nicht von Hand ändern.
/** Farben der Marke: Tannengrün (Kachel, Themenfarbe) und Papierweiß. */
export const BRAND = {{ green: '{GREEN}', paper: '{PAPER}' }};
/** Zeichen: „f“ aus Gloock im 64er-Raster, auf einer tannengrünen Kachel (rx 14) in Papierweiß. */
export const MONOGRAM = '{f_path}';
/** Schriftzug „firno“ (Gloock, SIL OFL 1.1, fi-Ligatur) als Umriss. xHeight in viewBox-Einheiten → Größe über die x-Höhe. */
export const WORDMARK = {{ path: '{wm_path}', viewBox: '{wm_vb}', xHeight: {xh} }};
"""
    (ROOT / 'src' / 'lib' / 'brand.ts').write_text(ts)

    # ---- Favicon & App-Symbole ----
    rounded = tile_svg(f_path)
    (PUB / 'favicon.svg').write_text(rounded)
    png(rounded, PUB / 'icon-512.png', 512, 512)
    png(rounded, PUB / 'icon-192.png', 192, 192)
    png(tile_svg(f_path, rx=0), PUB / 'apple-touch-icon.png', 180, 180)
    png(tile_svg(f_path, inset=9, rx=0), PUB / 'icon-maskable-512.png', 512, 512)
    with tempfile.TemporaryDirectory() as d:
        # Kleine Größen: „f“ etwas größer, damit es bei 16 px nicht verschwimmt
        small = tile_svg(monogram(gloock, fill_h=0.80), rx=10, bold=3.2)  # Haarstriche verstärken
        for s in (16, 32, 48):
            png(small if s < 48 else rounded, Path(d) / f'{s}.png', s, s)
        run('magick', *(str(Path(d) / f'{s}.png') for s in (16, 32, 48)), str(PUB / 'favicon.ico'))

    # ---- Vorschaubild zum Teilen (1200 × 630) ----
    W, H, L = 1200, 630, 88
    # Allgäuer Hauptkamm um Oberstdorf (eine z11-Kachel: 100-m-Linien, 500-m-Zähllinien), rechts angeschnitten
    s = 840 / 4096
    minor, major = contour_paths(11, 1082, 717, 1, 1, s, 400, -110)
    # Nur Schriftzug + Höhenlinien (Nutzerwunsch 07.12.2026: ohne Unterzeile, Detailtext und Domain)
    wm_x = 120  # x-Höhe des Schriftzugs in px
    k = wm_x / xh
    wm_w = (b[2] - b[0]) * k
    ty = H / 2 - (b[1] + b[3]) / 2 * k  # Umriss senkrecht mittig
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

    print(f'Schriftzug {wm_w:.0f} px breit im Teilen-Bild · Dateien in public/ und src/lib/brand.ts geschrieben')


if __name__ == '__main__':
    main()
