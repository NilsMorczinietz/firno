# Firno – UX/UI-Richtlinien

> Verbindliche Gestaltungsregeln für die Web-App Firno (React + MapLibre GL, Firebase).
> Zielgruppe: Entwicklung und Gestaltung. Stand: Dezember 2026.
> Visuelle Referenz: `docs/reference/` (Sentinel.D, Feuerwehr Düsseldorf).

## 0. Leitbild

Firno ist eine **Karte mit Werkzeugen**, nicht ein Formular mit Karte. Wer die App öffnet, soll in
unter 5 Sekunden sehen: Wo bin ich, wie ist die Lawinenlage, gibt es Warnungen?

**Grundprinzipien**

1. **Karte zuerst.** Die Karte nimmt immer den größten Teil des Bildschirms ein (Desktop ≥ 70 %
   der Breite, Phone ≥ 60 % der Höhe bei eingeklapptem Sheet).
2. **Ruhig und sachlich** im Stil eines Bürger-Dashboards: schwarze Top-Bar (48–56 px), weiße
   linke Seitenleiste (320 px) mit einklappbaren Ebenen-Kategorien, hellgraue Grundkarte, weiße
   schwebende Karten mit Führungslinien, Warnkarte oben rechts.
3. **Sicherheit vor Ästhetik.** Lawinen-, Wetter- und Notfallinformationen werden nie hinter
   einem „?“ versteckt, nie nur farblich codiert und nie ohne Datum/Quelle angezeigt.
4. **Hilfe auf Abruf.** Erklärtexte stecken hinter kleinen „?“-Symbolen (Toggletip, siehe 1.10).
5. **Eine Codebasis, drei Formfaktoren, zwei Farbschemata.** Jede Funktion muss auf Phone,
   Tablet und Desktop, hell und dunkel, mit Maus, Touch und Tastatur bedienbar sein.

### Design-Tokens (Ausgangswerte)

| Token | Hell | Dunkel |
|---|---|---|
| `--bg-app` | `#F2F2F2` | `#121212` |
| `--surface-1` (Seitenleiste, Karten) | `#FFFFFF` | `#1E1E1E` |
| `--surface-2` (Popover, Sheet) | `#FFFFFF` + Schatten | `#252525` |
| `--surface-3` (Dialog) | `#FFFFFF` + stärkerer Schatten | `#2C2C2C` |
| `--topbar` | `#000000` | `#1E1E1E` |
| `--text` | `#111111` | `#E6E6E6` |
| `--text-muted` | `#555555` (≥ 4.5:1 auf Weiß) | `#A8A8A8` (≥ 4.5:1 auf `#1E1E1E`) |
| `--accent` | `#0B57D0` | `#A8C7FA` |
| `--danger` | `#B3261E` | `#F2B8B5` |
| `--focus` | `#0B57D0`, 2 px + 2 px Offset | `#A8C7FA`, 2 px + 2 px Offset |

Abstände im 4-px-Raster (4/8/12/16/24/32). Schrift: System-Font-Stack, Basis 16 px, Zeilenhöhe 1,5;
Kartenkarten mindestens 14 px, Ziffern mit `font-variant-numeric: tabular-nums`.

---

## 1. Usability-Heuristiken (Nielsen) für Firno

| # | Heuristik | Konkrete Regel für Firno |
|---|---|---|
| 1 | Sichtbarkeit des Systemstatus | Jede Ebene zeigt Ladezustand im Zähler-Badge (Spinner → Zahl). Zeitstempel „Stand: 07.12., 17:00“ an jeder Lawinen- und Wetterkarte. GPX-Upload mit Fortschrittsbalken. |
| 2 | Übereinstimmung mit der realen Welt | Begriffe der Bergsteiger: „Gehzeit“, „Hm“, „Hangneigung“, „Gefahrenstufe“, „Hütte“. Keine Technikbegriffe („Layer“, „GeoJSON“, „Feature“). Gehzeit als Spanne („2:45–3:15 h“), nicht als Scheingenauigkeit. |
| 3 | Kontrolle und Freiheit | Jeder Routenpunkt ist rückgängig zu machen (Undo, Strg+Z). Sheets und Dialoge schließen mit ✕, Esc und Zurück-Taste. Löschen von Tracks mit 5-s-Undo-Snackbar statt Rückfrage. |
| 4 | Konsistenz und Standards | Gleiche Komponente für alle Info-Karten; „?“ immer rechts neben der Überschrift; Primäraktion immer rechts unten im Dialog. Kartensteuerung (Zoom, Kompass, Ebenen) immer rechts unten. |
| 5 | Fehlervermeidung | GPX-Dateiauswahl filtert auf `.gpx`; Routenplanung rastet auf Wege ein; Konto löschen nur nach Bestätigung (siehe 7.4). |
| 6 | Wiedererkennen statt Erinnern | Aktive Ebenen bleiben als Häkchen sichtbar, auch eingeklappt („Wetter 2/4“). Letzte Ansicht (Ausschnitt, Ebenen) wird lokal gespeichert und beim Start wiederhergestellt. |
| 7 | Flexibilität und Effizienz | Tastenkürzel für Profis (siehe 2.5), Teilen per Link mit Kartenausschnitt in der URL. Einsteiger brauchen keines davon. |
| 8 | Ästhetisches, minimalistisches Design | Beim ersten Öffnen helles Design und nur Grundebenen (Höhenlinien, Wege, Straßen, Lifte, Wildschutz, Gipfel, Hütten, Gewässer, Orte, Wetterpunkte) – keine bunten Overlays. Pro Info-Karte max. 3 Kennzahlen; Details erst nach Tippen. |
| 9 | Fehler erkennen und beheben | Fehlermeldungen nennen Ursache und Lösung in Alltagssprache (Kapitel 6). |
| 10 | Hilfe und Dokumentation | Kontexthilfe per „?“-Toggletip, max. 3 Sätze plus optionaler Link „Mehr erfahren“. |

### 1.10 Das „?“-Hilfesymbol (Toggletip)

- Als `<button aria-label="Hilfe zu Hangneigung" aria-expanded>` umsetzen, nicht als `<span>`.
- Sichtbar 20–24 px, Trefferfläche ≥ 44 × 44 px (unsichtbares Padding).
- Öffnet per **Klick/Tippen**, nicht per Hover (Touch hat kein Hover). Schließt mit Esc, erneutem
  Klick oder Klick außerhalb. Inhalt in einer `aria-live="polite"`-Region.
- Immer an derselben Position relativ zur Überschrift (WCAG 3.2.6 „Konsistente Hilfe“).

Quelle: [NN/g – 10 Usability Heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/)

---

## 2. Barrierefreiheit (WCAG 2.2 AA)

### 2.1 Kontrast
- Fließtext ≥ **4.5:1**, großer Text (≥ 24 px bzw. ≥ 18,66 px fett) ≥ **3:1** (SC 1.4.3).
- UI-Elemente, Icons, Checkbox-Rahmen, Kartenlinien mit Bedeutung, Fokusring ≥ **3:1** gegen
  angrenzende Farben (SC 1.4.11).
- Kartenbeschriftungen bekommen einen Halo (1,5–2 px, Hintergrundfarbe), damit sie auf jedem
  Untergrund lesbar bleiben.

### 2.2 Zielgröße (SC 2.5.8)
- Minimum AA: **24 × 24 CSS-px** oder 24-px-Kreise um kleinere Ziele dürfen sich nicht überschneiden.
- Firno-Standard ist strenger: **44 × 44 px** für alle Touch-Ziele (siehe Kapitel 3).

### 2.3 Fokus
- Fokus immer sichtbar (SC 2.4.7); nie `outline: none` ohne Ersatz. `:focus-visible` nutzen.
- Fokussierte Elemente dürfen nicht vollständig von Top-Bar, Bottom-Sheet, Cookie-Banner oder
  Warnkarte verdeckt werden (SC 2.4.11) → `scroll-padding` setzen.
- Beim Öffnen eines Dialogs/Sheets Fokus hinein, beim Schließen zurück zum Auslöser.

### 2.4 Bewegung
- `prefers-reduced-motion: reduce` respektieren: `flyTo`/`easeTo` durch `jumpTo` ersetzen,
  Kamera-Rotation und Parallax abschalten, Übergänge ≤ 100 ms oder ohne Animation.
- Kein Inhalt blinkt mehr als 3× pro Sekunde (SC 2.3.1).

### 2.5 Tastatur
- Gesamte App ohne Maus bedienbar; logische Tab-Reihenfolge: Top-Bar → Seitenleiste → Karte →
  Kartensteuerung → Warnkarte. „Zur Karte springen“-Skiplink als erstes Element.
- Karte fokussierbar (`tabindex="0"`, `aria-label="Karte"`), MapLibre-Tastatursteuerung aktiv:
  Pfeiltasten verschieben, `+`/`−` zoomen, Shift+Pfeile drehen/neigen.
- Ziehgesten (Route verschieben, Sheet ziehen) brauchen eine Alternative ohne Ziehen (SC 2.5.7):
  Buttons „Punkt einfügen/entfernen“, Sheet-Griff ist auch ein Button.
- Karteninhalte (Hütten, Gipfel, Warnungen) zusätzlich als durchsuchbare Liste in der
  Seitenleiste – die Canvas-Karte ist für Screenreader nicht lesbar.

### 2.6 Farbenblind-sichere Kartenfarben
- **Nie Farbe allein**: Jede Codierung zusätzlich über Zahl, Text, Symbol, Muster oder Linienstil.
- Kategorien (POI-Typen) aus der Okabe-Ito-Palette: `#E69F00` `#56B4E9` `#009E73` `#F0E442`
  `#0072B2` `#D55E00` `#CC79A7` `#000000`. Keine Rot-Grün-Paare als einzige Unterscheidung.
- Kontinuierliche Werte (Höhe, Schneehöhe) mit perzeptuell gleichmäßigen Skalen (viridis/cividis).
- Pistenfarben folgen der Konvention (blau/rot/schwarz), dazu Beschriftung „leicht/mittel/schwer“.
- Mit Simulator prüfen (Chrome DevTools → Rendering → „Emulate vision deficiencies“).

Quellen: [W3C – What's New in WCAG 2.2](https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/) ·
[Understanding 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) ·
[MDN – Media Queries für Barrierefreiheit](https://developer.mozilla.org/en-US/docs/Web/CSS/Media_Queries/Using_media_queries_for_accessibility) ·
[Datawrapper – Farbenblindheit](https://www.datawrapper.de/blog/colorblindness-part2)

---

## 3. Touch-Ziele, Mobile-Muster und Breakpoints

### 3.1 Zielgrößen
- Apple HIG: **44 × 44 pt**; Material 3: **48 × 48 dp**. Firno: **min. 44 × 44 px**, Primär-Buttons
  auf Phone 48 px hoch, Abstand zwischen Zielen ≥ 8 px.
- Checkbox-Zeilen in der Ebenenliste: ganze Zeile (≥ 44 px hoch) ist klickbar, nicht nur das Kästchen.
- Kartenmarker: sichtbar 24–32 px, Trefferfläche 44 px; bei Überlappung clustern.

### 3.2 Breakpoints (an Material-Fenstergrößenklassen angelehnt)

| Klasse | Breite | Layout |
|---|---|---|
| Compact (Phone) | < 600 px | Vollbild-Karte, Top-Bar 48 px, Bottom-Sheet für Ebenen und Details |
| Medium (Tablet hochkant) | 600–839 px | Seitenleiste als einblendbares Overlay (320 px), Details im Sheet |
| Expanded (Tablet quer, Laptop) | 840–1199 px | Seitenleiste fest 320 px, Details als schwebende Karte |
| Large | ≥ 1200 px | Seitenleiste fest, zusätzlich Detailpanel rechts (360 px) möglich |

Breakpoints als CSS-Container-/Media-Queries in `px`, Layout nicht am Gerätetyp (User-Agent) festmachen.

### 3.3 Bottom-Sheet (Phone)
- Drei Rasthöhen: **eingeklappt** (~ 96 px: Griff + Titel + Lawinenstufe), **halb** (~ 50 %),
  **voll** (~ 90 %, Karte bleibt oben sichtbar).
- Nicht-modal für Ebenen und Details (Karte bleibt bedienbar); modal nur für Bestätigungen.
- Sichtbarer Griff (32 × 4 px) mit Button-Semantik; Wischen nach unten, ✕ und
  Browser-Zurück schließen bzw. klappen ein (History-Eintrag pushen).
- Sheet darf den gewählten Kartenpunkt nicht verdecken → Karte mit `padding` verschieben.
- Achtung: Laut NN/g ist die Bildschirmmitte am besten erreichbar, nicht der untere Rand – das
  Sheet ist ein Platz-, kein Daumenargument. Häufige Kartenaktionen (Standort, Ebenen) rechts
  unten oberhalb des eingeklappten Sheets, selten genutzte (Export, Konto) im Menü.
- Safe Areas beachten: `env(safe-area-inset-bottom)` und `100dvh` statt `100vh`.

### 3.4 Gesten
- Ein Finger verschiebt, zwei Finger zoomen/drehen/neigen. Beim Scrollen der Seite in
  eingebetteten Karten (Teilen-Ansicht) `cooperativeGestures` aktivieren.
- Langes Drücken auf die Karte = Kontextaktion (Punkt setzen) – immer auch per Button erreichbar.

Quellen: [Apple – UI Design Tips](https://developer.apple.com/design/tips/) ·
[Google – Touch target size](https://support.google.com/accessibility/android/answer/7101858) ·
[NN/g – Bottom Sheets](https://www.nngroup.com/articles/bottom-sheet/) ·
[Android – Window Size Classes](https://developer.android.com/develop/ui/compose/layouts/adaptive/window-size-classes)

---

## 4. Karten-UI

### 4.1 Ebenensteuerung (Seitenleiste)
- Kategorien wie in der Referenz: **Touren** (Wege, Meine Tracks, Geplante Route),
  **Winter** (Pisten, Lifte, Hangneigung > 30°), **Sicherheit** (Lawinengefahr, DWD-Warnungen,
  Rettungsstationen), **Orte** (Gipfel, Hütten), **Wetter** (Wetterkarten).
- Kategorie-Kopf: Name in Versalien, Zähler-Badge (aktive Warnungen/Objekte), Link
  „Alle einblenden/ausblenden“, Chevron zum Einklappen. Zustand wird gespeichert.
- Jede Ebene: Checkbox + Icon + Name + optional Zähler + optional Warnsymbol + „?“.
- Ebenen, die im aktuellen Zoom nicht sichtbar sind, werden ausgegraut mit Hinweis
  „ab Zoom 12 sichtbar“ statt stumm nichts anzuzeigen.
- Grundkarte (Hell/Dunkel/Gelände/Luftbild) als Kachelauswahl im Ebenen-Button rechts unten.

### 4.2 Legenden
- Legende direkt unter der aktivierten Ebene in der Seitenleiste (progressive Offenlegung), nicht
  als eigenes Fenster. Auf dem Phone im Sheet unter dem Ebenen-Schalter.
- Max. 6 Klassen pro Legende; Werte mit Einheit („30–35°“, „Stufe 3 – erheblich“).

### 4.3 Überladung vermeiden
- Standard beim ersten Start: Grundkarte, Wege, Hütten, Gipfel, Lawinengefahr (im Winter) und
  DWD-Warnungen. Alles andere aus.
- `minzoom` pro Ebene (z. B. Lifte ab 11, Hütten ab 10, Wetterkarten max. 8 gleichzeitig).
- Punkte clustern, Labels über MapLibre-Kollisionserkennung; keine Labels unter 11 px.
- Hangneigung (Raster, 30–35° gelb, 35–40° orange, 40–45° rot, > 45° violett) und Lawinenregionen
  (Flächen) nicht beide vollflächig: Lawinenregionen als Umriss + 25 % Füllung, Hangneigung
  mit 50–60 % Deckkraft. Hinweis per „?“, dass sich die Farbskalen unterscheiden.

### 4.4 Popups, schwebende Karten, Seitenpanels
- **Schwebende Karte mit Führungslinie** (Referenz Sentinel.D) für kurze Infos: Icon,
  max. 3 Werte, „?“, Ziel ≤ 220 px breit. Max. ~8 gleichzeitig, sonst Liste.
- **Detailpanel/Sheet** für alles mit Aktionen oder > 3 Werten (Hütte mit Öffnungszeiten,
  Track mit Höhenprofil, Lawinenbericht).
- **Warnkarte oben rechts**: nur die wichtigste aktuelle Warnung (höchste Stufe), mit Stufe,
  Zeitraum, „Zuletzt aktualisiert“, Link zur Quelle. Mehrere Warnungen → „+2 weitere“.
- Auf dem Phone ersetzen Marker + Sheet die schwebenden Karten (zu wenig Platz für Führungslinien).

### 4.5 Höhenprofil und Routenplanung
- Profil als Diagramm unter der Karte (Desktop) bzw. im Sheet (Phone), Höhe 120–160 px.
- Hover/Tippen im Profil zeigt synchron einen Marker auf der Karte – und umgekehrt.
- Kennzahlen immer: Distanz (km, 1 Nachkommastelle), Aufstieg/Abstieg (Hm), Gehzeit-Spanne,
  max. Hangneigung entlang der Route (mit Warnsymbol ab 30°).
- Gehzeitprognose: Basis per „?“ erklären („aus 12 eigenen Touren“); ohne eigene Tracks
  Fallback nach DIN 33466 mit Hinweis „Noch keine eigenen Touren – Standardformel“.

### 4.6 Attribution (Pflicht)
- OSM-Daten: „© OpenStreetMap-Mitwirkende“ verlinkt auf `openstreetmap.org/copyright`,
  **ohne Interaktion sichtbar**, üblich rechts unten. MapLibre-Attribution auf dem Phone nicht
  auf ein „i“-Symbol zusammenklappen.
- Weitere Quellen ebenfalls nennen: Geländedaten (z. B. GeoBasis-DE/BKG, CC BY 4.0), DWD
  („Datenbasis: Deutscher Wetterdienst“), Lawinenwarndienste (Bayern, Tirol, Vorarlberg).
- **Exporte (PNG/PDF)**: Attribution ins Bild einbrennen, beim PDF zusätzlich Hinweis auf ODbL.
  GPX-Export enthält Quellenangabe im `<metadata>`-Block.

### 4.7 3D-Gelände und Performance
- 3D ist ein Schalter, kein Zwang. Standard: Desktop 3D an (Pitch 45°), Phone 2D (Akku).
- `maxPitch` ≤ 70°, Überhöhung 1,0–1,5. Bei `prefers-reduced-motion` keine Kamerafahrten.
- Große Datensätze als Vektorkacheln (MVT), nicht als riesiges GeoJSON; eigene Tracks
  vereinfachen (Douglas-Peucker) und statische/dynamische Quellen trennen.
- Nur sichtbare Ebenen laden; Daten unsichtbarer Ebenen nicht nachladen.
- Ziel: ≥ 30 fps beim Verschieben auf Mittelklasse-Phone, Erstdarstellung der Karte < 3 s auf 4G.

Quellen: [OSM – Attribution Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) ·
[OSM Wiki – Attribution](https://wiki.openstreetmap.org/wiki/Attribution) ·
[Mapbox – Working with large GeoJSON](https://docs.mapbox.com/help/troubleshooting/working-with-large-geojson-data/) ·
[MapLibre GL JS](https://maplibre.org/projects/gl-js/)

---

## 5. Dunkelmodus

- Drei Optionen in den Einstellungen: **System** (Standard, `prefers-color-scheme`), **Hell**,
  **Dunkel**. Auswahl lokal speichern; kein Aufblitzen des hellen Themes beim Laden (Theme-Klasse
  per Inline-Skript im `<head>` setzen).
- **Kein reines Schwarz** als Fläche: Hintergrund `#121212`, Text nicht reinweiß, sondern `#E6E6E6`.
- **Höhe durch hellere Flächen** statt Schatten: `surface-1` < `surface-2` < `surface-3`
  (siehe Tokens). Schatten im Dunkeln wirkungslos.
- **Farben entsättigen**: Akzentfarben in hellen, weniger gesättigten Tönen (z. B. `#A8C7FA`
  statt `#0B57D0`), damit sie nicht flimmern und 4.5:1 erreichen.
- **Top-Bar**: im Dunkeln `#1E1E1E` mit 1-px-Trennlinie `#333`, sonst verschmilzt sie.
- **Eigener dunkler Kartenstil** (nicht per CSS-`invert()`): dunkelgraue Grundfläche, gedämpfte
  Wege, Labels hell mit dunklem Halo, Schummerung reduziert (Deckkraft ~ 0,3).
- **Sicherheitsfarben bleiben offiziell** (EAWS, DWD): nicht entsättigen, stattdessen dunklen
  Umriss und Textlabel ergänzen. Ebenso in hellen Overlays auf dunkler Karte Deckkraft ~ 60 %.
- Exporte (PNG/PDF) immer im hellen Stil (Druck).
- Beide Themes mit allen Ebenen-Kombinationen per Screenshot-Test prüfen.

Quellen: [Material Design – Dark theme](https://m2.material.io/design/color/dark-theme) ·
[Material – Tone-based surfaces in M3](https://material.io/blog/tone-based-surface-color-m3)

---

## 6. Fehlermeldungen, Leer- und Ladezustände

### 6.1 Fehlermeldungen
- Aufbau: **Was ist passiert? – Warum (falls hilfreich)? – Was kann ich tun?** In Alltagssprache,
  ohne Fehlercodes im Haupttext (Code klein darunter für Support), ohne Schuldzuweisung.
- Fehler dort anzeigen, wo er entstanden ist (am Feld, in der Karte, am Upload), nicht nur als Toast.
- Darstellung: Symbol + Text + rote Umrandung (nicht nur Farbe), `role="alert"` bzw. `aria-live`.
- Eingaben bei Fehlern **nie löschen**.

| Schlecht | Gut |
|---|---|
| „Fehler 400“ | „Die Datei „tour.gpx“ enthält keine Trackpunkte. Exportiere die Tour in deiner App erneut als GPX und lade sie hier hoch.“ |
| „Ungültige Eingabe“ | „Bitte gib eine E-Mail-Adresse wie name@beispiel.de ein.“ |
| „Netzwerkfehler“ | „Wetterdaten konnten nicht geladen werden. Wir versuchen es automatisch erneut. [Jetzt erneut versuchen]“ |

### 6.2 Inline-Validierung
- Prüfen beim Verlassen des Feldes (`blur`) bzw. beim Absenden, **nicht während des Tippens**.
- Fehler verschwindet sofort, sobald die Eingabe korrigiert ist.
- Beim Absenden mit Fehlern: Fokus aufs erste fehlerhafte Feld, Zusammenfassung oben.

### 6.3 Ladezustände
- < 1 s: kein Indikator (verhindert Flackern; Indikator erst nach ~ 400 ms einblenden).
- 1–10 s: **Skeleton** für Struktur (Seitenleiste, Info-Karten, Listen), **Spinner** für
  einzelne Aktionen (Ebene laden → Spinner im Zähler-Badge).
- > 10 s: **Fortschrittsbalken mit Prozent** und Restzeit (GPX-Upload, PDF-Export).
- Die Karte zeigt sofort die Grundkarte; Ebenen erscheinen nach und nach. Skeletons haben die
  Maße des Endinhalts (kein Layoutsprung, siehe CLS).

### 6.4 Leerzustände
- Erklären + nächste Aktion anbieten, z. B. „Noch keine Touren. Lade eine GPX-Datei hoch, damit
  Firno deine persönliche Gehzeit lernt. [GPX hochladen]“.
- „Keine Warnungen“ ist ein positiver Zustand: „Keine amtlichen Warnungen für diesen Ausschnitt.
  Stand: 07.12., 12:31“ (Referenz `sentinel-d-keine-warnungen.png`).

### 6.5 Offline und veraltete Daten
- Offline-Banner unter der Top-Bar: „Offline – Touren, Offline-Karten und zuletzt geladene Berichte bleiben verfügbar.“
- Offline gespeicherte Gebiete: Menü → „Offline-Karten“, Karte-Panel unten, Tour-Menü „Gebiet offline speichern“.
- Gecachte Lawinen-/Wetterdaten mit Alter markieren; abgelaufene Lageberichte deutlich
  ausgrauen + „Abgelaufen – nicht für Tourenentscheidung verwenden“.
- Aktionen, die Netz brauchen (Teilen, Upload), deaktivieren mit Begründung im Tooltip;
  Uploads in eine Warteschlange legen und bei Verbindung nachholen.

Quellen: [NN/g – Error-Message Guidelines](https://www.nngroup.com/articles/error-message-guidelines/) ·
[NN/g – Hostile Error Messages](https://www.nngroup.com/articles/hostile-error-messages/) ·
[NN/g – Progress Indicators](https://www.nngroup.com/articles/progress-indicators/)

---

## 7. Formulare, Anmeldung, Konto und Recht

### 7.1 Anmeldung
- Primär **„Mit Google anmelden“** (offizieller Button nach Google-Branding-Richtlinien) und
  **E-Mail-Link** (passwortlos) bzw. Passkey. Passwort nur als Fallback.
- Karte und Lawinenlage **ohne Konto** nutzbar; Anmeldung erst beim Speichern/Hochladen verlangen.
- WCAG 3.3.8 (AA): kein Merk- oder Rätseltest. Einfügen und Passwort-Manager erlauben,
  korrekte `autocomplete`-Attribute (`email`, `current-password`, `new-password`,
  `one-time-code`), Passwort-anzeigen-Schalter.
- E-Mail-Link: Hinweis „Öffne den Link auf diesem Gerät“, Gültigkeit kurz (z. B. 1 h) und angezeigt.

### 7.2 Passwort zurücksetzen
- Ein Feld (E-Mail), eine Aktion. Antwort immer gleich, unabhängig davon, ob ein Konto existiert:
  „Falls ein Konto zu dieser Adresse besteht, haben wir dir einen Link geschickt.“
- Link zeitlich begrenzt; nach dem Zurücksetzen direkt angemeldet weiterleiten.

### 7.3 Formulare allgemein
- Ein Feld pro Zeile, Label über dem Feld (kein Platzhalter als Label), Pflichtfelder markieren.
- Bereits bekannte Daten nicht erneut abfragen (WCAG 3.3.7).
- Passende Tastaturen: `inputmode="decimal"` für Zahlen, `type="email"`.

### 7.4 Konto pausieren, löschen, abmelden
- Pfad: **Menü → Einstellungen → Konto**, max. 2 Klicks bis „Konto löschen“, nicht versteckt.
- **Abmelden**: ein Klick, keine Rückfrage.
- **Pausieren**: erklärt, was passiert (Daten bleiben, geteilte Links werden deaktiviert,
  Reaktivierung durch Anmelden).
- **Löschen**: Bestätigungsdialog nennt konkret die Folgen („12 Touren, 3 geteilte Links und deine
  Gehzeitprognose werden endgültig gelöscht“), bietet vorher **„Alle Touren als GPX exportieren“**
  an (Datenportabilität, Art. 20 DSGVO) und verlangt eine bewusste Handlung (Eingabe von
  „LÖSCHEN“ oder erneute Anmeldung – Firebase verlangt bei älteren Sitzungen ohnehin
  `requires-recent-login`, dieses Ereignis freundlich abfangen).
- Destruktiver Button rot, beschriftet mit der Aktion („Konto endgültig löschen“), nicht „OK“.
- Löschung **unverzüglich** ausführen (Art. 17 DSGVO; Antwortfrist auf Anträge max. 1 Monat,
  Art. 12 Abs. 3) – inkl. Firestore-Dokumente, Storage-Dateien, Auth-Eintrag. Bestätigung per E-Mail.
  Gesetzlich aufzubewahrende Daten benennen.

### 7.5 Rechtliche Seiten (kurz)
- **Impressum** (§ 5 DDG): leicht erkennbar, unmittelbar erreichbar (max. 2 Klicks), ständig
  verfügbar. Link „Impressum“ (genau so benannt) unten in der Seitenleiste bzw. im Phone-Menü.
- **Datenschutzerklärung** (Art. 13 DSGVO): gleichwertig verlinkt; nennt Firebase (Google),
  Kartenkachel-Server (IP-Übermittlung), Wetter-/Lawinen-APIs, Speicherdauer, Betroffenenrechte.
- **Einwilligung** (§ 25 TDDDG): Für Analytics (z. B. Firebase/Google Analytics) und andere nicht
  unbedingt erforderliche Speicherzugriffe vorher einwilligen lassen. „Ablehnen“ gleichrangig zu
  „Akzeptieren“ (gleiche Ebene, gleiche Größe). Technisch notwendiges (Auth-Sitzung,
  Theme, letzte Kartenansicht) braucht keine Einwilligung. Widerruf jederzeit in den Einstellungen.
- Consent-Banner darf Lawinenwarnung und Fokus nicht verdecken (SC 2.4.11).

Quellen: [NN/g – Passwordless Accounts](https://www.nngroup.com/articles/passwordless-accounts/) ·
[Apple – Account deletion](https://developer.apple.com/support/offering-account-deletion-in-your-app/) ·
[§ 25 TDDDG](https://www.gesetze-im-internet.de/ttdsg/__25.html) ·
[IHK – Impressumspflicht](https://www.ihk.de/koeln/hauptnavigation/recht-steuern/impressum-pflichtangaben-auf-websites-5271690) ·
[DSK – Orientierungshilfe Digitale Dienste](https://datenschutzkonferenz-online.de/media/oh/OH_Digitale_Dienste.pdf)

---

## 8. Performance-UX (Core Web Vitals)

Zielwerte (75. Perzentil, mobil und Desktop gleich):

| Metrik | Gut | Schlecht |
|---|---|---|
| LCP (Largest Contentful Paint) | ≤ 2,5 s | > 4,0 s |
| INP (Interaction to Next Paint) | ≤ 200 ms | > 500 ms |
| CLS (Cumulative Layout Shift) | ≤ 0,1 | > 0,25 |

**Regeln für Firno**
- App-Shell (Top-Bar, Seitenleiste, Warnkarten-Platzhalter) sofort rendern; MapLibre per
  dynamischem `import()` nachladen. Das Canvas zählt nicht als LCP-Element – LCP ist meist
  Text in Seitenleiste oder Warnkarte, also diese priorisieren.
- Initiales JS (ohne MapLibre) ≤ 200 KB gzip; Rechtsseiten, PDF-Export, Höhenprofil-Diagramm
  als eigene Chunks.
- **INP**: Checkbox ändert ihren Zustand sofort; Laden der Ebene danach asynchron.
  GPX-Parsing und Gehzeitberechnung im Web Worker; Eingaben in Suche/Route entprellen (150–300 ms).
- **CLS**: Feste Höhen für Top-Bar, Warnkarte, Banner, Skeletons; Offline-/Consent-Banner als
  Overlay statt Inhalte zu verschieben; Schriftarten mit `font-display: swap` + passenden Fallback-Metriken.
- Kacheln und statische Daten mit langer Cache-Dauer, Service Worker für App-Shell.
- Messen mit `web-vitals` im Feld (nur nach Einwilligung) und Lighthouse in CI.

Quelle: [web.dev – Core Web Vitals Thresholds](https://web.dev/articles/defining-core-web-vitals-thresholds)

---

## 9. Sicherheitskritische Informationen

### 9.1 Lawinengefahr (EAWS)

| Stufe | Bezeichnung | Farbe | Textfarbe darauf |
|---|---|---|---|
| 1 | gering | `#CCFF66` | Schwarz |
| 2 | mäßig | `#FFFF00` | Schwarz |
| 3 | erheblich | `#FF9900` | Schwarz |
| 4 | groß | `#FF0000` | Schwarz (5,2:1; Weiß nur 4,0:1) |
| 5 | sehr groß | rot-schwarz kariert (offizielles Muster) | Weiß auf schwarzem Label |

- Immer **Ziffer + Bezeichnung + Farbe + offizielles Piktogramm**, nie nur Farbe.
- Gelbe/grüne Flächen haben auf hellgrauer Karte < 3:1 → dunkler Umriss (1–1,5 px, `#333`).
- Höhen- und Expositionsabhängigkeit („oberhalb 1800 m: 3, darunter: 2“) und Lawinenprobleme
  anzeigen, wenn der Bericht sie liefert.
- Immer sichtbar: Gültigkeitszeitraum, Herausgeber (Lawinenwarndienst Bayern, LWD Tirol,
  LWD Vorarlberg – Kleinwalsertal und Tannheimer Tal sind Österreich!), Link zum Originalbericht.
- EAWS überarbeitet die Skala (Einführung geplant für Winter 2027/28): Farben und Bezeichnungen
  zentral in einer Konfigurationsdatei halten.

### 9.2 Notrufnummern
- Dauerhaft erreichbarer „Notruf“-Button (Menü auf Desktop, Sheet-Kopf auf Phone, max. 1 Tipp).
- Inhalt: **112** (Euro-Notruf, DE und AT; in Bayern direkt zur Integrierten Leitstelle inkl.
  Bergwacht), **140** (Alpin-Notruf/Bergrettung Österreich), 144 (Rettung AT).
  Nummern als `tel:`-Links, mind. 48 px hoch.
- Aktuelle Position als Koordinaten (Dezimalgrad und UTM) zum Vorlesen/Kopieren anzeigen,
  wenn der Nutzer die Standortfreigabe erteilt hat.
- Hinweis: 112 funktioniert auch ohne SIM/Guthaben in jedem verfügbaren Netz.

### 9.3 Haftungsausschluss und Vertrauensgrenzen
- Kurzer, sichtbarer Hinweis beim ersten Start und im Routen-Panel: „Firno ersetzt weder den
  amtlichen Lawinenlagebericht noch eigene Tourenplanung und Einschätzung vor Ort.“
- Hangneigung, Gehzeitprognose und Routen sind **Planungshilfen**: Datengrundlage und
  Genauigkeit per „?“ erklären (z. B. Auflösung des Geländemodells).
- Fehlende oder veraltete Sicherheitsdaten nie als „keine Gefahr“ darstellen:
  „Keine Daten“ (grau schraffiert) ≠ „Stufe 1“.
- DWD-Warnungen mit offiziellem Wortlaut, Stufe (z. B. „Stufe 1 von 4“), Zeitraum und Quelle.

Quellen: [EAWS – Avalanche Danger Scale](https://www.avalanches.org/standards/avalanche-danger-scale/) ·
[EAWS – Downloads (Farbwerte)](https://www.avalanches.org/downloads/) ·
[oesterreich.gv.at – Verhalten bei Lawinen- und Bergunfällen](https://www.oesterreich.gv.at/themen/notfaelle_unfaelle_und_kriminalitaet/katastrophenfaelle/1/Seite.29500327.html) ·
[DAV – Notruf und Rettung in den Alpen](https://www.alpenverein.de/artikel/notruf-und-rettung-in-den-alpen_3802c636-0bd1-4f83-a33a-e9b266bd51d8)

---

## 10. Release-Checkliste

**Grundlagen**
- [ ] Alle Seiten auf 360 px, 768 px, 1280 px und 1920 px Breite geprüft
- [ ] Hell- und Dunkelmodus mit allen Ebenen geprüft, kein Aufblitzen beim Laden
- [ ] Karte nimmt auf jedem Breakpoint den größten Teil des Bildschirms ein

**Barrierefreiheit**
- [ ] Textkontrast ≥ 4.5:1, UI-/Kartenelemente ≥ 3:1 (automatisiert mit axe/Lighthouse)
- [ ] Alle Touch-Ziele ≥ 44 × 44 px, inkl. „?“-Symbole und Kartenmarker
- [ ] Komplette Bedienung per Tastatur, Fokus immer sichtbar und nicht verdeckt
- [ ] `prefers-reduced-motion` schaltet Kamerafahrten ab
- [ ] Keine Information nur über Farbe (Farbenblind-Simulation durchgeführt)
- [ ] Screenreader-Test (VoiceOver/TalkBack/NVDA) für Ebenenliste, Dialoge, Fehlermeldungen

**Karte**
- [ ] OSM- und alle Quellenattributionen ohne Interaktion sichtbar, auch auf dem Phone
- [ ] PNG/PDF-Exporte enthalten Attribution und ODbL-Hinweis
- [ ] Standardebenen ≤ 6, Ebenen außerhalb ihres Zoombereichs als solche gekennzeichnet
- [ ] Bottom-Sheet: drei Rasthöhen, schließt mit Zurück-Taste, verdeckt Auswahl nicht
- [ ] 3D läuft mit ≥ 30 fps auf Mittelklasse-Phone oder ist dort standardmäßig aus

**Zustände und Texte**
- [ ] Jede Fehlermeldung nennt Ursache und Lösung, keine nackten Fehlercodes
- [ ] Lade-, Leer- und Offline-Zustände für jede Liste und jede Ebene vorhanden
- [ ] Alle Texte auf Deutsch, korrekte Umlaute, Bergsport- statt Technikbegriffe

**Sicherheit**
- [ ] EAWS-Stufen mit Ziffer, Bezeichnung, offizieller Farbe und Piktogramm
- [ ] Lagebericht zeigt Gültigkeit, Herausgeber und Link; abgelaufene Daten deutlich markiert
- [ ] „Keine Daten“ ist klar von „Stufe 1“ unterscheidbar
- [ ] Notruf (112, 140) mit 1 Tipp erreichbar, `tel:`-Links funktionieren
- [ ] Haftungsausschluss beim ersten Start und im Routen-Panel sichtbar

**Konto und Recht**
- [ ] Nutzung der Karte ohne Konto möglich
- [ ] Konto löschen in ≤ 2 Klicks erreichbar, mit Folgenbeschreibung, GPX-Export und Bestätigung
- [ ] Löschung entfernt Auth, Firestore und Storage vollständig; Bestätigungs-E-Mail kommt an
- [ ] Impressum und Datenschutz von jeder Ansicht in ≤ 2 Klicks erreichbar
- [ ] Analytics erst nach Einwilligung; „Ablehnen“ gleichrangig; Widerruf in Einstellungen

**Performance**
- [ ] LCP ≤ 2,5 s, INP ≤ 200 ms, CLS ≤ 0,1 (Lighthouse mobil + Felddaten)
- [ ] MapLibre und selten genutzte Funktionen per Code-Splitting nachgeladen
- [ ] GPX-Parsing im Web Worker, Ebenen-Checkbox reagiert sofort

---

## Anhang: Referenzen Ubilabs (Feuerwehr Düsseldorf) und umgesetzte Entscheidungen

Bilder und Quellen: `docs/reference/` und `docs/reference/ubilabs/QUELLEN.md` (nur interne Referenz, nicht veröffentlichen).

Beobachtungen aus den Referenzen:
- Tiefschwarze Kopfleiste, weiße Seitenleiste, Kategorie-Köpfe hellgrau (~#D9D9D9) mit runder Zähler-Plakette.
- Sehr helle, neutrale Grundkarte; Bereiche außerhalb des Interessengebiets werden grau abgedeckt.
- Jede Datenart hat eine eigene Markerform (dunkelblaue Kacheln mit großer Zahl + kleiner Einheit, runde Messwert-Plaketten); Führungslinien schwarz mit Punkt.
- Warnkarten weiß, Ring in Stufenfarbe, große Ziffer („Stufe 1/4“), Gültigkeit, Link.
- Kompakte Index-Karten mit Ring („1/5“), gleich breit, gestapelt.

In Firno umgesetzt:
- Ecken 4 px (Karten, Buttons, Felder); nur Zähler, Ringe und Marker rund.
- Standardkarte „Grau“: hell in 2D, dunkelgraues Reliefmodell in 3D; bunte Raster-Overlays standardmäßig aus.
- Status-Kacheln einheitlich: Ring links (44 px), Titel, eine Zeile Kontext, Meta-Zeile.
- Aktionsleisten als gleich breite Kacheln mit Symbol über Text (Muster wie Google/Apple Karten);
  destruktive Aktionen (Löschen) nicht in der Hauptleiste, sondern als roter Textlink am Ende.
- Notfall-Rot fest #d6122a (auch im Dunkelmodus), Akzentblau #2563eb (dunkel #60a5fa) nur für eigene Touren/Auswahl,
  Petrol #0d9488 für Planungen, Sonne #e8590c, EAWS-Farben ausschließlich für Lawinengefahr.
- Marke: Name immer klein – „firno“. Schriftzug in Gloock (klassische Serifenschrift mit kräftigem Kontrast, SIL OFL 1.1, Quelle `scripts/fonts/`) mit fi-Ligatur, als Umriss (keine Webschrift). In der Kopfleiste nur der Schriftzug in Weiß, kein Zeichen daneben. App-Symbol/Favicon: das „f“ in Papierweiß #f4f0e6 auf dem verschwommenen Verlauf der Kopfleiste (Petrol oben links, Mint und Gold unten rechts). Teilen-Bild: Papierweiß, echte Höhenlinien (Allgäuer Hauptkamm), Schriftzug, Domain firno.de. Alle Dateien (Favicon, App-Symbole, Teilen-Bild, src/lib/brand.ts) erzeugt `python3 scripts/brand_assets.py` – nicht von Hand ändern.
