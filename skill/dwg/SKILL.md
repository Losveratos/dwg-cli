---
name: dwg
description: >
  dwg cli (Arbeitsname) von Daten-WG: aus einer App-Spec (JSON) entstehen eine Fabric App (Rayfin, React) mit den
  Original-Visuals ChartKitchen und P&L Statement byDatenWG und derselbe Bericht als Power-BI-Projekt (PBIP/PBIR).
  Templates ansehen, Kacheln aus Templates mit Feldvorschlägen anlegen, DAX-Abfragen erzeugen, Visuals in PBIP
  eintragen, alles ohne Fabric testen (Mini-DAX, Browser-Test). Auslösen, wenn der Nutzer sinngemäß sagt „dwg“,
  „App-Spec“, „bau mir eine Fabric-App-Seite mit ChartKitchen/P&L“, „dieselbe Seite als Power-BI-Bericht“,
  „Seite aus Template C03/T04B“, „Spec in die App schreiben“, „PBIP aus der Spec“, „ChartKitchen in der Fabric App“,
  „MockupKitchen-Export als App“, „Spec in MockupKitchen öffnen“, „Fabric App fürs Handy“, „Tab-Leiste“, „Burger-Menü“, „gespeicherte Filter“,
  „neues Visual-Release in die Apps/Berichte bringen“, „deployen“, „in den Workspace bringen“, „dwg deploy“,
  „bestehenden Bericht in unsere Standards rahmen“, „Bericht aus Fabric holen“, „fabric pull“.
---

# dwg · eine Definition für Fabric App und Power BI

Alles liegt im Repo **dwg-cli** (GitHub `Losveratos/dwg-cli`), Einstieg `node dwg.mjs` im Repo-Root. Das
Spec-Format mit allen Rollen steht in [`references/app-spec.md`](references/app-spec.md), das deutsche Handbuch in
`docs/handbuch.md`, der Überblick in `README.md`.

**Als Plugin installiert** (`/plugin marketplace add Losveratos/dwg-cli`, dann `/plugin install dwg@dwg-cli`; meldet
Claude Code unter Windows den Marketplace als nicht gefunden: `git config --global core.longpaths true`): Das Repo
liegt dann in `${CLAUDE_PLUGIN_ROOT}`. Steht hier ein echter Pfad, rufe jedes `node dwg.mjs …` dieses Skills als
`node "${CLAUDE_PLUGIN_ROOT}/dwg.mjs" …` auf, und zwar im Projekt des Nutzers (dorthin schreibt dwg, nicht in den
Plugin-Ordner); Beispiel-Specs liegen unter `${CLAUDE_PLUGIN_ROOT}/specs/`. Der MCP-Server `dwg` (Werkzeuge
`kitchen_open` … `dwg_deploy`) läuft schon mit, MockupKitchen kommt von der Live-Seite. Ohne npm-Pakete gehen MCP,
`mockup open`, `check`, `app page`, `pbip pages` und `dwg deploy` (den Bericht prüft dann `pbir validate`); nur für
`dwg validate` allein einmal `npm ci --no-audit --no-fund` in `${CLAUDE_PLUGIN_ROOT}`.
`node "${CLAUDE_PLUGIN_ROOT}/dwg.mjs" doctor` prüft das.
Steht in diesen Aufrufen statt eines Pfads noch der Platzhalter mit CLAUDE_PLUGIN_ROOT, ist dwg nicht als Plugin
installiert: dann gilt der Repo-Pfad.

Ohne Zugriff auf das Repo (z. B. ein Chat ohne geöffneten Ordner und ohne Plugin): zuerst den Nutzer bitten, das
Plugin zu installieren (zwei Zeilen oben), den Ordner `dwg-cli` zu öffnen oder das Repo zu klonen. Ohne Repo kannst
du Specs entwerfen und erklären, aber nichts erzeugen oder testen.

## Was es gibt

| Teil | Pfad | Zweck |
| --- | --- | --- |
| Adapter `@dwg/visuals` | `visuals/` | ChartKitchen und P&L mit **ihrem Original-Code** außerhalb von Power BI; `daxQuery()` baut die Abfrage aus der Rollenbindung. `dist/` ist committet, `visuals/pbiviz/` hat die passenden `.pbiviz`. Neues Visual-Release: `dwg visuals update --dry-run`, dann ohne `--dry-run` (Adapter, `.pbiviz`, Beispielberichte, Doku, Tests in einem Schritt); `dwg doctor` meldet, wenn eine neuere Version veröffentlicht ist |
| Templates | `templates/`, `visuals/dist/templates.json` | `dwg templates` (47 Templates: 24 ChartKitchen, 23 P&L einschließlich der Ansichtsvorlage 11A ROI-Baum, Rollen Pflicht/empfohlen/optional), `dwg tile add` (Kachel aus Template, Feldvorschläge aus dem TMDL) |
| App-Generator | `app/` | `dwg app page` schreibt Adapter, `DwgPage`/`DwgShell` und die Seiten in eine Rayfin-App |
| PBIP-Generator | `pbip/` | `dwg pbip new` · `register` · `pages`, `dwg validate` gegen die offiziellen PBIR-Schemas |
| MockupKitchen-Bausteine | `mockup/`, `layout/` | `dwg lint --spec` (Pixelraster, Barrierefreiheit), `dwg mockup import` (mockup-spec.json oder Export-ZIP aus MockupKitchen, specVersion 3 und 4 → App-Spec, auch Handy-Format), `dwg mockup export` (App-Spec → MockupKitchen-Stand, zurück mit `import --base`; `--app` liest eine von dwg gebaute Rayfin-App), `dwg mockup open` (Rundlauf im Browser ohne Dateien von Hand), `dwg mcp` (MCP-Server: MockupKitchen im Chat mit dem Agenten, Ablauf I), `dwg mockup build` (aus dem Kitchen-Repo holen; nicht von Hand ändern, `--check` läuft in der CI) |
| Modell | `model/` | `dwg model check` (Reifeprüfung des Semantikmodells für P&L und ChartKitchen, Ampel und Fix je Punkt), `dwg model scaffold` (Fehlendes anlegen über `te`, Ablauf J) |
| Fabric | `fabric/` | `dwg fabric status` (fab da und angemeldet?), `dwg fabric list` (Workspaces, Berichte und Fabric Apps, nur lesend; `--local` sucht den Quellordner einer App), `dwg fabric pull` (Bericht und Modell aus dem Workspace als PBIP holen, nur lesend, Ablauf M), `dwg fabric serve` (MCP-Server: Semantikmodelle mit der `fab`-Anmeldung lesen) |
| Sandbox | `sandbox/` | `dwg sandbox` (Ablauf K): synthetische Beispieldaten aus TMDL oder Gold-Lakehouse, Sandbox in Fabric, am Ende nur die Verbindung tauschen |
| Beispiele | `specs/`, `examples/` | `spike.json`, `guv.json`, `showcase.json` (jedes Template eine Seite) mit Modellen und Berichten |

## Voraussetzungen

- Einrichten mit **`node install.mjs`** im Repo-Root (Pakete, Chromium, Skill, Selbsttest). Bei Problemen zuerst
  `node dwg.mjs doctor`; aktualisieren mit `node dwg.mjs update`.
- Node 20 oder neuer (empfohlen 22). Für Rayfin-Apps npm 11 (`npx -y npm@11 install` im App-Ordner).
- `dwg visuals build` und `dwg mockup build` brauchen einen Klon von **PowerBI-Kitchen-** (Visual-Quellcode) neben
  diesem Repo oder `DWG_KITCHEN=<pfad>`. Sonst reicht das committete `visuals/dist`.
- `dwg mockup import` braucht Python 3. Browser-Tests brauchen Playwright mit Chromium.
- MockupKitchen: ab 0.15.1 für den Rundlauf (Ablauf H, I), ab 0.16.0 für „Bestehendes Projekt“ (Ablauf M).

## Ablauf J · Modell prüfen und vorbereiten (`dwg model`)

Vor der ersten Kachel, und immer wenn ein Modell neu ist oder Felder fehlen. Gute P&L- und ChartKitchen-Seiten
brauchen AC, PY, PL und FC je Kennzahl, eine Datumstabelle mit Ist-Grenze und eine Kontendimension.

1. **Prüfen:** `node dwg.mjs model check --model <X>.SemanticModel [--spec <spec>]`. Ampel je Punkt mit Klartext und
   Fix: Datumstabelle (markiert, Monatsname mit Sortierspalte, Periode, Ist-Flag oder letzter Ist-Tag),
   Szenario-Measures je Kennzahl (Tabelle mit ✓ vorhanden, + legt scaffold an, · fehlt Basis), Sortierspalten,
   Kontendimension (L1..Ln, KontoID, SortOrder, RowType, FormulaDef, SignConvention, DisplayInvert, VarianceInvert),
   Kennzahl-Dimension für KPI-Karten, Templates mit Pflichtfeldern. Mit `--spec`: je Kachel, welche Felder fehlen.
   Exit 0 ohne Rot (`--strict`: auch ohne Gelb), 1 sonst, 2 bei Aufruf- oder Lesefehlern; `--json` für Daten.
2. **Plan ansehen:** `node dwg.mjs model scaffold --model <X>.SemanticModel [--accounts <kontenplan.csv>] [--deltas]`
   zeigt, was dwg anlegen würde, und schreibt nichts. PY per Szenario-Tausch im AC-Ausdruck, sonst per
   `SAMEPERIODLASTYEAR`; PL und FC nur per Tausch (ohne Plan- oder Forecastdaten kein Measure, das steht unter
   „nicht angelegt“). Dazu „bis Ist“, Gesamtjahr (FY), Sortierspalten, Datumstabelle markieren, Calculation Group
   `Kennzahl` für Karten, Kontentabelle aus dem Kontenplan (Spalten wie KontoID, ParentID oder L1..Ln, Konto, RowType,
   FormulaDef, SignConvention; Fehlendes mit Vorgabe und Hinweis). Auswahl: `--measure <Stamm>`, `--kpi <Stamm,…>`,
   `--no-kpi`, `--account-key "'Fakten'[KontoID]"`.
3. **Dem Nutzer den Plan zeigen**, Vorgaben nennen (Vorzeichen, Invertierung, Precedence) und erst dann
   `--apply`. Das schreibt über `te script` (rund eine Minute je Phase) und prüft mit `te validate --errors-only`.
   Power BI Desktop vorher schließen oder das Banner „Apply external changes“ nutzen (siehe CLAUDE.md).
4. **Direct Lake:** keine berechneten Spalten oder Tabellen. dwg schreibt den Kontenplan als CSV neben das Modell
   und nennt den Weg (`fab table load`, Tabelle im Modell, Beziehung). Measures legt es trotzdem an.
5. **Danach** `model check` erneut, dann Ablauf A (`tile add` findet die neuen Felder über die Namen).

## Ablauf K · Ohne echte Daten arbeiten (`dwg sandbox`)

Wenn der Nutzer mit dir an Bericht oder Modell arbeiten will, ohne echte Daten zu zeigen, oder wenn ein Modell keine
Daten hat. Vertrag: `sandbox/DESIGN.md`, Handbuch Kapitel Sandbox.

1. **Prüfen:** `node dwg.mjs sandbox doctor --workspace <Sandbox-Workspace> [--model <X>.SemanticModel]`. Bei Rot
   (deine Anmeldung sieht echte Workspaces, `cache.abf` oder `.pbix` neben dem Modell) **stoppen** und dem Nutzer
   sagen, dass du eine eigene Identität nur mit Sandbox-Zugriff brauchst.
2. **Daten:** `node dwg.mjs sandbox build --model <X>.SemanticModel --out <ordner> --from JJJJ-MM --to JJJJ-MM
   --actual-to JJJJ-MM`. Gelbe Scan-Befunde (Literale aus DAX) zeigst du dem Nutzer; **nur er** gibt frei
   (`sandbox scan --write-approval`). Ohne Modell, nur Gold-Lakehouse: `schema --lakehouse` läuft mit der Anmeldung
   des **Nutzers**, nicht deiner; dann `model`, `profile`, `generate`, `check`.
3. **Lokal bauen und prüfen:** `tile add`, `mockup`, `app page`, `scale snapshot --data <ordner>/dataset.mjs`.
4. **Fabric:** `sandbox up … --workspace <Sandbox-Workspace>` erst als Plan zeigen, dann `--yes` nach Ja des Nutzers.
5. **Nie selbst:** `swap --to real`, `promote`, `deploy` in echte Workspaces, `--allow-any-workspace`,
   `--allow-sandbox-data`. Das macht der Nutzer am Ende; du nennst ihm die Befehle.

## Ablauf A · Seite aus einem Template

1. **Modell klären:** Welches Semantikmodell liegt als PBIP/TMDL vor (`*.SemanticModel/definition/tables/*.tmdl`)?
   Neues oder fremdes Modell: zuerst Ablauf J (`dwg model check`).
2. **Slicer und Filter zuerst:** Soll die App einen wählbaren Zeitraum oder andere Slicer haben, stehen `slicers` (mit
   `default`) und feste `filters` in der Spec, **bevor** die erste Kachel entsteht. Slicer öffnen das Filter-Panel links
   und schieben den Inhaltsbereich (1920 × 1080: x 327 statt 27); `tile add` legt nur dann richtig ab. Neue Spec mit
   Slicer anlegen (Datei mit diesem Inhalt schreiben, Spalte aus dem Modell):
   ```json
   { "name": "Vertrieb", "slicers": [{ "column": "'Kalender'[Jahr]", "label": "Jahr", "default": [2026] }], "pages": [] }
   ```
   Kommt ein Slicer doch erst später dazu: Rezept „Slicer nachträglich“ unten.
3. **Template wählen:** `node dwg.mjs templates` (Übersicht), `node dwg.mjs templates T04B` (Rollen, Einstellungen).
4. **Kachel anlegen:** `node dwg.mjs tile add --spec <spec> --new-page "<Name>" --template <ID> --model <X>.SemanticModel
   [--measure <Stamm>] [--<rolle> <feld>] [--rect x,y,b,h] [--dry-run]`. Was nicht eindeutig ist, nennt dwg mit
   Kandidaten; dann mit `--<rolle> <feld>` angeben, nicht raten. Strukturtabellen (P&L T01/T02): Ebenen angeben (Region, Kunde).
5. **Prüfen:** `node dwg.mjs lint --spec <spec>` (Raster, Barrierefreiheit) und
   `node dwg.mjs check --spec <spec> --model <X>.SemanticModel` (Aufbau, Filter, Rollen, Felder, mit `--model` auch
   Werttypen; ohne App und Bericht). Exit 0 ohne Fehler (mit `--strict` auch ohne Warnungen), Exit 1 bei Befunden,
   Exit 2 bei Aufruf- oder Lesefehlern; `--json` liefert Befunde mit `code`, `page`, `tile`. Immer mit `--model`, wenn
   das Modell vorliegt: dann gilt „grün in check“ auch für `app page` und `pbip pages`. `VALUE_TYPE` heißt, ein Wert
   in Filter, Slicer-`default` oder gespeichertem Filter passt nicht zum Datentyp der Spalte (`"2026"` auf int64).
   `DAX_MEASURE` (Hinweis) heißt, eine Kennzahl ist ein DAX-Ausdruck: geht nur in der App, `pbip pages` lehnt ab.
   Hinweise auf feste Jahres- oder Monatsfilter nicht still übergehen: dem Nutzer den Slicer mit Vorgabe vorschlagen.
   Mit Notation weiter in Ablauf F.

**Rezept „Slicer nachträglich“: Rechtecke neu setzen.** Steht schon eine Kachel in der Spec und kommt danach ein
Slicer dazu, liegen alle Rechtecke aus `tile add` links im neuen Filter-Panel (`lint`: Fehler „außerhalb des
Inhalts“, `check`: „liegt nicht im Inhaltsbereich“; `check --fix` hat dafür keinen Patch). Erst `slicers` in die Spec
schreiben, dann aus dem Repo-Root jede Kachel aus dem Raster ohne Slicer in das Raster mit Slicer übertragen (gleiche
Spalten und Zeilen, Inhalt 1920 × 1080: x 327 bis 1893, y 123 bis 1017, siehe `references/app-spec.md`, Layout-Vertrag):
```bash
node --input-type=module -e 'import fs from "node:fs"; import { layoutOf } from "./app/lib/app.mjs"; import { transfer } from "./layout/pixelgrid.mjs"; const f = process.argv[1], spec = JSON.parse(fs.readFileSync(f, "utf8")), ohne = { ...spec, slicers: [] }; for (const p of spec.pages) for (const t of p.tiles) t.rect = transfer(t.rect, layoutOf(ohne, p), layoutOf(spec, p)); fs.writeFileSync(f, JSON.stringify(spec, null, 2) + "\n");' <spec>
node dwg.mjs lint --spec <spec>
```
Danach `lint` und `check` wie in Schritt 5. In PowerShell die Zeile in eine Datei `relayout.mjs` im Repo-Root legen
(ohne `node --input-type=module -e` und die Anführungszeichen außen) und `node relayout.mjs <spec>` aufrufen.

## Ablauf B · Fabric App

1. **Erzeugen:** `node dwg.mjs app page --app <Rayfin-App> --spec <spec> --connector <name> [--model <X>.SemanticModel]`.
   Der Konnektor (Typ `fabric-semanticmodel`) muss in `rayfin/rayfin.yml` stehen, der Hook
   `use-semantic-model-query` (Pack `analytics`) in der App. Immer mit `--model`, wenn das Modell als PBIP vorliegt:
   dann schreibt dwg `fabscan.json` für den Governance-Scanner (feste Filter der Spec stehen dort als `visibleFilters`,
   auch ohne `--model`; nicht von Hand pflegen, jeder Lauf ersetzt die seiner Seiten). Schriften liefert dwg lokal mit (Google-Links in
   `index.html` fliegen raus); `node dwg.mjs check --app <Rayfin-App>` meldet übrige fremde Schriften.
2. **Einbinden** in `src/App.tsx` (gehört der App): `<DwgPage page={page} connection="<name>" isDark={isDark} />`,
   viele Seiten mit Navigation und Filter-Panel: `<DwgShell app={app} connection="<name>" isDark={isDark} />`.
   Navigation über ☰ (Seitenmenü als Popup mit Suche, ‹ › für vorige/nächste Seite). Das Filter-Panel ist
   einklappbar (Taste F, Chips oben), die Seite passt sich der Fensterhöhe an. Zahlen im
   Untertitel aus der Spec rechnen (`templateCount(app)` aus `./dwg/dwg-page`), nicht fest eintragen.
3. **Prüfen** in der App: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
4. **Deploy** mit `dwg deploy` (Ablauf L): erst den Plan zeigen, ausführen nur nach Michaels Freigabe im Chat.

Was die Shell außerdem kann (Felder in [`references/app-spec.md`](references/app-spec.md), Abschnitt App-Rahmen):
**gespeicherte Filter** (`savedFilters`, Chip-Zeile unter dem Seitenkopf: Klick setzt die Slicer, erneuter Klick hebt
auf), **Tab-Leiste** (`navigation: "tabs"`, bis zu fünf Seiten unten, `pages[].tab: false` nimmt eine Seite heraus),
**Ansichten** (Seiten mit gleicher `viewGroup` sind eine Seite mit Umschalter, die Filter bleiben), **Visual-Wechsel**
je Kachel (`alternatives`, Schalter oben rechts, jede Fassung fragt neu ab), `crossFilter: false` und **Drill-through**
(`tiles[].link: { page }` auf der Quellkachel, `pages[].drillthrough: { fields }` auf der Zielseite: Rechtsklick auf
einen Datenpunkt oder Knopf neben dem Auswahl-Chip öffnet die Zielseite mit Filter, Chip und „Zurück“; die Zielseite
hat keinen Tab und steht nicht im Menü). `dwg check` meldet `DRILL_FIELD`, `DRILL_SELECTION`, `DRILL_NO_SOURCE`.

## Ablauf E · Mockup aus MockupKitchen, auch fürs Handy

1. **Import:** `node dwg.mjs mockup import --in mockup-spec.json --out <spec> --model <X>.SemanticModel`. Statt der
   Spec geht auch das ZIP aus MockupKitchen („Alles als ZIP herunterladen“, `<Name>-fabric-app-export.zip`).
   Liest specVersion 3 und 4 (MockupKitchen 1.0); ab 5 bricht dwg mit klarer Meldung ab (`node dwg.mjs update`), ohne
   Version ebenso. Felder: Rollen und Formatbereich (`chartKitchenProps`, `customVisualProps`) über den Konverter
   des Skills mockup-to-powerbi (kennt Tabs, Burger, gespeicherte Filter und Handy selbst), dazu `meta.target`,
   `meta.skill`, `app.shell` (Navigation, Filter, gespeicherte Filter, Chip-Zeile, Querfilter), `zones.chips`,
   `zones.footer.navPosition: "tabs"`, Ansichten (`viewGroup`), Visual-Wechsel (`alternatives`, `switchIndex`: die
   gezeigte Fassung bleibt an ihrem Platz im Schalter und ist beim Laden gewählt) und das Pixelraster je Seite und
   Kachel (`pixelFree`). Chip-Zeile aus (`app.shell.chipRow: false` bzw. `zones.chips.on: false`) wird `chipRow: false`:
   keine Zeile über den Kacheln, die Filter stehen im Burger bzw. im Filter-Panel.
   Ein englisches Mockup (`meta.lang: "en"`) ergibt `lang: "en"` in der Spec. Slicer-Etikett ist der Alias des Felds
   aus der MockupKitchen, sonst der Spaltenname aus dem Modell (dann `slicers[].label` von Hand setzen).
   Native Tabelle, Text und Bild werden Kacheln `table`, `text`, `image`; jede andere Art (Gantt, Deneb, native Karte,
   Matrix …) ein `placeholder` mit Art und Rollen, damit der Rundweg nichts verliert (`dwg check`: Hinweis
   `PLACEHOLDER`). Akzent, Abweichungs- und Datenpalette und Schrift der Kacheln kommen als `design.accent`,
   `variancePalette`, `nativePalette`, `colors.tileInk` (references/app-spec.md, Abschnitte „Kacheln ohne Custom
   Visual“ und Gestaltung). Drill-through-Verknüpfungen werden `tiles[].link` und `pages[].drillthrough` (Drill-Feld = erste Kategorie der Kachel).
   Die Hinweise am Ende lesen: was dwg nicht übernimmt (Bilddatei, Seitenwechsel per Knopf), steht dort. Warnungen
   `SAVED_FILTER_*` und `BOOKMARKS_*` aus dem Mockup meldet dwg nicht doppelt, es sagt selbst, was es weglässt.
   Ein Oberflächen-Stil (MockupKitchen ab 0.15, `design.surface`) wird `design` in der Spec: Kopfband mit Kante bzw.
   Schatten, Filterbereich, Navigation, Fuß und Kacheln bekommen in App und PBIP die Töne des Stils
   (references/app-spec.md, Abschnitt Gestaltung). Ohne Stil bleiben die Shell-Farben.
2. **Handy-Format** (Vorlage „Handy · Übersicht“, `canvas.base: 400`): die Spec bekommt `resolution: "phone"`, Seiten
   1080 × 1920, die Rechtecke bleiben wie im Mockup (Raster mit Basisbreite 400, Faktor 2,7: Kopf und Tab-Leiste 151,
   Rand 52, Zwischenraum 32, Spaltenschritt 84). Die App zeigt die Seite auf Gerätebreite skaliert (höchstens 540 px,
   auf breiten Bildschirmen mittig), senkrecht scrollbar, mit Burger-Menü (alle Seiten, gespeicherte Filter, Slicer)
   und Tab-Leiste. ChartKitchen bekommt automatisch `labels.fontScale` × 2,7, P&L `style.fontPreset: uhd` mit Zoom 160
   (das Visual deckelt bei 2,2) und kein `layout.maximize`.
3. **Prüfen** wie in Ablauf A (`lint` rechnet Mindestgrößen mit dem Faktor der Seite: Warnung unter 432 × 243 px),
   dann Ablauf B. Frei liegende Seiten und Kacheln (`pixelFree`) prüft `lint` nicht gegen das Raster, Überlappung
   und Inhaltsbereich schon. Browser-Tests: `node app/test/phone.mjs` (Handy, Screenshots bei 400 und 1920 px),
   `node app/test/mockup-0132.mjs` (echte Exporte aus 0.13.2: Handy pixelgleich mit und ohne Chip-Zeile).
4. **Ehrlich sagen, was klein wird:** ChartKitchen-Karten und Balken in Kartengröße (472 × 261) zeichnen lesbar, aber
   eng (Beschriftungen um 10 px auf dem Gerät, Balkenwerte können sich überlappen). P&L in Kartengröße zeigt nur zwei
   bis drei Zeilen und läuft in der Kachel; P&L im Handy-Format in voller Breite und hoch planen.
5. **Power BI:** `dwg pbip pages` legt Handy-Seiten 1080 × 1920 an, aber ohne Slicer, Tab-Leiste, gespeicherte Filter
   und Visual-Wechsel (Hinweis in der Ausgabe); Ansichten werden eigene Seiten.

## Ablauf G · Vorhandene Spec in MockupKitchen weiterskizzieren

1. **Export:** `node dwg.mjs mockup export --in <spec> --out <name>.mockup.json [--model <X>.SemanticModel]`.
   Die Arbeitsdatei öffnet MockupKitchen ab 0.14 über Datei › Öffnen (dwg schreibt für 0.15.1). `--out mockup-spec.json` schreibt die Export-Spec
   (specVersion 4, die öffnet MockupKitchen nicht, nur `mockup import` liest sie), `--out <name>.zip` beides.
   Übertragen werden Seiten, Lage (Raster mit den Brüchen des dwg-Rasters, pixelgleich zurück), Kacheln mit Art und
   Rollen (ChartKitchen-Modus → Art, auch Fläche, Serienlinien mit Index, Kumuliert, Marimekko, Zeitpfad; Small
   Multiples bei Scatter und Anteil; P&L-Template und Ansicht, KPI, Visual-Wechsel), Ansichten, Rahmen (Kopf, Seitenmenü
   oder Tab-Leiste, Filter links bzw. Burger, Fuß mit Text, gespeicherte Filter, Chip-Zeile), Format (Querformat,
   Handy 1080 × 1920 @ 400) und Gestaltung (Shell-Farben von dwg, Seitenhintergrund; mit `design` der Oberflächen-Stil
   mit allen Zonentönen, MockupKitchen ab 0.15).
2. **Hinweise lesen:** Rollen ohne Platz in MockupKitchen (P&L-Kontenrollen, Karte je Kategorie, Forecast bei Stapel
   und Index, Serie im Scatter, Small Multiples im Zeitpfad), doppelte Kachel-IDs (in MockupKitchen mit Präfix `p<Seite>_`), überdeckte Kacheln, Kacheln außerhalb des
   Inhaltsbereichs, verschiedene Seitengrößen, `crossFilter: false`. Mit `--model` kennt MockupKitchen die Felder.
3. **In MockupKitchen ändern, exportieren** (mockup-spec.json oder ZIP).
4. **Zurück:** `node dwg.mjs mockup import --in <Export> --out <spec> --base <Ausgangs-Spec>`. Ohne Änderung kommt die
   Ausgangs-Spec unverändert zurück. Je Kachel gilt: Art, Rollen und Optionen gleich → Kachel aus `--base` (Formatbereich,
   `sortBy`, `displayNames`, Filter, Formate, IDs); Lage gleich → Rechteck aus `--base`; sonst gilt MockupKitchen,
   Formatbereich und Anzeigenamen gleicher Felder bleiben, bei gleicher Art auch die Rollen ohne Platz in MockupKitchen. Seiten und Spec behalten, was MockupKitchen nicht kennt
   (`group`, `template`, `filters`, `notation`, `footer`, `visualHeaders`, Seitengrößen). Ohne `--base` fehlt all das.

## Ablauf H · Rundlauf: Vorschlag, MockupKitchen, zurück, Deploy

Für „mach einen Vorschlag, ich ändere ihn in MockupKitchen, dann deployen“. Keine Datei von Hand öffnen oder exportieren.

1. **Vorschlag:** Spec aus Templates bauen (Ablauf A, `tile add … --model <X>.SemanticModel`), `dwg check` grün.
2. **Öffnen:** `node dwg.mjs mockup open --spec <spec> [--out <neu.json>] [--model <X>.SemanticModel] [--kitchen <Klon>]`.
   Im Hintergrund starten (der Befehl wartet auf Michael). Er nennt die Adresse und öffnet den Browser. Server nur auf
   127.0.0.1, zufälliges Token, MockupKitchen aus dem Kitchen-Klon (`--kitchen`, `DWG_KITCHEN`), sonst live über
   denselben Server (`--live`).
3. **Michael ändert** und klickt „Zurück an dwg“. dwg führt `mockup import --base` aus (Ausgangs-Spec = Stand beim
   Öffnen), schreibt die Spec (ohne `--out` die Spec selbst) und endet mit „Fertig“, Hinweisen und `dwg lint`.
   Verschobene oder getauschte Kacheln behalten ID, Formatbereich und Filter (dwg merkt sich die Kachel als `dwgId`).
   Hat jemand die Ziel-Datei inzwischen geändert, schreibt dwg daneben (`<name>.aus-mockup.json`). `--stay` lässt den
   Server weiterlaufen, jede Rückgabe schreibt neu. Strg+C bricht ab, die Spec bleibt dann unverändert.
4. **Weiter wie gewohnt:** `dwg check`, dann `dwg deploy` (Ablauf L: Plan, Freigabe, `--yes`).

**Live mitarbeiten (Agent und Michael auf derselben Seite):** Solange `mockup open` läuft, ohne Knopf:
`node dwg.mjs mockup pull --out stand.json` holt, was Michael gerade sieht (als App-Spec, mit `--base`-Merge),
`node dwg.mjs mockup push --in stand.json --if-rev <rev>` schiebt einen geänderten Stand hinein; die Seite zeigt ihn
binnen 1,5 s, Rückgängig geht. `--if-rev` (rev aus `pull --json`) verhindert, dass ein Agent Michaels neuere Änderung
überschreibt (409: erst neu `pull`). Mit `--no-browser` gibt `mockup open` nur die Adresse aus, dann im eingebauten
Browser des Agenten öffnen. Mehrere Sitzungen: `--port` oder `--spec` wählen. API (`/__dwg/`, Kopfzeile
`X-DWG-Token`, Sitzungsdatei `%TEMP%\dwg-mockup-sessions\<port>.json`) steht im README.

Beispiel: `node dwg.mjs mockup open --spec specs/showcase.json --out showcase.edit.json --kitchen ../PowerBI-Kitchen-`.
Felder, die eine neuere MockupKitchen schreibt und dieses dwg noch nicht kennt, fallen mit Hinweis weg
(`mockup build` holt sie). Voraussetzung: MockupKitchen ab 0.15.1 (`assets/mockup/dwg-bridge.js`).

## Ablauf I · MockupKitchen im Chat mit dem Agenten (`dwg mcp`)

Für „lass uns das zusammen in MockupKitchen skizzieren“. Michael und der Agent arbeiten an derselben offenen Skizze.

**Einrichten (einmal, nach Rückfrage bei Michael):** `node dwg.mjs mcp config` gibt die Zeile und die Schnipsel mit
den echten Pfaden aus.
- Claude Code: `claude mcp add dwg -s user -- node "<pfad>/dwg-cli/dwg.mjs" mcp`
- Claude Desktop, VS Code, andere: `{ "mcpServers": { "dwg": { "command": "node", "args": ["<pfad>/dwg-cli/dwg.mjs", "mcp"] } } }`
  (Claude Desktop: Einstellungen › Entwickler › Konfiguration bearbeiten, danach ganz beenden und neu starten;
  VS Code: `.vscode/mcp.json` mit `servers`). Claude Code: danach neue Sitzung.
- MockupKitchen kommt aus dem Kitchen-Klon ab 0.15.1 (`DWG_KITCHEN`, `../PowerBI-Kitchen-`, `dwg mcp --kitchen <Klon>`),
  sonst von der Live-Seite (nur lesen); ein älterer, selbst gefundener Klon führt mit Hinweis zur Live-Seite. Relative
  Pfade gelten zuerst im Ordner, in dem der Client den Server startet, dann im dwg-cli-Ordner; sicher sind absolute Pfade.

Es ist dieselbe Sitzung wie bei `mockup open` (gleiche API, gleiche Sitzungsdatei): `mockup pull`/`push --port <n>`
wirken auch auf eine per `kitchen_open` geöffnete Seite (den Port nennt `kitchen_open`). Läuft schon `mockup open`,
hängt `kitchen_attach(port?, spec?)` den Agenten an diese Seite; danach wirken die Werkzeuge unten dort.

**Ablauf:**
1. `kitchen_open(spec, model?, out?)`. Im Chat (Claude Desktop, VS Code) erscheint MockupKitchen direkt, mit Knopf
   „Vollbild“. Ohne MCP Apps (Claude Code) gibt es die Adresse von `mockup open` auf 127.0.0.1: im Terminal öffnet dwg
   den Browser, in der Desktop-App die Adresse im Browser-Bereich öffnen. Das Token steht in der Adresse, nicht weitergeben.
2. Michael ändert. `kitchen_get_state()` liest den Stand als App-Spec mit allen Änderungen, auch ohne Übergabe
   (`detail: "full"`, bei großen Specs mit `page`). Nach Änderungen der Seite dauert das einige Sekunden (Import über
   den Konverter).
3. `kitchen_apply` schiebt eine Änderung live hinein: `patch` (JSON Patch auf die App-Spec, Pfade wie
   `/pages/0/tiles/1/title`), `merge` oder `spec`. Schreibt keine Datei. Michael macht sie mit Strg+Z rückgängig.
4. Michael klickt „Zurück an dwg“: dwg schreibt die Spec wie `mockup import --base` (ohne `out` die Spec selbst, bei
   fremder Änderung `<name>.aus-mockup.json`). Im Chat kommt dazu eine Nachricht; sonst wartet der Agent mit
   `kitchen_wait` (kehrt beim Klick zurück, `on: "change"` schon bei jeder Änderung). `kitchen_handover()` nennt Pfad
   und Befunde; ohne Klick schreibt es den aktuellen Stand selbst. Nach `kitchen_attach` löst es die Übergabe in
   `mockup open` aus (ohne `--stay` endet es danach).
5. `dwg_check`, dann Michael fragen und `dwg_build_app` bzw. `dwg_build_pbip` (oder die Befehle direkt). In den
   Workspace: `dwg_deploy` ohne `confirm` liefert den Plan; nach Michaels Freigabe dieselben Argumente mit `confirm: true`.

Grenzen: Was MockupKitchen nicht trägt, kommt über `--base` zurück, solange die Art der Kachel gleich bleibt (nach
geänderten Rollen bleiben Formatbereich, Filter und die Rollen ohne Platz in MockupKitchen).
Ein Stand des Agenten ersetzt die Skizze der Seite: Michaels Änderung der letzten 1 bis 2 Sekunden kann dabei verloren
gehen. Eine Sitzung je Server; `kitchen_open` ersetzt die vorige nur ohne ungesicherte Änderungen (sonst
`replace=true`). Der letzte Entwurf liegt im Temp-Ordner (`dwg-mcp-entwurf`), `kitchen_open` mit `resume=true` holt ihn.

## Ablauf C · Derselbe Bericht in Power BI

```bash
node dwg.mjs pbip new --out "<Name>.Report" --name "<Name>" --model "<X>.SemanticModel" --template "<Y>.Report"
node dwg.mjs pbip register --report "<Name>.Report" --pbiviz visuals/pbiviz/<ChartKitchen>.pbiviz --pbiviz visuals/pbiviz/<PnL>.pbiviz
node dwg.mjs pbip pages --report "<Name>.Report" --spec <spec>
node dwg.mjs validate "<Name>.Report"
```

- `register` entpackt die `.pbiviz` nach `CustomVisuals/<GUID>/` und trägt sie in `report.json` ein; so lassen sich
  auch bestehende Berichte auf eine neue Visual-Version heben.
- Nur Modell-Measures; freie DAX-Ausdrücke lehnt `pbip pages` ab (`check` meldet sie vorher als `DAX_MEASURE`).
  „Nach Spalte sortieren“ muss im Modell stehen.
- `pages` baut erst alle Seiten und schreibt dann: bricht der Lauf ab, bleibt der Bericht unverändert. Gleichnamige
  Seiten werden ersetzt (ID bleibt). Seiten, die im Bericht stehen, aber nicht in der Spec (umbenannt, gestrichen,
  von Hand gebaut), stehen am Ende unter „Nicht in der Spec: …“. Mit `--prune` entfernt dwg davon nur die Seiten, die es
  selbst aus dieser Spec angelegt hat (Annotation `dwg.spec` in `page.json`); von Hand gebaute Seiten und Seiten aus
  älteren Läufen ohne Kennung bleiben immer. Vor `--prune` dem Nutzer die Liste zeigen:
  `node dwg.mjs pbip pages --report "<Name>.Report" --spec <spec> --prune`
- Gerahmte Seiten aus MockupKitchen (Einstieg „Bestehendes Projekt“, Seitennamen „… (Standard)“) immer mit
  `--add-only` schreiben (auch `dwg deploy --add-only`; trägt die Spec `"deploy": { "addOnly": true }`, gilt es auch
  ohne Flag): nur neue Seiten, `report.json`, Theme und fremde Seiten bleiben unverändert. Eigene Seiten aus derselben
  Spec ersetzt dwg (zweiter Deploy geht, IDs bleiben); eine fremde gleichnamige Seite bricht vor dem Schreiben ab
  („… stammt nicht von dwg. Andere Seitennamen wählen.“). Dann nicht ohne `--add-only` wiederholen, sondern den Nutzer
  nach einem anderen Seitennamen fragen. Ganzer Ablauf: Ablauf M.
- Vor dem Schreiben in einen bestehenden Bericht `pbip plan` mit denselben Angaben aufrufen (schreibt nichts, `--json`,
  Exit 1 mit Grund, wenn es nicht geht). Fehlen ChartKitchen oder P&L im Bericht, `--register` anhängen statt einzeln
  `pbip register`; `dwg deploy` trägt sie selbst ein.
- Drill-through-Seiten (`pages[].drillthrough`) werden ausgeblendete Drill-through-Seiten mit `pageBinding` und
  Zurück-Knopf; den Sprung bietet Power BI per Rechtsklick in jedem Visual mit dem Feld an (ChartKitchen: Kategorie und
  Small Multiples, P&L: Kontenschlüssel bzw. erste Ebene, nur mit Interaktionen). In Desktop einmal prüfen.
- In den Service: `dwg deploy` (Ablauf L) oder Fabric-Git-Integration.

## Ablauf L · Deploy in einen Workspace (`dwg deploy`)

Für „bring App und Bericht in den Workspace“. Ein Befehl statt `app page`, `rayfin up`, `pbip pages`, `fab import`,
Rebind und Refresh. Das Semantikmodell liegt schon im Workspace; der Bericht existiert lokal (sonst erst `pbip new`).

1. **Plan** (Standard, ändert nichts, auch lokal nichts):
   ```bash
   node dwg.mjs deploy --spec <spec> --workspace "<Workspace>" --model "<Modell im Workspace>" --app <Rayfin-App> --pbip <Ordner mit X.Report und Y.SemanticModel>
   ```
   Zeigt Seiten, Konnektor mit Ziel, Ziel-Items (App-Item, `<ws>.Workspace/<Bericht>.Report`), Rebind, Refresh, das
   Ergebnis von `dwg check` und jeden Befehl. Probleme (Konnektor falschen Typs, `&` im Item-Namen, anderer Name als
   in `rayfin/.deployments.json`, Fehler in `check`) sperren den Lauf. Den Plan Michael zeigen, Warnungen wörtlich.
   Liegt das Modell in einem anderen Workspace: `--model "<Workspace des Modells>/<Modell>"`.
2. **Ausführen nur nach Michaels ausdrücklicher Freigabe im Chat:** derselbe Befehl mit `--yes`. Reihenfolge:
   erst alles lokal: `dwg check` (Abbruch bei Fehlern), IDs per `fab get … -q id`, Konnektor in `rayfin.yml` muss auf
   das Modell zeigen, `dwg app page`, `dwg pbip pages`, `dwg validate`, `te validate --errors-only`, mit `--pbir` auch
   `pbir validate`. Dann online: `rayfin up --workspace-id <id> --yes --json` (CLI aus `node_modules` der App),
   `fab import` einer Kopie mit `byConnection` (der lokale Bericht bleibt `byPath`), Rebind über die Power-BI-API, mit
   `--refresh` Refresh des Modells. Am Ende Release-ID, IDs, Links und Protokoll (`.dwg/deploys/<Release-ID>.json`).
   Abbruch beim ersten Fehler mit der ganzen Ausgabe. Meldet der Lauf **TEILWEISE VERÖFFENTLICHT**, das Michael
   genau so sagen (was live ist, was nicht) und den genannten Wiederanlauf vorschlagen, nicht selbst ausführen.
3. **Schalter:** `--no-app`, `--no-pbip`, `--no-validate` (ohne te und pbir), `--pbir` (nur auf Wunsch: pbir ist nur
   für nicht-kommerzielle Nutzung lizenziert, in Kundenprojekten nicht setzen, siehe `LIZENZEN.md`), `--refresh`, `--item-name` (nur beim
   ersten Deploy in einen Workspace), `--connector`, `--report` (mehrere Berichte im Ordner), `--local-model`, `--json`,
   `--add-only` (bestehender Bericht, Ablauf M; prüft die Seitennamen schon im Plan).
   Exit 0 fertig bzw. Plan ohne Probleme, 1 Probleme oder Abbruch, 2 Aufruffehler.
4. **Im Chat (`dwg mcp`):** `dwg_deploy` liefert ohne `confirm` den Plan; `confirm: true` geht nur mit genau den
   Argumenten eines Plans ohne Probleme davor, ein Plan gilt für einen Lauf.

Voraussetzungen für den Lauf: `fab auth login`, `rayfin login` (im App-Ordner `npx rayfin login`), `te` im PATH
(`pbir` nur mit `--pbir`), `npx -y npm@11 install` in der App. Tests ohne Fabric: `node deploy/test/deploy.mjs` (Attrappen für fab, te,
pbir, rayfin; `DWG_DEPLOY_RUNNER` nur für Tests).

## Ablauf M · Bestehender Bericht oder App

Für „rahme unseren bestehenden Bericht (oder die Fabric App) in unsere Standards“. Das Original bleibt; die gerahmten
Seiten heißen „<alter Name> (Standard)“ (dieselbe Endung in Deutsch und Englisch) und kommen daneben. Voraussetzung:
MockupKitchen ab 0.16.0 (Einstieg „Bestehendes Projekt“, Export mit `meta.addOnly`).

1. **Holen**, wenn der Bericht nur im Workspace liegt (nur lesend, mit der `fab`-Anmeldung). Namen unklar:
   Erst `node dwg.mjs fabric status` (fab da und angemeldet?). `node dwg.mjs fabric list` (Workspaces),
   `node dwg.mjs fabric list --workspace "<ws>"` (Berichte und Fabric Apps darin). Ein früherer Pull lässt sich mit
   `--update` auffrischen: neu geholt wird nur, was sich im Workspace geändert hat.
   `node dwg.mjs fabric pull --workspace "<ws>" --report "<Bericht>" --out <Ordner>`. Bricht `fab` ab (Timeout, Netz),
   bleibt das Ziel unverändert: denselben Befehl noch einmal. Liegt der Bericht im Ziel schon, nennt die Meldung zwei
   Wege: neuer Zielordner mit Datum (`--out <Ordner>-2026-12-21`) oder `--force` (holt neu und legt den alten
   Ordner beiseite, `….vorher-<Zeit>`); einen fremden Ordner ersetzt `--force` nie. Michael fragen, welcher Weg. Den Deploy-Hinweis am Ende übernehmen, er
   nennt `--model` (Modell in anderem Workspace: `"<ws>/<Modell>"`).
   Rayfin-App, die dwg gebaut hat (`src/dwg`): MockupKitchen liest sie über `mockup export --app <App> --out -`; von
   Hand `node dwg.mjs mockup export --app <App> --spec-out <alt.json> --out <alt.mockup.json>`. Fremde Apps ohne
   `src/dwg` liest MockupKitchen selbst (genähert).
2. **Rahmen:** Michael öffnet in MockupKitchen „Bestehendes Projekt“ (PBIP-Ordner oder App) und übernimmt Seiten in die
   Standards. Jede gerahmte Seite merkt sich ihre Quelle (`framedFrom`). Seiten- und Spec-Namen nach dem ersten Deploy
   nicht mehr ändern: dwg ersetzt später nur Seiten aus derselben Spec.
3. **Import** wie Ablauf E: `node dwg.mjs mockup import --in mockup-spec.json --out <spec> --model <X>.SemanticModel`.
   Aus `meta.addOnly` wird `"deploy": { "addOnly": true }` in der App-Spec (die Ausgabe sagt es). Dann `dwg check`.
4. **Bericht** mit `--add-only` (Ablauf C, L; mit `deploy.addOnly` gilt es auch ohne Flag, trotzdem mitgeben):
   ```bash
   node dwg.mjs deploy --spec <spec> --workspace "<ws>" --model "<Modell>" --pbip <Ordner> --add-only --no-app
   ```
   Der Plan prüft die Seitennamen (fremde gleichnamige Seite: Problem) und nennt je Seite die alte („aus „Umsatz““).
   `fab import -f` ersetzt den Bericht im Workspace durch die lokale Kopie: für einen geholten Bericht warnt der Plan
   `SERVICE_REPLACE` und vergleicht per `fab export` mit dem Stand beim Holen. Die Warnung Michael wörtlich nennen.
   Meldet der Plan „… wurde im Workspace seit … geändert“, startet nichts: erst `fabric pull … --force`, dann erneut
   (die Seiten baut dwg aus der Spec neu). Ausführen nur nach Freigabe (`--yes`); danach merkt sich der Lauf den neuen
   Stand („Stand merken“), ein zweiter Deploy derselben Spec ersetzt nur ihre eigenen Seiten.
5. **App** mit derselben Spec (Ablauf B): mit `deploy.addOnly` schreibt `app page` nur neue Dateien; `index.html`,
   `App.tsx` und Router bleiben, bei einer fremden App auch `fabscan.json`. Die Liste „Selbst einbinden“ (Route mit
   `<DwgShell app={app} connection="<name>" />`, Schrift-Link) Michael zeigen. Ohne `deploy.addOnly` stellt `app page`
   die App wie die Rayfin-Vorlage um: bei einer fremden App vorher fragen.

Grenzen: Das Theme des Berichts bleibt, die Datenfarben der Spec (`nativePalette`) gelten dort nicht (Hinweis im Lauf);
Abweichungsfarben, Akzent und Schrift stehen in den neuen Visuals. Mit `--prune` geht `--add-only` nicht zusammen.

## Ablauf F · Notation und Skala

Notationsregeln (an IBCS angelehnt: Szenarien, Titelzeilen, Skala, Ziffern) prüfen nur Specs mit `"specVersion": 2`
oder `notation`-Block. Eine Spec aus `tile add` hat beides nicht. Reihenfolge wie in Ablauf A: Slicer zuerst, dann
Kacheln, dann die Notation einschalten. Je Schritt ein Befehl:

1. **Notation einschalten:** in der Spec oben `"specVersion": 2` und einen `notation`-Block setzen, mindestens die
   berichtende Einheit (Zeile „wer“ im Titel). Felder in [`references/app-spec.md`](references/app-spec.md), Abschnitt Notation.
   ```json
   "specVersion": 2,
   "notation": { "entity": "Muster AG", "currency": "EUR", "scale": "page" },
   ```
2. **Prüfen und Patches anwenden:** `--fix` schreibt die Patches der Befunde in die Spec und prüft erneut (höchstens
   zehn Runden; entstehen neue SPEC- oder FIELD-Fehler, schreibt es nichts).
   ```bash
   node dwg.mjs check --spec <spec> --model <X>.SemanticModel --notation --fix
   ```
   Befunde ohne Patch (zum Beispiel `TITLE_LINES` ohne Zeitraum) nennen im Hinweis (`→`) die Lösung; von Hand ändern.
3. **Streng prüfen:** Exit 1 bei Fehlern und Warnungen. Auch Exit 1, wenn die Spec keine Notation hat: dann wurde nichts
   geprüft, der Hinweis nennt `"specVersion": 2` als nächsten Schritt (ohne `--strict` Exit 0 mit demselben Hinweis).
   ```bash
   node dwg.mjs check --spec <spec> --model <X>.SemanticModel --notation --strict
   ```
4. **Ausnahmen mit Begründung:** Was bewusst so bleibt, kommt nach `notation.waive`, Pflichtangabe `reason`, optional
   `page` und `tile` (in `pages[].notation.waive` ohne `page`). Der Befund bleibt mit `waived` stehen und sperrt nicht;
   eine Ausnahme ohne Treffer meldet `WAIVE_UNUSED`. Den Grund nennt der Nutzer, nicht der Agent.
   ```json
   "waive": [{ "rule": "SCALE_MIXED", "page": "Kosten und Quote", "reason": "Verlauf und Struktur bewusst nebeneinander" }]
   ```
   Danach erneut Schritt 3.
5. **Skala für Power BI messen**, vor `pbip pages`: `scale snapshot` misst je Skalengruppe (gleiche Einheit auf einer
   Seite, `notation.scale: "page"`) die Kacheln im Paritäts-Harness und schreibt `<spec>.scale.json` neben die Spec.
   `pbip pages` nimmt die Datei dann selbst und bindet Bericht-Measures an `scaleMax`/`scaleVarMax`. Gemessen wird mit
   Mini-DAX auf einem Datensatz (Standard: Showcase-Modell und -Datensatz; für ein anderes Modell `--model` und
   `--data <datensatz.mjs>` wie `app/test/datasets/`). Exit 1 nur mit `--strict` bei Befunden.
   ```bash
   node dwg.mjs scale snapshot --spec <spec> --model <X>.SemanticModel
   node dwg.mjs pbip pages --report "<Name>.Report" --spec <spec>
   ```
   Die App braucht keinen Snapshot, sie gleicht die Skala zur Laufzeit an. Eine Kachel nimmt `measure.scaleGroup: false`
   aus ihrer Gruppe, `notation.scale: "off"` schaltet es ab.

## Ablauf D · Testen ohne Fabric

- Alles: `npm test` (Adapter, Generator, Templates, Mini-DAX, App-Seiten und App-Rahmen im Browser, PBIR-Schemas,
  Parität Power BI gegen App). `npm run test:showcase` rendert alle 47 Showcase-Seiten. `npm run test:all` baut
  zusätzlich den Adapter neu (Kitchen-Repo nötig). Erwartet: überall „grün“.
- **Mini-DAX** (`app/test/minidax.mjs`) führt die erzeugten Abfragen auf Tabellen im Format `{columns, rows}` aus
  (SUMMARIZECOLUMNS, TREATAS, CALCULATE mit `=`-Filtern, SUM, ORDER BY, ADDMISSINGITEMS, CALCULATETABLE mit TREATAS,
  mehrere Faktentabellen: je Abfrage die der Measures). Neuer Datensatz:
  `app/test/datasets/<name>.mjs` mit `model` und `CONTROL`, Test wie `app/test/guv.mjs`, Fall in `CASES` in `e2e.mjs`.
- Modell: `node model/test/unit.mjs` (check und scaffold an Fixtures, ohne te), `node model/test/apply.mjs` (`--apply`
  mit te an einer Kopie, ohne te übersprungen, rund 3 Minuten).
- Browser-Tests erzeugen die Seiten selbst in eine Minimal-App (`app/test/minimal-app.mjs`); Screenshots unter
  `app/test/out/` ansehen, nicht nur die Prüfungen.

## Regeln

- Generierte Dateien nicht von Hand ändern: `src/dwg/**` und `src/vendor/dwg-visuals/**` in Apps, `visuals/dist/`,
  `layout/pixelgrid.mjs`, `mockup/vendor/`. Änderungen an Vorlagen in `app/templates/`, dann neu erzeugen.
- Ist gegen Plan nur über denselben Zeitraum vergleichen („PL bis Ist“ oder Periodenfeld), sonst lügt die Abweichung.
- Bei Nicht-Währungsdaten im P&L-Visual `numbers.unitText` setzen und `columns.pctRevenue: false`, ebenso bei Bilanz
  und Cashflow (`pctRevenue: false`, kein Umsatz als Bezug).
- Bestände im P&L-Visual (ab 1.7, Templates T05A Bilanz und T05B Cashflow): Zeilentyp mit Token `stock` (Stand am
  Periodenende, z. B. `Account stock`) bzw. `opening` (Anfangsbestand), Formel für den Endbestand `Formula stock`;
  `statement.stockMode` aus dem Template übernehmen (T05A `allStock`, T05B `auto`), Periode binden (das Visual wählt
  den Stand am Stichtag) und `showItemsWithNoData: true` für Formel- und KPI-Zeilen.
- IBCS nur als „an IBCS angelehnt“, keine Zertifizierung suggerieren; deutsche UI-Texte ohne Gedankenstriche.
- Keine Schlüssel, Workspace-IDs oder Kundendaten in Specs und Repo.
- Vor einem Push: `npm test`.

## Bekannte Stolpersteine

| Symptom | Ursache und Lösung |
| --- | --- |
| `Cannot find module @rolldown/binding-linux-x64-gnu` | Lockfile von Windows; Linux-Bindungen `--no-save` nachinstallieren |
| Kachel leer oder Visual läuft über den Rand | Container ohne Größe; Vorlage nutzt Inline-Styles, nicht ändern |
| Kachel zeigt „Daten fehlen“ | Abfrageergebnis passt nicht zu den Rollen (Spaltenname, fehlende Spalte); Meldung lesen |
| `tile add` bricht mit „Pflichtrolle … ohne Feld“ ab | mehrere Kandidaten; `--measure <Stamm>` oder `--<rolle> <feld>` angeben |
| Abweichung −30 % auf jeder Zeile | Ist YTD gegen Plan Gesamtjahr; „PL bis Ist“-Measure oder `period` binden |
| `Konnektor "<x>" fehlt` | erst `rayfin connector add` bzw. Block in `rayfin.yml` |
| `dwg deploy`: „Konnektor … zeigt auf Item …, das Modell … hat …“ | Konnektor liest aus einem anderen Modell: `config.itemId` in `rayfin.yml` anpassen oder `rayfin connector add`, dann erneut |
| `dwg deploy`: „Item-Name … enthält &“ | Fabric lehnt den Namen ab: `--item-name` ohne `&` (nur beim ersten Deploy in den Workspace) |
| `mockup import`: „navPosition 'tabs' is not one of …“ | Skill-Konverter älter als Kitchen 0.13: `node dwg.mjs mockup build --kitchen <Kitchen main>` |
| `mockup open`: „kennt den Rückweg noch nicht (dwg-bridge.js fehlt)“ | Kitchen-Klon älter als 0.15.1: `git pull` im Klon oder anderen Klon mit `--kitchen` |
| `mockup open`: Knopf meldet „dwg läuft nicht mehr“ | Befehl beendet (nach der Rückgabe oder Strg+C); neu starten oder mit `--stay` laufen lassen |
| `mockup import`: „specVersion 5 kennt dwg noch nicht“ | MockupKitchen ist neuer als dwg: `node dwg.mjs update`; im Repo `mockup build --kitchen <Kitchen main>` |
| `mockup build --check` in der CI rot | im Kitchen-Repo liegt ein neuerer Stand der Bausteine: `node dwg.mjs mockup build --kitchen <Kitchen main>`, `npm test`, committen |
| Handy-Kacheln 82 px zu tief, niedriger als im Mockup | Chip-Zeile im Mockup aus, App-Spec ohne `chipRow: false` (älteres dwg): neu importieren |
| Kacheln „liegen nicht im Inhaltsbereich“ (x 27 statt 327) | Slicer nach `tile add` in die Spec geschrieben: Rezept „Slicer nachträglich“ in Ablauf A |
| `check --notation --strict` endet mit Exit 1 ohne Befund | Spec ohne Notation, nichts geprüft: `"specVersion": 2` und `notation` setzen (Ablauf F) |
| `pbip pages` bricht ab: „Werte passen nicht zum Datentyp“ oder „keine Feldreferenz“ | vorher `check --model` laufen lassen (`VALUE_TYPE`, `DAX_MEASURE`); der Bericht bleibt beim Abbruch unverändert |
| Handy-Kacheln „liegen nicht im Inhaltsbereich“ | gespeicherte Filter oder Tabs nachträglich in die Spec geschrieben: sie ändern Kopf bzw. Fuß; im Mockup setzen und neu importieren |
| P&L im Handy winzig | `layout.maximize` von Hand gesetzt; im Handy-Format weglassen (dwg setzt es dort nicht) |
