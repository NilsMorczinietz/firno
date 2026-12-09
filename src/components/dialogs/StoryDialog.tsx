// "Story-Bild": a share image of a done tour for Instagram/WhatsApp stories or posts – route, figures, elevation
// profile and the firno signature on a map, satellite, alpenglow or own-photo background, or as a transparent
// sticker. Everything is drawn on the device; photos never leave it.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Share2, Download, Copy, ImagePlus } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Modal, Seg, Spinner, Alert } from '../ui';
import { useApp, toast } from '../../store/app';
import { analysisOf } from '../../hooks';
import { ACTIVITIES } from '../../lib/model';
import { dateLong } from '../../lib/format';
import { safeFileName } from '../../lib/gpx';
import { downloadBlob } from '../../lib/download';
import { friendlyError } from '../../lib/net';
import { drawStory, storyLayout, defaultColor, STORY_SIZES, STORY_COLORS, type StoryBg, type StoryData, type StoryFormat, type StoryShow, type StoryStat, type StoryBackground } from '../../lib/storyCard';

const BGS: { id: StoryBg; label: string }[] = [
  { id: 'map', label: 'Karte' },
  { id: 'aerial', label: 'Satellit' },
  { id: 'profile', label: 'Abendrot' },
  { id: 'photo', label: 'Eigenes Foto' },
  { id: 'clear', label: 'Transparent' },
];
const nf = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
/** typographic minus for temperatures */
const nf0 = { format: (v: number) => nf.format(v).replace('-', '−') };
const nf1 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function hm(s: number): { value: string; unit: string } {
  const m = Math.round(s / 60);
  return m < 60 ? { value: String(m), unit: 'min' } : { value: `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`, unit: 'h' };
}

export function StoryDialog() {
  const s = useApp(useShallow((st) => ({ tracks: st.tracks, selectedId: st.selectedId, points: st.selectedPoints, close: st.closeDialog })));
  const t = s.tracks.find((x) => x.id === s.selectedId) ?? null;

  // Tour data for the card
  const data = useMemo<StoryData | null>(() => {
    if (!t || !s.points || s.points.length < 2) return null;
    const a = analysisOf(s.points);
    const step = Math.max(1, Math.ceil(a.points.length / 1500));
    const route = a.points.filter((_, k) => k % step === 0 || k === a.points.length - 1).map((p) => [p.lon, p.lat] as [number, number]);
    const total = a.cum[a.cum.length - 1];
    const profile: { d: number; e: number }[] = [];
    let j = 0, last = a.ele.find((e) => e != null) ?? 0;
    for (let k = 0; k <= 200; k++) {
      const d = (k / 200) * total;
      while (j < a.cum.length - 1 && a.cum[j] < d) j++;
      last = a.ele[j] ?? last;
      profile.push({ d, e: last });
    }
    let pi = -1;
    a.ele.forEach((e, k) => { if (e != null && (pi < 0 || e > a.ele[pi]!)) pi = k; });
    const st = t.stats;
    const stats: StoryStat[] = [
      st.distance >= 1000 ? { label: 'Strecke', value: nf1.format(st.distance / 1000), unit: 'km' } : { label: 'Strecke', value: nf0.format(st.distance), unit: 'm' },
      { label: 'Aufstieg', value: nf0.format(st.ascent), unit: 'm' },
    ];
    const time = st.totalTime ?? st.movingTime;
    if (time) stats.push({ label: 'Zeit', ...hm(time) });
    else stats.push({ label: 'Abstieg', value: nf0.format(st.descent), unit: 'm' });
    if (st.maxEle != null) stats.push({ label: 'Höchster Punkt', value: nf0.format(st.maxEle), unit: 'm' });
    const c = t.conditions?.status === 'done' ? t.conditions : null;
    const cond = [
      c?.avalanche?.level ? `Lawinenstufe ${c.avalanche.level}` : '',
      c?.weather?.tmax != null ? `${nf0.format(c.weather.tmin ?? c.weather.tmax)} bis ${nf0.format(c.weather.tmax)} °C` : '',
      c?.weather?.snow && c.weather.snow >= 1 ? `${nf0.format(c.weather.snow)} cm Neuschnee` : '',
    ].filter(Boolean).join(' · ');
    const activity = ACTIVITIES.find((x) => x.id === t.activity)?.label ?? '';
    return {
      name: t.name, sub: [dateLong(t.date), activity].filter(Boolean).join(' · '), conditions: cond || null, route, profile, stats,
      peak: pi >= 0 ? { lon: a.points[pi].lon, lat: a.points[pi].lat, ele: a.ele[pi]! } : null,
    };
  }, [t, s.points]);

  const [format, setFormat] = useState<StoryFormat>('story');
  const [bg, setBg] = useState<StoryBg>('map');
  const [show, setShow] = useState<StoryShow>({ route: true, profile: true, stats: true, title: true, conditions: true });
  const [color, setColor] = useState<string | null>(null); // null = suits the background
  const [darkInk, setDarkInk] = useState(false);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [mapBg, setMapBg] = useState<{ key: string; bg: StoryBackground } | null>(null);
  const [mapErr, setMapErr] = useState<string | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mapCache = useRef(new Map<string, StoryBackground>());

  useEffect(() => {
    let alive = true;
    Promise.all(['500', '600', '700', '800'].map((w) => document.fonts.load(`${w} 40px "Inter Variable"`))).catch(() => {}).then(() => alive && setFontsReady(true));
    return () => { alive = false; };
  }, []);

  // Map backgrounds depend on format, background and the free space for the route
  const isMap = bg === 'map' || bg === 'aerial';
  const L = storyLayout(format, show, !!data?.conditions);
  const mapKey = `${format}|${bg}|${L.routeBox.join(',')}`;
  useEffect(() => {
    if (!isMap || !data) return;
    const hit = mapCache.current.get(mapKey);
    if (hit) { setMapBg({ key: mapKey, bg: hit }); return; }
    // Only one offscreen map at a time: a render that is no longer wanted is stopped, not left to compete
    const ctl = new AbortController();
    setMapErr(null);
    const [W, H] = STORY_SIZES[format];
    import('../../map/storyMap')
      .then((m) => m.renderStoryMap({ width: W, height: H, basemap: bg === 'aerial' ? 'satellite' : 'light', route: data.route, peak: data.peak ? [data.peak.lon, data.peak.lat] : null, box: L.routeBox, signal: ctl.signal }))
      .then((r) => {
        const b: StoryBackground = { image: r.image, projected: { route: r.route, peak: r.peak } };
        mapCache.current.set(mapKey, b);
        if (!ctl.signal.aborted) setMapBg({ key: mapKey, bg: b });
      })
      .catch((e) => !ctl.signal.aborted && setMapErr(friendlyError(e, 'Die Karte konnte nicht geladen werden.')));
    return () => ctl.abort();
  }, [mapKey, isMap, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const mapReady = !isMap || mapBg?.key === mapKey;
  const routeColor = color ?? defaultColor(bg);
  const custom = !!color && !STORY_COLORS.some((c) => c.color === color);
  // Draw
  useEffect(() => {
    const c = canvas.current;
    if (!c || !data || !fontsReady || !mapReady) return;
    const [W, H] = STORY_SIZES[format];
    c.width = W; c.height = H;
    const back: StoryBackground = isMap ? mapBg!.bg : bg === 'photo' && photo ? { image: photo } : {};
    drawStory(c.getContext('2d')!, data, { format, bg, show, color: routeColor, darkInk }, back);
  }, [data, fontsReady, mapReady, mapBg, format, bg, show, routeColor, darkInk, photo, isMap]);

  const pickPhoto = async (f: File | undefined) => {
    if (!f) return;
    try { setPhoto(await createImageBitmap(f, { imageOrientation: 'from-image' })); setBg('photo'); }
    catch { toast({ kind: 'error', text: 'Das Foto konnte nicht geöffnet werden.' }); }
  };

  const ready = !!data && fontsReady && mapReady && (bg !== 'photo' || !!photo);
  const png = bg === 'clear';
  const fileName = `${safeFileName(t?.name ?? 'tour')}-firno.${png ? 'png' : 'jpg'}`;
  const blob = (type = png ? 'image/png' : 'image/jpeg') => new Promise<Blob>((res, rej) => canvas.current!.toBlob((b) => (b ? res(b) : rej(new Error('Bild konnte nicht erzeugt werden'))), type, 0.92));
  const canShareFiles = typeof navigator !== 'undefined' && !!navigator.canShare && navigator.canShare({ files: [new File([new Blob()], 'x.png', { type: 'image/png' })] });
  const canCopy = typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;

  const share = async () => {
    setBusy('share');
    try {
      const b = await blob();
      const file = new File([b], fileName, { type: b.type });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: t?.name });
      else { downloadBlob(b, fileName); toast({ kind: 'success', text: 'Bild wird heruntergeladen.' }); }
    } catch (e) { if ((e as Error).name !== 'AbortError') toast({ kind: 'error', text: friendlyError(e, 'Teilen nicht möglich.') }); }
    finally { setBusy(null); }
  };
  const download = async () => {
    setBusy('dl');
    try { downloadBlob(await blob(), fileName); toast({ kind: 'success', text: 'Bild wird heruntergeladen.' }); }
    catch (e) { toast({ kind: 'error', text: friendlyError(e) }); }
    finally { setBusy(null); }
  };
  const copy = async () => {
    setBusy('copy');
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob('image/png') })]); toast({ kind: 'success', text: 'Bild kopiert – in der Story einfügen.' }); }
    catch { toast({ kind: 'warn', text: 'Kopieren wird hier nicht unterstützt – bitte herunterladen.' }); }
    finally { setBusy(null); }
  };

  const toggle = (k: keyof StoryShow) => setShow((v) => ({ ...v, [k]: !v[k] }));
  const [W, H] = STORY_SIZES[format];

  return (
    <Modal title="Story-Bild" onClose={s.close} wide footer={
      <>
        {canShareFiles && <button type="button" className="btn primary" disabled={!ready || !!busy} onClick={share}>{busy === 'share' ? <Spinner size={16} /> : <Share2 size={18} />} Teilen</button>}
        <button type="button" className={`btn${canShareFiles ? '' : ' primary'}`} disabled={!ready || !!busy} onClick={download}>{busy === 'dl' ? <Spinner size={16} /> : <Download size={18} />} Herunterladen</button>
        {canCopy && <button type="button" className="btn" disabled={!ready || !!busy} onClick={copy}>{busy === 'copy' ? <Spinner size={16} /> : <Copy size={18} />} Kopieren</button>}
      </>
    }>
      {!data ? <div className="small muted" style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Spinner size={16} /> Tour wird geladen …</div> : (
        <div className="story-grid">
          <div className={`story-preview${bg === 'clear' ? ' clear' : ''}`} style={{ aspectRatio: `${W} / ${H}` }}>
            <canvas ref={canvas} width={W} height={H} aria-label={`Vorschau: ${t?.name}`} role="img" />
            {!mapReady && !mapErr && <div className="story-wait"><Spinner size={22} /> Karte wird geladen …</div>}
            {bg === 'photo' && !photo && <button type="button" className="story-wait btn" onClick={() => fileInput.current?.click()}><ImagePlus size={20} /> Foto wählen</button>}
          </div>
          <div className="story-opts">
            {mapErr && isMap && <Alert kind="warn">{mapErr}</Alert>}
            <div className="field"><span>Format</span><Seg<StoryFormat> label="Format" value={format} onChange={setFormat} options={[{ id: 'story', label: 'Story 9:16' }, { id: 'post', label: 'Beitrag 4:5' }, { id: 'square', label: 'Quadrat' }]} /></div>
            <div className="field"><span>Hintergrund</span>
              <div className="story-chips" role="group" aria-label="Hintergrund">
                {BGS.map((b) => <button key={b.id} type="button" className="story-chip" aria-pressed={bg === b.id} onClick={() => { setBg(b.id); if (b.id === 'photo' && !photo) fileInput.current?.click(); }}>{b.label}</button>)}
              </div>
            </div>
            {bg === 'photo' && <button type="button" className="btn sm" onClick={() => fileInput.current?.click()}><ImagePlus size={16} /> {photo ? 'Anderes Foto' : 'Foto wählen'}</button>}
            {bg === 'clear' && <label className="story-check"><input type="checkbox" className="check" checked={darkInk} onChange={(e) => setDarkInk(e.target.checked)} /> Dunkle Schrift (für helle Fotos)</label>}
            <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
            <div className="field"><span>Inhalt</span>
              <div className="story-checks">
                <label className="story-check"><input type="checkbox" className="check" checked={show.route} onChange={() => toggle('route')} /> Route</label>
                <label className="story-check"><input type="checkbox" className="check" checked={show.title} onChange={() => toggle('title')} /> Name &amp; Datum</label>
                <label className="story-check"><input type="checkbox" className="check" checked={show.stats} onChange={() => toggle('stats')} /> Werte</label>
                <label className="story-check"><input type="checkbox" className="check" checked={show.profile} onChange={() => toggle('profile')} /> Höhenprofil</label>
                {data.conditions && <label className="story-check"><input type="checkbox" className="check" checked={show.conditions} disabled={!show.title} onChange={() => toggle('conditions')} /> Bedingungen</label>}
              </div>
            </div>
            <div className="field"><span>Farbe der Route</span>
              <div className="story-swatches" role="group" aria-label="Farbe der Route">
                {STORY_COLORS.map((c) => <button key={c.id} type="button" aria-label={c.label} title={c.label} aria-pressed={routeColor === c.color} style={{ background: c.color }} onClick={() => setColor(c.color)} />)}
                <label className={`story-custom${custom ? ' on' : ''}`} title="Eigene Farbe" style={custom ? { background: routeColor } : undefined}>
                  <input type="color" aria-label="Eigene Farbe" value={routeColor} onChange={(e) => setColor(e.target.value)} />
                </label>
              </div>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              {canShareFiles ? '„Teilen“ öffnet z. B. Instagram, WhatsApp oder Signal.' : 'Bild herunterladen und in Instagram, WhatsApp & Co. hochladen.'}
              {bg === 'clear' ? ' „Transparent“ ist ein Sticker: in der Instagram-Story über dein Foto legen (Bild kopieren und in der Story einfügen).' : ''}
              {bg === 'photo' ? ' Dein Foto bleibt auf dem Gerät.' : ''}
            </p>
          </div>
        </div>
      )}
    </Modal>
  );
}
