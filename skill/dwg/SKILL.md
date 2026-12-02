---
name: dwg
description: >
  dwg cli (Arbeitsname) von Daten-WG: aus einer App-Spec (JSON) entstehen eine Fabric App (Rayfin, React) mit den
  Original-Visuals ChartKitchen und P&L Statement byDatenWG und derselbe Bericht als Power-BI-Projekt (PBIP/PBIR).
  Templates ansehen, Kacheln aus Templates mit Feldvorschlägen anlegen, DAX-Abfragen erzeugen, Visuals in PBIP
  eintragen, alles ohne Fabric testen (Mini-DAX, Browser-Test). Auslösen, wenn der Nutzer sinngemäß sagt „dwg“,
  „App-Spec“, „bau mir eine Fabric-App-Seite mit ChartKitchen/P&L“, „dieselbe Seite als Power-BI-Bericht“,
  „Seite aus Template C03/T04B“, „Spec in die App schreiben“, „PBIP aus der Spec“, „ChartKitchen in der Fabric App“,
  „MockupKitchen-Export als App“, „Fabric App fürs Handy“, „Tab-Leiste“, „Burger-Menü“, „gespeicherte Filter“,
  „neues Visual-Release in die Apps/Berichte bringen“.
---

# dwg · eine Definition für Fabric App und Power BI

Alles liegt im Repo **dwg-cli** (GitHub `Losveratos/dwg-cli`), Einstieg `node dwg.mjs` im Repo-Root. Das
Spec-Format mit allen Rollen steht in [`references/app-spec.md`](references/app-spec.md), das deutsche Handbuch in
`docs/handbuch.md`, der Überblick in `README.md`.

Ohne Zugriff auf das Repo (z. B. ein Chat ohne geöffneten Ordner): zuerst den Nutzer bitten, den Ordner `dwg-cli`
zu öffnen oder das Repo zu klonen. Ohne Repo kannst du Specs entwerfen und erklären, aber nichts erzeugen oder testen.

## Was es gibt

| Teil | Pfad | Zweck |
| --- | --- | --- |
| Adapter `@dwg/visuals` | `visuals/` | ChartKitchen und P&L mit **ihrem Original-Code** außerhalb von Power BI; `daxQuery()` baut die Abfrage aus der Rollenbindung. `dist/` ist committet, `visuals/pbiviz/` hat die passenden `.pbiviz`. Neues Visual-Release: `dwg visuals update --dry-run`, dann ohne `--dry-run` (Adapter, `.pbiviz`, Beispielberichte, Doku, Tests in einem Schritt); `dwg doctor` meldet, wenn eine neuere Version veröffentlicht ist |
| Templates | `templates/`, `visuals/dist/templates.json` | `dwg templates` (47 Templates: 24 ChartKitchen, 23 P&L einschließlich der Ansichtsvorlage 11A ROI-Baum, Rollen Pflicht/empfohlen/optional), `dwg tile add` (Kachel aus Template, Feldvorschläge aus dem TMDL) |
| App-Generator | `app/` | `dwg app page` schreibt Adapter, `DwgPage`/`DwgShell` und die Seiten in eine Rayfin-App |
| PBIP-Generator | `pbip/` | `dwg pbip new` · `register` · `pages`, `dwg validate` gegen die offiziellen PBIR-Schemas |
| MockupKitchen-Bausteine | `mockup/`, `layout/` | `dwg lint --spec` (Pixelraster, Barrierefreiheit), `dwg mockup import` (mockup-spec.json oder Export-ZIP aus MockupKitchen, specVersion 3 und 4 → App-Spec, auch Handy-Format), `dwg mockup build` (aus dem Kitchen-Repo holen; nicht von Hand ändern, `--check` läuft in der CI) |
| Beispiele | `specs/`, `examples/` | `spike.json`, `guv.json`, `showcase.json` (jedes Template eine Seite) mit Modellen und Berichten |

## Voraussetzungen

- Einrichten mit **`node install.mjs`** im Repo-Root (Pakete, Chromium, Skill, Selbsttest). Bei Problemen zuerst
  `node dwg.mjs doctor`; aktualisieren mit `node dwg.mjs update`.
- Node 20 oder neuer (empfohlen 22). Für Rayfin-Apps npm 11 (`npx -y npm@11 install` im App-Ordner).
- `dwg visuals build` und `dwg mockup build` brauchen einen Klon von **PowerBI-Kitchen-** (Visual-Quellcode) neben
  diesem Repo oder `DWG_KITCHEN=<pfad>`. Sonst reicht das committete `visuals/dist`.
- `dwg mockup import` braucht Python 3. Browser-Tests brauchen Playwright mit Chromium.

## Ablauf A · Seite aus einem Template

1. **Modell klären:** Welches Semantikmodell liegt als PBIP/TMDL vor (`*.SemanticModel/definition/tables/*.tmdl`)?
2. **Template wählen:** `node dwg.mjs templates` (Übersicht), `node dwg.mjs templates T04B` (Rollen, Einstellungen).
3. **Kachel anlegen:** `node dwg.mjs tile add --spec <spec> --new-page "<Name>" --template <ID> --model <X>.SemanticModel
   [--measure <Stamm>] [--<rolle> <feld>] [--rect x,y,b,h] [--dry-run]`. Was nicht eindeutig ist, nennt dwg mit
   Kandidaten; dann mit `--<rolle>` angeben, nicht raten. Strukturtabellen (P&L T01/T02): Ebenen angeben (Region, Kunde).
4. **Prüfen:** `node dwg.mjs lint --spec <spec>` (Raster, Barrierefreiheit) und
   `node dwg.mjs check --spec <spec> --model <X>.SemanticModel` (Aufbau, Filter, Rollen, Felder; ohne App und Bericht, Exit 1 bei Fehlern, Exit 2 bei Aufruf- oder Lesefehlern;
   `--json` liefert Befunde mit `code`, `page`, `tile`).
   Hinweise auf feste Jahres- oder Monatsfilter nicht still übergehen: dem Nutzer den Slicer mit Vorgabe vorschlagen.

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
4. **Deploy macht ein Mensch** (Fabric-SSO): `npx rayfin up`. Agenten deployen nicht.

Was die Shell außerdem kann (Felder in [`references/app-spec.md`](references/app-spec.md), Abschnitt App-Rahmen):
**gespeicherte Filter** (`savedFilters`, Chip-Zeile unter dem Seitenkopf: Klick setzt die Slicer, erneuter Klick hebt
auf), **Tab-Leiste** (`navigation: "tabs"`, bis zu fünf Seiten unten, `pages[].tab: false` nimmt eine Seite heraus),
**Ansichten** (Seiten mit gleicher `viewGroup` sind eine Seite mit Umschalter, die Filter bleiben), **Visual-Wechsel**
je Kachel (`alternatives`, Schalter oben rechts, jede Fassung fragt neu ab) und `crossFilter: false`.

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
   Die Hinweise am Ende lesen: was dwg nicht bauen kann (native Visuals, Text, Sprungziele), steht dort. Warnungen
   `SAVED_FILTER_*` und `BOOKMARKS_*` aus dem Mockup meldet dwg nicht doppelt, es sagt selbst, was es weglässt.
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

## Ablauf C · Derselbe Bericht in Power BI

```bash
node dwg.mjs pbip new --out "<Name>.Report" --name "<Name>" --model "<X>.SemanticModel" --template "<Y>.Report"
node dwg.mjs pbip register --report "<Name>.Report" --pbiviz visuals/pbiviz/<ChartKitchen>.pbiviz --pbiviz visuals/pbiviz/<PnL>.pbiviz
node dwg.mjs pbip pages --report "<Name>.Report" --spec <spec>
node dwg.mjs validate "<Name>.Report"
```

- `register` entpackt die `.pbiviz` nach `CustomVisuals/<GUID>/` und trägt sie in `report.json` ein; so lassen sich
  auch bestehende Berichte auf eine neue Visual-Version heben.
- Nur Modell-Measures; freie DAX-Ausdrücke lehnt `pbip pages` ab. „Nach Spalte sortieren“ muss im Modell stehen.
- In den Service: Fabric-Git-Integration oder `fab import`, das macht ein Mensch.

## Ablauf D · Testen ohne Fabric

- Alles: `npm test` (Adapter, Generator, Templates, Mini-DAX, App-Seiten und App-Rahmen im Browser, PBIR-Schemas,
  Parität Power BI gegen App). `npm run test:showcase` rendert alle 47 Showcase-Seiten. `npm run test:all` baut
  zusätzlich den Adapter neu (Kitchen-Repo nötig). Erwartet: überall „grün“.
- **Mini-DAX** (`app/test/minidax.mjs`) führt die erzeugten Abfragen auf Tabellen im Format `{columns, rows}` aus
  (SUMMARIZECOLUMNS, TREATAS, CALCULATE mit `=`-Filtern, SUM, ORDER BY, ADDMISSINGITEMS, CALCULATETABLE mit TREATAS,
  mehrere Faktentabellen: je Abfrage die der Measures). Neuer Datensatz:
  `app/test/datasets/<name>.mjs` mit `model` und `CONTROL`, Test wie `app/test/guv.mjs`, Fall in `CASES` in `e2e.mjs`.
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
| `mockup import`: „navPosition 'tabs' is not one of …“ | Skill-Konverter älter als Kitchen 0.13: `node dwg.mjs mockup build --kitchen <Kitchen main>` |
| `mockup import`: „specVersion 5 kennt dwg noch nicht“ | MockupKitchen ist neuer als dwg: `node dwg.mjs update`; im Repo `mockup build --kitchen <Kitchen main>` |
| `mockup build --check` in der CI rot | im Kitchen-Repo liegt ein neuerer Stand der Bausteine: `node dwg.mjs mockup build --kitchen <Kitchen main>`, `npm test`, committen |
| Handy-Kacheln 82 px zu tief, niedriger als im Mockup | Chip-Zeile im Mockup aus, App-Spec ohne `chipRow: false` (älteres dwg): neu importieren |
| Handy-Kacheln „liegen nicht im Inhaltsbereich“ | gespeicherte Filter oder Tabs nachträglich in die Spec geschrieben: sie ändern Kopf bzw. Fuß; im Mockup setzen und neu importieren |
| P&L im Handy winzig | `layout.maximize` von Hand gesetzt; im Handy-Format weglassen (dwg setzt es dort nicht) |
