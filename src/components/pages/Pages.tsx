import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, LogOut, Download, PauseCircle, Trash2, MailCheck, Save, ShieldCheck, Search } from 'lucide-react';
import { zipSync, strToU8 } from 'fflate';
import { useApp, toast, type Theme } from '../../store/app';
import { Alert, Spinner, InfoTip, Seg, Wordmark } from '../ui';
import { saveProfile, pauseAccount, loadGeometry, DEFAULT_SETTINGS, type UserSettings } from '../../services/db';
import { signOut, deleteAccount, resendVerification } from '../../services/auth';
import { CONDITIONS, ACTIVITIES, type Condition, type Activity } from '../../lib/model';
import { toGpx, safeFileName } from '../../lib/gpx';
import { downloadBlob } from '../../lib/download';
import { friendlyError } from '../../lib/net';
import { dateLong, plural } from '../../lib/format';
import { AVALANCHE_SECTIONS } from './AvalancheGuide';

function Page({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  const navigate = useApp((s) => s.navigate);
  return (
    <main className="page" aria-labelledby="page-title">
      <div className="page-inner">
        <button type="button" className="btn ghost sm back" onClick={() => (history.length > 1 ? history.back() : navigate('/'))}><ArrowLeft size={18} /> Zur Karte</button>
        <h1 id="page-title">{title}</h1>
        {lead && <p className="muted" style={{ fontSize: 17, marginTop: 0 }}>{lead}</p>}
        {children}
      </div>
      <PageFooter />
    </main>
  );
}

export function PageFooter() {
  const navigate = useApp((s) => s.navigate);
  const link = (p: string, l: string) => <a href={p} onClick={(e) => { e.preventDefault(); navigate(p); }}>{l}</a>;
  return (
    <footer className="page-foot">
      <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6 }}><Wordmark xHeight={8} /> <span>© {new Date().getFullYear()}</span></span>
      {link('/', 'Karte')}{link('/hilfe', 'Hilfe')}{link('/impressum', 'Impressum')}{link('/datenschutz', 'Datenschutz')}{link('/quellen', 'Quellen & Lizenzen')}
    </footer>
  );
}

/** Placeholders the operator must fill in before going live. */

// ---------------------------------------------------------------- Account
export function AccountPage() {
  const s = useApp();
  const u = s.user;
  const [name, setName] = useState(s.profile?.displayName ?? '');
  const [settings, setSettings] = useState<UserSettings>(s.profile?.settings ?? DEFAULT_SETTINGS);
  const [busy, setBusy] = useState<string | null>(null);
  // Other people's tours shared with me don't belong to my account (export, pausing, deleting, counters).
  const ownTracks = s.tracks.filter((t) => !t.ownerUid || t.ownerUid === s.user?.uid);
  const [err, setErr] = useState<string | null>(null);
  // The profile may only arrive after the first render (direct visit to /konto) – fill the form then.
  const loadedAt = s.profile?.updatedAt;
  useEffect(() => {
    if (!s.profile) return;
    setName(s.profile.displayName);
    setSettings(s.profile.settings);
  }, [loadedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s.authReady) return <Page title="Konto"><Spinner /></Page>;
  if (!u) return (
    <Page title="Konto" lead="Mit einem Konto speicherst du Touren, lernst dein persönliches Tempo und teilst Touren per Link.">
      <button type="button" className="btn primary" onClick={() => s.openDialog({ type: 'auth' })}>Anmelden oder registrieren</button>
    </Page>
  );

  const dirty = name.trim() !== (s.profile?.displayName ?? '') || JSON.stringify(settings) !== JSON.stringify(s.profile?.settings ?? DEFAULT_SETTINGS);
  const save = async () => {
    if (!name.trim()) { setErr('Bitte gib einen Namen ein.'); return; }
    setBusy('save'); setErr(null);
    try {
      await saveProfile(u.uid, { displayName: name.trim(), settings });
      s.setProfile({ ...(s.profile ?? { status: 'active', createdAt: Date.now(), updatedAt: Date.now() }), displayName: name.trim(), settings, updatedAt: Date.now() });
      s.setTheme(settings.theme);
      toast({ kind: 'success', text: 'Einstellungen gespeichert.' });
    } catch (e) { setErr(friendlyError(e)); }
    setBusy(null);
  };

  const exportAll = async () => {
    setBusy('export'); setErr(null);
    try {
      const files: Record<string, Uint8Array> = {};
      const used = new Set<string>();
      for (const t of ownTracks) {
        const pts = await loadGeometry(u.uid, t.id);
        let base = `${t.date}_${safeFileName(t.name)}`;
        for (let i = 2; used.has(base); i++) base = `${t.date}_${safeFileName(t.name)}_${i}`;
        used.add(base);
        files[`${t.kind === 'plan' ? 'plaene' : 'touren'}/${base}.gpx`] = strToU8(toGpx(t.name, pts, t.markers.map((m) => ({ lat: m.lat, lon: m.lon, ele: m.ele, name: m.note || m.type })), t.kind === 'plan'));
      }
      files['firno-daten.json'] = strToU8(JSON.stringify({ exportiert: new Date().toISOString(), konto: { uid: u.uid, email: u.email, profil: s.profile }, touren: ownTracks }, null, 2));
      const zip = zipSync(files, { level: 6 });
      downloadBlob(new Blob([zip as BlobPart], { type: 'application/zip' }), `firno-export-${new Date().toISOString().slice(0, 10)}.zip`);
      toast({ kind: 'success', text: `${plural(ownTracks.length, 'Tour', 'Touren')} exportiert.` });
    } catch (e) { setErr(friendlyError(e, 'Export fehlgeschlagen.')); }
    setBusy(null);
  };

  const pause = () => s.openDialog({
    type: 'confirm', title: 'Konto pausieren?', confirmLabel: 'Pausieren',
    text: 'Alle Freigabe-Links werden beendet und du wirst abgemeldet. Deine Touren bleiben gespeichert. Beim nächsten Anmelden kannst du das Konto wieder aktivieren.',
    onConfirm: async () => { await pauseAccount(u.uid, ownTracks); await signOut(); s.navigate('/'); toast({ kind: 'success', text: 'Konto pausiert. Bis bald!' }); },
  });
  const remove = () => s.openDialog({
    type: 'confirm', title: 'Konto endgültig löschen?', confirmLabel: 'Endgültig löschen', danger: true, requireText: 'LÖSCHEN',
    text: `Dein Konto, ${plural(ownTracks.length, 'Tour', 'Touren')}, alle Markierungen und Freigaben werden unwiderruflich gelöscht. Tipp: Lade vorher deine Daten herunter.`,
    onConfirm: async () => {
      try { await deleteAccount(); } catch (e) {
        if ((e as { code?: string }).code === 'auth/requires-recent-login') throw new Error('Aus Sicherheitsgründen bitte einmal ab- und wieder anmelden und dann erneut löschen.');
        throw e;
      }
      s.navigate('/'); toast({ kind: 'success', text: 'Dein Konto wurde gelöscht.' });
    },
  });

  return (
    <Page title="Konto">
      <section>
        <h2>Profil</h2>
        <div style={{ display: 'grid', gap: 12, maxWidth: 480 }}>
          <label className="field"><span>Anzeigename <InfoTip><p>Wird bei geteilten Touren als Autor:in angezeigt.</p></InfoTip></span><input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
          <dl className="kv" style={{ margin: 0 }}>
            <dt>E-Mail</dt><dd>{u.email ?? '–'} {u.email && (u.emailVerified ? <span className="chip" style={{ marginLeft: 6 }}><ShieldCheck size={12} /> bestätigt</span> : <span className="chip" style={{ marginLeft: 6, color: 'var(--warn)' }}>nicht bestätigt</span>)}</dd>
            <dt>Anmeldung</dt><dd>{u.providers.map((p) => (p === 'google.com' ? 'Google' : p === 'password' ? 'E-Mail & Passwort' : p)).join(', ')}</dd>
            {s.profile && <><dt>Dabei seit</dt><dd>{dateLong(s.profile.createdAt)}</dd></>}
            <dt>Gespeichert</dt><dd>{plural(ownTracks.filter((t) => t.kind === 'track').length, 'Tour', 'Touren')}, {plural(ownTracks.filter((t) => t.kind === 'plan').length, 'Plan', 'Pläne')}, {plural(ownTracks.filter((t) => t.shareId).length, 'Freigabe', 'Freigaben')}</dd>
          </dl>
          {u.email && !u.emailVerified && u.providers.includes('password') && (
            <Alert kind="warn" action={<button type="button" className="btn sm" onClick={async () => { try { await resendVerification(); toast({ kind: 'success', text: 'Bestätigungs-E-Mail gesendet.' }); } catch (e) { toast({ kind: 'error', text: friendlyError(e) }); } }}><MailCheck size={15} /> Erneut senden</button>}>
              Bitte bestätige deine E-Mail-Adresse, damit du dein Passwort zurücksetzen kannst.
            </Alert>
          )}
        </div>
      </section>

      <section>
        <h2>Einstellungen</h2>
        <div style={{ display: 'grid', gap: 14, maxWidth: 480 }}>
          <div className="field"><span>Design</span><Seg<Theme> label="Design" value={settings.theme} onChange={(theme) => setSettings({ ...settings, theme })} options={[{ id: 'system', label: 'Automatisch' }, { id: 'light', label: 'Hell' }, { id: 'dark', label: 'Dunkel' }]} /></div>
          <div className="grid2">
            <label className="field"><span>Standard-Startzeit</span><input className="input" type="time" value={settings.defaultStart} onChange={(e) => setSettings({ ...settings, defaultStart: e.target.value })} /></label>
            <label className="field"><span>Standard-Aktivität</span><select className="input" value={settings.defaultActivity} onChange={(e) => setSettings({ ...settings, defaultActivity: e.target.value as Activity })}>{ACTIVITIES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
          </div>
          <label className="field"><span>Standard-Bedingung für Planungen</span><select className="input" value={settings.defaultCondition} onChange={(e) => setSettings({ ...settings, defaultCondition: e.target.value as Condition })}>{CONDITIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
          <div><button type="button" className="btn primary" onClick={save} disabled={!dirty || busy === 'save'}>{busy === 'save' ? <Spinner size={16} /> : <Save size={18} />} Speichern</button></div>
        </div>
      </section>

      <section>
        <h2>Deine Daten</h2>
        <p>Lade alle Touren und Pläne als GPX-Dateien plus eine JSON-Datei mit allen Angaben herunter (ZIP-Archiv).</p>
        <button type="button" className="btn" onClick={exportAll} disabled={busy === 'export' || ownTracks.length === 0}>{busy === 'export' ? <Spinner size={16} /> : <Download size={18} />} Alle Daten herunterladen</button>
      </section>

      <section>
        <h2>Konto verwalten</h2>
        <div style={{ display: 'grid', gap: 10 }}>
          <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 260px' }}><b>Abmelden</b><div className="small muted">Auf diesem Gerät abmelden. Deine Daten bleiben gespeichert.</div></div>
            <button type="button" className="btn" onClick={async () => { await signOut(); s.navigate('/'); toast({ kind: 'info', text: 'Abgemeldet.' }); }}><LogOut size={18} /> Abmelden</button>
          </div>
          <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 260px' }}><b>Konto pausieren</b><div className="small muted">Freigaben werden beendet, Touren bleiben erhalten. Jederzeit reaktivierbar.</div></div>
            <button type="button" className="btn" onClick={pause}><PauseCircle size={18} /> Pausieren</button>
          </div>
          <div className="card" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', borderColor: 'var(--danger)' }}>
            <div style={{ flex: '1 1 260px' }}><b>Konto löschen</b><div className="small muted">Löscht dein Konto und alle Daten endgültig. Kann nicht rückgängig gemacht werden.</div></div>
            <button type="button" className="btn danger" onClick={remove}><Trash2 size={18} /> Konto löschen</button>
          </div>
        </div>
      </section>
      {err && <Alert kind="danger">{err}</Alert>}
    </Page>
  );
}

// ---------------------------------------------------------------- Legal
export function LegalNoticePage() {
  return (
    <Page title="Impressum">
      <section>
        <h2>Angaben gemäß § 5 DDG</h2>
        <p>Nils Morczinietz<br />Kranichstraße 8<br />40789 Monheim am Rhein<br />Deutschland</p>
        <h2>Kontakt</h2>
        <p>E-Mail: <a href="mailto:nils.morczinietz@vodafonemail.de">nils.morczinietz@vodafonemail.de</a></p>
        <h2>Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV</h2>
        <p>Nils Morczinietz, Anschrift wie oben</p>
      </section>
      <section>
        <h2>Haftung für Inhalte</h2>
        <p>firno ist ein privates, nicht-kommerzielles Planungswerkzeug. Alle Angaben – insbesondere Gehzeiten, Wetter-, Schnee- und Lawineninformationen – werden automatisiert aus öffentlichen Quellen zusammengestellt und können unvollständig, veraltet oder falsch sein. Sie ersetzen weder den offiziellen Lawinenlagebericht noch die eigene Beurteilung vor Ort. Die Nutzung erfolgt auf eigene Verantwortung.</p>
        <h2>Haftung für Links</h2>
        <p>Für Inhalte verlinkter externer Seiten sind ausschließlich deren Betreiber verantwortlich. Bei Bekanntwerden von Rechtsverletzungen werden entsprechende Links umgehend entfernt.</p>
        <h2>Kartendaten</h2>
        <p>Karten und Geodaten stammen von OpenStreetMap-Mitwirkenden und weiteren Quellen; Details unter „Quellen & Lizenzen“.</p>
      </section>
    </Page>
  );
}

export function PrivacyPage() {
  return (
    <Page title="Datenschutz" lead="Kurz gesagt: firno speichert nur, was für die Funktionen nötig ist, nutzt kein Tracking und keine Werbung.">
      <section>
        <h2>1. Verantwortlicher</h2>
        <p>Nils Morczinietz, Kranichstraße 8, 40789 Monheim am Rhein, Deutschland<br />E-Mail: <a href="mailto:nils.morczinietz@vodafonemail.de">nils.morczinietz@vodafonemail.de</a></p>
      </section>
      <section>
        <h2>2. Welche Daten verarbeitet werden</h2>
        <ul>
          <li><b>Ohne Konto:</b> Es werden keine personenbezogenen Daten bei firno gespeichert. Einstellungen (Ebenen, Design, Kartenausschnitt) liegen nur in deinem Browser (localStorage).</li>
          <li><b>Mit Konto:</b> E-Mail-Adresse, Anzeigename, ggf. Google-Profilbild; deine hochgeladenen Touren (Koordinaten, Höhen, Zeitstempel), Markierungen, Notizen und Einstellungen. Zweck: Bereitstellung der Funktionen (Art. 6 Abs. 1 lit. b DSGVO).</li>
          <li><b>Hochgeladene GPX-Dateien</b> werden im Browser ausgewertet; gespeichert werden nur die aufbereiteten Daten.</li>
          <li><b>Freigaben:</b> Teilst du eine Tour, ist sie für jeden mit dem Link sichtbar (inkl. Anzeigename). Uhrzeiten nur, wenn du das ausdrücklich wählst.</li>
          <li><b>Standort</b> wird nur auf deine Aktion hin (z. B. „Mein Standort“, Notfall) im Browser abgefragt und nicht gespeichert.</li>
        </ul>
      </section>
      <section>
        <h2>3. Hosting und Datenbank</h2>
        <p>firno nutzt Google Firebase (Google Ireland Ltd., Gordon House, Barrow Street, Dublin 4, Irland): Hosting, Anmeldung (Firebase Authentication), Datenbank (Cloud Firestore, Speicherort EU) und Cloud Functions (Region Frankfurt/Belgien). Beim Aufruf werden technisch notwendige Daten (IP-Adresse, Zeitpunkt, Browser) verarbeitet. Grundlage: Art. 6 Abs. 1 lit. f DSGVO; für Übermittlungen in die USA gilt das EU-US Data Privacy Framework.</p>
      </section>
      <section>
        <h2>4. Externe Datendienste</h2>
        <p>Für Karten, Wetter und Lawineninformationen ruft dein Browser Daten direkt bei folgenden Diensten ab. Dabei wird deine IP-Adresse übertragen; bei Wetterabfragen außerdem die Koordinate des betrachteten Punkts:</p>
        <ul>
          <li>OpenFreeMap (Vektorkarten), Mapterhorn (Höhenmodell), EOX (Satellitenbild), Bayerische Vermessungsverwaltung (Luftbild)</li>
          <li>Open-Meteo (Wetter), Bright Sky / Deutscher Wetterdienst (Warnungen)</li>
          <li>avalanche.report / EAWS (Lawinenlageberichte, Schneestationen, Lawinenabgänge, Schneeprofile)</li>
          <li>GeoSphere Austria (Messstationen), Deutscher Wetterdienst – maps.dwd.de (Niederschlagsradar, Neuschnee-Vorhersage), NASA GIBS (aktuelle Satellitenbilder)</li>
          <li>foto-webcam.eu und Panomax (Webcam-Bild, erst beim Antippen einer Webcam)</li>
          <li>Photon by Komoot (Ortssuche), BRouter (Routenberechnung)</li>
        </ul>
        <p>Schriften werden lokal ausgeliefert, nicht von Google Fonts.</p>
      </section>
      <section>
        <h2>5. Keine Analyse, keine Cookies zu Werbezwecken</h2>
        <p>firno setzt keine Analyse- oder Werbe-Tools ein. Für die Anmeldung speichert Firebase technisch notwendige Daten im Browser (IndexedDB/localStorage); eine Einwilligung ist dafür nicht erforderlich (§ 25 Abs. 2 TDDDG).</p>
      </section>
      <section>
        <h2>6. Speicherdauer und deine Rechte</h2>
        <p>Daten werden gespeichert, solange dein Konto besteht. Unter „Konto“ kannst du jederzeit alle Daten herunterladen (Art. 20 DSGVO), dein Konto pausieren oder endgültig löschen – das Löschen entfernt alle Touren, Freigaben und das Login. Du hast außerdem das Recht auf Auskunft, Berichtigung, Einschränkung, Widerspruch sowie Beschwerde bei einer Aufsichtsbehörde (z. B. BayLDA).</p>
      </section>
    </Page>
  );
}

const SOURCES: [string, string, string, string][] = [
  ['Kartendaten', 'OpenStreetMap-Mitwirkende', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Vektorkacheln', 'OpenFreeMap · OpenMapTiles', 'BSD/CC-BY', 'https://openfreemap.org'],
  ['Höhenmodell', 'Mapterhorn (Copernicus DEM u. a.)', 'diverse offene Lizenzen', 'https://mapterhorn.com'],
  ['Wald (Baumhöhe)', 'Meta & World Resources Institute – Global Canopy Height Map v2 (von firno zu Walddichte-Klassen verarbeitet)', 'CC BY 4.0', 'https://registry.opendata.aws/dataforgood-fb-forests/'],
  ['Satellitenbild', 'Sentinel-2 cloudless by EOX IT Services GmbH (Copernicus Sentinel-Daten 2023)', 'CC BY 4.0', 'https://s2maps.eu'],
  ['Luftbild Bayern', 'Bayerische Vermessungsverwaltung – geodaten.bayern.de', 'CC BY 4.0', 'https://geodaten.bayern.de'],
  ['Luftbild Österreich', 'basemap.at (Verwaltungsgrundkarte Österreich)', 'CC BY 4.0', 'https://basemap.at'],
  ['Luftbild Schweiz', 'Bundesamt für Landestopografie swisstopo (SWISSIMAGE)', 'frei, Quellenangabe (OGD)', 'https://www.swisstopo.admin.ch'],
  ['Staatsgrenzen', 'Natural Earth', 'gemeinfrei', 'https://www.naturalearthdata.com'],
  ['Markierte Wanderwege', 'OpenStreetMap-Mitwirkende (Wanderrouten, eigene Vektorkacheln)', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Klettersteige & Alpinwege', 'OpenStreetMap-Mitwirkende (Klettersteige, Drahtseil-Sicherungen, SAC-Skala; eigene Vektorkacheln)', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Pisten & Loipen', 'OpenStreetMap-Mitwirkende (gebündelt)', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Wetter', 'Open-Meteo.com (DWD ICON, ECMWF u. a.)', 'CC BY 4.0', 'https://open-meteo.com'],
  ['Wetter (Ersatzdienst)', 'MET Norway (Locationforecast)', 'CC BY 4.0', 'https://api.met.no'],
  ['Wetterwarnungen Deutschland', 'Deutscher Wetterdienst via Bright Sky', 'DWD-Nutzungsbedingungen', 'https://brightsky.dev'],
  ['Wetterwarnungen Österreich', 'GeoSphere Austria', 'CC BY 4.0', 'https://warnungen.zamg.at'],
  ['Wetterwarnungen Schweiz/Liechtenstein', 'MeteoSchweiz via EUMETNET – MeteoAlarm', 'CC BY 4.0 (MeteoAlarm-Bedingungen)', 'https://www.meteoalarm.org'],
  ['Lawinenlageberichte', 'Lawinenwarndienste Bayern, Österreich, Südtirol (EAWS) · avalanche.report', 'CC BY 4.0', 'https://avalanche.report'],
  ['Lawinenbulletin Schweiz', 'WSL-Institut für Schnee- und Lawinenforschung SLF', 'frei, Quellenangabe', 'https://www.slf.ch'],
  ['Schneestationen', 'Lawinenwarndienst Tirol', 'CC BY 4.0', 'https://lawinen.report'],
  ['Messstationen Österreich', 'GeoSphere Austria – Data Hub (TAWES)', 'CC BY 4.0', 'https://data.hub.geosphere.at'],
  ['Lawinenabgänge & Schneeprofile', 'Lawinenwarndienste in Bayern, Österreich und Südtirol · avalanche.report', 'CC BY 4.0', 'https://avalanche.report'],
  ['Niederschlagsradar & Neuschnee-Vorhersage', 'Deutscher Wetterdienst (Radarkomposit, ICON-EU) – maps.dwd.de', 'DWD-Nutzungsbedingungen (Quellenangabe)', 'https://maps.dwd.de'],
  ['Satellitenbilder aktuell', 'NASA EOSDIS GIBS – HLS (Landsat/Sentinel-2), VIIRS NOAA-20', 'frei, Quellenangabe', 'https://earthdata.nasa.gov/gibs'],
  ['Webcams', 'foto-webcam.eu (Rechte bei den Kamerabetreibern)', 'Bilder nur verlinkt/angezeigt', 'https://www.foto-webcam.eu'],
  ['Panoramakameras', 'Panomax (Rechte bei den Kamerabetreibern)', 'Bilder nur verlinkt/angezeigt', 'https://www.panomax.com'],
  ['Trinkwasser', 'OpenStreetMap-Mitwirkende', 'ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Lawinen-Mikroregionen', 'EAWS / eaws-regions', 'CC0', 'https://gitlab.com/eaws/eaws-regions'],
  ['Ortssuche', 'Photon by Komoot', 'Apache 2.0 / ODbL', 'https://photon.komoot.io'],
  ['Ortssuche (Ausweichdienst)', 'Nominatim (OpenStreetMap Foundation)', 'ODbL', 'https://nominatim.org'],
  ['Routing', 'BRouter', 'MIT', 'https://brouter.de'],
  ['Kartenbibliothek', 'MapLibre GL JS', 'BSD-3', 'https://maplibre.org'],
  ['Schrift', 'Inter (Rasmus Andersson)', 'OFL 1.1', 'https://rsms.me/inter/'],
  ['Schrift (Schriftzug)', 'Archivo (Omnibus-Type)', 'OFL 1.1', 'https://github.com/Omnibus-Type/Archivo'],
  ['Icons', 'Lucide', 'ISC', 'https://lucide.dev'],
];

export function SourcesPage() {
  return (
    <Page title="Quellen & Lizenzen" lead="firno baut auf offenen Daten und Open-Source-Software auf. Herzlichen Dank an alle Projekte!">
      <div className="table-wrap">
        <table>
          <thead><tr><th>Was</th><th>Quelle</th><th>Lizenz</th></tr></thead>
          <tbody>{SOURCES.map(([w, q, l, u]) => <tr key={w}><td>{w}</td><td><a href={u} target="_blank" rel="noopener noreferrer">{q}</a></td><td>{l}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="small muted">Gehzeit-Grundformel nach DIN 33466 / DAV. Hangneigung und Höhe aus dem Mapterhorn-Höhenmodell (großteils Laserscan-Daten der Länder), für Karte und Tourencheck einheitlich auf einem Raster von ca. 13 m berechnet (in der Übersicht bis Zoom 12 auf gröberem Raster, kalibriert). Lawinen-Check nach der Reduktionsmethode (W. Munter, 3×3 Lawinen), Stop or Go (ÖAV) und den Empfehlungen des SLF („Achtung Lawinen!“): die Gefahrenstufe gilt in den Kernzonen des Lawinenberichts, außerhalb davon eine Stufe weniger; Auslaufbereiche mit einem Pauschalgefälle-Modell wie AutoATES/Flow-Py; Wald aus der Baumhöhenkarte von Meta &amp; World Resources Institute (Global Canopy Height Map v2, CC BY 4.0), außerhalb davon aus OpenStreetMap (OpenFreeMap-Vektorkacheln). Kritische Neuschneemenge nach Munter/SLF. Firn- und Nassschneezeiten aus einer vereinfachten Energiebilanz (Sonnenstand, direkte und diffuse Strahlung, Bewölkung, Temperatur) in Anlehnung an Mitterer &amp; Schweizer (SLF). Lawinenstufen früherer Winter aus dem Archiv von avalanche.report, Wetter-Rückblick aus dem Open-Meteo-Archiv.</p>
      <p className="small muted">Wetterwarnungen für die Schweiz und Liechtenstein: MeteoSchweiz über <a href="https://www.meteoalarm.org" target="_blank" rel="noopener noreferrer">EUMETNET – MeteoAlarm</a>, höchstens wenige Minuten verzögert, Texte unverändert. Hinweis von MeteoAlarm: <i lang="en">„Time delays between this website and the www.meteoalarm.org website are possible. For the most up-to-date awareness information as published by the participating National Meteorological and Hydrological Services, please refer to www.meteoalarm.org.“</i></p>
    </Page>
  );
}

const FAQ: [string, ReactNode][] = [
  ['Wo finde ich meine Touren und Pläne?', <><b>Touren</b> enthält deine gemachten Touren (GPX-Aufzeichnungen) – daraus lernt firno dein Tempo. <b>Planen</b> enthält alles Geplante: oben eine neue Route zeichnen oder laden, darunter „Meine Pläne“. Ein Plan öffnet sich mit Übersicht, Teilen und Notizen; über „⋮ → Route bearbeiten“ änderst du ihn.</>],
  ['Wie lernt firno mein Tempo?', <>Lade unter <b>Touren</b> deine bisherigen GPX-Aufzeichnungen (mit Zeitstempeln) hoch. firno zerlegt jede Tour in 100-m-Abschnitte, erkennt Pausen und vergleicht dein Tempo bei jeder Steigung mit der DAV-Formel. Ab etwa 3 Touren wird die Prognose persönlich, ab 10–15 Touren sehr zuverlässig. Gib bei jeder Tour die Bedingung (schneefrei, Winterweg, Tiefschnee) an – das macht den größten Unterschied.</>],
  ['Wie genau ist die Zeitprognose?', <>firno zeigt neben der Zeit eine Spanne, in der 80 % deiner bisherigen Touren lagen. Die Genauigkeit wird durch „Kreuzvalidierung“ ermittelt: jede Tour wird mit einem Modell aus allen anderen Touren vorhergesagt.</>],
  ['Was bedeutet die Hangneigung?', <>Die Farbflächen zeigen Hänge ab 30° (gelb), 35° (orange), 40° (rot) und 45° (violett). Ab 30° können Schneebrettlawinen ausgelöst werden. Die Berechnung beruht auf einem Höhenmodell und kann kleine Geländeformen nicht erfassen.</>],
  ['Was ist der Lawinen-Check?', <>Er verbindet Hangneigung und Exposition aus dem Geländemodell mit dem Lawinenbericht – nach der <b>Reduktionsmethode</b> (W. Munter, ähnlich „Stop or Go“ und SLF): bei Stufe 2 Hänge ab 40° meiden, bei Stufe 3 ab 35°, bei Stufe 4 ab 30°. Maßgeblich ist die steilste Stelle des Hangs im Umkreis von etwa 20 m um die Spur, nicht der oft flache Weg selbst. In den Expositionen und Höhen, die der Bericht als Kernzone nennt, gilt eine Stufe strenger (dort ist das Risiko laut SLF rund sechsmal höher). Ab Stufe 3 prüft firno zusätzlich, ob die Route im Auslauf steiler Hänge liegt. Rot = laut Methode meiden, Orange = Grenzbereich (bis 5° unter der Grenze, weil Höhenmodelle Steilstufen etwas glätten). Eine Orientierungshilfe – keine Garantie.</>],
  ['Können auch kleine Hänge abgehen?', <>Ja. Schneebretter brauchen etwa 30° Neigung (unter 25° sehr selten), aber keine großen Hänge: Schon 20–50 m hohe Hänge, etwa an Hütten in den Voralpen, können ein Schneebrett auslösen. Kleine Lawinen verschütten selten – außer in <b>Geländefallen</b> wie Gräben, Bachbetten, Mulden oder über Abbrüchen; bei mehr als der Hälfte der tödlichen Lawinen spielte solches Gelände eine Rolle. Gleitschneelawinen gehen schon auf glatten, steilen Wiesen ab und das zu jeder Tageszeit. Nur dichter Wald schützt, lichter Wald und Einzelbäume nicht.</>],
  ['Welcher Lawinenbericht gilt für meinen Tourtag?', <>firno nimmt den Bericht <b>für den geplanten Tag</b>: heute den aktuellen, ab ca. 17 Uhr den für morgen, für vergangene Tage den aus dem Archiv. Liegt der Tourtag 1–3 Tage nach dem neuesten Bericht, rechnet der Check vorläufig mit diesem und zeigt die Tendenz – deutlich als Schätzung markiert. Für spätere Tage gibt es keinen Bericht: firno zeigt dann, bis zu welcher Stufe die Route nach der Reduktionsmethode passt, und eine <b>Erwartung aus früheren Wintern</b>: welche Stufe um dieses Datum in der Region meist galt (und welche oft), dazu die übliche Schneehöhe am Start und am höchsten Punkt. Den Sicherheits-Check gespeicherter Pläne öffnest du direkt in der Plan-Ansicht unter „Tourtag & Sicherheits-Check“ – kritische Stellen sind rot auf der Karte und lassen sich per Knopfdruck als Gefahrenstellen in der Tour speichern.</>],
  ['Wie berechnet firno Firn und Nassschnee?', <>Aus der Wettervorhersage für den Tourtag: Wie kalt und klar war die Nacht davor (bei klarem Himmel kühlt die Schneeoberfläche deutlich unter die Lufttemperatur ab und gefriert gut), und wie viel Sonnenenergie trifft danach auf jeden Hang – abhängig von Neigung, Exposition, Sonnenstand, Bewölkung, Temperatur und dem Schatten umliegender Grate (Horizont aus dem Geländemodell). Daraus schätzt firno, wann ein Hang auffirnt und wann er sulzig wird. Erreichst du steile Hänge erst danach, warnt der Check vor Nassschnee und nennt die späteste Startzeit. Die Zeiten sind Modellwerte; Wald und einzelne Felsen kennt das Modell nicht – vor Ort gilt: Sinkt man tief ein, ist es zu spät.</>],
  ['Was ist die kritische Neuschneemenge?', <>Faustregel nach Munter (auch SLF, Alpenverein): 10–20 cm Neuschnee in bis zu drei Tagen bei ungünstigen Bedingungen (Wind über 40 km/h, Kälte unter etwa −8 °C), 20–30 cm bei mittleren und 30–50 cm bei günstigen Bedingungen (wenig Wind, um 0 °C) bedeuten mindestens Stufe 3. firno summiert dafür den vorhergesagten Neuschnee der 72 Stunden vor deinem Start.</>],
  ['Welche aktuellen Daten gibt es?', <>Unter <b>Karte → Aktuell</b>: aktuelle Satellitenbilder (30 m alle paar Tage oder täglich grob), Niederschlagsradar mit 2-Stunden-Vorhersage, Neuschnee-Vorhersage für 5 Tage und Webcams. Unter <b>Winter</b>: Lawinenabgänge in Tirol und Schneeprofile mit Stabilitätstests.</>],
  ['Woher kommt der Lawinenlagebericht?', <>Direkt von den Lawinenwarndiensten: Bayern, alle österreichischen Bundesländer, Südtirol (EAWS-Format) und für die Schweiz vom SLF. Ab ca. 17 Uhr wird der Bericht für den Folgetag angezeigt. Maßgeblich ist immer der Originalbericht.</>],
  ['Wie plane ich eine Tour?', <>Tab <b>Planen</b> → „Route zeichnen“ und auf die Karte tippen. Die Route folgt automatisch Wegen. Punkte lassen sich verschieben. firno berechnet Gehzeit, Sonnenuntergang, Steilstellen und prüft Wetter- und Lawinenlage für den gewählten Tag.</>],
  ['Wie drucke ich eine Karte?', <>In einer Tour oder Planung auf <b>Export</b> tippen, Format PDF/PNG/JPG wählen, Größe (A5–A3, Bildformate) und Maßstab einstellen. Die Karte enthält Legende, Höhenprofil, Maßstab und die Notrufnummern der Region.</>],
  ['Funktioniert firno offline?', <>Ja, teilweise. Nach dem ersten Besuch startet die App auch ohne Netz. Deine Touren, der zuletzt geladene Lawinenbericht und das Wetter bleiben verfügbar; abgelaufene Berichte sind deutlich markiert. Für die Karte: im Menü oben rechts oder unter „Karte“ den <b>Ausschnitt offline speichern</b> (Karte, Gelände, Höhenlinien, Hangneigung und Lawinen-Check), bei gespeicherten Touren über „⋮ → Gebiet offline speichern“. Luftbilder und Routenberechnung brauchen weiter Netz. Zusätzlich kannst du die Karte als PDF exportieren oder GPX aufs Handy oder die Uhr laden.</>],
  ['Wer sieht meine Touren?', <>Nur du. Erst wenn du eine Tour über „Teilen“ freigibst, ist sie über den Link sichtbar. Freigaben kannst du jederzeit beenden.</>],
  ['Welche GPX-Dateien funktionieren?', <>Aufzeichnungen (Tracks) von komoot, Garmin, Strava, Suunto, alpenvereinaktiv, Outdooractive u. a. sowie Routen. Für das Tempo-Modell braucht firno Zeitstempel.</>],
];

export function HelpPage() {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const list = FAQ.filter(([t]) => t.toLowerCase().includes(needle));
  const aval = AVALANCHE_SECTIONS.filter(([t, k]) => `${t} ${k}`.toLowerCase().includes(needle));
  return (
    <Page title="Hilfe" lead="Antworten auf häufige Fragen. Kleine Fragezeichen in der App erklären einzelne Funktionen direkt.">
      <label className="tsearch" style={{ position: 'relative', display: 'block', maxWidth: 420, marginBottom: 12 }}>
        <span className="sr">Hilfe durchsuchen</span>
        <Search size={17} aria-hidden="true" />
        <input className="input" placeholder="Hilfe durchsuchen …" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {list.map(([t, a]) => (
        <details key={t} className="card" style={{ marginBottom: 8 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 650 }}>{t}</summary>
          <p style={{ marginBottom: 0 }}>{a}</p>
        </details>
      ))}
      {list.length === 0 && aval.length === 0 && <p className="muted">Keine passende Frage gefunden.</p>}
      {aval.length > 0 && (
        <section id="lawinen" style={{ marginTop: 24 }}>
          <h2>Lawinen verstehen</h2>
          <p className="muted">Wie Lawinen entstehen, was die Gefahr beeinflusst und wie firno das im Lawinen-Check berücksichtigt – mit Schaubildern und Quellen.</p>
          {aval.map(([t, , body]) => (
            <details key={t} className="card aval-sec" style={{ marginBottom: 8 }} open={!!needle && aval.length <= 2}>
              <summary style={{ cursor: 'pointer', fontWeight: 650 }}>{t}</summary>
              <div className="aval-body">{body}</div>
            </details>
          ))}
        </section>
      )}
      <section style={{ marginTop: 24 }}>
        <h2>Sicherheit</h2>
        <p>firno ist ein Planungswerkzeug. Lawinenkunde, Notfallausrüstung (LVS, Sonde, Schaufel) und die eigene Beurteilung vor Ort kann es nicht ersetzen. Im Notfall: <a href="tel:112"><b>112</b></a> (Österreich: <a href="tel:140"><b>140</b></a> Bergrettung, Schweiz: <a href="tel:1414"><b>1414</b></a> Rega). Die Notfallansicht in der App zeigt die Nummern passend zum Standort.</p>
      </section>
    </Page>
  );
}
