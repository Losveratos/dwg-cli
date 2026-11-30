# Notationsschicht der ChartKitchen CLI für Fabric (Konzept, Paket 2.0)

Stand 27.11.2026, Basis `origin/main` 6dca187 (ChartKitchen 1.58.0.0, P&L Statement 1.8.4.0, Kitchen 536970c).
Status: **abgenommen am 27.11.2026** (alle zehn Empfehlungen in Abschnitt 6), gegengelesen (Opus, 40 Befunde
eingearbeitet). Umgesetzt in Phase 2: 1.3r, 2.1 bis 2.4, 2.5 ohne K3 (Rechnung, kein Einbau in die App),
Beispiel-Spec `specs/notation.json`. 29.11.2026 mit ChartKitchen 1.60.0.0 und P&L 1.10.0.0 (K1 bis K3): 2.5a
(Laufzeit-Skala in der App, Stand unter 4.4) und 2.5b (Power BI über die Rollen `scaleMax`/`scaleVarMax`). Offen:
2.6 bis 2.8.

Die CLI (heute `dwg`, künftig `ck`, `dwg` bleibt Alias) soll Notation und Skalierung als Leitplanke durchsetzen, wenn
KI-Agenten Fabric Apps und Power-BI-Berichte aus einer Spec bauen. Die Regeln sind an IBCS angelehnt; IBCS steht hier
nur als Bezug mit Regelnummern (Stand IBCS 2.0, ISO 24896), alle Texte sind eigene Formulierungen. In Paket, Binary,
Befehlen und sichtbaren Beschriftungen steht nie „IBCS“, Beschriftungen heißen „ChartKitchen · …“.

Inhalt: 1 Bestandsaufnahme Phase 1 · 2 Notationsschema · 3 Regelkatalog · 4 Seitenweite Skalierung ·
5 Reihenfolge und Aufwand · 6 Offene Entscheidungen.

---

## 1. Bestandsaufnahme Phase 1 (B08-Parität)

| # | Paket | Stand |
|---|---|---|
| 1.1 | Visual-Zustand speichern | **teilweise**: überlebt `update()` in der Sitzung, nicht den Reload |
| 1.2 | `formats` aus dem TMDL | **erledigt** (PR #4), Rest wandert in die Notation |
| 1.3 | Sortierung nach Measure | **offen**, nur Spaltensortierung |
| 1.4 | Kontextmenü, Seitensprung, CSV | **offen**, nur der Haken im Adapter existiert |

### 1.1 Visual-Zustand: teilweise

Erledigt:
- `visuals/src/host.ts:154` `applyPersist` wendet ein `persistProperties`-Paket (`merge`, `replace`, `remove`) an,
  `host.ts:172` `rebaseObjects` legt das Protokoll auf neue Spec-Objekte.
- `visuals/src/mount.ts:76-83` führt `persistLog`; `mount.ts:147` setzt bei geänderten Spec-Objekten den Zustand wieder
  auf. Aufgeklappte Knoten, Ansicht und Sortier-Chip überleben damit neue Abfragen und Theme-Wechsel.
- `app/templates/DwgVisual.tsx:57` reicht `onPersist` an den Aufrufer durch.

Fehlt:
- `app/templates/DwgPage.tsx:117-130` übergibt `DwgVisual` weder `onPersist` noch `onContextMenu`. Der Zustand lebt nur
  im `persistLog` der Instanz; ein Reload oder Seitenwechsel (neues Einhängen) verliert ihn.
- Kein Speicher je Kachel: `DwgShell.tsx:94-108` (`stored`, `store`) kennt nur die Schlüssel `dwg-resolution`,
  `dwg-visual-headers`, `dwg-filter-panel` (`DwgShell.tsx:731`, `734`, `755`).
- Kein „Ansicht zurücksetzen“.

Rest für 1.1 (A 3):
- `onPersist` liefert heute die vollen Objekte (`visuals/src/types.ts:54`, Aufruf `mount.ts:83`), nicht das
  Änderungspaket. Volle Objekte zu speichern friert Spec-Objekte und jede eingespeiste Skala ein. Neu:
  `onPersist(objects, changes)`, gespeichert wird nur das Protokoll der Pakete.
- Schlüssel `dwg-state:<app>:<seite>:<kachel>:<hash(tile.objects)>`. Ändert sich die Spec der Kachel (neuer Lauf,
  `--fix`), passt der Hash nicht mehr und das alte Protokoll wird verworfen; sonst gewönne es in `rebaseObjects`
  dauerhaft gegen die Spec.
- Neue Option `persisted` in `MountOptions` als Startprotokoll; Skalenschlüssel (`fixedMax`, `fixedVarMax`) werden vor
  dem Speichern aus den Paketen entfernt.
- Knopf „Ansicht zurücksetzen“ im Seitenmenü leert die Schlüssel der Seite.

### 1.2 Formate aus dem Modell: erledigt

- `pbip/lib/tmdl.mjs:59` erkennt dynamische Formatstrings, `tmdl.mjs:63` liest `formatString` je Measure.
- `app/lib/app.mjs:194-223` `tileFormats`: Formatstring je Measure-Rolle, Kachel-`formats` gehen vor, dynamische
  Formate ergeben einen Hinweis. Aufruf in `app.mjs:323`, nur mit `--model` (`app.mjs:196`, `255`).
- `pbip/test/parity.mjs:23` importiert `tileFormats` und nutzt dieselben Formate für App und Bericht.

Rest, der in die Notation wandert (Paket 2.1):
- Ohne `--model` hat die App keine Formate, `pbip pages` liest das Modell dagegen immer. Mit Notation wird `--model`
  für `app page` Pflicht, sonst wären Einheit, Titel und Gruppen in App und PBIR verschieden (2.5).
- Die Einheit (EUR, %, Stück) steckt im Formatstring, wird aber nirgends ausgewertet. Die Ableitung kommt nach
  `notation/lib/unit.mjs` (2.4).

### 1.3 Sortierung nach Measure: offen

- `visuals/src/dax.ts:148-160`: `sortBy` gilt je gruppierender Spalte, `dax.ts:153` verlangt eine Spaltenreferenz
  (`isColumnRef`), `dax.ts:181` schreibt `ORDER BY` nur über Spalten.
- `pbip/lib/report.mjs:247-254`: im Bericht nur eine Warnung, wenn „Nach Spalte sortieren“ im Modell fehlt;
  `pbip/lib/pbir.mjs` schreibt keine `sortDefinition`.
- Beobachtung, die das Paket verkleinert: Beide Visuals sortieren selbst. ChartKitchen hat `chart.sortMode`
  (`off|abs|signed|pct|ac|series`, wirkt in Brücken und Balken ohne Stapel) und `chart.sortByImpact`, P&L
  `columns.sort` (`cat|min|delta|pct`). Diese Objekte gehen bytegleich in App und PBIR, die Parität ist da.
  Vorschlag in Entscheidung 9.

### 1.4 Kontextmenü, Seitensprung, CSV: offen

`mount.ts:84` meldet Kontextmenüs, `DwgVisual.tsx:58` reicht sie durch, `DwgPage.tsx` nutzt sie nicht. Kein CSV-Export,
kein Seitensprung mit Filter. Für die Notation ohne Belang, bleibt optional nach 1.1.

### Phase 0 nebenbei

0.1 ist in `main` (fabscan-Commits 0596e6d, 264d3f4). Der Katalog `visuals/dist/templates.json` führt 47 Templates
inklusive 11A, 12A, 12G, 12H und C22 bis C25; 0.2 und 0.3 sind mit 1.58/1.8.4 erledigt.

---

## 2. Notationsschema

### 2.1 Drei Ebenen

1. **Notationsquelle der CLI** `notation/notation.json`: Szenarien, Aliasse, Farben, Zahlenregeln, Zeitkürzel.
   Eine Datei, die CLI führt. Skill-Referenz und Regeltexte werden daraus erzeugt.
2. **Spec-Block `notation`** (optional, je App, Seiten dürfen Teile überschreiben): Hausbegriffe, Hausfarben,
   Währung, berichtende Einheit, Skalierungsmodus, Ausnahmen.
3. **Kachelfeld `measure`** (optional, je Kachel): Einheit, Art und Wertungsrichtung der Kennzahl.

Die Notation wirkt nur, wenn die Spec `specVersion` 2 hat oder einen `notation`-Block trägt. Specs von heute
(`guv.json`, `spike.json`, `showcase.json`) erzeugen bis zur Migration dieselben Objekte wie bisher. Explizite
`objects` der Kachel gewinnen immer (2.6).

### 2.2 `notation/notation.json` (CLI-Quelle)

```json
{
  "version": 1,
  "scenarios": {
    "AC": { "label": "AC", "aliases": ["ac", "ist", "actual", "act"], "fill": "solid-dark" },
    "PY": { "label": "PY", "aliases": ["py", "vj", "vorjahr", "ly", "prior"], "fill": "solid-light" },
    "PL": { "label": "PL", "aliases": ["pl", "plan", "budget", "bu", "soll"], "fill": "outline" },
    "FC": { "label": "FC", "aliases": ["fc", "forecast", "fcst", "prognose", "hochrechnung"], "fill": "hatched" },
    "BM": { "label": "BM", "aliases": ["bm", "benchmark"], "fill": "outline" }
  },
  "scenarioPairs": [["AC", "FC"]],
  "colors": {
    "AC": "#404040", "PY": "#B3B3B3", "PL": "#404040",
    "good": "#1E8F9E", "bad": "#D64541", "neutral": "#4A78B5",
    "presets": { "blueOrange": { "good": "#2C7BB6", "bad": "#E66101" } }
  },
  "numbers": {
    "maxDigits": { "chart": 3, "table": 4 },
    "scaling": ["k", "m", "b"],
    "signVariances": true,
    "ratioVarianceUnit": "pp",
    "roundedZero": "plain"
  },
  "title": { "lines": ["who", "what", "when"], "evaluative": ["rekord", "stark", "schwach", "erfreulich", "enttäuschend", "!"] },
  "time": { "ytdPrefix": "_", "stockSuffix": ".", "span": ".." },
  "widths": { "year": 1.0, "quarter": 0.75, "month": 0.5, "note": "nur Referenz, keine Prüfung in v1" },
  "costTokens": ["kosten", "aufwand", "cost", "costs", "expense", "material", "personal", "abschreibung"]
}
```

Die Szenario-Aliasse ersetzen die Tabelle `SCEN` in `templates/lib/suggest.mjs:21-28`; `parseMeasureName`
(`suggest.mjs:42`) liest künftig aus `notation.json`. So gibt es eine Wahrheit für „welches Measure ist PL“.
`scenarioPairs` macht kombinierte Measures wie „Umsatz AC FC“ zulässig (heute ergeben sie `MIX`); die Rollen `fcFy`
und die Jahressäule der Forecast-Templates arbeiten genau damit. Farben entsprechen den heutigen Standards beider
Visuals (ChartKitchen `colors.*`, P&L `style.*`).

### 2.3 Spec-Block `notation`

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
    "waive": [
      { "rule": "SCALE_MIXED", "page": "Small Multiples je Kanal", "reason": "Template-Vorführung, Skala je Kachel gewollt" }
    ]
  }
}
```

| Feld | Bedeutung | Standard |
|---|---|---|
| `entity` | Zeile „wer“ des Titelblocks (berichtende Einheit) | leer, dann Befund `TITLE_LINES` |
| `currency` | ISO-Code der Währung, wenn der Formatstring eine Währung zeigt, aber keinen Code (`€`) | keiner |
| `terms` | Hausbegriffe je Szenario, gehen in Titel, Köpfe, Legenden | Kürzel aus `notation.json` |
| `colors` | `preset` (`blueOrange`) oder `good`, `bad` als Hex | Visual-Standard |
| `scaling` | Berichtseinheit `k`, `m`, `b` oder `auto` | `auto` |
| `scale` | `page` (seitenweite Skala je Einheit) oder `off` | `page` |
| `waive` | Ausnahmen mit Pflichtbegründung: `rule`, optional `page`, `tile`, `reason` | keine |

`pages[].notation` darf dieselben Felder tragen; es gilt das Feld der Seite vor dem der Spec. Kacheln steuern nur über
`measure` und `objects`.

### 2.4 Kachelfeld `measure`

```json
{ "id": "umsatz", "visual": "chartkitchen", "measure": { "unit": "EUR", "kind": "flow", "good": "up" } }
```

| Feld | Werte | Wirkung |
|---|---|---|
| `unit` | `EUR`, `USD`, … (ISO 4217), `%`, `pp`, `Stk`, `h`, `FTE`, freier Text | Skalengruppe, Einheit im Titel, `unitText` |
| `kind` | `flow` (Periodensumme), `stock` (Stichtag), `ratio` (Quote) | Zeitkürzel `_Aug` oder `Aug.`, Δ als pp bei `ratio` |
| `good` | `up` (mehr ist gut), `down` (Kosten), `neutral` | Wertungsfarbe, `invert` |
| `scaleGroup` | Name oder `false` | Skalengruppe erzwingen bzw. Kachel ausnehmen (4.2) |

`good` und `scaleGroup` ergänzen den Plan (`{ unit, kind }`), siehe Entscheidung 6.

Ableitung, wenn `measure.unit` fehlt (erste Quelle gewinnt):
1. Formatstring aus dem Modell (über `tileFormats`): Währungscode als Literal (`"EUR"`) → dieser Code; Gebietsschema-
   Code `[$€-407]` und Zeichen `€` → EUR, `£` → GBP; ein `$` nur als `[$$-409]` → USD (ein nacktes `$` ist mehrdeutig,
   dann `notation.currency`); `%` → %; andere Literale (`" Stk."`, `" hl"`) → dieser Text.
2. Rohname des AC-Measures (nicht `parseMeasureName`, das `#`, `€`, `$`, `£` verwirft, `suggest.mjs:54`): `%`,
   `Quote`, `Marge` → %; führendes `€` → EUR; `#`, `Anzahl` → Stk.
3. Sonst unbekannt: Hinweis, die Kachel bleibt außerhalb jeder Skalengruppe. Ein reines Zahlformat `#,##0` (in den
   Beispielmodellen der häufigste Formatstring, auch für Stück, hl und Köpfe) ergibt **keine** Währung.

`good` ohne Angabe: Kostentoken im Rohnamen → `down`, sonst `up`. `kind` ohne Angabe: `ratio` bei `%`, sonst `flow`.

### 2.5 `applyNotation(spec, catalog, model)`: eine Funktion für App und PBIR

Neues Modul `notation/lib/apply.mjs`, rein (keine Dateizugriffe), aufgerufen am Anfang von
`generateAppPages` (`app/lib/app.mjs:242`) und `addPages` (`pbip/lib/report.mjs:191`). Beide Generatoren sehen danach
dieselbe Spec mit denselben `objects`; `pbip/test/parity.mjs` vergleicht künftig die Objekte nach `applyNotation`.
Voraussetzung: Mit Notation verlangen beide Wege ein Modell (`app page` bricht ohne `--model` ab), sonst wäre die
Einheitenableitung einseitig.

```js
/** @returns {{ spec: object, findings: Finding[] }} ohne Seiteneffekte, idempotent */
export function applyNotation(spec, catalog, model)
```

Ablauf je Kachel:
1. `measure` bestimmen (2.4).
2. Abgeleitete Objekte aus der Zuordnung unten bilden.
3. Mit `tile.objects` zusammenführen: je Eigenschaft gewinnt der explizite Wert (2.6).
4. `measure` aus der Kachel entfernen und stattdessen das reine App-Feld `scale: { group, unit, dir }` schreiben
   (Gruppenschlüssel aus 4.2). `generateAppPages` übernimmt es in die Seiten-Spec (`app.mjs:321-325` und
   `DwgTileSpec` in `dwg-page.ts:19-35` bekommen das Feld), der Bericht ignoriert es, der Paritätsvergleich auch.

Idempotent heißt: `applyNotation(applyNotation(s).spec)` liefert dieselben Objekte. Test in 2.1.

Zuordnung Notation → Visual-Eigenschaften (geprüft gegen die Capabilities in `visuals/pbiviz/*.pbiviz`):

| Notation | ChartKitchen 1.58 | P&L 1.8.4 |
|---|---|---|
| Hausbegriffe AC/PY/PL/FC | `labels.labelAc`, `labelPy`, `labelPl`, `labelFc` | `labels.labelAc`, `labelPy`, `labelPl`, `labelFc` |
| Abweichungsfarben | `colors.variancePreset`, `colors.goodColor`, `badColor` | `style.variancePreset`, `style.goodColor`, `badColor` |
| Szenariofarben | `colors.actualColor`, `previousYearColor`, `planColor` | keine Eigenschaft (fest) |
| Titel „wer“ | **fehlt im Visual** (Übergang: Seitenkopf, Paket 2.6) | `titleBlock.unitLine` |
| Titel „was“ | `ibcsTitle.kpi` | `titleBlock.measureLine` |
| Titel „wann“ | `ibcsTitle.period` | `titleBlock.periodLine` |
| Berichtseinheit k/m/b | `labels.displayUnits` | `numbers.scaling` |
| Einheitentext | keine Eigenschaft (Quelle der Einheit im Titel in 2.1 am Visual prüfen) | `numbers.unitText` |
| Einheit einmal im Titel | `labels.unitSuffix = false`, **nur bei bekannter Einheit** | Standard |
| Δ von Quoten in pp | Standard | `numbers.ppUnit = "pp"` |
| Null nach Rundung | `labels.roundedZero = "plain"` | `numbers.roundedZero = "plain"` |
| Kosten (`good: "down"`) | `chart.invert = true` (ganze Kachel) oder `chart.invertList` (Kategorien) | Rolle `varianceInvert` (Daten), sonst Befund |
| Seitenweite Skala | `scale.fixedMax`, `scale.fixedVarMax` (Zahl) | `numbers.fixedMax`, `numbers.fixedVarMax` (Text) |

Geschrieben wird nur, was die Notation entscheidet und vom Visual-Standard abweicht. `roundedZero: plain` und
`unitSuffix: false` weichen vom Standard der Visuals ab (`signed`, `true`) und ändern daher jede Kachel einer
migrierten Spec; das ist gewollt und der Grund, warum die Notation erst mit `specVersion` 2 wirkt.

Titel „was“: `ibcsTitle.kpi` bzw. `measureLine` aus `tile.title` (heute schreibt `templates/lib/tile.mjs:99-103` dort
die Titelzeile) oder aus dem Stamm des AC-Measures plus Einheit („Umsatz in Mio. EUR“). Titel „wann“: aus festen Filtern
der Seite oder der Startauswahl des Zeit-Slicers, mit `time`-Kürzeln (`_Aug 2026` für `flow`-YTD, `Aug. 2026` für
`stock`). In der App folgt „wann“ später dem Slicer-Zustand (Paket 2.6), in Power BI bleibt der Text statisch oder kommt
über die Rolle `filterInfo`.

### 2.6 Explizite `objects` gewinnen

- Vorrang je Eigenschaft: Visual-Standard < `notation.json` < Spec-`notation` < `pages[].notation` < `measure` <
  `tile.objects`. Ein explizit gesetztes `labels.labelAc: "Ist"` bleibt, auch wenn `notation.terms.AC` „AC“ sagt.
- Widerspricht ein expliziter Wert der Notation, gibt es einen Befund: `SCENARIO` (Warnung), wenn dadurch auf einer
  Seite zwei Schreibweisen entstehen, sonst `NOTATION_OVERRIDE` (Hinweis, neuer Code, kein Abbruch).
- Ausnahme Skala: Ein expliziter `fixedMax`/`fixedVarMax` wird nicht überschrieben. Die Kachel bleibt aber in ihrer
  Gruppe und gibt dort den Maßstab mit vor (4.3); ob die Gruppe damit gleich wird, zeigt erst die Messung.
- Was nur die App betrifft (`withoutHeaders`, `fitToTile` in `DwgPage.tsx:108-111`, Laufzeit-Skala), läuft nach
  `applyNotation` und gehört nicht zum Paritätsvergleich.

---

## 3. Regelkatalog

### 3.1 Befundformat, Befehl, Exit-Codes

Grundlage ist das Format von `dwg lint` (`mockup/lib/lint.mjs:82`): `{ level, code, page, tile, text, hint, fix }`.
Dort ist `fix` ein korrigiertes Rechteck (`number[]`, `lint.mjs:83`, getestet in `mockup/test/unit.mjs:67`); das bleibt.
Neu kommen dazu:
- `patch`: JSON Patch (RFC 6902) gegen die Spec, oder `null`;
- `rule`: Bezug, z. B. „an IBCS CH 4.1 angelehnt“;
- `waived`: Begründung, wenn eine Ausnahme greift.

`dwg check` liefert heute nur Textlisten (`problems`, `warnings`, `app/lib/check.mjs:78`, Rückgabe `check.mjs:117`);
Paket 2.2 hebt `check` auf dasselbe Befundformat, die bisherigen Meldungen bekommen die Codes `SPEC` und `FIELD`.

```
ck check --spec <datei> [--model <X.SemanticModel>] [--report <X.Report>] [--app <Rayfin-App>]
         [--notation] [--data <export>] [--json] [--strict] [--fix] [--only CODE,…]
```

- `--notation` schaltet den Regelkatalog zu; ab 2.7 Standard für Specs mit Notation (2.1).
- `--fix` wendet alle `patch` an und prüft erneut. Idempotent heißt: Befunde mit `patch` kommen im zweiten Lauf nicht
  wieder, und ein Patch erzeugt keinen neuen Befund. Befunde mit `patch: null` bleiben stehen.
- `level`: `error` (sperrt `app page` und `pbip pages`, Ausweg `--no-rules`), `warn`, `info`.
- Exit 0: keine Fehler (mit `--strict`: auch keine Warnungen). Exit 1: Befunde über der Schwelle. Exit 2: Aufruf- oder
  Lesefehler.

```json
{ "op": "replace", "path": "/pages/2/tiles/0/objects/chart/bridgeOrientation", "value": "columns" }
```

Wo die Eigenschaft fehlt, nimmt der Patch `add` statt `replace`. Ausnahmen (`notation.waive`) unterdrücken den Abbruch,
der Befund steht mit `waived` im Bericht und im JSON.

Testaufbau für 2.3: je Regel `rules/test/fixtures/<CODE>/<fall>.spec.json` plus `<fall>.expected.json`
(Befunde ohne `text`); ein Läufer prüft Befunde, wendet `patch` an und prüft die Idempotenz wie oben.

Umgesetzt in Phase 2 (Stand 27.11.2026, `rules/lib/engine.mjs`), über den Plan hinaus:
- Regelmodul `{ code, level, rule, summary, scope, check(ctx) }`; `scope` ist `spec` (nur Specs mit Notation),
  `report`, `app` oder eine Liste davon. Dateien im Regelordner mit `_` vorn sind Helfer, keine Regeln.
- `TIME_FILTER` und `FONT` (bisherige Hinweise von `check`) sind Warnungen, damit `--strict` wie bisher scheitert.
- Mit SPEC-Fehlern laufen die Spec-Regeln nicht (Hinweis in `notes`, auch im JSON); `--only` behält diese
  SPEC-Fehler.
- `--fix` läuft bis zu zehn Runden, schreibt einmal und nichts, wenn ein Patch neue SPEC- oder FIELD-Fehler erzeugt.
- Ausnahmen greifen nie auf SPEC, FIELD und Abbrüche von Regeln; eine Ausnahme ohne Treffer ergibt den Hinweis
  `WAIVE_UNUSED` (mit Patch, der sie entfernt). `page` im Block einer Seite ist ein SPEC-Fehler.
- Unbekannte Optionen und unbekannte Codes in `--only` ergeben Exit 2.
- Report- und App-Regeln (`CHART_TYPE`) laufen mit `--notation` und `--report`/`--app` auch für Specs ohne
  Notation; ausnehmen lässt sich ein Befund dann nur mit einem `notation`-Block (offen für 2.7).

### 3.2 Die Regeln

Stufen wie im Plan; Abweichungen sind markiert.

#### CHART_TYPE · Fehler · an IBCS EX 2 angelehnt

- **Prüft:** Kreis, Ring, Tacho, Trichter, Radar. In der Spec unmöglich (nur ChartKitchen und P&L), daher über die
  Scans aus 2.4: PBIR-Visuals mit `visualType` `pieChart`, `donutChart`, `gauge`, `funnel` und bekannte Radar-Visuals
  in `--report`; in `--app` React-Code mit `PieChart`, `RadialBarChart`, `Funnel`, `RadarChart` (Recharts und gängige
  Bibliotheken) außerhalb von `src/dwg/`.
- **Beispiel:** Ein Agent ergänzt die Rayfin-App um eine Seite mit `<PieChart>` für Umsatzanteile.
- **patch:** `null`; `hint` schlägt das Template vor (sortierte Balken C02, Struktur-Stapel C21) samt `ck tile add`.
  Ausnahmen der Regel (kleine Kreise auf Karten, Echtzeit-Monitoring) nur über `waive`.
- **Testfall:** `report-pie` (Testbericht mit Torte und Tacho, zwei Fehler), `app-recharts` (Test-App mit `PieChart`,
  ein Fehler), `waived` (Fehler mit `waived`, Exit 0).

#### AXIS_TRUNCATED · Warnung · an IBCS CH 1 und CH 4.4/4.5 angelehnt

`scale.xMin`, `yMin`, `xMax`, `yMax` und die Log-Schalter wirken in ChartKitchen **nur im Scatter** (AGENT-GUIDE,
Objekt `scale`, Abschnitt Scatter-Achsen). Die echten Kürzungs- und Zoomschalter liegen woanders:

| Eigenschaft | Wirkung | Stufe |
|---|---|---|
| ChartKitchen `chart.bridgeBreak = true` | Summen-Anker von Brücken und Wasserfall mit Achsenbruch gekürzt | Warnung |
| ChartKitchen `scale.wfAxisBreak = "on"` / `"auto"` | Wasserfall mit Achsenbruch | Warnung / Hinweis |
| ChartKitchen `chart.cardBulletZoom = true` | Bullet startet nicht bei null (markierter Bruch) | Hinweis |
| ChartKitchen `chart.sfFlowZoom = true` | Flüsse mit Faktor vergrößert (ausgewiesen, Lupe nach CH 4.5) | Hinweis |
| ChartKitchen `scale.capOverflow = true` | hartes Maximum, Kappung mit Doppelstrich (Ausreißer nach CH 4.4) | Hinweis |
| P&L `columns.capBars = true` | Ausreißer-Pfeile auch an Δ-Balken | Hinweis |
| ChartKitchen Scatter `yMin`/`xMin` ≠ 0 | Achse ohne Null (das Visual zeichnet einen Bruch) | Hinweis |
| ChartKitchen Scatter `xLogScale`/`yLogScale = true` | Log-Achse (CH 1.2) | Warnung |

- **Beispiel:** C05-Brücke mit `"chart": { "bridgeBreak": true }`.
- **patch:** `replace` auf `false` bzw. `"off"`, bei Scatter-Grenzen `remove`. Hinweise ohne Patch.
- **Testfall:** `bridge-break` (Warnung, Patch), `wf-auto` (Hinweis), `scatter-log` (Warnung, Patch), `columns-ymin`
  (kein Befund, die Eigenschaft wirkt dort nicht).

#### TIME_VERTICAL · Warnung · an IBCS UN 3.3 angelehnt

- **Prüft:** Zeit auf der senkrechten Achse: ChartKitchen `orientation = bars` mit einer Zeitspalte in `category`;
  `orientation = catbridge` mit `chart.bridgeOrientation = bars` (oder `auto`, wenn das Visual Balken wählt);
  `orientation = table` mit Zeit als Zeilen; P&L mit einer Zeitspalte in `levels`. Die Zeitspalte erkennt `timeKind`
  (`app/lib/check.mjs:16`, wird für 2.3 exportiert), mit `--model` zusätzlich `dataType dateTime`.
- **Beispiel:** C02-Balken mit `category: "'Kalender'[Monatsname]"`.
- **patch:** Balken: `add`/`replace` `/…/objects/chart/orientation` auf `columns`. Brücke:
  `/…/objects/chart/bridgeOrientation` auf `columns` (die Brücke bleibt eine Brücke). Tabelle und P&L: `null`.
- **Testfall:** `bars-month` (Warnung, Patch), `catbridge-month` (Warnung, Patch auf `bridgeOrientation`),
  `bars-region` (kein Befund), `pnl-levels-year` (Warnung, kein Patch).

#### DIGITS · Warnung · an IBCS UN 1 angelehnt

- **Prüft:** Mehr als 3 Ziffern je Zahl in Diagrammen, 4 in Tabellen. ChartKitchen begrenzt seit 1.52.1 selbst auf
  3 Ziffern, aber nicht in `orientation = table` und `pnl` (dort gilt die Tabellenregel). Statisch:
  `labels.displayUnits = "none"`, `numbers.scaling = "none"`, `decimals` so hoch, dass bei der Berichtseinheit mehr
  Ziffern entstehen, und die Tabellenfälle von ChartKitchen. Mit Daten (`--data`) zusätzlich die größte Beschriftung je
  Kachel nach Skalierung.
- **Beispiel:** P&L mit `numbers.scaling: "none"` und Werten bis 48.200.000.
- **patch:** `remove` des expliziten `"none"` (dann gilt `notation.scaling` oder `auto`, kein neuer Override);
  bei `decimals` `remove`.
- **Testfall:** `pnl-none` (Warnung, Patch), `ck-auto` (kein Befund), `ck-table-none` (Warnung), `ck-decimals-3`
  (Warnung).

#### TITLE_LINES · Warnung · an IBCS UN 2.2 angelehnt

- **Prüft:** Je Kachel nach `applyNotation` drei Zeilen: „wer“ (`entity` der Seite oder Spec, `titleBlock.unitLine`),
  „was“ (`ibcsTitle.kpi` bzw. `measureLine`), „wann“ (`ibcsTitle.period` bzw. `periodLine` oder ableitbar aus
  Filter/Slicer). Wertende Wörter aus `notation.json` (`title.evaluative`) oder ein Ausrufezeichen in einer Titelzeile:
  Warnung, die Wertung gehört in die Botschaft (`ibcsTitle.message`, `titleBlock.message`).
- **Beispiel:** `"ibcsTitle": { "kpi": "Rekordumsatz im August!" }`, keine `entity`.
- **patch:** Zeile fehlt: `null`, `hint` nennt das Feld; der Befund kommt einmal je Seite, nicht je Kachel. Wertung:
  `move` von `/…/ibcsTitle/kpi` nach `/…/ibcsTitle/message` plus `add` eines neutralen `kpi` aus dem Measure-Stamm,
  nur wenn `message` leer ist, sonst `null`.
- **Testfall:** `no-entity` (eine Warnung je Seite), `evaluative` (Warnung, Patch verschiebt), `evaluative-with-message`
  (Warnung ohne Patch), `pnl-full` (kein Befund).

#### SCENARIO · Fehler oder Warnung · an IBCS UN 3.2 und UN 4.1 angelehnt

- **Prüft, Fehler:** Ein Measure, dessen Name ein anderes Szenario trägt als die Rolle (`parseMeasureName` gegen
  `ROLE_SCEN`, `templates/lib/suggest.mjs:35`): PL-Measure in `actual`/`ac`, AC-Measure in `plan`, Benchmark als Plan.
  Mischnamen sind nur zulässig, wenn sie ein Paar aus `scenarioPairs` bilden (AC und FC in `actual`, `fcFy`).
- **Prüft, Warnung:** Auf einer Seite unterschiedliche Begriffe für dasselbe Szenario (`labelAc` „Ist“ in Kachel A,
  „AC“ in Kachel B) oder abweichende Szenariofarben (`colors.actualColor` ungleich Hausfarbe).
- **Beispiel:** `"actual": "'Fakten'[Umsatz PL]"`.
- **patch:** Fehler: Tausch der Bindungen nur, wenn die Zielrolle frei ist, und dann mit den Rollenschlüsseln in
  `displayNames` und `formats` (`[actual]` → `[plan]`, vgl. `tile.mjs:93`, `app.mjs:210`, `219`); eine Pflichtrolle
  (`actual`) darf dabei nicht leer werden, sonst `null` mit dem Kandidaten aus `suggest.mjs`. Warnung: `remove` der
  abweichenden `label*`-Eigenschaft (dann gilt die Hausnotation).
- **Testfall:** `pl-as-ac` (Fehler, `null`, weil `actual` sonst leer wäre), `ac-in-plan` (Fehler, Patch mit
  Rollenschlüsseln), `ac-fc-pair` (kein Befund), `mixed-terms` (Warnung, Patch).

#### SCALE_MIXED · Fehler · an IBCS CH 4.1 bis 4.5 angelehnt

Die gemeinsame Skala stellt die CLI selbst her (Abschnitt 4). Ein Befund entsteht nur, wo sie das nicht kann. Statisch
(vor dem Deploy):
1. Zwei Skalen für dieselbe Einheit in einer Kachel: ChartKitchen `lineMeasure` mit derselben Einheit wie `actual`
   (die Kombi-Linie hat eine eigene Skala). **Fehler.** Eine Linie in anderer Einheit ist erlaubt.
2. Gleiche Einheit auf einer Seite in beiden Richtungen (Säulen und Balken): zwei Skalen, die sich nicht angleichen
   lassen (4.2). **Warnung.**
3. Einheit unbekannt. **Hinweis**, Kachel außerhalb der Gruppen.
4. Seite mit gleicher Einheit in mehreren Kacheln und ausdrücklich `scale: "off"` (Spec oder Seite) ohne `waive`.
   **Warnung.** Specs ohne Notation prüft die Regel nicht.

Zur Laufzeit (App) bzw. beim Snapshot (Bericht), aus der Messung in 4.3:
5. Maßstab einer Gruppe nicht erreichbar, weil eine Kachel mit explizitem `fixedMax` oder mit `capOverflow` den Maßstab
   festlegt und eine andere Kachel dafür mehr Platz bräuchte. **Fehler** im Snapshot, in der App Konsolenwarnung und
   Fußnote „Skala nicht gleich“.
6. Gemessene Pixel je Einheit nach zwei Durchgängen mehr als 1 px über die längste Marke auseinander (z. B. negative
   Werte, 4.5). Wie Fall 5.

- **Beispiel:** C08-Linie mit `actual` in EUR und `lineMeasure` „Deckungsbeitrag AC“ in EUR.
- **patch:** Fall 1: `null` (zweite Kachel vorschlagen). Fall 4: `remove` von `/notation/scale` bzw.
  `/pages/<i>/notation/scale`. Sonst `null`.
- **Testfall:** `line-same-unit` (Fehler), `line-pct` (kein Befund), `columns-and-bars-eur` (Warnung),
  `unknown-unit` (Hinweis), `off-page` (Warnung, Patch), `waived-showcase` (Exit 0); Fälle 5 und 6 in `scale-e2e`.

Abweichung vom Plan: Der Plan führt „gleiche Einheit ohne gemeinsame Skala“ und „ungleiche Kachelmaße“ als Fehler.
Ersteres behebt die CLI selbst, Letzteres ist mit der Messung in 4.3 kein Hindernis mehr. Siehe Entscheidung 4.

#### VARIANCE_SIGN · Hinweis · an IBCS UN 4.1 angelehnt

- **Prüft:** Kennzahl mit Kostentoken im Namen ohne `measure.good`, und ChartKitchen ohne `chart.invert` und ohne
  Eintrag in `chart.invertList`; P&L ohne gebundene Rolle `varianceInvert` bei Kostenzeilen. Mit `measure.good` setzt
  `applyNotation` `invert` selbst. Ein ausdrückliches `chart.invert: false` gilt als gewollt (`NOTATION_OVERRIDE`).
- **Beispiel:** KPI-Karte „Materialaufwand AC“ ohne `invert`.
- **patch:** `add` `/…/measure/good` mit `"down"`, wenn `measure` existiert, sonst `add` `/…/measure` mit
  `{ "good": "down" }`. P&L: `null` mit Hinweis auf die Spalte `VarianceInvert` im Kontenplan.
- **Testfall:** `cost-card` (Hinweis, Patch), `cost-card-with-unit` (Patch auf `/measure/good`, `unit` bleibt),
  `cost-explicit-false` (nur `NOTATION_OVERRIDE`), `pnl-no-role` (Hinweis ohne Patch).

#### NOTATION_OVERRIDE · Hinweis (neu)

Expliziter Wert widerspricht der Notation, ohne dass eine andere Regel greift (2.6). Kein Patch, damit gewollte
Abweichungen stehen bleiben.

### 3.3 Für Agenten

- `skill/dwg/references/rules.md` wird aus den Regelmodulen erzeugt (Code, Stufe, Bezug, Text, Patch-Beispiel),
  ein Test prüft, dass die Datei aktuell ist (wie `guide:check` im Kitchen-Repo).
- Der Skill schreibt nach jeder Spec-Änderung `ck check --notation --fix` und danach `ck check --notation --strict`
  vor. Die Sperre in `app page` und `pbip pages` fängt Agenten, die das auslassen.
- Markenprüfung: ein Test sucht „IBCS“ in Paketname, Binary, Befehlen und **sichtbaren** Texten (Titel, Fußnoten,
  Befundtexte ohne `rule`). Objektnamen wie `ibcsTitle` und Werte wie `colorMode: "ibcs"` gehören den Visuals und
  sind ausgenommen.

---

## 4. Seitenweite Skalierung

### 4.1 Ziel

Gleiche Einheit auf einer Seite heißt gleiche Pixel je Einheit, in der App auch nach Filter- und Ansichtswechseln, in
Power BI zum Stand des Snapshots. Nachweis mit 1 px Toleranz über die längste Marke.

### 4.2 Gruppen

Gruppenschlüssel je Kachel: `unit | dir | scaleGroup`. Reines Modul `scale/src/groups.ts` (TypeScript, weil die App es
zur Laufzeit braucht; die CLI lädt es über den gebauten Adapter wie heute `daxQuery`). Es entsteht in 2.1, weil
`applyNotation` den Schlüssel schreibt und `SCALE_MIXED` ihn prüft.

- `unit`: die **angezeigte** Einheit. Sie weicht von der Kennzahl ab bei `chart.stackNormalize = "pct100"` (Anteile),
  `chart.lineIndex = "base100"` (Index) und `chart.multiplesAgg = "mean"`; diese Kacheln bilden keine Gruppe mit der
  Kennzahl. Unbekannt → keine Gruppe.
- `dir`, aus den wirksamen Objekten (Template plus `orientation`):
  - `v` (Wertachse senkrecht): `columns`, `line`, `waterfall`, `intwaterfall` (C05), `catbridge` mit Säulen (C06),
    `stockflow`, `pareto`, gestapelte Säulen und Flächen;
  - `h` (Wertachse waagrecht): `bars`, `catbridge` mit Balken, `dumbbell`, P&L 12A/12G/12H und P&L-Tabellen mit
    Δ-Balken, ChartKitchen `table` und `pnl` mit Balkenspalten;
  - keine Gruppe: `cards` (eigene Skala über `cardSameScale`), `scatter` (zwei Achsen), `slope`.
- `scaleGroup` aus `measure`, sonst `page`. `false` nimmt die Kachel aus (Lupe nach CH 4.5, Ausreißerkachel).
- Small Multiples (C13): Säulen, Balken und Wasserfall teilen die Skala intern immer, Brücken nur mit
  `multiplesSameScale`. Die Achsenlänge ist die Zelle, nicht die Kachel; sie hängt an `multiplesColumns` und an der
  Zahl der Teilkacheln. Mit der Messung in 4.3 zählt die gemessene Zelle; ohne Messung bilden Small Multiples eine
  eigene Gruppe.

Grenze von CH 4.1: Gleiche Einheit in Säulen und Balken auf einer Seite bekommt zwei Skalen, weil Höhe und Breite der
Kacheln unabhängig sind. `SCALE_MIXED` Fall 2 meldet das als Warnung; es ist eine bewusste Einschränkung von v1.

### 4.3 Algorithmus: gemessener Maßstab statt geschätzter Domain

Der erste Entwurf schätzte die Domain aus der Abfragetabelle. Das trägt nicht: Die Abfrage liefert nur Blattzeilen
(`SUMMARIZECOLUMNS`, `dax.ts:168-173`), die Visuals rechnen selbst Ebenen-Summen, Formelzeilen, YTD-Fenster, FY-Block
aus `fcFy`/`plFy`, Top-N-Rest, Σ-Kachel, R12 und Jahressäule. Eine Unterschätzung bricht die Gleichheit still. Auch
„Überschätzung ist unschädlich“ gilt nur für die Domain: In ChartKitchen wächst das Δ-Panel mit `fixedVarMax`, bei
starker Überschätzung fällt die Kachel auf getrennte Panels mit eigener Δ-Skala oder einen Reduktionsfaktor zurück;
P&L reserviert Platz für die Maximalzahl. Und gleiches `rect` heißt nicht gleiche Achsenlänge: Balken reservieren Platz
für Kategorienamen und Wertbeschriftungen.

Deshalb misst die CLI den Maßstab im Visual:

```
Durchgang 1 (ohne Injektion, bzw. mit expliziten Werten):
  für jede Kachel k einer Gruppe G lesen: L_k = Länge der Wertachse in px, D_k = eigene Domain (max)
                                          L∆_k, D∆_k für das Δ-Panel, falls vorhanden
  s_k = L_k / D_k                         // px je Einheit, so wie die Kachel es von sich aus zeichnet
Zielmaßstab:
  s(G) = min über k von s_k               // die Kachel, die am meisten Platz braucht, gibt den Maßstab vor
  Kacheln mit explizitem fixedMax oder capOverflow: ihr s_k ist fest und zählt im Minimum mit; ist ein festes
  s_k > s(G), braucht eine andere Kachel mehr Platz: SCALE_MIXED Fall 5
Durchgang 2:
  für jede Kachel ohne expliziten Wert: fixedMax_k = L_k / s(G), fixedVarMax_k = L∆_k / s(G)
Prüfung:
  neu messen; weichen s_k um mehr als 1 px über die längste Marke ab (L_k hat sich durch neue Beschriftungen
  oder ein anderes Δ-Panel verschoben), ein dritter Durchgang mit den neuen L_k; danach SCALE_MIXED Fall 6
```

Warum das trägt: Beide Visuals behandeln `fixedMax`/`fixedVarMax` als **Mindest**-Maximum (ChartKitchen AGENT-GUIDE,
Objekt `scale`; P&L AGENT-GUIDE, Falle 6). Weil s(G) ≤ s_k, ist `fixedMax_k = L_k / s(G) ≥ D_k`: Jede Kachel
bekommt genau so viel Domain, dass ihre eigene Länge den Zielmaßstab ergibt. Gleiche Kachelgrößen sind nicht nötig,
die Überschätzung je Kachel ist die kleinstmögliche, und Größe nach Daten (CH 4.2) ergibt sich, wenn die Spec die
Kacheln schon so anlegt.

Voraussetzung ist, dass das Visual L und D verrät. Heute steht nur der Lupenfaktor am DOM
(`data-icd="scale-zoom"`, `data-factor`). Darum wird Kitchen-Punkt K3 (4.7) zur Vorbedingung von 2.5a:
`data-icd="scale"` mit `data-max`, `data-var-max`, `data-len`, `data-var-len` am Plot. Ein Rückfall ohne K3 (Länge
aus den Rechtecken, Domain aus der Beschriftung) wäre zerbrechlich und ist nicht geplant.

Weitere Regeln:
- **Beide** Werte setzen: In ChartKitchen nimmt das Δ-Panel der Basis Höhe weg; in P&L 12A/12G/12H gilt die kleinere
  der beiden Skalen für beide (P&L AGENT-GUIDE, Falle 6: nur `fixedMax` ergab 12H Δ ×5, beide Werte gleich 0,158 px je
  Einheit in allen drei).
- Δ% bleibt außen vor: P&L-Pins skalieren immer automatisch, `fixedVarMax` wirkt in ChartKitchen nur auf Δ absolut.
- Typen: ChartKitchen Zahl in Dateneinheiten (`scale.fixedMax: 45000000`), P&L Text in Dateneinheiten ohne
  Tausendertrenner (`numbers.fixedMax: "45000000"`; das Visual liest k/m/b, Punkt und Komma, reine Ziffern vermeiden das
  Gebietsschema).
- `capOverflow` macht `fixedMax` zum harten Maximum. Weil die Injektion immer ≥ D_k ist, kappt sie keine Daten; eine
  Kachel mit eigenem `capOverflow` zählt als „fest“.
- Die Lupe des Visuals (Δ ×n) und der gewählte Panel-Pfad müssen in der Gruppe gleich sein; `scale-e2e` prüft
  `data-factor` je Gruppe.

### 4.4 Laufzeit in der App, Snapshot in Power BI

**App (Paket 2.5a).** Jede Kachel fragt heute selbst ab (`DwgPage.tsx:87-96`). Neu:
- `DwgPage` hält einen Gruppen-Speicher aus dem Feld `scale` der Seiten-Spec (2.5). Nach jedem Rendern
  (`onRendered`) liest die Kachel L und D aus dem DOM und meldet sie; die Seite rechnet s(G) und gibt die
  Skalen-Objekte zurück, `mount.ts:144-148` übernimmt sie mit `rebaseObjects`.
- Richtung und Gruppen folgen den **wirksamen** Objekten (`handle.objects`), nicht nur der Spec: Leser schalten
  YTD (`cumulativeButton`), Vergleich (`compareClick`, `chartButtons`), P&L Referenz und Ansicht (`showScenario`,
  `viewBars`), und persistierte Zustände gewinnen gegen die Spec. Die Messung nach dem Rendern deckt das ab.
- Kacheln einer Gruppe zeigen das Ergebnis von Durchgang 2 erst, wenn alle Durchgang 1 gemeldet haben, höchstens
  1,5 s; Durchgang 1 rendert unsichtbar (`visibility: hidden`), damit nichts springt.
- **Grundkontext einfrieren:** Neu gerechnet wird bei Slicer, festen Filtern, Seite, Fenstergröße und Leser-Schaltern.
  Eine Klick-Auswahl (Kreuzfilter, `tileFilters` in `dwg-page.ts:271-283`) friert den zuletzt gemessenen Maßstab ein.
  Für additive, nichtnegative Kennzahlen ist die gefilterte Domain kleiner, die Gleichheit hält. Für Quoten, Mittelwerte
  und Kennzahlen mit Vorzeichen (DB, EBIT, |AC − Vergleich|) kann sie wachsen: Meldet eine Kachel nach einer Auswahl
  D_k > fixedMax_k, wird neu gerechnet. Wechselt ein Slicer bei aktiver Auswahl (die Auswahl bleibt heute bestehen,
  `DwgPage.tsx:260`), misst die Seite im neuen Kontext mit Auswahl und rechnet beim Aufheben neu (Entscheidung 3).
- Hinweis im Seitenkopf (Paket 2.6, nicht in jeder Kachel): „ChartKitchen · Skala je Einheit gemeinsam (EUR)“.
  Eine Fußnote in der Kachel würde Plothöhe kosten und mit expliziten `footer` kollidieren.

**Stand 2.5a (29.11.2026, ChartKitchen 1.60.0.0, P&L 1.10.0.0).** Umgesetzt in `app/templates/dwg-scale.ts`
(`ScaleCoordinator`, ohne React) und `DwgPage.tsx`; Specs ohne Notation haben kein Feld `scale` und bleiben unverändert.
- Messung: nach jedem Rendern liest die Kachel zwei Frames später `tileAxes(readScale(el))` und meldet sie mit der Runde
  der Injektion, mit der sie gerendert hat. `tileAxes` wählt nach `data-panel`: Basis `main`, Δ `abs` (ChartKitchen)
  bzw. `delta`, sonst `bridge` (P&L); Marken mit Achsenschnitt (`data-break`) zählen nicht. Gemeldet wird nur mit Daten
  der aktuellen Abfrage; eine Kachel ohne neue Skalen-Objekte (die den Maßstab vorgibt) meldet bei einer neuen Runde
  ohne neues Rendern.
- Polster: ChartKitchen erweitert die Domain [min, max] je belegter Seite um 2 % der Spanne (`makePanelScale`), auch
  wenn `fixedMax`/`fixedMin` sie bestimmen; die Marke ist gepolstert, die Eigenschaften nicht. `solveGroup` rechnet
  darum in ungepolsterten Werten (`unpadded` nach `data-kind`: Säulen, Balken, Linie, Wasserfall, Pareto, Hantel,
  Stapel, Fläche, Serienlinien; das Δ-Panel je belegter Seite, nur beim Wasserfall an beiden Enden; ohne Polster sind
  integrierte Brücke, Kategorie-Brücke, Bestand und Fluss, Tabelle und GuV-Statement). Ohne das lag jede Kachel nach
  Durchgang 2 um 2 % daneben. P&L polstert nicht (der Beschriftungsraum steckt in der Länge); die klassische
  Wasserfall-Ansicht schreibt ihre Wertachse als `bridge`, `tileAxes` nimmt sie, wenn es kein `main` gibt.
- K2: ein negatives Minimum aus Messung 1 wird als `fixedMin` injiziert; Fall 6 „negative Werte“ bleibt nur für feste
  Kacheln ohne `fixedMin`. Seite „Negative Werte“ der Beispiel-Spec: EBIT und Umsatz ≤ 1 px.
- Grundkontext: Slicer, Kachelbreite; je Kontext wird die Lösung gemerkt (Rückwechsel ohne neue Messung, nur Prüfung;
  scheitert die Prüfung, wird der Eintrag verworfen und neu gemessen). Eine Neumessung wegen geänderter Darstellung
  (Leser-Schalter) verwirft alle gemerkten Lösungen der Gruppe, weil der Schalter in jedem Kontext gilt. Auch das
  Nachführen hat die Frist von 1,5 s. Offen: im fließenden Modus ist jede Fensterbreite ein eigener Kontext.
  Klick-Auswahl friert ein (ChartKitchen-Kacheln ohne Injektion bekommen ihr gemessenes Maximum und Minimum fest).
  Abweichung von 4.4: weil ChartKitchen Basis und Δ-Panel nach den Daten aufteilt, verschiebt eine Auswahl die px je
  Einheit auch bei fester Domain; weicht eine Kachel danach mehr als 1 px ab (oder sprengt sie ihr Maximum, `data-fixed`
  0), misst die Gruppe im Kontext der Auswahl neu, höchstens dreimal je Auswahl (jede neue Auswahl beginnt von vorn),
  danach bleibt ein Befund. P&L-Kacheln werden nicht eingefroren (die Domain ihrer Marke enthält den Beschriftungsraum,
  ein so großes Phantom verschöbe den Maßstab).
- Leser-Schalter erkennt die Koordination an der Messung (Länge, Domain, Pfad, Lupe weichen vom Abschluss ab), nicht an
  `onPersist`: ChartKitchen speichert auch bei einem Klick, das hätte jede Auswahl als Schalter gewertet.
- Pfadvergleich in `checkGroup` nur zwischen Kacheln mit Δ-Achse und nur innerhalb eines Visuals (ChartKitchen
  `same`/`share`, P&L `combined`/`reduced` sind verschiedene Namen).
- Ergebnis `app/test/scale-e2e.mjs` (Beispiel-Spec, Mini-DAX, echte Visuals): Basis ≤ 1 px in 3 von 4 Gruppen beim
  Laden, nach Slicer-Wechsel und nach Klick-Auswahl. Bekannte Grenzen, die die Koordination selbst als Fall 6 meldet
  (Konsole, `data-dwg-scale-state`): auf „Skala je Einheit“ springt die Δ-Lupe der Umsatzkachel beim Nachführen
  zwischen ×2 und ×4, für den Zielmaßstab gibt es dort keine Lösung (9 px); in Balken mit schmalem Δ-Panel (24 px)
  zeichnet ChartKitchen das Δ nicht im Basismaßstab, obwohl der Pfad `same` heißt (1,6 bis 5,4 px); ein sehr flaches
  Basis-Panel fällt auf den Pfad `share` zurück (Δ mit eigenem Maßstab). Beides ist für den Kitchen-Backlog notiert.

**Power BI (Paket 2.5b).** Custom Visuals sehen einander nicht. Mit den Rollen `scaleMax` und `scaleVarMax`
(Kitchen-Punkt K1, ChartKitchen 1.60, P&L 1.10) folgt die Skala trotzdem den Slicern: jede Kachel einer Gruppe bekommt
ein Bericht-Measure `f_k · R_G`, die Faktoren f_k misst ein Snapshot.
- `dwg scale snapshot --spec <datei> [--report <X.Report>]` erzeugt aus der Spec einen Wegwerf-Bericht (oder nimmt
  den angegebenen) und rendert die Kacheln jeder Gruppe im Harness von `pbip/test/parity.mjs` (`pbip/lib/jobs.mjs`,
  `pbip/lib/harness.mjs`): Mini-DAX, Viewport des Visual-Containers, Startkontext aus Slicer-Startauswahl, Seiten- und
  Kachelfiltern. Ablauf wie in 4.3: Messung 1, solveGroup, Injektion, nachmessen, checkGroup, Nachführung bis
  MAX_MEASURES. Injiziert wird wie in Power BI über die Rollen (eine Spalte der Abfrage, leer wo das Schutz-Measure
  leer ist), `fixedMin` als Objekt. Auch die Kachel, die den Maßstab vorgibt, bekommt ihr Datenmaximum, damit sie in
  Power BI wie die anderen R folgt.
- Begleitdatei `<spec>.scale.json`: je Gruppe Zielmaßstab s, Bezugsgröße R (größter Einzelwert der Wert-Rollen in den
  Abfragen der Gruppe im Startkontext), Zahl der Messungen und Befunde Fall 5/6; je Kachel wirksames Maximum (injiziert,
  sonst gemessen), Faktor f = Maximum / R, ggf. Δ-Faktor, statische Objekte (`fixedMin`), Restabweichung in px und
  ein Fingerabdruck. `pbip pages` nimmt sie, wenn sie neben einer Notations-Spec liegt (`--scale`, `--no-scale`).
- `pbip pages` schreibt je Kachel `Skala max (<Seite>, <Kachel>)` und ggf. `Skala Δ max (…)` nach
  `definition/reportExtensions.json` (Schema reportExtension 1.0.0, Bericht-Measures, kein Eingriff ins Modell) und
  bindet sie mit `SourceRef { Schema: "extension" }`. DAX: `IF ( NOT ISBLANK ( <erstes Wert-Measure> ), f_k * _r )`,
  `_r` = MAX über einen Term je Kachel der Gruppe: `CALCULATE ( MAXX ( SUMMARIZE ( <Faktentabelle>, <Spalten mit
  Sortierspalten> ), <größtes Wert-Measure> ), ALLSELECTED ( <Spalten aller Kacheln der Gruppe> ), <Filter der
  Kachel>, REMOVEFILTERS ( <Filterspalten anderer Kacheln> ) )`. Ändert sich eine Kachel der Gruppe (Fingerabdruck),
  bindet `pbip pages` die Gruppe nicht und meldet einen veralteten Snapshot.
- Gleichheit gilt exakt im Startkontext und, solange die Maxima der Kacheln mit R wandern, auch nach Slicern
  (additive Kennzahlen gleicher Struktur). Nicht abgedeckt: Kreuzfilter zwischen Visuals, Kennzahlen, deren Maximum
  nicht mit R wandert (Quoten, Vorzeichenwechsel), eine Rolle für das Minimum (`fixedMin` bleibt statisch).
- Paritätstest: Bericht-Measures mit Annotation `dwg.scale` rechnet der Harness nach (f · R aus den Termen), Befund 5
  prüft ≤ 1 px je konvergierter Gruppe. Beispiel-Spec (29.11.2026): „Negative Werte“ gleich nach zwei Messungen; die
  übrigen Gruppen haben eine gleiche Basis, aber Fall 6 aus den Visuals (Δ-Lupe springt, schmales Δ-Panel in Balken,
  Lupe ungleich). Auf „Waagrecht“ stauchte eine P&L-Δ-Injektion den Gruppenmaßstab auf ein Drittel: zeigt P&L das Δ mit
  Lupe (Pfad `reduced`), injiziert `solveGroup` seither kein `fixedVarMax` und zählt die Δ-Spalte nicht als Schranke
  (1,585 → 1,777 px je Mio. in der App). Pfad und Lupe vergleicht `checkGroup` nur innerhalb eines Visuals.
- Noch offen: Fußnote „Skala gemeinsam je Einheit, Stand …“ (2.6) und `check --max-age`; DAX in Desktop gegenprüfen.

### 4.5 Grenzfälle

| Fall | Verhalten |
|---|---|
| Negative Werte | Keines der Visuals hat ein `fixedMin`. Die Domain beginnt bei min(0, Daten); bei unterschiedlichen Minima stimmt der Maßstab trotz Injektion nicht. Die Messung erkennt es (Fall 6), Fußnote „Skala nicht gleich (negative Werte)“. Visual-Lücke K2. |
| Ausreißer | `measure.scaleGroup: false` (Kachel aus der Gruppe) oder `scale.capOverflow` (Kappung mit Doppelstrich, CH 4.4, die Kachel zählt als fest). P&L kappt im Standard nur Pins (`capPins` an, `capBars` aus). |
| Lupe im Visual | ChartKitchen vergrößert zu kleine Δ um einen runden Faktor („ΔPY ×4“). Der Faktor hängt an der Länge des Δ-Panels, nicht an s(G): Kacheln mit großen und kleinen Δ behalten auch bei gleichem s(G) verschiedene Faktoren. Bekannte Grenze, die Rechnung gleicht das nicht an; die Prüfung meldet Fall 6 „Lupe ungleich“, geprüft in `scale-e2e`. |
| Persistierte Werte | `rebaseObjects` legt das Protokoll über die Spec-Objekte (`host.ts:172`). P&L-Templates schreiben `numbers` per Merge (P&L AGENT-GUIDE, Falle 1); im Quellstand 536970c schreibt kein Template `fixedMax`/`fixedVarMax`. 1.1 entfernt die Skalenschlüssel vor dem Speichern, ein Test sichert beides ab. |
| Leere Daten | Kachel ohne Zeilen meldet keine Domain und trägt nichts bei; Gruppe ohne Werte bekommt keine Injektion. |
| Einheit gleich, Größenordnung verschieden | `scaling` ist Notation, nicht Skala: Gruppen bilden sich über die Einheit, die Berichtseinheit der Seite gilt für alle (`DIGITS` meldet Ausreißer). |
| Containertitel | `visualContainerObjects` (Titel des PBIR-Containers) verkürzen den Plot in Power BI. Die Messung im Snapshot deckt das ab, weil sie mit dem Power-BI-Viewport rendert. |

### 4.6 Messung in `app/test/scale-e2e.mjs`

Heute misst `app/test/showcase-e2e.mjs:118-152` nur **innerhalb** einer Kachel (Δ-Rechteck gegen |AC − Vergleich| in
der Basisskala, Toleranz 2 px). Neu ist der Vergleich **zwischen** Kacheln:
- Testspec `app/test/scale-spec.json` auf dem Showcase-Datensatz: zwei Säulenkacheln EUR mit verschiedener Höhe und
  verschiedenen Daten; Säulen plus Wasserfall EUR; P&L 12G neben 12H (`h`); Balken mit langen Kategorienamen neben
  Balken mit kurzen; eine Kachel mit `scaleGroup: false`; eine mit negativen Werten (erwarteter Befund); eine mit
  `pct100` (keine Gruppe).
- Je Kachel s_k aus `data-icd="scale"` (K3) und unabhängig davon aus dem längsten AC-Rechteck geteilt durch den Wert
  aus dem Mini-DAX. Abnahme: beide Messungen stimmen, und |Länge − Wert × s(G)| ≤ 1 px für die längste Marke jeder
  Kachel der Gruppe; gleicher `data-factor` je Gruppe.
- Slicer wechseln: neu gerechnet, wieder ≤ 1 px. Klick-Auswahl auf additiver Kennzahl: Objekte unverändert. Leser
  schaltet YTD: neu gerechnet.
- Zählung der sichtbaren Darstellungen je Kachel (`onRendered`): eine je Kontextwechsel (Durchgang 1 unsichtbar).
- Snapshot: dieselbe Spec über `ck scale snapshot`, gemessen im Paritäts-Harness mit Power-BI-Viewport.

### 4.7 Was die Visuals heute anbieten und was fehlt

Heute (Capabilities 1.58.0.0 und 1.8.4.0):
- ChartKitchen `scale.fixedMax`, `scale.fixedVarMax` (Zahl, Mindest-Maximum, seit 1.45 auch im Wasserfall),
  `scale.capOverflow` (hartes Maximum mit Doppelstrich), `chart.multiplesSameScale`, `chart.cardSameScale`; seit 1.52
  Δ-Panels im Maßstab der Basis mit ausgewiesener Lupe (`data-icd="scale-zoom"`).
- P&L `numbers.fixedMax`, `numbers.fixedVarMax` (Text in Dateneinheiten, k/m/b), eine Skala je Einheit über alle
  Blöcke einer Tabelle, Ausreißerzone, Skalenhinweis „Skala fixiert“.

Fehlt im Visual (Kitchen-Backlog, K1 bis K6):
1. **K1 Dynamische Skala in Power BI:** Rollen `scaleMax` und `scaleVarMax` (Measure). Die CLI erzeugt je Kachel ein
   Measure mit dem Wert aus der Messung als Faktor auf eine gemeinsame Bezugsgröße (Maximum über die Kategorien mit
   `ALLSELECTED`; hat die Kategorie eine Sortierspalte, muss `ALLSELECTED` beide Spalten nennen, z. B.
   `'Produkt'[Sorte]` und `'Produkt'[Sorte Sort]`). Dann folgt die Skala auch im Bericht den Slicern. Ob eine
   Formatbereich-Eigenschaft wie `fixedMax` direkt an ein Measure gebunden werden kann, ist ungeprüft; die Rolle ist
   der sichere Weg.
2. **K2 `fixedMin`** für Domains mit negativen Werten.
3. **K3 Skalenwerte am DOM:** `data-icd="scale"` mit `data-max`, `data-var-max`, `data-len`, `data-var-len` am Plot.
   **Vorbedingung für 2.5a.**
4. **K4 Titelzeile „wer“** in ChartKitchen (`ibcsTitle.unit` oder gleichwertig), P&L hat `titleBlock.unitLine`.
5. **K5 Einheitentext** in ChartKitchen analog zu P&L `numbers.unitText`.
6. **K6 Einheitliche Typen:** ChartKitchen erwartet Zahlen, P&L Text. Die CLI gleicht das aus; Text mit k/m/b auf beiden
   Seiten wäre für Agenten einfacher.

Später (nicht v1): die übrigen Mittel aus CH 4.2 bis 4.5, also Kachelgröße nach Daten durch die CLI und Skalenbänder,
wenn eine gemeinsame Skala eine Kachel unlesbar flach macht.

---

## 5. Reihenfolge und Aufwand

N = Nutzen, A = Aufwand (1 bis 10). Wer umsetzt, reviewt nicht. Rollen weichen vom Plan ab, wo markiert (*).

| # | Paket | hängt ab von | N | A | Umsetzung / Review |
|---|---|---|---|---|---|
| 2.0 | Dieses Konzept | | 8 | 2 | Fable / Opus |
| 1.1r | Rest Visual-Zustand: `onPersist(objects, changes)`, Protokoll mit Hash in `localStorage`, Zurücksetzen | nichts | 6 | 3 | Opus / Fable |
| 1.3r | Sortierung nach Measure, verkleinert (Entscheidung 9) | nichts | 4 | 2 | Sonnet / Opus (*) |
| 2.1 | `notation/` mit `notation.json`, `applyNotation`, Einheitenableitung, `scale/src/groups.ts` (Schlüssel), Feld `scale` der Seiten-Spec, `--model`-Pflicht, Parität | 1.2 (erledigt) | 9 | 6 | Opus / Fable |
| 2.2 | Regel-Engine, Befundformat für `check` (`patch`, `rule`, `waived`), `--notation`, `--fix`, Exit-Codes, Fixture-Läufer | nichts | 10 | 4 | Opus / Fable |
| 2.4 | Scans für PBIR und App-Code (für `CHART_TYPE`) | nichts | 6 | 3 | Sonnet / Opus |
| 2.3a | Regeln einfach: `AXIS_TRUNCATED`, `TIME_VERTICAL`, `DIGITS` (statisch), `VARIANCE_SIGN`, `TITLE_LINES`, `CHART_TYPE` | 2.1, 2.2, 2.4 | 8 | 3 | Sonnet / Opus |
| 2.3b | Regeln mit Logik: `SCENARIO`, `SCALE_MIXED` (statisch), `NOTATION_OVERRIDE` | 2.1, 2.2 | 9 | 3 | Opus / Fable |
| K | Kitchen-Backlog K1 bis K6, zuerst K3 | Kitchen-Runde | 8 | 5 | eigene Runde im Kitchen-Repo |
| 2.5a | Laufzeit-Skala in der App: Messung, zwei Durchgänge, Einfrieren, `scale-e2e.mjs` | 2.1, 2.3b, 1.1r, **K3** | 10 | 7 | Opus / Fable |
| 2.5b | `ck scale snapshot` im Paritäts-Harness, Begleitdatei, Fußnote | 2.5a | 7 | 3 | Opus / Fable |
| 2.6 | Seitenkopf wer/was/wann, Botschaft, Skalenhinweis | Phase 1, 2.1; nicht parallel zu 2.5a (beide in `DwgPage`/`DwgShell`) | 6 | 3 | Sonnet / Opus |
| 2.7 | Skill, `rules.md` erzeugt, Deploy-Sperre, Doku | 2.3, 2.5 | 8 | 2 | Sonnet / Opus |
| 2.8 | Umbenennung `ck`, `specVersion`, `spec migrate` | 2.7 | 5 | 3 | Sonnet / Opus |
| 1.4 | Kontextmenü, Seitensprung, CSV (optional) | 1.1r | 4 | 6 | Opus / Fable |

(*) 1.3r war im Plan Opus / Fable; verkleinert reicht Sonnet. 1.1r bleibt wegen der Protokoll-Feinheiten bei Opus.

**Build-Artefakt:** `visuals/dist` liegt in Git (`dwg-visuals.js`, gehashte Chunks, `BUILD.json`). Jedes Paket, das
`visuals/src` ändert (1.1r: `mount.ts`, `types.ts`; 1.3r: `dax.ts`; 2.1 und 2.5a: `scale/src/groups.ts` im Adapter),
baut `dist` neu und kollidiert beim Merge. Regel: Pakete committen nur Quellen, `dist` baut der Merge-Schritt einmal
(`npm run build`, dann `npm test`).

Wellen:
- **Welle A, parallel:** 2.1, 2.2, 2.4, 1.1r. Getrennte Quellen (`notation/` und `scale/`, `rules/lib/engine.mjs` plus
  `dwg.mjs`, `rules/lib/scan-*.mjs`, `mount.ts`/`types.ts`/`DwgPage.tsx`); `dist` nach der Regel oben. 2.1 berührt
  `dwg-page.ts` (Feld `scale`), 1.1r `DwgPage.tsx`: verschiedene Dateien. Kitchen-Punkt K3 jetzt anmelden.
- **Welle B:** 1.3r (nach 1.1r, beide im Adapter), 2.3a (mehrere Sonnet-Agenten, je Regel eine Datei), 2.3b.
- **Welle C:** 2.5a sobald K3 als Visual-Release da ist, dann 2.5b, dann 2.6, zuletzt 2.7 und 2.8.
- Wenn K1 kommt, ersetzt es 2.5b in Power BI; der Snapshot bleibt Rückfall.

Summe Aufwand Phase 2 mit 2.0, ohne K und 1.4: rund 39 Punkte (Plan: 34; mehr wegen Messung in zwei Durchgängen,
Einheitenableitung und Befundformat für `check`).

---

## 6. Offene Entscheidungen

1. **Änderung des Beschlusses vom 22.11. (Punkt 3, „Regelfehler sperren standardmäßig“):** Die Sperre gilt für Specs
   mit Notation (`specVersion` 2 oder `notation`-Block). Specs ohne Notation bekommen keine Notationsregeln, bis
   `spec migrate` sie hebt; danach sperren Fehler wie beschlossen. Sonst bricht `app page` für die Showcase-Spec und
   alle Kundenspecs am Tag von 2.7, und die Objekte aller Bestandskacheln änderten sich (2.5). **Empfehlung: ja.**
2. **Skala in Power BI.** v1 als Snapshot, gemessen im Paritäts-Harness über die Slicer-Kontexte aus 4.4, Gewähr nur für
   Säulen-Richtung und additive Kennzahlen, sonst Fußnote. Dazu K1 (Rollen `scaleMax`/`scaleVarMax`) als Kitchen-Punkt.
   **Empfehlung: ja, K1 anmelden.**
3. **Skala bei Klick-Auswahl in der App.** Maßstab einfrieren, neu rechnen nur bei Grundkontext-Wechsel oder wenn eine
   Kachel die Skala sprengt. **Empfehlung: ja** (stabil, für additive Kennzahlen gleich).
4. **Stufen von `SCALE_MIXED`.** Statisch nur noch Fehler bei zwei Skalen derselben Einheit in einer Kachel, sonst
   Warnung oder Hinweis; die eigentliche Gleichheit misst die Laufzeit bzw. der Snapshot (Fehler dort). Weicht vom Plan
   ab, der fehlende gemeinsame Skala und ungleiche Kachelmaße als Fehler führt. **Empfehlung: so.**
5. **Ausnahmen mit Begründung** (`notation.waive`). Ein Befund mit Ausnahme sperrt nicht, steht aber mit Begründung im
   Bericht und im JSON. Ohne diesen Weg bleibt Agenten nur `--no-rules`, das alles abschaltet.
   **Empfehlung: ja, Begründung Pflicht.**
6. **`measure` um `good` und `scaleGroup` erweitern** (Plan: nur `unit`, `kind`). **Empfehlung: ja.**
7. **Kitchen-Punkt K3 als Vorbedingung für 2.5a.** Ohne Skalenwerte am DOM kann die App den Maßstab nicht verlässlich
   messen; die Schätzung aus den Abfragedaten trägt nicht (4.3). Das verschiebt 2.5a hinter eine Kitchen-Runde.
   **Empfehlung: ja, K3 und K4 in die nächste ChartKitchen- und P&L-Runde.**
8. **Zeile „wer“ in ChartKitchen.** Übergang über den Seitenkopf der App (2.6) und eine Textbox im Bericht; sauber über
   K4 im Visual. **Empfehlung: beides.**
9. **Paket 1.3 verkleinern.** Reihenfolge nach Measure über die Visual-Optionen (`chart.sortMode`, `columns.sort`),
   die schon paritätisch sind; `sortBy` mit Measure nur für `ORDER BY` in der App plus Prüfung, ob Power BI eine
   `sortDefinition` an diese Visuals weitergibt. **Empfehlung: ja**, A 4 → 2.
10. **Showcase-Spec.** Sie führt Templates vor und bleibt ohne Notation (Entscheidung 1). Für die Abnahme von 2.5 eine
    eigene Beispielspec `specs/notation.json` mit `specVersion` 2. **Empfehlung: ja.**
