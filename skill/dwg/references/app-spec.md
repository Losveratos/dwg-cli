# App-Spec · Format und Rollen

Eine Datei beschreibt eine oder mehrere Seiten. Dieselbe Datei lesen `dwg app page` (Fabric App) und
`dwg pbip pages` (Power BI). Beispiele: `specs/spike.json`, `specs/guv.json`, mit Filter-Panel und
Navigation `specs/showcase.json` (Abschnitt „App-Rahmen“ unten).

```json
{
  "name": "Vertrieb",
  "about": "Wofür die Seite ist, welches Modell, Besonderheiten.",
  "pages": [{
    "name": "Übersicht",
    "width": 1920, "height": 1080,
    "background": "#EDECE7",
    "filters": [{ "column": "'Calender'[Year]", "label": "Year", "values": [2026] }],
    "tiles": [{
      "id": "umsatz",
      "visual": "chartkitchen",
      "rect": [24, 24, 1140, 560],
      "title": "optional, Name der Kachel (App: aria-label, Power BI: Titeltext, nicht sichtbar); sichtbare Titel über objects.ibcsTitle bzw. objects.titleBlock",
      "bindings": {
        "category": "'Calender'[Month Name Short]",
        "actual": "'Sales Demo'[AC]",
        "plan": "'Sales Demo'[PL]"
      },
      "sortBy": { "'Calender'[Month Name Short]": "'Calender'[Month]" },
      "showItemsWithNoData": false,
      "displayNames": { "[actual]": "Umsatz" },
      "objects": { "chart": { "orientation": "intwaterfall", "comparisonMode": "plan" },
                   "ibcsTitle": { "kpi": "Umsatz", "period": "2026" } }
    }]
  }]
}
```

| Feld | Bedeutung |
| --- | --- |
| `pages[].width/height` | Seitengröße in Pixeln wie in Power BI; die App skaliert auf die Breite, unter 900 px stapelt sie |
| `pages[].filters` | feste Seitenfilter (`TREATAS` in der App, Seitenfilter in Power BI). Die App zeigt feste Filter als nicht klickbare Chips im Seitenkopf. Für wählbare Zeiträume besser ein Slicer mit `default`; `dwg check` weist auf feste Jahres-, Monats- und Datumswerte hin. Optional `label`: Beschriftung im Chip und auf der Filterkarte in Power BI (Standard: Spaltenname, z. B. für englische Apps auf einem deutschen Modell) |
| `tiles[].visual` | `chartkitchen` oder `pnl`; ohne Custom Visual `table`, `text`, `image`, `placeholder` (Abschnitt „Kacheln ohne Custom Visual“) |
| `tiles[].rect` | `[x, y, Breite, Höhe]` in Seitenpixeln |
| `tiles[].bindings` | Rolle → Feld. Spalten immer mit Tabelle: `'Tabelle'[Spalte]`. Kennzahlen: Modell-Measure `'Tabelle'[Measure]` (Pflicht für Power BI) oder ein DAX-Ausdruck (nur App; `dwg check` meldet ihn als Hinweis `DAX_MEASURE`, `pbip pages` lehnt ab) |
| `tiles[].filters` | feste Filter nur dieser Kachel, zusätzlich zu den Seitenfiltern (App: TREATAS in dieser Abfrage, Chip im Seitenkopf mit „nur <Kachel>“; Power BI: Visual-Filter), z. B. nur die echten GuV-Blöcke einer Kontendimension |
| `tiles[].sortBy` | Sortierspalte je gruppierender Spalte (App: ORDER BY; Power BI: muss im Modell als „Nach Spalte sortieren“ stehen) |
| `tiles[].sortBy` mit Measure | `{ "'T'[Spalte]": { "measure": "actual", "desc": true } }`: ORDER BY über ein Measure, nur für die innerste (letzte) gruppierende Spalte (bei äußeren Ebenen, z. B. P&L `levels` oder ChartKitchen mit `series`, stattdessen die Visual-Optionen nutzen: `chart.sortMode`, `columns.sort`). `measure` ist eine gebundene Measure-Rolle (`actual`, ohne Klammern) oder ein Measure-Verweis (`[Umsatz AC]`, `'T'[Umsatz AC]`); ein nicht gebundenes Measure kommt als Zusatzspalte `IGNORE(…)` in die Abfrage und ändert die Zeilenmenge nicht. `desc` sortiert absteigend. Power BI: ChartKitchen mit gebundener Rolle bekommt eine `query.sortDefinition` (in Desktop noch nicht gegengeprüft); P&L und nicht gebundene Measures nur einen Hinweis, dort bestimmt `columns.sort` bzw. `chart.sortMode` die Reihenfolge |
| `tiles[].showItemsWithNoData` | Elemente ohne Daten behalten (App: ADDMISSINGITEMS, mit Filtern in CALCULATETABLE, aufgefüllt wird nur innerhalb der Filter; Power BI: `showAll`), z. B. GuV-Formelzeilen |
| `tiles[].columnFormats` | nur `visual: "table"`: bedingte Formatierung je Spalte, `[{ field, rule, note? }]`. `field` aus `rows`/`values` (`'T'[Feld]`), `rule` = `dataBars` · `colorScale` · `icons` · `signColor` · `threshold` · `background` · `bold`, `note` z. B. Schwelle „unter -5 %“. Die App zeichnet die Regeln; `dwg pbip pages` setzt in der Tabelle Datenbalken, Farbskala, Vorzeichenfarbe, Schwellwert (mit Zahl in `note`) und Hintergrund, Symbole und Fett bleiben ein Hinweis. Kommt aus MockupKitchen `analysis.columnFormats` |
| `tiles[].displayNames` | Anzeigename je Ergebnisspalte; Measure-Spalten heißen im Ergebnis wie die Rolle, z. B. `[actual]` |
| `tiles[].formats` | nur App: Formatstring je Measure-Rolle, `{ "[actual]": "#,##0" }` (auch unter dem Measure: `'T'[M]`, `T[M]`, `[M]`). Geht vor dem Formatstring aus dem Modell, den `app page --model` sonst übernimmt; nötig bei dynamischen Formatstrings. Power BI nimmt immer den Formatstring des Measures |
| `tiles[].measure` | nur mit Notation (siehe unten): `{ "unit", "kind", "good", "scaleGroup" }`, Einheit, Art und Wertungsrichtung der Kennzahl |
| `tiles[].scale` | nicht von Hand setzen: Skalengruppe, die `app page` aus der Notation in die erzeugte Seite schreibt (nur App) |
| `tiles[].objects` | Formatbereich-Objekte des Visuals, Namen wie in `capabilities.json` bzw. PBIR `visual.json` |
| `tiles[].options` | nur App: Live-Optionen in einem einklappbaren Panel rechts neben dem Visual, `[{ "id", "label", "choices": [{ "label", "set": { "<objekt>": { "<eigenschaft>": wert } } }] }]`. Jede Wahl mischt `set` über `objects` (Reihenfolge der Optionen), ohne neue Abfrage. Startwahl: die Wahl, deren Werte alle schon in `objects` stehen (bei mehreren die mit den meisten Eigenschaften). Jedes `set` muss mindestens eine Eigenschaft setzen, die Beschriftungen je Option sind eindeutig. Speichert das Visual selbst eine dieser Formateigenschaften (persistProperties), zeigt das Panel die passende Wahl (oder keine, wenn keine passt), und ein Klick im Panel gilt wieder, auch auf die schon gedrückte Wahl. Die Bedienleiste der P&L (Ebene, Einheit, Dichte, Ansicht) speichert dagegen einen eigenen Leserzustand: Das Panel zeigt ihn nicht an; eine andere Wahl im Panel gewinnt (die P&L übernimmt geänderte Formatwerte), ein erneuter Klick auf die schon gedrückte Wahl ändert nichts. „Kopfzeilen aus“ in der Kopfleiste geht vor Optionen auf `titleBlock`, `toolbar`, `ibcsTitle` und `chart.chartButtons`. Power BI: ignoriert, der Bericht bekommt nur `objects` |

**Werte in `filters[].values` und `slicers[].default`** haben den Typ der Spalte: Zahl (`2026`) für int64/double,
Text (`"Germany"`) für string, `true`/`false` für boolean, `null` für leer. **Datum als ISO-Text**: `"2026-03-01"`
oder `"2026-03-01T00:00:00"`. Die App filtert damit per `DATE(2026, 3, 1)` (mit Uhrzeit `+ TIME(…)`), Power BI
bekommt `datetime'2026-03-01T00:00:00'` wie von Desktop geschrieben. Mit `--model` (App) bzw. immer (PBIP) prüft dwg
die Werte gegen den `dataType` im TMDL und bricht bei falschem Typ ab (`[2026]` auf einer Textspalte träfe still
nichts). `dwg check --model` prüft dasselbe vorher, auch `savedFilters[].filters`, und meldet `VALUE_TYPE` (Fehler). `dwg app page --model` schreibt außerdem den Datentyp der benutzten Spalten als `columnTypes` in die
erzeugte Seite: Abfrageergebnisse tragen keine Typen (Datum kommt als ISO-Text), so wird nur eine dateTime-Spalte
zum Datum und eine Textspalte mit Werten wie `2026-01-01` bleibt Text. Ohne `--model` gilt ISO-Text als Datum.

## App-Rahmen: Filter-Panel, Navigation, Erklärtext, Auflösung

Für Apps mit vielen Seiten (z. B. `specs/showcase.json`). Die App bindet dann `DwgShell` statt einzelner
`DwgPage` ein; `dwg pbip pages` legt dieselben Slicer, Texte und Rechtecke im Bericht an.

```json
{
  "name": "Showcase",
  "resolution": "fullhd",
  "visualHeaders": false,
  "footer": "Demodaten. IBCS® ist eine eingetragene Marke des IBCS Institute.",
  "slicers": [
    { "column": "'Kalender'[Jahr]", "label": "Jahr", "default": [2026], "multi": false },
    { "column": "'Kunde'[Kanal]", "label": "Kanal", "multi": true, "sortBy": "'Kunde'[Kanal Sort]" }
  ],
  "pages": [{
    "name": "Säulen im Zeitverlauf", "template": "C03", "group": "ChartKitchen · Zeitverlauf",
    "description": "Welche Frage die Seite beantwortet, zwei bis drei Sätze.",
    "width": 1920, "height": 1080,
    "tiles": [{ "id": "karten", "rect": [327, 123, 1566, 172], "…": "…" },
              { "id": "vorlage", "rect": [327, 313, 1566, 704], "…": "…" }]
  }]
}
```

| Feld | Fabric App (`DwgShell`) | Power BI (`dwg pbip pages`) |
| --- | --- | --- |
| `resolution` | Startmodus, in der Kopfleiste umschaltbar: `fullhd` bzw. `hd` baut die Seite in 1920 bzw. 1280 px auf und skaliert sie als Ganzes (Schrift, Abstände, Visuals im selben Verhältnis; nie kleiner als 1152 px angezeigt, dann waagerecht scrollen); `responsive` skaliert nur die Kacheln. Unter 900 px wird gestapelt. `phone`: Handy im Hochformat, siehe unten (nicht umschaltbar) | Seite 1920 × 1080 („An Breite anpassen“); `phone`: Seite 1080 × 1920 ohne Slicer |
| `navigation` | `menu` (Standard im Querformat: ☰ und ‹ ›) oder `tabs` (Standard im Handy-Format): Tab-Leiste unten mit bis zu fünf Seiten, aktive Seite in Akzentfarbe; im Querformat zusätzlich zum Menü, die Fußleiste wird 56 Basis-px hoch | nicht genutzt |
| `savedFilters` | Chip-Zeile unter dem Seitenkopf (auch im Querformat, im Handy zusätzlich im Burger): `[{ "name": "Lager", "filters": [{ "column": "'Produkt'[Sorte]", "values": ["Helles Lager", "Dunkles Lager"] }] }]`. Klick setzt die Slicer dieser Spalten (übrige auf Vorgabe), Spalten ohne Slicer filtern zusätzlich; erneuter Klick oder ein Slicer-Wechsel hebt ihn auf. Der Kopf wird um 30 Basis-px höher (wie MockupKitchen) | nicht genutzt (Hinweis: Lesezeichen von Hand) |
| `chipRow` | nur `false`: keine Chip-Zeile (MockupKitchen ab 0.13: „Chip-Zeile anzeigen“ aus). Der Kopf bleibt so hoch wie ohne gespeicherte Filter, die Kacheln nutzen den Platz; die Filter stehen im Handy im Burger, im Querformat oben im Filter-Panel (ohne Panel neben dem Seitentitel) | wie `savedFilters` |
| `pages[].pixelFree`, `tiles[].pixelFree` | nur `true`: Seite bzw. Kachel liegt bewusst neben dem Raster (MockupKitchen ab 0.12.1). `dwg lint` prüft sie nicht gegen das Raster (wie MockupKitchen), Überlappung und Lage im Inhaltsbereich weiter | ohne Wirkung |
| `crossFilter` | `false` schaltet den Querfilter per Klick ab (Standard an) | nicht genutzt |
| Filter-Panel (Shell) | einklappbar (Knopf « oder Taste F): Kacheln über die ganze Breite, darunter eine Filterleiste mit den aktiven Slicern als Chips (× hebt den Filter auf, Auswahl „Alle“), festen Filtern ohne × und „Filter“ zum Öffnen; Zustand je Browser. Die Bühne passt sich der Fensterhöhe an (ganze Seite ohne Scrollen), P&L-Kacheln mit `layout.maximize` (nur App) | Power BI hat seinen eigenen Filterbereich; Bericht unverändert |
| `visualHeaders` | Titelblöcke und Bedienleisten der Visuals (Standard `false`: aus, Seitentitel steht darüber); Schalter „Kopfzeilen“ in der Kopfleiste, ohne neue Abfrage | Objekte der Kachel unverändert |
| `footer` | Fußleiste der Seite | Textfeld in der Fußzone |
| `lang` | Sprache der Bedienelemente: `de` (Standard) oder `en` (Filter-Panel, Filterleiste, Seitenmenü, Kopfleiste, Optionen-Panel, Meldungen, `aria-label`). `en` schaltet auch die Visuals auf `en-US` | nicht genutzt (Sprache stellt Power BI ein) |
| `deploy` | nur `{ "addOnly": true }`: bestehende App, `app page` legt nur neue Dateien an (`index.html`, `App.tsx`, Router, bei fremder App auch `fabscan.json` bleiben; Dateien unter `src/dwg/` aus einer anderen Spec brechen ab, „Selbst einbinden“ nennt Route und Schrift-Link). Schreibt `mockup import` aus MockupKitchen `meta.addOnly` | wie `--add-only`: nur neue Seiten, eigene aus derselben Spec ersetzt, fremde gleichnamige brechen ab, `report.json` und Theme bleiben; gilt auch in `dwg deploy` |
| `pages[].framedFrom` | `{ "name": "<alte Seite>", "page"?: "<Text>" }`: aus welcher Seite des bestehenden Berichts die gerahmte Seite „… (Standard)“ stammt. Nicht genutzt | nicht genutzt; der Plan von `deploy` nennt die alte Seite |
| `locale` | Gebietsschema der Visuals (Zahlen, Datumsformat, Monatsnamen, Texte von ChartKitchen und P&L) und der Slicer-Werte, z. B. `en-GB`; Standard aus `lang`: `de-DE` bzw. `en-US` | nicht genutzt (Power BI nimmt die Berichts- bzw. Modellkultur) |
| `slicers[].column` | Filter-Panel links, Werte per DAX (`SUMMARIZECOLUMNS`), Auswahl als TREATAS in jeder Kachel aller Seiten | nativer Slicer (Dropdown) im Filter-Panel jeder Seite, Sync-Gruppe je Spalte |
| `slicers[].label` | Überschrift im Panel | Anzeigename des Slicer-Felds |
| `slicers[].default` | Startauswahl, „Zurücksetzen“ führt dorthin; leer = alle | Slicer-Auswahl (`general.filter`) |
| `slicers[].multi` | Mehrfachauswahl (Standard: Einfachauswahl, erneuter Klick = alle) | `selection.singleSelect` |
| `slicers[].sortBy` | Reihenfolge der Werte | nur Prüfung: „Nach Spalte sortieren“ muss im Modell stehen |
| `slicers[].showEmpty` | „(leer)“ in der Werteliste zeigen (Standard: ausgeblendet, im Panel per „Leere Werte zeigen“ einblendbar) | ohne: Visual-Filter „ist nicht leer“ auf dem Slicer |
| `pages[].group` | Navigation oben (Gruppen in Reihenfolge des ersten Auftretens) | im Kopf-Textfeld hinter dem Titel |
| `pages[].template` | Kennung vor dem Namen („C03 Säulen im Zeitverlauf“), Link `#c03` | Seitenname „C03 Säulen im Zeitverlauf“ |
| `pages[].id` | optional: Link-Kennung, wenn es kein `template` gibt | nicht genutzt |
| `pages[].description` | Erklärtext im Kopf der Seite | Kopf-Textfeld |
| `pages[].viewGroup`, `viewLabel` | Ansichten: Seiten mit gleicher `viewGroup` sind eine Seite, die erste steht in Navigation und Tabs, im Kopf ein Umschalter mit den `viewLabel`s; Filter bleiben | eigene Seiten |
| `pages[].tab` | `false`: nicht in der Tab-Leiste, nur im Menü | nicht genutzt |
| `pages[].drillthrough` | Drill-through-Ziel: `{ "fields": ["'Sales Demo'[Country]"], "keepFilters": false }`. Nicht in Menü und Tabs, Sprung nur aus einer Kachel mit `link`. Kopf mit „‹ Zurück“ und Chip „Feld: Wert“; die Drill-Filter wirken als TREATAS in allen Kacheln, Slicer bleiben (`keepFilters: false`: nur die Drill-Filter) | ausgeblendete Drill-through-Seite (`pageBinding` Typ Drillthrough mit den Feldern, Drill-Filter im Filterbereich, `keepFilters: false` = „Alle Filter beibehalten“ aus), Zurück-Knopf oben rechts im Kopf |
| `tiles[].link` | `{ "page": "<Name, id oder template>" }`: Rechtsklick auf einen Datenpunkt öffnet ein Menü „Drill-through: <Seite>“, nach einem Klick (Auswahl) steht neben dem Auswahl-Chip ein Knopf mit dem Seitennamen. Werte kommen aus der Auswahl des Visuals (Selection-ID) | nicht nötig: Power BI bietet die Zielseite im Kontextmenü jedes Visuals mit dem Feld an |
| `tiles[].alternatives`, `switchLabel`, `switchIndex` | Visual-Wechsel: weitere Fassungen derselben Kachel `[{ "label", "visual", "bindings", "objects", "sortBy", … }]` am selben Platz, Schalter oben rechts (`switchLabel` = Name der Kachel selbst, `switchIndex` = ihr Platz im Schalter, Standard 0; die übrigen Plätze in der Reihenfolge von `alternatives`). Beim Laden ist die Kachel selbst gewählt; jede Fassung fragt beim Wechsel neu ab, Formate aus dem Modell wie bei der Kachel | nur die Kachel selbst |

**Drill-through (`pages[].drillthrough`, `tiles[].link`):** Die Zielseite nennt ihre Felder, die Quellkachel das Ziel.
```json
{ "pages": [
  { "name": "Übersicht", "tiles": [{ "id": "land", "visual": "chartkitchen", "link": { "page": "Landdetail" },
      "bindings": { "category": "'Sales Demo'[Country]", "actual": "'Sales Demo'[AC]" }, "…": "…" }] },
  { "name": "Landdetail", "id": "landdetail", "drillthrough": { "fields": ["'Sales Demo'[Country]"] }, "tiles": ["…"] }
] }
```
Die Werte kommen aus der Selection-ID des Datenpunkts: ChartKitchen trägt Kategorie und Small Multiples (nicht die
Datenreihe), P&L den Kontenschlüssel (`account`), sonst die erste Ebene. Ein Drill-Feld, das nur in tieferen P&L-Ebenen
oder in der Datenreihe steht, ist in der App nicht anklickbar. `dwg check` meldet: `DRILL_FIELD` (Fehler, die Kachel
bindet ein Drill-Feld nicht), `DRILL_SELECTION` (Warnung, gebunden, aber nicht in der Auswahl), `DRILL_NO_SOURCE`
(Hinweis, keine Kachel verweist auf die Seite), dazu Aufbaufehler (Ziel fehlt, Ziel ohne `drillthrough`, `link` in
`alternatives`, Drill-Seite mit `tab: true` oder `viewGroup`). Mit `--model` prüft `check` die Felder im Modell.
Eine direkt aufgerufene Drill-Seite (Link `#landdetail`) zeigt alle Daten ohne Chip.

**Layout-Vertrag (Pixelraster wie MockupKitchen, `layout/pixelgrid.mjs`):** gilt, sobald die Spec `slicers` oder
`resolution` hat. k = clamp(Breite/1280; 0,6; 3,2), Zwischenraum g = R(12·k), Rand m0 = R(18·k), 12er-Raster
(Ränder je Achse m0 ± 3 so gewählt, dass der Schritt durch 12 teilbar ist). Zonen: Kopf R(64·k) oben, Fußleiste
R(24·k) unten, Filter-Panel R(200·k) links dazwischen, Inhalt mit Rand. Bei 1920 × 1080: Kopf 96, Filter-Panel 300,
Fuß 36, Rand 27, Zwischenraum 18, **Inhalt x 327 bis 1893, y 123 bis 1017**, Spaltenschritt 132, Zeilenschritt 76.
Kacheln müssen ganz im Inhalt liegen (beide Generatoren brechen sonst ab); Rechtecke am besten mit
`pageLayout(1920, 1080).span(a, b, c, d)` (Spalten a..b, Zeilen c..d in Zwölfteln) bzw. `placeFrac` mit Vierundzwanzigsteln
rechnen. Eine Kartenzeile über 2/12 wäre 134 px hoch, 1 px unter der Mindesthöhe 135 aus MockupKitchen; der Showcase
nimmt deshalb 5/24: Karten [327, 123, 1566, 172], Hauptkachel ab 5/24 [327, 313, 1566, 704]. In Power BI
liegen Kopf-Textfeld, Slicer (Einzug Rand, Abstand g, ab Inhaltsoberkante) und Fußtext in den Zonen, die Kacheln
auf denselben Rechtecken. Slicer und Querfilter auf dieselbe Spalte ergeben die Schnittmenge.

**Handy-Format (`resolution: "phone"`, MockupKitchen `canvas.base: 400`):** Seiten 1080 px breit, Höhe frei
(Standard 1920). Das Raster rechnet mit der Basisbreite 400 statt 1280 (`pixelgrid.zones(…, { base: 400 })`, k = 2,7):
Kopf 151, Tab-Leiste 151 unten, kein Filter-Panel (Slicer im Burger-Menü), Rand 52 (oben und unten 51), Zwischenraum
32, Spaltenschritt 84, **Inhalt x 52 bis 1028, y 202 bis 1718**; mit gespeicherten Filtern Chip-Zeile 81 unter dem
Kopf, Inhalt ab y 284. Karten 2 × 2 sind dann 472 × 245 (ohne Chips 472 × 261). Die App skaliert die Seite auf die
Gerätebreite (höchstens 540 px, Faktor 0,37 bei 400 px), scrollt senkrecht, zeigt Burger (alle Seiten, gespeicherte
Filter, Slicer) und Tab-Leiste. Schriftfaktor der Visuals: ChartKitchen `labels.fontScale` × 2,7 (höchstens 300),
P&L `style.fontPreset: uhd`, `fontZoom: 160` (das Visual deckelt bei 2,2), ohne `layout.maximize`. `dwg lint` prüft
Mindestgrößen mit dem Faktor der Seite (Warnung unter 432 × 243, Fehler unter 270 × 162).

## Notation: `specVersion`, `notation`, `measure`

Die Notationsregeln (`dwg check --notation`) und die gemeinsame Skala je Einheit wirken nur, wenn die Spec
`"specVersion": 2` hat oder einen `notation`-Block trägt. Ohne beides überspringt `check --notation` die Regeln für die
Spec; mit `--strict` endet es dann mit Exit 1, ohne `--strict` mit Exit 0 und dem Hinweis auf `"specVersion": 2`.
Ablauf im Skill: Ablauf F. Beispiel: `specs/notation.json`.

```json
{
  "specVersion": 2,
  "notation": {
    "entity": "Muster Holding · Konzern",
    "currency": "EUR",
    "terms": { "AC": "Ist", "PY": "VJ", "PL": "Budget", "FC": "Prognose" },
    "colors": { "preset": "blueOrange" },
    "scaling": "m",
    "scale": "page",
    "waive": [{ "rule": "SCALE_MIXED", "page": "Kosten und Quote", "reason": "Verlauf und Struktur bewusst nebeneinander" }]
  },
  "pages": [{ "name": "Umsatz", "notation": { "scaling": "k" },
    "tiles": [{ "id": "umsatz", "visual": "chartkitchen", "measure": { "unit": "EUR", "kind": "flow", "good": "up" }, "…": "…" }] }]
}
```

| Feld | Bedeutung | Standard |
| --- | --- | --- |
| `specVersion` | `2` schaltet die Notation ein (auch ohne `notation`-Block). Specs aus `tile add` und ältere Specs haben kein Feld | keine Notation |
| `notation.entity` | Zeile „wer“ des Titelblocks (berichtende Einheit) | leer, dann Befund `TITLE_LINES` |
| `notation.currency` | ISO-Code der Währung, wenn der Formatstring eine Währung zeigt, aber keinen Code (`€`) | keiner |
| `notation.terms` | Hausbegriffe je Szenario (`AC`, `PY`, `PL`, `FC`) für Titel, Köpfe, Legenden | Kürzel |
| `notation.colors` | `preset` (`blueOrange`) oder `good`, `bad` als Hex | Visual-Standard |
| `notation.scaling` | Berichtseinheit `k`, `m`, `b` oder `auto` | `auto` |
| `notation.scale` | `page`: gemeinsame Skala je Einheit auf einer Seite (App zur Laufzeit, Power BI über `dwg scale snapshot` und die Rollen `scaleMax`/`scaleVarMax`); `off`: jede Kachel skaliert selbst | `page` |
| `notation.waive` | Ausnahmen: `[{ "rule", "page"?, "tile"?, "reason" }]`, `reason` ist Pflicht. Der Befund bleibt mit `waived` stehen und sperrt nicht; ohne Treffer meldet `check` `WAIVE_UNUSED` | keine |
| `pages[].notation` | dieselben Felder je Seite, das Feld der Seite gilt vor dem der Spec; `waive` dort ohne `page` | Spec |
| `tiles[].measure.unit` | `EUR`, `USD`, … (ISO 4217), `%`, `pp`, `Stk`, `h`, `FTE`, freier Text: Skalengruppe, Einheit im Titel. Ohne Angabe aus dem Formatstring des Modells oder dem Measure-Namen | abgeleitet |
| `tiles[].measure.kind` | `flow` (Periodensumme), `stock` (Stichtag), `ratio` (Quote, Δ in pp) | `ratio` bei `%`, sonst `flow` |
| `tiles[].measure.good` | `up` (mehr ist gut), `down` (Kosten), `neutral`: Wertungsfarbe | `down` bei Kosten im Namen, sonst `up` |
| `tiles[].measure.scaleGroup` | Name: Skalengruppe erzwingen; `false`: Kachel aus der Gruppe nehmen (Lupe, Ausreißer) | Gruppe aus Einheit und Richtung |

Prüfen und korrigieren: `node dwg.mjs check --spec <spec> --model <X>.SemanticModel --notation --fix`, dann
`--notation --strict`. Skala für Power BI vor `pbip pages`: `node dwg.mjs scale snapshot --spec <spec> --model
<X>.SemanticModel` schreibt `<spec>.scale.json`, `pbip pages` nimmt die Datei selbst (`--scale <datei>`, `--no-scale`).
Explizite `objects` einer Kachel gewinnen immer gegen die Notation.

## ChartKitchen byDatenWG (`chartkitchen`)

`objects.chart.orientation`: `columns` `bars` `line` `waterfall` `intwaterfall` `catbridge` `table` `pareto`
`dumbbell` `slope` `scatter` `cards` `pnl`. `objects.chart.comparisonMode`: `auto` `py` `plan` `fcrev`.

| Rolle | Art | max | Anzeige |
| --- | --- | --- | --- |
| `category` | Spalte | 1 | Category |
| `actual` | Kennzahl | 1 | Actual (AC) |
| `previousYear` | Kennzahl | 1 | Previous Year (PY) |
| `plan` | Kennzahl | 1 | Plan / Budget (PL) |
| `forecast` | Kennzahl | 1 | Forecast (FC) |
| `benchmark` | Kennzahl | 1 | Benchmark (BM) |
| `prevForecast` | Kennzahl | 1 | FC Vormonat (Revision) |
| `lineMeasure` | Kennzahl | 1 | Line (Kombi) |
| `xValue` | Kennzahl | 1 | X axis (Scatter) |
| `xPrevious` | Kennzahl | 1 | X axis PY (Scatter, optional) |
| `bubbleSize` | Kennzahl | 1 | Bubble size (optional) |
| `bubbleSizePrevious` | Kennzahl | 1 | Bubble size PY (Scatter: zweite Blase in VJ-Farbe mit eigener Größe hinter der AC-Blase) |
| `bubbleShare` | Kennzahl | 1 | Bubble share (mit `bubbleSize`: Anteil der Blase als Sektor ab 12 Uhr, z. B. eigener Umsatz im Marktvolumen; Pflichtrolle von Template C24) |
| `series` | Spalte | 1 | Stack Series (Gestapelt) |
| `colgroup` | Spalte | 2 | Spalten (Matrix) |
| `filterInfo` | Kennzahl | 1 | Filter-Info (Fußzeile) |
| `comments` | Kennzahl | 1 | Comments |
| `multiples` | Spalte | 1 | Small Multiples |
| `rowType` | Spalte | 1 | Waterfall Type (sum/delta) |
| `trend` | Spalte | 1 | Trend (time) |
| `fcFlag` | Spalte | 1 | Forecast Flag (1/0) |
| `scaleMax` | Kennzahl | 1 | Scale maximum (ein Wert für das ganze Visual, wirkt wie „Skala Minimum Maximum“ und folgt den Slicern) |
| `scaleVarMax` | Kennzahl | 1 | Variance scale maximum (wie `scaleMax` für die Abweichungs-Panels) |

`scaleMax` und `scaleVarMax` bindet `pbip pages` selbst an Bericht-Measures, wenn `<spec>.scale.json` aus `dwg scale
snapshot` neben einer Notations-Spec liegt; die App gleicht die Skala zur Laufzeit an und braucht die Rollen nicht.
Von Hand binden geht auch (z. B. ein Measure mit `ALLSELECTED` über alle Kacheln einer Seite).

Häufige Objekte: `chart.invertList` („Kosten, Opex“: mehr ist schlecht), `chart.invert` (ganze Kachel),
`chart.sortByImpact`, `chart.topN`, `chart.multiplesSameScale`, `chart.cardTrendChart` (`off` `sparkline` `columns`),
`chart.bridgeOrientation` (`auto` `bars` `columns`), `chart.scatterQuadrant` (`off` `mean` `median`),
`ibcsTitle.kpi` / `period` / `message`, `labels.fontPreset` (`compact` `fullhd` `presentation`),
`colors.appearance` (`auto` `light` `dark`). Vollständige Liste: `ibcsInspiredChartDeck/capabilities.json`
im Kitchen-Repo, Doku `chartkitchen-doku.html`.

## P&L Statement byDatenWG (`pnl`)

| Rolle | Art | max | Anzeige |
| --- | --- | --- | --- |
| `levels` | Spalte | 8 | Level columns (L1..Ln) |
| `account` | Spalte | 1 | Account ID (key) |
| `accountName` | Spalte | 1 | Account name |
| `parent` | Spalte | 1 | Parent account ID |
| `ac` | Kennzahl | 1 | AC (Actual) |
| `py` | Kennzahl | 1 | PY (Previous Year) |
| `pl` | Kennzahl | 1 | PL (Plan / Budget) |
| `fc` | Kennzahl | 1 | FC (Forecast) |
| `period` | Spalte | 1 | Period (month) |
| `colCategory` | Spalte | 1 | Column category |
| `rowType` | Spalte | 1 | Row type |
| `formulaDef` | Spalte | 1 | Formula definition |
| `signConvention` | Spalte | 1 | Sign convention (±1) |
| `displayInvert` | Spalte | 1 | Display invert |
| `varianceInvert` | Spalte | 1 | Variance invert |
| `sortOrder` | Spalte | 1 | Sort order |
| `comment` | Spalte | 1 | Comment |
| `filterInfo` | Kennzahl | 1 | Filter info (footer) |
| `reportMonth` | Kennzahl | 1 | Report month (Text oder Zahl, z. B. `SELECTEDVALUE` einer eigenen Monatstabelle; geht vor `columns.reportMonth`) |
| `scaleMax` | Kennzahl | 1 | Scale maximum (wie bei ChartKitchen, für die Werte) |
| `scaleVarMax` | Kennzahl | 1 | Variance scale maximum (für Δ-Balken und integrierte Δ-Wasserfälle) |
| `fcFy` | Kennzahl | 1 | FC Full Year (outlook) |
| `plFy` | Kennzahl | 1 | PL Full Year |

Zwei Wege: **reine Hierarchie** (nur `levels` + Kennzahlen, z. B. Unit → Projektart) oder **volle GuV** (zusätzlich
`account`, `rowType`, `formulaDef`, `signConvention`, `displayInvert`, `varianceInvert`, `sortOrder`; dann
`showItemsWithNoData: true`, damit Formel- und Summenzeilen ohne eigene Werte ankommen).
Häufige Objekte: `titleBlock.measureLine` / `periodLine`, `numbers.unitText` (Standard „EUR“; bei Stunden „h“),
`columns.pctRevenue` (bei Nicht-GuV-Daten `false`), `columns.preset`, `style.fontPreset` (`hd` `fullhd` `uhd`),
`style.appearance`. Vollständige Liste: `pnlByDatenWG/capabilities.json`, Doku `pnl-doku.html`.

**Bestände (ab P&L 1.7): Objekt `statement`.** `statement.stockMode`: `auto` (Standard; Bestand oder Fluss aus Token
im Zeilentyp), `allStock` (jede Zeile ein Bestand, Bilanz ohne Token-Spalte), `allFlow` (jede Zeile ein Fluss, wie vor
1.7). Token im Zeilentyp: `stock` (auch `bestand`, `balance`, `stichtag`) = Stand am Periodenende, `opening` (auch
`anfangsbestand`, `eröffnung`) = Stand am Periodenbeginn, z. B. `Account stock`, `Account opening`, `Formula stock`.
Bestände summiert das Visual nicht über die Monate, YTD zeigt den Stand am Stichtag, Δ vergleicht Stände desselben
Stichtags; dafür `period` binden. Die Templates T05A (Bilanz, schreibt `allStock`) und T05B (Cashflow-Brücke, `auto`)
setzen es; in der Spec wie alle Template-Schalter explizit übernehmen:

```json
"objects": {
  "columns": { "template": "T05B", "templateApplied": "T05B", "valueCascade": true, "secondBlock": true, "pctRevenue": false },
  "statement": { "stockMode": "auto" }
}
```

## Kacheln ohne Custom Visual: `table`, `text`, `image`, `placeholder`

Für alles, was MockupKitchen neben ChartKitchen und P&L skizziert. Je Art gelten `id`, `rect`, `title`, `subtitle`;
`title` zeigt die App über der Kachel, solange die Kopfzeilen an sind (Platzhalter immer).

```json
{ "id": "tab", "visual": "table", "rect": [327, 579, 774, 438], "title": "Umsatz nach Land",
  "bindings": { "rows": ["'Sales Demo'[Country]"], "values": ["'Sales Demo'[AC]", "'Sales Demo'[PY]"] },
  "displayNames": { "[v1]": "Ist" }, "sortBy": { "'Sales Demo'[Country]": { "measure": "'Sales Demo'[AC]", "desc": true } } }
{ "id": "notiz", "visual": "text", "rect": […], "text": "# Umsatz
Liegt **über Plan**.

- Deutschland wächst" }
{ "id": "logo", "visual": "image", "rect": […], "src": "bilder/logo.png", "alt": "Logo", "fit": "contain" }
{ "id": "plan", "visual": "placeholder", "rect": […], "kind": "gantt", "engine": "custom",
  "roles": { "category": ["'Sales Demo'[Country]"] }, "text": "Notiz aus dem Mockup" }
```

| Art | App | Power BI |
| --- | --- | --- |
| `table` | Tabelle mit eigener Abfrage (`SUMMARIZECOLUMNS` über `rows`, je Wert `[v1]`, `[v2]` …), Kopf im Akzent, Zahlen nach dem Formatstring des Measures bzw. `formats` (`{ "[v1]": "0.0 %" }`); Filter wie jede Kachel, sie filtert selbst nicht | `tableEx` mit `Values`-Projektionen, `displayNames`, Sortierung nach einem Wert als `sortDefinition` (Sortierspalten nur mit Hinweis), Kopf in Akzent und Schrift der Kacheln |
| `text` | Markdown light: `#`, `##`, `###`, Absätze (Leerzeile), Aufzählung `-`, `**fett**`, `*kursiv*`; kein HTML, keine Links | Textfeld mit denselben Absätzen. `field` (an den Text gebundenes Feld aus MockupKitchen) bleibt in der Spec, gezeigt wird es nicht |
| `image` | `src` relativ zur Spec (png, jpg, gif, svg, webp; auch Data-URL), `app page` bettet es als Data-URL ein (Hinweis ab 512 KB); `fit` `contain` (Standard) oder `cover`; `alt` ist der Alternativtext | Bild in `StaticResources/RegisteredResources` (Name mit Prüfsumme), Visual `image` mit Fit bzw. Fill, `alt` als Alternativtext |
| `placeholder` | gestricheltes Feld mit Art, Feldern der Rollen und Notiz | Textfeld mit denselben Angaben |

`table` geht auch als Fassung im Visual-Wechsel (`alternatives`), `text`, `image` und `placeholder` nicht. Rollen der
Tabelle: `rows` höchstens 8 Spalten, `values` höchstens 12 Measures. Ein `placeholder` steht für eine Art, die dwg nicht
baut (Gantt, Deneb, native Karten, Matrix, Tacho …): `dwg check` meldet ihn als Hinweis `PLACEHOLDER`, der Rundweg über
MockupKitchen behält Art, Engine und Rollen. Wird die Art in MockupKitchen zu ChartKitchen, P&L, Tabelle, Text oder
Bild, entsteht beim nächsten Import die echte Kachel. `dwg check --model` prüft auch die Felder von Text und Platzhalter.

## Gestaltung: `design` (Oberflächen-Stil wie MockupKitchen ab 0.15)

Optional. Ohne `design` gelten die festen Farben der Shell wie bisher. Mit `design` bekommen App und Bericht die
Zonentöne eines Stils aus MockupKitchen: Kopfband, Filterbereich, Navigation, Fuß und Kacheln.

```json
"design": {
  "surface": "calm", "headerRule": "shadow", "tileStyle": "shadow", "cornerRadius": 8,
  "typography": { "mode": "manual" },
  "colors": { "pageBackground": "#F2F3F5", "tileBackground": "#FFFFFF", "headerBackground": "#FFFFFF", "headerInk": "#1F2937",
              "panel": "#E6E8EC", "panelInk": "#3F4753", "rule": "#DADDE2", "tileBorder": "#E4E6EA",
              "navBackground": "#E6E8EC", "navInk": "#1F2937", "footerBackground": "#F2F3F5", "footerInk": "#4B5563" }
}
```

| Feld | App | Power BI |
| --- | --- | --- |
| `surface` | nur Information (kitchen, fine, calm, contrast, framed, dark, custom) | nur Information |
| `headerRule` | Kante unter dem Kopfband: `line` (Linie in `rule`), `shadow` (Schatten), `none`. Fehlt: Linie nur unter hellem Kopfband | Linie als 1-px-Fläche bzw. Schatten am Kopfband |
| `tileStyle`, `cornerRadius` | Kachel mit Rahmen (`border`), Schatten (`shadow`) oder flach; Radius in Basis-px (1280, Handy 400) | Kachelcontainer: Rahmen, Schatten, Radius |
| `typography.mode` | `manual`: Schrift in MockupKitchen von Hand. Fehlt: automatisch | nicht genutzt |
| `colors.headerBackground`, `headerInk` | Kopfband der Bühne und Handy-Kopf | Fläche hinter dem Kopf-Textfeld, Titelfarbe |
| `colors.panel`, `panelInk` | Filterbereich und Überschrift; Slicer-Kästen leitet dwg ab wie MockupKitchen | Fläche mit Kante, Slicer-Farben |
| `colors.navBackground`, `navInk` | Kopfleiste mit Seitenmenü; auf dunklem Grund aktive Seite weiß getönt | kein Platz (dwg baut keine Nav-Leiste) |
| `colors.footerBackground`, `footerInk` | Fußleiste; Tab-Leiste behält den Kachelgrund mit Kante in `rule` | Fläche mit Kante, Fußtext |
| `colors.pageBackground`, `tileBackground`, `tileBorder`, `rule` | Seitengrund, Kachelgrund, Kachelrahmen, Trennlinien | Seitenhintergrund (vor `pages[].background`), Kachelcontainer, Kanten |

**Farben** gelten auch ohne Oberflächen-Stil (eine Spec nur mit `accent` behält die Zonen der Shell):

```json
"design": { "accent": "#2F6F85", "variancePalette": "ibcs", "nativePalette": "kitchen", "colors": { "tileInk": "#243447" } }
```

| Feld | App | Power BI |
| --- | --- | --- |
| `accent` | Akzent der Shell (Linien, aktive Slicer, Seitengruppe) und Tabellenkopf, nur im hellen Modus | Seitengruppe im Kopf, Tabellenkopf, `tableAccent` im Theme |
| `variancePalette` | `teal` (Vorgabe von MockupKitchen) oder `ibcs`: gut und schlecht für ChartKitchen (`colors.goodColor/badColor`) und P&L (`style.…`) als Füllform, wenn die Kachel keine eigenen setzt | dieselben Farben in den Objekten der Kachel, `good`/`bad` im Theme |
| `nativePalette`, `brand` | `neutral`, `kitchen`, `pbi` oder `brand` (`brand: { "name", "colors": ["#…", …] }`, 1 bis 8 Farben) | `dataColors` im Theme |
| `colors.tileInk` | Schrift in Text, Tabelle und Platzhalter | Schrift in Textfeld, Tabelle, Platzhalter; `foreground` im Theme |

Alle vier stehen in der App auch als CSS-Variablen am Rahmen (`--dwg-accent`, `--dwg-good`, `--dwg-bad`,
`--dwg-tile-ink`, `--dwg-data-1` …). Im Bericht schreibt `pbip pages` ein Theme `dwg-theme.json` auf Basis des
bisherigen Themes (Name `… · dwg`) und setzt es; ohne Farben in der Spec gilt wieder das bisherige.

Fehlende Farben füllt die Shell-Palette; eine Fläche ohne eigene Schrift bekommt die lesbarere (wie MockupKitchen).
Die Zonentöne gelten im hellen Modus und auf der Bühne (Full HD, HD, Handy); responsiv steht der Seitentitel auf dem
Seitengrund. `dwg check` prüft Schlüssel, Werte und Farben. Eine Stil-Vorlage als Spec: `surfacePreset("calm")` in
`app/lib/design.mjs`.

## MockupKitchen hin und zurück (`dwg mockup export`, `mockup import --base`)

| dwg | MockupKitchen 0.15 | zurück ohne `--base` |
|---|---|---|
| `pages[]` (Name, `description`, `tab: false`, `viewGroup`, `viewLabel`, `pixelFree`) | Seite (Frage, Rolle detail, Ansicht `viewOf`, `pixelFree`) | gleich |
| `pages[].id` (bzw. `viewGroup` der Hauptseite) | Seiten-ID; Leerzeichen und Sonderzeichen → `_`, eindeutig (Sprungziele und Ansichten ziehen mit) | bereinigt; mit `--base` die ID der Spec |
| `tiles[].rect` | Raster-Layout mit Brüchen des dwg-Rasters (`cell`) | pixelgleich; außerhalb des Inhalts hineingeschoben; weniger Abstand als das Raster (Fabric Apps: 16 statt 18 px) auf gemeinsame Rasterkanten gerückt, nur echte Überlappung fällt mit Hinweis weg |
| `tiles[].id` | Knoten-ID (`stableId`), doppelte mit `p<Seite>_` | mit Präfix |
| ChartKitchen `chart.orientation` | Art: columns/colline/stackcol, bars/stackbar, dotplot, pareto, line, slope, varint, wfint, waterfall/wfkombi, stockflow, scatter/bubshare, kpi, table/ckmatrix, ckpnl | gleich |
| P&L | pnl, pnlmega (Periode oder Template), pnlbs (T05A/B), pnltree, pnlsankey | gleich |
| Rollen | Rollen der Art; Bezüge über Feldnamen bzw. Szenario | ohne P&L-Kontenrollen, Karten-`category`, Forecast bei stackcol |
| `alternatives`, `switchIndex`, `switchLabel` | Visual-Wechsel | gleich |
| `tiles[].link`, `pages[].drillthrough` | Verknüpfung Drill-through (`links[]`, `visual.link`, Seitenrolle drill, Drill-Feld = erste Kategorie bzw. Zeile der Kachel) | Ziel ohne Tab, `drillthrough.fields` aus den Drill-Feldern; Knopf-Verknüpfungen (Seitenwechsel) als Hinweis; mit `--base` bleiben Felder und `keepFilters`, solange Ziel und Felder gleich sind |
| `slicers` | Filterbereich links (Handy Burger), Art Liste/Dropdown, Vorgabe, Alias | gleich |
| `navigation`, `resolution` | Kopf-Navigation, Tab-Leiste, Burger; Querformat oder Handy 1080 × 1920 @ 400 | gleich |
| `savedFilters`, `chipRow` | Ansichten (Chip-Zeile), Chip-Zeile aus | gleich |
| `name`, `about`, `lang`, `footer` | Kopftitel, Zweck, Sprache, Fußtext | gleich, `footer` nur mit `--base` |
| `design` | Oberflächen-Stil: Zonen, Kopfband, Kachel, Schrift (`design.surface`, `headerRule`, `colors.panelInk`, `footerInk`, `navBackground`, `navInk`, `typography.mode`) | gleich (alle Farben aufgelöst; die Kachel-Schrift `visuals[].typography` mit `auto: true` rechnet MockupKitchen aus der Größe, ein eigener Faktor je Kachel hat keinen Platz) |
| `pages[].background` | Seitenhintergrund (`design`) | nur mit `--base`; mit Stil gilt `design.colors.pageBackground` |
| `design.accent`, `variancePalette`, `nativePalette`, `brand`, `colors.tileInk` | Akzent, Abweichungsfarben, Palette nativer Visuals, Markenpalette, Schrift der Kacheln (`colors.ink`) | gleich; Vorgaben von MockupKitchen bzw. der Shell fallen weg |
| `table` | native Tabelle (`tableEx`): `rows` → Zeilen, `values[0]` → Ist, `values[1..2]` → Bezug | gleich, ohne `displayNames`, `sortBy`, `formats` (die kommen mit `--base`); mehr als 4 Zeilen oder 3 Werte mit Hinweis |
| `text` | Text (nativ), Inhalt `content`, gebundenes Feld als Rolle | gleich |
| `image` | Bild (nativ), `alt` als Inhalt | ohne Datei (`src`, `fit` kommen mit `--base`) |
| `placeholder` | die Art aus `kind` mit Engine und Rollen (Gantt, Deneb, Karte, Matrix …) | gleich; jede Art, die dwg nicht baut, kommt als Platzhalter |
| `deploy.addOnly`, `pages[].framedFrom` | `meta.addOnly`, `pages[].framedFrom` (Einstieg „Bestehendes Projekt“, ab 0.16.0); in der Arbeitsdatei `source.pbir` und `pages[].framedFrom` | gleich, in beide Richtungen (`mockup export` schreibt sie, MockupKitchen exportiert sie wieder); gerahmte Seiten allein setzen in MockupKitchen auch `meta.addOnly` |
| `objects`, `sortBy`, `displayNames`, `filters`, `formats`, `measure`, `options`, `group`, `template`, `notation`, `visualHeaders`, `specVersion`, `crossFilter: false`, Seitengrößen je Seite | kein Platz | nur mit `--base` |

## Was daraus wird

- **App:** `daxQuery()` je Kachel, z. B.
  `EVALUATE SUMMARIZECOLUMNS('Calender'[Month Name Short], 'Calender'[Month], TREATAS({2026}, 'Calender'[Year]), "actual", 'Sales Demo'[AC], "plan", 'Sales Demo'[PL]) ORDER BY 'Calender'[Month]`.
  Alle Abfragen einer Seite stehen nach dem Erzeugen in `src/dwg/pages/<seite>.dax` (zum Prüfen in der
  DAX-Abfrageansicht). Ein Klick filtert die anderen Kacheln mit `TREATAS` auf die geklickten Werte.
- **Power BI:** je Kachel eine `visual.json` mit `queryState` (Column/Measure-Projektionen), `objects` als Literale,
  Position aus `rect`; Seitenfilter im Filterbereich.
