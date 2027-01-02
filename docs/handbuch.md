# dwg · Handbuch (deutsch)

Arbeitsname **dwg cli**. Eine App-Spec beschreibt Seiten und Kacheln mit den Kitchen-Visuals (ChartKitchen, P&L
Statement): Datenrollen, Formatbereich-Objekte, Position. Aus derselben Datei entstehen

- eine **Fabric App**: `dwg app page` schreibt die Seite in eine Rayfin-App. Dort rendern die **Original-Visuals**
  über den Adapter `@visuals`, Daten per DAX aus dem Semantikmodell, Querfilter per Klick.
- ein **Power-BI-Bericht** (PBIP/PBIR): `dwg pbip` schreibt Report, Seiten und `visual.json` und trägt die Custom
  Visuals direkt aus der `.pbiviz` ein, ohne Zwischenschritt in Desktop.
- im **Service**: beides in einem Befehl mit `dwg deploy` (erst der Plan, mit `--yes` App per `rayfin up`, Bericht per
  `fab import` und Rebind auf das Modell), sonst Bericht per Fabric-Git-Integration oder `fab import`, App per `rayfin up`.

![dwg Spike als Fabric App, Querfilter auf März](../app/docs/app-filter.png)

## Einrichten

```bash
git clone https://github.com/Losveratos/dwg-cli && cd dwg-cli
node install.mjs            # einmalig; danach: node dwg.mjs update | doctor
```

Der Installer prüft Node, git und npm, installiert die Pakete (`npm ci`), lädt bei Bedarf Chromium für
die Browser-Tests, sucht das Kitchen-Repo (`--clone-kitchen` klont es neben dieses Repo), kopiert den Skill `dwg`
nach `~/.claude/skills/dwg` (alle Claude-Code-Sitzungen, mit dem lokalen Repo-Pfad) und macht einen Selbsttest.
Einen fremden Skill gleichen Namens ersetzt er nur mit `--force`. Für Claude Desktop (Chat) gibt es
`skill/dwg.zip` zum Hochladen.

| Befehl | Was |
| --- | --- |
| `node install.mjs [--full-test]` | einrichten; mit `--full-test` alle Tests inkl. Browser |
| `node dwg.mjs update` | `git pull --ff-only`, dann einrichten |
| `node dwg.mjs doctor` | nur prüfen, nichts ändern |
| `npm test` | alle Tests ohne Kitchen-Repo (nutzt das committete `visuals/dist`) |
| `npm run test:all` | zusätzlich Adapter neu bauen und Adapter-Demo testen (braucht Kitchen-Repo; ändert `visuals/dist`) |

## In einem anderen Claude nutzen

Schritt für Schritt mit Ausgaben, Prüfung, erstem Einsatz, Abhilfen und Links: [`plugin-installieren.md`](plugin-installieren.md).

dwg ist auch ein Plugin für Claude Code. In einer beliebigen Sitzung (Terminal, Desktop-App, IDE) zwei Zeilen:

```
/plugin marketplace add Losveratos/dwg-cli
/plugin install dwg@dwg-cli
```

Danach eine neue Sitzung starten (oder `/reload-plugins`). Das Plugin bringt den Skill `dwg` und den MCP-Server `dwg`
mit `--live` (MockupKitchen von der Live-Seite, kein Kitchen-Klon nötig). Claude Code kopiert das Repo nach
`~/.claude/plugins/cache/dwg-cli/dwg/<Commit>/` und startet den Server von dort; relative Pfade zählen vom Projekt
(`CLAUDE_PROJECT_DIR`). Aus der Shell: `claude plugin marketplace add Losveratos/dwg-cli`, dann
`claude plugin install dwg@dwg-cli` (`--scope project` trägt es in `.claude/settings.json` des Projekts ein).

- Windows: geht bis 33 Zeichen Benutzername. Der längste Pfad im Repo hat 168 Zeichen (Custom Visuals in den
  Beispielberichten), Claude Code klont nach `C:\Users\<Name>\.claude\plugins\marketplaces\temp_<13 Ziffern>\`
  (58 Zeichen plus Name), Git stoppt ohne lange Pfade bei 259 Zeichen. Meldet Claude Code den Marketplace als nicht
  gefunden: einmal `git config --global core.longpaths true`, dann erneut hinzufügen. macOS und Linux brauchen nichts.
  `mcp/test/plugin.mjs` lässt keine längeren Pfade als 168 Zeichen zu.
- Voraussetzung: Node ab 20 im `PATH`. Ohne `npm install` laufen MCP-Server, `mockup open`, `check`, `app page` und
  `pbip pages` und `dwg deploy` (den Bericht prüft dann `pbir validate`, der Plan sagt es). Nur `dwg validate` allein
  braucht einmal `npm ci --no-audit --no-fund` im Plugin-Ordner.
- Für Deploy: Rayfin-CLI und App, `fab`, `te`, `pbir`. Für `mockup import`: Python 3.
- `node dwg.mjs doctor` meldet die Plugin-Installation (Scope, Stand) und doppelte Skills (Plugin und
  `~/.claude/skills/dwg` zugleich).
- Claude Desktop (Chat): `node mcp/mcpb.mjs [--validate]` baut `out/dwg-<Version>.mcpb` (MCP-Bundle, Release-Artefakt,
  nicht eingecheckt); Doppelklick oder Einstellungen › Erweiterungen › Erweiterte Einstellungen › Erweiterung
  installieren. `--validate` prüft das Manifest mit dem offiziellen Werkzeug (`npx @anthropic-ai/mcpb`).
- Geprüft von `mcp/test/plugin.mjs`: Manifeste, Skill nur einmal, Server wie aus dem Plugin gestartet, `.mcpb` gebaut,
  ausgepackt und gestartet, `claude plugin validate`, wenn die CLI da ist.
- Plugin-Verzeichnis von Anthropic: `node mcp/directory.mjs --out <Ordner>` schreibt die schlanke Fassung (rund 125
  Dateien, Skill unter `skills/dwg`, README mit Offenlegung aus `mcp/directory/README.md`), `--check` vergleicht einen
  vorhandenen Ordner. Sie liegt im Repo `Losveratos/dwg-claude-plugin`; Ablauf und Antworten für das Portal stehen in
  [`plugin-einreichen.md`](plugin-einreichen.md), Prüfung in `mcp/test/directory.mjs`.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| [`dwg.mjs`](../dwg.mjs) | einziger Einstieg: `visuals build`, `app page`, `pbip …`, `validate`, `lint`, `check`, `mockup build`, `mockup import`, `mockup export`, `templates`, `tile add` |
| [`visuals/`](../visuals) | Adapter `@visuals`: ChartKitchen und P&L außerhalb von Power BI, `daxQuery()`. `dist/` ist committet. Eingebunden sind derzeit ChartKitchen 1.63.0.0 und P&L Statement 1.13.0.0 (`dwg doctor` prüft den Stand, alle Versionen in [RELEASES.md](../RELEASES.md)) |
| [`app/`](../app) | Generator für Rayfin-Apps und Vorlagen (`DwgPage`, `DwgVisual`, `dwg-page.ts`), Browser-Test mit Mock-Konnektor |
| [`pbip/`](../pbip) | Generator für PBIP/PBIR und Schema-Prüfung |
| [`templates/`](../templates) | Template-Katalog lesen (`dwg templates`), Feldvorschläge aus dem Modell und `dwg tile add`; Katalog `visuals/dist/templates.json` erzeugt `visuals build` |
| [`layout/`](../layout) | `pixelgrid.mjs`: Pixelraster nach MockupKitchen (Zonen, Ränder, Linien, Kacheln, Übertragung zwischen Auflösungen), eine Quelle für Generator, Shell, PBIP, Lint und Import. **Erzeugt** mit `dwg mockup build` aus `assets/mockup/pixelgrid.js` im Kitchen-Repo, das MockupKitchen selbst lädt; Tests gegen die Tabellen des Konzepts (`layout/test.mjs`) |
| [`mockup/`](../mockup) | MockupKitchen-Bausteine: `build.mjs` (holen), `lib/lint.mjs` (`dwg lint`), `lib/import.mjs` (`dwg mockup import`), `lib/export.mjs` (`dwg mockup export`), `vendor/` (geholt, mit Manifest), Beispiel-Mockup und Tests |
| [`skill/`](../skill) | Skill `dwg` für Claude Code (`skill/dwg`) und als Paket für Claude Desktop (`skill/dwg.zip`) |
| [`specs/`](../specs) | Beispiel-Specs: `spike.json` (vier Kacheln), `guv.json` (Statement und Baum), `showcase.json` (jedes Template eine Seite) |
| [`examples/`](../examples) | Modelle und Berichte dazu: „ChartKitchen byDatenWG Demo“ (TMDL), „DWG GuV.Report“, Showcase mit Datenvertrag, Generator, TMDL und Bericht |

## Befehle

Aus dem Repo-Root, einmalig `npm install` (oder `node install.mjs`).

```bash
# Neues Visual-Release einspielen (ein Schritt: Kitchen-Stand nach .kitchen/, Adapter bauen, .pbiviz übernehmen,
# Beispielberichte registrieren, Doku und CHANGELOG heben, npm test); erst --dry-run zeigt nur den Plan.
# Kitchen-Klon: --kitchen <pfad> oder DWG_KITCHEN=<pfad> (dann nur dieser), sonst der Klon neben diesem Repo;
# Stand ist origin/main, --ref <tag> wählt
node dwg.mjs visuals update --dry-run
node dwg.mjs visuals update [--commit]

# Adapter nur bauen (Entwicklung gegen einen Arbeitsstand des Kitchen-Klons)
node dwg.mjs visuals build

# Stand prüfen: Adapter, .pbiviz, Beispielberichte und veröffentlichte Version (Share-Repo)
node dwg.mjs doctor

# Fabric App: Seite(n) der Spec in eine Rayfin-App schreiben; --model prüft Felder gegen das TMDL
node dwg.mjs app page --app <pfad zur Rayfin-App> --spec specs/spike.json --connector <name> \
  --model "examples/ChartKitchen byDatenWG Demo.SemanticModel"

# Power BI: Report anlegen, Visuals eintragen (oder auf neue Version heben), Seiten erzeugen, prüfen
node dwg.mjs pbip new --out "dwg Spike.Report" --name "dwg Spike" \
  --model "examples/ChartKitchen byDatenWG Demo.SemanticModel" --template "examples/DWG GuV.Report"
node dwg.mjs pbip register --report "dwg Spike.Report" --pbiviz <ChartKitchen.pbiviz> --pbiviz <PnL.pbiviz>
node dwg.mjs pbip pages --report "dwg Spike.Report" --spec specs/spike.json
node dwg.mjs validate "dwg Spike.Report"
# Seiten, die nicht mehr in der Spec stehen (umbenannt, entfernt), nennt pbip pages am Ende; --prune entfernt die von dwg
node dwg.mjs pbip pages --report "dwg Spike.Report" --spec specs/spike.json --prune
# Bestehender Bericht: nur neue Seiten (gerahmte Seiten aus MockupKitchen), Theme und fremde Seiten bleiben
node dwg.mjs pbip pages --report "Vertrieb.Report" --spec mockup/app-spec.json --add-only

# Bericht aus dem Fabric-Workspace holen (nur lesend) und gerahmt zurück (siehe „Bericht aus dem Fabric-Workspace“)
node dwg.mjs fabric pull --workspace Vertrieb --report Umsatz --out ./vertrieb-pbip
node dwg.mjs deploy --spec mockup/app-spec.json --workspace Vertrieb --model Vertrieb --pbip ./vertrieb-pbip --add-only --no-app --plan
# App-Spec aus einer von dwg gebauten Rayfin-App zurück nach MockupKitchen
node dwg.mjs mockup export --app <Rayfin-App> --out app.mockup.json --spec-out app-spec.json

# Templates ansehen und eine Kachel aus einem Template anlegen, Felder schlägt dwg aus dem Modell vor (siehe unten)
node dwg.mjs templates
node dwg.mjs tile add --spec specs/neu.json --new-page "Umsatz" --template C03 \
  --model "examples/showcase/ZlatyLev Showcase.SemanticModel" --measure Umsatz

# App-Spec auf Raster und Barrierefreiheit prüfen; MockupKitchen-Export übernehmen (siehe unten)
node dwg.mjs lint --spec specs/showcase.json
# Spec ohne App und Bericht prüfen: Aufbau, Filter, Rollen und Felder (siehe unten)
node dwg.mjs check --spec specs/showcase.json --model "examples/showcase/ZlatyLev Showcase.SemanticModel"
node dwg.mjs mockup import --in mockup-spec.json --out specs/neu.json --model "<Y>.SemanticModel"

# alle Tests: Adapter, Generator, Templates, Mini-DAX, App-Seiten und App-Rahmen im Browser, PBIR-Schemas, Parität;
# test:all baut zusätzlich den Adapter aus dem Kitchen-Repo und testet die Adapter-Demo
npm test
npm run test:all
```

## App-Spec

```json
{ "id": "umsatz", "visual": "chartkitchen", "rect": [24, 278, 1140, 560],
  "bindings": { "category": "'Calender'[Month Name Short]", "actual": "'Sales Demo'[AC]", "previousYear": "'Sales Demo'[PY]" },
  "sortBy": { "'Calender'[Month Name Short]": "'Calender'[Month]" },
  "objects": { "chart": { "orientation": "intwaterfall" }, "ibcsTitle": { "kpi": "Umsatz", "period": "2026" } } }
```

| Feld | Fabric App | Power BI |
| --- | --- | --- |
| `bindings` | `daxQuery()` → SUMMARIZECOLUMNS je Kachel | `queryState` mit Column/Measure-Projektionen |
| `objects` | DataView `metadata.objects` | `visual.objects` als Literale |
| `filters` (Seite) | TREATAS in jeder Abfrage | Seitenfilter im Filterbereich |
| `filters` (Kachel) | TREATAS nur in dieser Abfrage | Visual-Filter |
| `filters[].label` | Beschriftung des festen Filter-Chips (Standard: Spaltenname) | Anzeigename der Filterkarte |
| `pages[].background` | nicht genutzt: die Shell malt ihren Seitengrund #EDECE7, Kacheln weiß mit Rand #D9D6CC und Schatten | Seitenhintergrund; Kachelrahmen wie in der App (`TILE_FRAME` in `pbip/lib/pbir.mjs`) |
| Klick in einer Kachel | TREATAS für die anderen Kacheln, Filter-Chip | Querfilter von Power BI |
| `sortBy` | ORDER BY | nur Prüfung: „Nach Spalte sortieren" muss im Modell stehen |
| `formats` (Kachel) | Formatstring je Measure-Rolle (`[actual]`); ohne Eintrag gilt mit `--model` der Formatstring des Measures aus dem TMDL | Formatstring des Measures im Modell |
| `showItemsWithNoData` | ADDMISSINGITEMS (mit Filtern in CALCULATETABLE: aufgefüllt wird nur innerhalb der Filter) | `showAll` je Gruppierungsrolle |
| `rect` | Position, skaliert auf die Breite; unter 900 px untereinander | Position auf der Seite |
| `slicers` (Spec) | Filter-Panel links (`DwgShell`), TREATAS in jeder Kachel aller Seiten | Slicer im Filter-Panel je Seite, Sync-Gruppe |
| `resolution`, `visualHeaders`, `footer` (Spec) | Seite als Ganzes skaliert, Kopfzeilen der Visuals, Fußleiste | Seite 1920 × 1080, Fußtext |
| `lang`, `locale` (Spec) | Bedienung deutsch (Standard) oder englisch, Visuals in `de-DE` bzw. `en-US` (oder `locale`). Gilt über `DwgShell`; wer `DwgPage` ohne Rahmen einbindet, gibt `lang` und `locale` als Props mit | nicht genutzt |
| `tiles[].options` | Live-Optionen je Kachel im einklappbaren Panel neben dem Visual (Formatbereich, keine neue Abfrage) | nicht genutzt, nur `objects` |
| `group`, `template`, `description` (Seite) | Navigation oben, „C03 Name“, Erklärtext im Kopf der Seite | Seitenname „C03 Name“, Kopf-Textfeld |
| `deploy.addOnly` (Spec) | `app page`: nur neue Dateien, siehe „Bestehende App“ | nur neue Seiten, Theme bleibt (wie `--add-only`) |
| `framedFrom` (Seite) | nicht genutzt | nicht genutzt; der Plan von `deploy` nennt die alte Seite („Umsatz (Standard) (aus „Umsatz“)“) |

**Regel für beide Ziele:** Kennzahlen sind Modell-Measures (`'Tabelle'[Measure]`). Freie DAX-Ausdrücke gehen nur in
der App; `dwg pbip` lehnt sie ab, `dwg app page --model` lässt sie durch, `dwg check` meldet sie als Hinweis
(`DAX_MEASURE`).

**`dwg pbip pages`** baut zuerst alle Seiten der Spec im Speicher und schreibt erst danach. Bricht der Aufbau ab (zum
Beispiel an einer DAX-Kennzahl oder einem Wert vom falschen Typ), bleibt der Bericht unverändert und `validate` grün.
Eine Seite mit gleichem Anzeigenamen wird ersetzt, ihre ID bleibt. Jede Seite von dwg trägt in `page.json` die
Annotation `dwg.spec` mit dem Namen der Spec. Am Ende nennt der Befehl die Seiten, die im Bericht stehen, aber nicht in
der Spec, je mit dem, was `--prune` täte:

```
Nicht in der Spec: „GuV Statement“ (ohne dwg-Kennung, bleibt), „C07 Abweichung je Land“ (von dwg, --prune entfernt sie)
```

`--prune` entfernt nur Seiten mit der Kennung derselben Spec (umbenannte oder gestrichene Seiten). Von Hand gebaute
Seiten, Seiten aus älteren dwg-Läufen ohne Kennung und Seiten einer anderen Spec bleiben immer; sie werden nur
gemeldet. Bericht-Measures der Skala auf entfernten Seiten fallen mit weg.

`--add-only` ist das Gegenstück für einen bestehenden Bericht: dwg legt nur neue Seiten an. So kommen die gerahmten
Seiten aus MockupKitchen (Einstieg „Bestehendes Projekt“, Seiten „… (Standard)“) neben die alten Seiten, das Original
bleibt unberührt:

- Eine Seite ersetzt dwg nur, wenn es sie selbst aus dieser Spec angelegt hat (Annotation `dwg.spec` mit dem Namen der
  Spec). Ein zweiter Deploy derselben gerahmten Seiten geht also, ihre IDs bleiben.
- Trägt eine Seite der Spec den Namen einer fremden Seite (von Hand gebaut oder von dwg aus einer anderen Spec), bricht
  der Lauf ab, bevor etwas geschrieben ist: „Seite „Umsatz“ gibt es im Bericht schon und stammt nicht von dwg. Andere
  Seitennamen wählen.“
- `report.json`, das Theme und `reportExtensions.json` bleiben unverändert (nur ein neues Bild kommt als Ressource
  dazu). Abweichungsfarben, Akzent und Schrift aus `design` stehen in den Objekten der neuen Visuals; die Datenfarben
  (`nativePalette`) gelten nur über ein Theme, dwg setzt sie dann nicht und sagt es als Hinweis.
- Mit `--prune` zusammen geht es nicht.

`--register` trägt ChartKitchen und P&L Statement aus `visuals/pbiviz` gleich mit ein, wenn die Spec sie braucht und der
Bericht sie noch nicht hat. Das ist dann die einzige Änderung an `report.json`; schon eingetragene Visuals behalten ihre
Version (heben: `pbip register`). `dwg deploy` macht das von selbst und nennt es im Plan.

**`dwg pbip plan`** nimmt dieselben Angaben wie `pages`, schreibt aber nichts: neue und ersetzte Seiten, was bleibt,
einzutragende Visuals, Hinweise und bei einem Problem den Grund. Exit 0 heißt geht, 1 heißt geht nicht. Mit `--json` liest
MockupKitchen den Plan (Ziel „In mein Power-BI-Projekt“).

```bash
node dwg.mjs pbip plan --report "Vertrieb.Report" --spec mockup/app-spec.json --add-only --register
```

Trägt die App-Spec `"deploy": { "addOnly": true }` (schreibt `mockup import`, wenn MockupKitchen `meta.addOnly`
exportiert), gilt das auch ohne Flag, in `pbip pages`, `deploy` und `app page`. `dwg deploy` prüft die Seitennamen
schon im Plan.

```bash
node dwg.mjs pbip pages --report "Vertrieb.Report" --spec mockup/app-spec.json --add-only
```

## Was `dwg app page` in die App schreibt

Unter `packages/frontend/src/`, bei jedem Lauf ersetzt (nicht von Hand ändern):

- `vendor/dwg-visuals/` — Adapter-Build mit Typen; ChartKitchen und P&L sind eigene Chunks, die erst bei Bedarf laden
- `dwg/DwgPage.tsx`, `dwg/DwgVisual.tsx`, `dwg/dwg-page.ts` (+ Test)
- `dwg/pages/<seite>.ts` (Seiten-Spec) und `dwg/pages/<seite>.dax` (alle Abfragen zum Prüfen in der DAX-Abfrageansicht)
- `dwg/DwgShell.tsx` und `dwg/apps/<spec>.ts` (ganze Spec: Slicer, Seiten in Navigationsreihenfolge), bei Slicern
  `dwg/apps/<spec>.dax` mit den Wertelisten-Abfragen
- `vendor/dwg-fonts/`: Geist und JetBrains Mono als woff2 mit `OFL-*.txt` und `dwg-fonts.css`. Die Rayfin-Vorlage lädt
  beide Schriften von Google Fonts; `app page` entfernt diese Links (auch `preconnect`) aus `packages/frontend/index.html`
  und bindet dort `/src/vendor/dwg-fonts/dwg-fonts.css` ein. Vite bündelt CSS und woff2 nach `dist/assets/`, die App
  lädt keine Schriften von fremden Servern. Andere Stellen (z. B. ein `@import` in `global.css`) meldet `dwg check --app`.

Mit `--model` übernimmt `app page` die Formatstrings der Measures aus dem TMDL in die Seiten-Spec (`formats` je Kachel,
Schlüssel `[rolle]`), wie Power BI sie dem Visual mitgibt: `#,##0` zeigt unter `de-DE` 8.978, ohne Format zeigte die App
8978. Ein Eintrag in `formats` der Kachel geht vor, unter `[rolle]` oder unter dem Measure in jeder Schreibweise
(`'T'[M]`, `T[M]`, `[M]`). Ohne `--model` gilt nur `formats` der Spec.

**Skalierende Kommas** (`#,##0.0,` in Tausend, `#,##0,,` in Millionen) zeigt ChartKitchen ab 1.60 richtig: 81,5 für
81 512, mit den Dezimalen aus dem Format. Bis 1.59 zeigte es 81; mit einem solchen älteren Stand warnen `dwg lint`
(`FORMAT_SCALING_COMMA`, Einträge in `formats`) und `dwg check --model` (Formatstrings gebundener Measures). P&L wertet
Formatstrings nicht aus, die Einheit kommt aus `numbers.scaling`; dafür bleibt der Hinweis. `formats` gilt ohnehin nur
in der App, Power BI nimmt den Formatstring des Measures.

**Grenze:** Dynamische Formatstrings (`formatStringDefinition`, DAX je Zelle) wertet die App nicht aus, die Werte
erscheinen dort ohne Format. `app page --model` meldet solche Measures als Hinweis. Ausweg: ein festes Format im
Kachelfeld `formats`, z. B. `"[actual]": "#,##0"`.

Mit `--model` schreibt `app page` außerdem `fabscan.json` in den App-Ordner (neben `rayfin/`):
`{ "connectors": { "<App-Ordner>:<Konnektor>": "<Modellname>" }, "models": ["<Ordner mit dem Modell, relativ zur App>"] }`
(fabscan sucht unter `models` nach `*.SemanticModel`-Ordnern, daher der Elternordner).
Damit findet der Governance-Scanner fabscan (`fabscan <App-Ordner>`) das Modell und prüft die Abfragen dagegen, auch
wenn das Modell in einem anderen Repo liegt. Vorhandene Einträge der Datei bleiben stehen.

Hat die Spec feste Filter (`pages[].filters`, `tiles[].filters`), schreibt `app page` sie auch ohne `--model` als
`visibleFilters` in dieselbe Datei, je Filter ein Eintrag mit der `.dax`-Datei seiner Seite:
`{ "column": "'Calender'[Year]", "values": [2026], "file": "packages/frontend/src/dwg/pages/guv-statement.dax", "source": "dwg" }`.
Die App zeigt diese Filter als Chips; fabscan ab 0.6.2 meldet die passenden TREATAS-Stellen dann als Hinweis
(ℹ „Fester Filter, für Nutzer sichtbar“) statt als Warnung QRY-HARDCODED. Datumswerte stehen in der Abfrage als
`DATE(…)`, ihr Eintrag hat deshalb keine `values` (jeder feste Wert der Spalte in dieser Datei gilt als sichtbar).
Slicer gehören nicht dazu, sie stehen nicht in den `.dax`-Dateien. Jeder Lauf ersetzt die Einträge mit
`"source": "dwg"` zu den Seiten, die er schreibt; Einträge anderer Seiten (eine zweite Spec mit eigenem Konnektor in
derselben App) und eigene Einträge bleiben.

**Bestehende App (`deploy.addOnly` in der Spec, Einstieg „Bestehendes Projekt“ in MockupKitchen):** `app page` legt
nur neue Dateien an. `index.html` bleibt, wie es ist (Google-Fonts-Links bleiben stehen); fehlt der Link auf
`/src/vendor/dwg-fonts/dwg-fonts.css`, nennt das Ergebnis ihn unter „Selbst einbinden“. Seiten- und App-Dateien unter
`src/dwg/`, die aus einer anderen App-Spec stammen, ersetzt dwg nicht, es bricht vorher ab. Hat die App noch kein
`src/dwg` (fremde App), bleibt auch `fabscan.json` unverändert, und `App.tsx` und Router muss der Nutzer selbst um eine
Route für die neue App ergänzen (auch das steht unter „Selbst einbinden“). Hat die App schon `src/dwg` (von dwg
gebaut), kommen die gemeinsamen dwg-Dateien (`vendor/dwg-*`, `src/dwg/*.tsx`) auf den Stand dieser dwg-Version; das
gilt auch für die alte App darin.

Ohne `deploy.addOnly` behandelt `app page` die App wie die Rayfin-Vorlage: es stellt `index.html` um (siehe oben) und
ergänzt `fabscan.json`. Für eine fremde App mit eigenem Code daher die Spec aus MockupKitchen nehmen (mit
`deploy.addOnly`) oder vorher committen.

Eingebunden wird die Seite in der App selbst (`App.tsx` gehört der App):

```tsx
<DwgPage page={page} connection="guv" isDark={isDark} />
// oder alle Seiten der Spec mit Navigation oben und Filter-Panel links:
<DwgShell app={app} connection="showcase" isDark={isDark} actions={<ThemeToggle />} />
```

Voraussetzungen der App: Konnektor vom Typ `fabric-semanticmodel` in `rayfin/rayfin.yml`, Hook
`use-semantic-model-query` (Pack `analytics`).

## App-Rahmen: Filter-Panel, Navigation, Auflösung

Für Apps mit vielen Seiten (Showcase mit allen Templates). In der Spec: `slicers`, `resolution`, `visualHeaders`,
`footer` (oberste Ebene) und je Seite `group`, `template`, `description`; Format und Layout-Vertrag in
`skill/dwg/references/app-spec.md`.

- **Auflösung:** `fullhd` bzw. `hd` baut die Seite in 1920 bzw. 1280 px auf und skaliert sie als Ganzes per
  CSS-Transform: Schriften, Abstände und Visuals bleiben im selben Verhältnis, die Visuals rechnen in Seitenpixeln
  (DwgVisual meldet ihnen die Layoutgröße statt der skalierten). Nie kleiner als 1152 px, dann waagerecht scrollen;
  unter 900 px gestapelt. `responsive` skaliert wie bisher nur die Kacheln. Umschaltbar in der Kopfleiste.
- **Pixelraster wie MockupKitchen** (`layout/pixelgrid.mjs`, Tests `layout/test.mjs` gegen die Tabellen des Konzepts; Konzept im Kitchen-Repo
  `assets/mockup/KONZEPT-PIXELRASTER.md`): Kopf, Filter-Panel links, Fußleiste, Inhalt; bei Full HD Rand 27,
  Zwischenraum 18, 12er-Raster, Inhalt x 327 bis 1893, y 123 bis 1017. Generator, Shell und PBIP rechnen mit demselben
  Modul; die App bekommt es als `src/vendor/dwg-pixelgrid/`. Im HD-Modus überträgt die Shell die Kacheln über das Raster
  (`stagePage`, `transfer`), also pixelgenau mit Zwischenraum 12 statt mit 2/3 skaliert.
- **App (`DwgShell`):** Kopfleiste in einer Zeile, bleibt beim Scrollen stehen: ☰ öffnet das Seitenmenü als Popup
  (alle Seiten nach Gruppen in Spalten, Suchfeld für Kennung, Name und Gruppe, aktuelle Seite markiert; Auswahl, Esc
  und Klick daneben schließen es, Fokus zurück auf ☰), daneben Titel, die aktuelle Seite (Gruppe, Kennung, Name,
  Position wie „12/47“, öffnet ebenfalls das Menü) mit ‹ › für vorige und nächste Seite, rechts die Schalter Auflösung
  und Kopfzeilen. Link je Seite `#c03`. Die Seite selbst trägt Titel und Erklärtext im Kopf, das Filter-Panel (Werte per
  DAX, Einfach- und Mehrfachauswahl, Zurücksetzen, leere Werte ausgeblendet, „Leere Werte zeigen“) und den Fußtext.
  Slicer wirken per TREATAS auf alle Kacheln aller Seiten, zusammen mit dem Querfilter per Klick (gleiche Spalte:
  Schnittmenge). Eine Abfrage je Kachel; Filterwechsel fragt die Kacheln der Seite neu ab, Seitenwechsel nur die neue
  Seite; Theme, Fenstergröße, Auflösung und Kopfzeilen lösen keine Abfrage aus (ein Elementbaum für alle Modi).
- **Filter-Panel einklappen:** Knopf « im Panelkopf oder Taste F (nicht in Eingabefeldern). Das Panel verschwindet,
  die Kacheln nutzen die ganze Breite (Pixelraster ohne Filterzone). Unter dem Seitenkopf steht dann eine Filterleiste:
  „Filter“ öffnet das Panel wieder, jeder aktive Slicer ist ein Chip („Jahr: 2026“) mit ×, das den Filter aufhebt
  (Auswahl „Alle“), feste Filter der Spec stehen ohne × daneben, „Zurücksetzen“ stellt die Vorgaben her. Der Zustand
  gilt je Browser (`localStorage` `dwg-filter-panel`), Ein- und Ausklappen fragt nichts neu ab. ARIA: `aria-expanded`
  und `aria-controls` an beiden Knöpfen, Fokus wandert zum Gegenknopf, × mit `aria-label` („Filter Jahr: 2026
  entfernen“).
- **Ganze Seite im Fenster:** In `fullhd` und `hd` passt sich die Bühne der Fensterhöhe unter der Kopfleiste an
  (höchstens die Seitenhöhe, mindestens 60 % davon, `fitHeight`). Den Unterschied nimmt die Hauptkachel (größte
  Fläche) allein auf, Kacheln darüber bleiben, Kacheln darunter rücken nach (`absorbHeight`); KPI-Karten behalten so
  ihre Höhe. Nur wenn eine Kachel das Band der Hauptkachel teilweise überdeckt, wird gleichmäßig im Raster gestaucht. P&L-Kacheln laufen in der App mit `layout.maximize` (Schrift und Zeilen
  auf die Kachelhöhe, `fitToTile`; Power BI behält den Wert der Spec). Braucht ein P&L trotzdem mehr Platz (Bildlauf im
  Visual, z. B. der ROI-Baum 11A), meldet die Kachel die nötige Höhe, die Bühne wird um diesen Betrag höher und
  skaliert als Ganzes etwas kleiner, damit sie ins Fenster passt (höchstens dreimal je Seite; bis 4 px Überlauf gelten
  als Rundung beim Füllen).
- **Kopfzeilen der Visuals:** Standard aus (`visualHeaders: false`), Schalter in der Kopfleiste. Setzt zur Laufzeit
  ChartKitchen `ibcsTitle.show`, `chart.chartButtons`, `chart.cumulativeButton` und P&L `titleBlock.show`,
  `toolbar.show` auf aus. Den Sortier-Chip der ChartKitchen-Karten blendet keine Property aus (hängt an der
  Interaktivität).
- **Power BI:** Seitenname „C03 Säulen im Zeitverlauf“, im Kopf ein Textfeld (Titel, Gruppe, Erklärtext), im Filter-Panel
  je Slicer ein nativer Slicer (Dropdown, Startauswahl, Sync-Gruppe je Spalte, Filter „ist nicht leer“), Fußtext,
  Kacheln auf denselben Rechtecken. Wiederholte Läufe behalten die Seiten-IDs; Seiten, die nicht mehr in der Spec
  stehen, nennt `pbip pages` am Ende, `--prune` entfernt die von dwg angelegten.
- **Tests:** `app/test/unit.mjs` (App-Datei, Zonen, Layout-Vertrag, Pixelraster, Slicer-Prüfung), `pbip/test/unit.mjs`
  (Kopf, Fuß, Slicer-Stapel, Sync-Gruppen, „nicht leer“, gleiche Rechtecke, Schemas), Vitest in der App
  (`dwg-page.spec.ts`), Browser-Test `app/test/shell.mjs` (74 Prüfungen: Seitenmenü mit Suche, Esc und Klick daneben,
  ‹ ›, Bühne, Seitenpixel, HD, Fließend, sticky Kopf, Mindestfaktor, Kopfzeilen ohne Abfrage, leere Werte, Querfilter, Dark Mode, schmal, ganze Seite bei 1920 × 1080
  und 1366 × 768, Panel einklappen per Tastatur und Taste F, Chips mit ×, Fokus, Zustand nach dem Neuladen).
  `app/test/showcase-e2e.mjs` prüft je Seite zusätzlich, dass die Bühne ins Fenster passt und kein P&L über seine
  Kachel läuft und keine Beschriftung einer ChartKitchen-Kachel aus der Kachel ragt; `--width/--height`,
  `--panel closed` und `--dark` für die Varianten.

![Showcase-Rahmen: Filter-Panel, Navigation, Slicer und Querfilter](../app/docs/shell-filter.png)

### Zonentöne (`design`, Oberflächen-Stil aus MockupKitchen ab 0.15)

Ohne `design` sieht alles aus wie bisher. Mit `design` (Format in `skill/dwg/references/app-spec.md`) rechnet
`app/lib/design.mjs` die Töne aller Zonen mit denselben Formeln wie MockupKitchen (`surfaceOf`) und schreibt sie
fertig in die App-Spec der App:

- **App (`DwgShell`, heller Modus):** Kopfleiste mit Seitenmenü in `navBackground`/`navInk` (auf dunklem Grund aktive
  Seite weiß getönt), Kopfband in `headerBackground` mit Kante `line`, `shadow` oder `none`, Filterbereich in `panel`
  mit Schrift `panelInk` und abgeleiteten Slicer-Kästen, Fuß in `footerBackground`/`footerInk`, Tab-Leiste mit Kante
  in `rule`, Kacheln mit Rahmen, Schatten oder flach und Radius in Basis-px, Seitengrund. Handy: Kopf, Tab-Leiste,
  Burger.
- **PBIP:** Bänder als Formen hinter den Kacheln (Kopfband, Filterbereich, Fuß), Kanten als 1-px-Flächen, Schatten am
  Kopfband, Titel und Fußtext in den Schriftfarben, Slicer-Farben, Kachelcontainer und Seitenhintergrund wie in der App.
- **Test:** `app/test/design.mjs` baut dieselbe Seite ohne Stil, als „Ruhig grau“ und „Dunkler Kopf“ (dazu Handy) und
  prüft die berechneten Farben im Browser; Screenshots unter `app/test/out/design/`.

### Kacheln ohne Custom Visual und Farben (`table`, `text`, `image`, `placeholder`; `design.accent` …)

Was MockupKitchen neben ChartKitchen und P&L skizziert, kommt nicht mehr als bloßer Hinweis zurück:

- **`table`**: native Tabelle. App: eigene Abfrage (`tableQuery` in `app/lib/native.mjs`, `SUMMARIZECOLUMNS` über
  `rows`, Werte als `[v1]` …), Kopf im Akzent, Formate aus dem Modell. PBIP: `tableEx` mit Anzeigenamen und Sortierung
  nach einem Wert. Auch als Fassung im Visual-Wechsel.
- **`columnFormats`** (an `table`, ab MockupKitchen 0.16.0 aus `analysis.columnFormats`): bedingte Formatierung je
  Spalte, `[{ "field": "'T'[Feld]", "rule": "dataBars", "note": "unter -5 %" }]`. `field` steht in `rows` oder
  `values`, `rule` ist eine von `dataBars` (Balken nach Betrag), `colorScale` (Grund nach Wert), `icons` (● gut, schlecht,
  neutral nach Vorzeichen), `signColor` (Schrift gut/schlecht), `threshold` (Schwelle aus `note`, z. B. „unter -5 %“ oder
  „> 1.000“), `background` (Grund im Akzent), `bold`. Farben aus `design` (Akzent, Abweichungsfarben). App: zeichnet
  die Regel je Zelle. PBIP: `tableEx` bekommt Datenbalken, Farbskala, Vorzeichenfarbe, Schwellwert (Zahl aus `note`) und Hintergrund
  so, wie Desktop sie speichert; Symbole, Fett und Δ-Spalten kommen als Hinweis, im Format-Bereich unter Zellelemente
  von Hand setzen. `dwg check`
  prüft Feld und Regel.
- **`text`**: Markdown light (Überschriften, Absätze, Aufzählung, fett, kursiv). PBIP: Textfeld.
- **`image`**: Datei relativ zur Spec. App: Data-URL im Seiten-Code; PBIP: Bild in `RegisteredResources`.
- **`placeholder`**: jede andere Art aus MockupKitchen (Gantt, Deneb, native Karte, Matrix …) mit Art, Engine und
  Rollen; App und Bericht zeigen ein beschriftetes Feld, der Rundweg behält alles.
- **Farben** (`design.accent`, `variancePalette`, `nativePalette`, `brand`, `colors.tileInk`) gelten auch ohne
  Oberflächen-Stil: App-Akzent und CSS-Variablen, Abweichungsfarben für ChartKitchen und P&L, im Bericht ein Theme
  `dwg-theme.json` auf Basis des bisherigen.
- **Test:** `app/test/kacheln.mjs` (Browser, `app/test/kacheln-spec.json`), PBIR-Aufbau in `pbip/test/unit.mjs`,
  Rundweg in `mockup/test/export.mjs`.

![Zonentöne: Ruhig grau](../app/docs/design-calm.png)
![Zonentöne: Dunkler Kopf](../app/docs/design-dark.png)

## MockupKitchen-Bausteine: Raster, Prüfung, Import

Was im Workshop mit MockupKitchen skizziert wird, kommt ohne Nachbau in dwg an. Die gemeinsamen Teile liegen **einmal**
im Kitchen-Repo (`assets/mockup/`, Skill `mockup-to-powerbi`) und werden mit `dwg mockup build` geholt, wie die Visuals
mit `dwg visuals build`. Nicht von Hand ändern: im Kitchen-Repo ändern, dann neu holen; `mockup/vendor/manifest.json`
hält die Hashes, `npm test` meldet jede Abweichung. Die CI (Job „MockupKitchen-Bausteine aktuell“) holt das Kitchen-Repo
von `main` und läuft `mockup build --check` dagegen: liegt dort ein neuerer Stand, wird sie rot, bis er hier geholt ist.

| Baustein | Quelle im Kitchen-Repo | in dwg | genutzt von |
| --- | --- | --- | --- |
| Pixelraster | `assets/mockup/pixelgrid.js` + `.d.ts` | `layout/pixelgrid.mjs` (ES-Modul, erzeugt) + `.d.ts` | Generator, Shell (App), PBIP, Lint, Import; MockupKitchen im Browser |
| Rasterprüfung | `assets/mockup/gridcheck.js` | `mockup/vendor/gridcheck.js` | `dwg lint` |
| Barrierefreiheit | `assets/mockup/a11y.js` | `mockup/vendor/a11y.js` | `dwg lint` |
| Zuordnung Mockup → ChartKitchen/P&L | Skill `mockup-to-powerbi/scripts/mockup_to_pbir.py` | `mockup/vendor/skill/` | `dwg mockup import` (Python 3) |

**Warum die Quelle im Kitchen-Repo liegt:** MockupKitchen ist ein Browser-Tool ohne Build und lädt `pixelgrid.js` per
`<script>` (`window.MK_PIXELGRID`); es kann nichts aus diesem Repo holen. dwg dagegen baut ohnehin aus dem Kitchen-Repo.
Das ES-Modul `layout/pixelgrid.mjs` ist der unveränderte Quelltext plus Export-Zeilen, die API ist die der ersten
dwg-Fassung aus der Showcase-Runde (die sieben Tests in `layout/test.mjs` laufen unverändert).

```bash
# gemeinsame Teile holen (Kitchen-Klon: --kitchen, DWG_KITCHEN, Klon neben diesem Repo oder Pfad aus install.mjs)
node dwg.mjs mockup build [--kitchen <pfad>]
node dwg.mjs mockup build --check          # weicht etwas vom Kitchen-Repo ab? ohne Kitchen: gegen das Manifest

# App-Spec prüfen: Raster und Barrierefreiheit (Exit 1 bei Fehlern, mit --strict auch bei Warnungen)
node dwg.mjs lint --spec specs/showcase.json [--json]

# MockupKitchen-Export (mockup-spec.json) in eine App-Spec übersetzen, mit Modellprüfung
node dwg.mjs mockup import --in mockup-spec.json --out specs/vertrieb.json \
  --model "examples/showcase/ZlatyLev Showcase.SemanticModel"
```

**`dwg lint`** prüft je Seite:
- *Raster* (bei Specs mit App-Rahmen): Kante 1 bis 3 px neben einer Rasterlinie (mit Vorschlag für `rect`), äußere Kanten
  knapp nicht bündig mit dem Inhaltsrand, Kachel außerhalb des Inhalts (Kopf, Filter-Panel, Fuß). Freie Linien wie 1/5
  sind erlaubt. Ohne Rahmen: fast bündige Kanten und uneinheitliche Zwischenräume. Immer: Überlappungen.
- *Barrierefreiheit* (Regeln aus MockupKitchen): Mindestgröße der Kacheln (Fehler unter 100k × 60k px, Warnung unter
  160k × 90k), Kachel ohne Titel, mehr als neun Kacheln, Schrift zu klein für die Seitenbreite, Slicer ohne Namen, Kontrast
  der App-Farben hell und dunkel. Die Farben liest der Lint aus `app/templates/DwgShell.tsx` (`palette()`), es gibt keine
  zweite Farbtabelle.
- Gleiche Befunde auf vielen Seiten stehen einmal mit Seitenliste.

**`dwg check --spec <datei> [--model <X.SemanticModel>] [--report <X.Report>] [--app <Rayfin-App>] [--notation]
[--data <pfad>] [--json] [--strict] [--fix] [--only CODE,…]`** prüft eine App-Spec, ohne dass eine Rayfin-App oder ein
Bericht dafür nötig ist. Jede Meldung ist ein Befund wie bei `dwg lint` (`level`, `code`, `page`, `tile`, `text`, `hint`,
dazu `patch`, `rule` und bei Ausnahmen `waived`, siehe `docs/notation.md` 3.1): je Befund eine Zeile „Stufe CODE: Satz“,
am Ende „n Seiten, m Kacheln, e Fehler, w Warnungen, h Hinweise“. Exit 0 ohne Fehler (mit `--strict` auch ohne
Warnungen), Exit 1 bei Befunden über der Schwelle, Exit 2 bei Aufruf- oder Lesefehlern (Datei fehlt, JSON kaputt, Modell
nicht lesbar, unbekannte Option oder unbekannter Code bei `--only`). `--notation --strict` auf einer Spec ohne Notation
endet mit Exit 1: es wurde nichts nach Notation geprüft, der Hinweis nennt den nächsten Schritt (`"specVersion": 2` in
die Spec setzen). Ohne `--strict` bleibt es bei Exit 0 mit diesem Hinweis. `--json` liefert
`{ pages, tiles, findings, counts: { error, warn, info, waived }, notes }`. `--only` zeigt nur die genannten Codes
(groß oder klein geschrieben); SPEC-Fehler bleiben stehen, wenn ihretwegen Regeln übersprungen wurden. `--notation`
schaltet die Notationsregeln aus `rules/lib/rules/` zu (Dateien mit `_` am Anfang sind Hilfsmodule); sie prüfen nur
Specs mit `specVersion` 2 oder `notation`-Block, Regeln für Bericht und App-Code nur mit `--report` bzw. `--app` (beides
auch ohne `--spec`). Ausnahmen stehen in `notation.waive` (`rule`, optional `page`, `tile`, Pflicht `reason`; in
`pages[].notation.waive` ohne `page`); der Befund bleibt mit `waived` stehen und sperrt nicht. Abbrüche von Regeln lassen
sich nicht ausnehmen. Eine Ausnahme ohne Treffer meldet `WAIVE_UNUSED` (Hinweis). `--fix` wendet die Patches der Befunde
an und prüft erneut, solange Patches greifen (höchstens zehn Runden), und schreibt die Spec einmal am Ende; entstehen
dabei neue SPEC- oder FIELD-Fehler, schreibt es nichts (Exit 1). Geprüft wird ohne `--notation`:
- *Aufbau* (`checkSpec`, Code `SPEC`): `pages` und `tiles` sind Listen, jede Seite hat einen `name`, jede Kachel eine `id` (je Seite
  eindeutig), ein `visual` aus `chartkitchen`, `pnl`, `table`, `text`, `image` oder `placeholder` (genau so klein
  geschrieben) und `bindings` als Objekt (Text, Bild und Platzhalter ohne);
  `filters` auf Seite und Kachel sind Listen von `{ "column": "'T'[Spalte]", "values": [mindestens ein Wert], "label"?: Text }`; dazu
  Slicer, Auflösung, Seitenkennungen und `rect` im Inhaltsbereich.
- *Rollen und Bindungen* je Kachel mit `daxQuery` aus dem Adapter, derselbe Aufruf wie in `dwg app page`, nur ohne zu
  schreiben: unbekannte Rollen, falsche Anzahl Felder, ungültige Spaltenreferenzen.
- *Felder* (nur mit `--model`, Code `FIELD`): Bindungen, Filter, Slicer, gespeicherte Filter und die Fassungen eines
  Visual-Wechsels (`alternatives`) müssen im Modell vorkommen.
- *Werttypen* (nur mit `--model`, Code `VALUE_TYPE`, Fehler): Werte in `pages[].filters`, `tiles[].filters`,
  `slicers[].default` und `savedFilters[].filters` passen zum Datentyp der Spalte (`"2026"` auf einer int64-Spalte, `7`
  auf einer Textspalte). Dieselbe Prüfung (`checkValues`) wie in `dwg app page` und `dwg pbip pages`: was `check` mit
  `--model` ohne Fehler durchlässt, scheitert dort nicht an Werttypen.
- *Hinweis DAX als Kennzahl* (`DAX_MEASURE`, auch ohne `--model`): eine Measure-Rolle mit freiem DAX-Ausdruck statt
  Feldreferenz. Nur App, `pbip pages` lehnt ab; für den Bericht ein Measure im Modell anlegen. Kein Fehler, auch mit
  `--strict` nicht.
- *Warnung feste Zeitfilter* (`TIME_FILTER`): `pages[].filters` oder `tiles[].filters` auf Jahr, Quartal, Monat, Woche oder Datum
  (nach dem Spaltennamen, mit `--model` auch `dateTime`-Spalten) stehen still in jeder Abfrage und lassen sich in der App
  nicht ändern; dort erscheinen sie nur als Chip im Seitenkopf. Die Warnung nennt den passenden Slicer mit Vorgabe
  (`slicers[].default`). Ist die Spalte schon Slicer, gelten beide zusammen und der Slicer kommt nicht über den festen
  Wert hinaus. Flags wie `'Kalender'[Ist] = true` und Szenario-Filter gelten nicht als feste Zeitfilter.
- *Warnung fremde Schriften* (`FONT`, mit `--app`, geht auch ohne `--spec`): Verweise auf Schrift-Dienste (Google Fonts, Typekit
  u. a.) in `index.html` und unter `src/` der App.

`dwg app page` ruft denselben Aufbau-Test und zeigt bei ungültigen Specs diese Meldungen.

Stand der Beispiel-Specs: ohne Befund. Showcase: die Kartenzeile liegt seit 29.11.2026 über 5/24 (1566 × 172 px,
Hauptkachel ab 5/24, 1566 × 704); über 2/12 waren es 134 px, 1 px unter der Mindesthöhe 135 px bei Full HD. Farben
des App-Rahmens ohne Befund: Akzent #A84A22 (weiße Schrift 5,7:1, als Text auf dem Seitengrund #EDECE7 4,8:1);
gefüllte Akzentflächen und Text in aktiven Zuständen (aktive Seite, gewählte Werte, Tabs) nehmen `accentStrong`
#A14720 (weiß darauf 6,1:1, als Text auf der getönten Fläche über Kachel, Panel und Seitengrund mindestens 4,5:1).
`dwg lint` prüft beide Paare.

**`dwg mockup import`** liest `mockup-spec.json` (specVersion 3 und 4; dwg prüft die Version selbst und bricht ab 5
mit klarer Meldung ab, bevor der Konverter läuft; `x-*`-Felder werden ignoriert) oder das Export-ZIP aus MockupKitchen
(`<Name>-fabric-app-export.zip`, darin `mockup-spec.json`) und lässt den Konverter des Skills laufen; dwg übernimmt
dessen Ergebnis je Kachel, statt die Zuordnung nachzubauen:

| Mockup | dwg |
| --- | --- |
| Sprache (`meta.lang`) | `lang: "en"` bei einem englischen Mockup (Rahmen und Visuals englisch, Zahlen en-US), der Konverter läuft mit derselben Sprache; Deutsch ist Vorgabe und steht nicht in der Spec |
| Seite, Fragestellung | Seite, `description` |
| Filterbereich mit Feldern | `slicers` (Startwert, Mehrfachauswahl bei Liste/Kachel; mit `--model` Datentyp und Sortierspalte). Etikett: Alias des Felds aus dem Feld-Steckbrief (`fields[].alias`), sonst der Spaltenname aus dem Modell. Ein eigenes Etikett je Slicer kennt der Export nicht, dwg übersetzt nicht; bei einem englischen Mockup steht das als Hinweis da |
| ChartKitchen-Kachel | `chartkitchen` mit Rollen und Formatbereich aus `chartkitchen-slots.json` (Szenario aus dem Feldnamen, Modus, Top-N, Polarität); ohne Hell/Dunkel und Schriftgrößen, die setzt die App, und ohne Abweichungsfarben (`colors.goodColor`, `badColor`): die Vorgabe von MockupKitchen ist die Vorgabe des Visuals, eine andere Palette steht als Hinweis da |
| KPI-Kachel | in Power BI `ibcsKpiCard`, in dwg ChartKitchen-Karte (`cards`), Hinweis |
| GuV-Kachel (P&L) | `pnl` mit den Buckets aus `custom-visuals.json`; mit Zeilentyp `showItemsWithNoData` |
| Spaltenformate (`analysis.columnFormats`) | native Tabelle: `columnFormats` der Kachel (Δ-Spalten hat sie nicht, Hinweis); ChartKitchen- und P&L-Kachel: Hinweis mit den Regeln. Rückweg mit `dwg mockup export` bringt sie wieder als `analysis.columnFormats` |
| Lage | im Pixelraster: mit Rastermodus im Mockup exakt über die Brüche (`visuals[].cell`), sonst über die Lage im Inhalt, auf 1/24 gerundet (Hinweis bei mehr als 3 px) |
| Pixelraster je Seite und Kachel (ab 0.12.1: `pages[].pixelFree`, `visuals[].pixelFree`) | `pixelFree` an Seite bzw. Kachel; Lage weiter aus `cell` (bündig mit den Nachbarn), ohne `cell` aus `rect` statt gerundet; `dwg lint` ohne Rasterprüfung dort |
| Sortierung nach Spalte (Modell) | `sortBy` je Kachel |
| natives Visual, Text, Gantt, Deneb, Sprungziele | nicht abbildbar: Hinweis mit Seite, Titel und Text |
| Warnungen des Mockup-Exports | Hinweis |
| Handy-Format (ab 0.7.1: `canvas.base: 400`, `form: "phone"` bzw. `app.shell.resolution: "phone"`) | `resolution: "phone"`, Seiten 1080 × 1920, Rechtecke wie im Mockup (Raster mit Basisbreite 400) |
| `app.shell.navigation: "tabs"`, `zones.footer.navPosition: "tabs"`, `zones.footer.nav` | `navigation: "tabs"` (im Handy Vorgabe), Seiten außerhalb von `nav` mit `tab: false` |
| gespeicherte Filter (`app.shell.savedFilters`, `zones.chips.views`, „Feld = Wert, Wert“) | `savedFilters` mit `filters` je Spalte (Zahlen auf Zahlenspalten als Zahl); leere und namenlose lässt dwg mit eigenem Hinweis weg (die Warnungen `SAVED_FILTER_*` des Mockups entfallen dann) |
| Chip-Zeile aus (ab 0.13: `app.shell.chipRow: false`, `zones.chips.on: false`) | `chipRow: false`: kein Platz für die Zeile, Handy-Kacheln pixelgleich wie im Mockup; Filter im Burger bzw. Filter-Panel |
| `app.shell.crossFilter: false` | `crossFilter: false` |
| Ansichten (ab 0.8.0: `pages[].viewGroup`, `viewLabel`) | `viewGroup`, `viewLabel` |
| Visual-Wechsel (ab 0.8.1: `visuals[].alternatives`, `switchIndex`) | `alternatives` (Rollen und Formatbereich je Fassung vom Konverter), `switchLabel`, `switchIndex` (Reihenfolge wie im Mockup, gezeigte Fassung beim Laden gewählt); ist die gezeigte Fassung in dwg nicht baubar, startet die Kachel mit der ersten baubaren (Hinweis) |
| `customVisualProps` (P&L-Template, Ansicht, Kartenart), `chartKitchenProps` | über den Konverter im Formatbereich der Kachel |
| `meta.target` `pbi` oder `wire` | Hinweis (dwg baut eine App) |
| `meta.skill` (ab 0.13: `dwg mockup import` beim Ziel App) | Hinweis nur bei unbekanntem Wert oder `mockup-to-powerbi` mit Ziel App |

Der Konverter des Skills kennt seit Kitchen 0.13.0 Tabs, Burger, gespeicherte Filter und Handy selbst und bekommt die
Spec unverändert; dwg hängt nur die Fassungen des Visual-Wechsels als eigene Kacheln an (`<id>__alt1`), weil der
Konverter allein die gezeigte Fassung baut, damit auch deren Rollen vom Konverter kommen. Echte Exporte aus 0.13.2
(App quer mit Burger mit und ohne Chip-Zeile, Handy mit und ohne Chip-Zeile, Seite und Kachel frei, Export-ZIP) liegen
unter `mockup/test/mk0132/`, erzeugt von `erzeugen.mjs` (Playwright gegen einen Kitchen-Checkout); Browser-Test
`app/test/mockup-0132.mjs` (Handy-Kacheln pixelgleich zum Mockup). Beispiel fürs Handy:
`mockup/test/beispiel/mockup-spec-handy.json`, erzeugt mit MockupKitchen 0.9.0 von
`mockup/test/beispiel/handy-erzeugen.mjs` (Playwright, Vorlage „Handy · Übersicht“ auf dem Showcase-Modell, dazu zwei
gespeicherte Filter, eine Ansicht und ein Visual-Wechsel); Browser-Test `app/test/phone.mjs`.

Danach prüft der Import mit `checkSpec` (Layout-Vertrag) und zeigt die Lint-Zusammenfassung; weiter mit `dwg app page`
und `dwg pbip pages` wie bei jeder Spec. Beispiel und Test: `mockup/test/beispiel/mockup-spec.json` (in MockupKitchen
auf „ZlatyLev Showcase“ gebaut, zwei Seiten, Pixelraster an, Bild `mockup/docs/beispiel-mockup.png`),
`mockup/test/unit.mjs` (36 Tests: Manifest, Lint, Import bis zum schemagültigen Bericht, Handy-Format, Exporte aus 0.13.2,
Vertrag v4).

**Vertrag specVersion 4:** Die fünf Golden-Specs aus dem Kitchen-Repo (`tests/mockup/contract.fixtures`: Power BI quer
mit Ansichten und Visual-Wechsel, Power BI Handy, App quer mit Burger, App Handy mit Chip-Zeile aus, Power BI Raster mit
freier Seite und Kachel auf Englisch) holt `dwg mockup build` 1:1 nach `mockup/test/contract/`; das Manifest hält ihre
Hashes, die CI vergleicht sie mit dem Kitchen-Repo. `mockup/test/unit.mjs` prüft je Spec den vereinbarten `specHash`
(auch mit dem vendorten Python-Skill), Import und `dwg lint` 0/0/0, das App-Handy pixelgleich, und die Versionsprüfung. Ohne Python überspringt der
Test den Import mit Meldung.

![Beispiel-Mockup in MockupKitchen (Rastermodus, Filter links)](../mockup/docs/beispiel-mockup.png)

**Offen:** In MockupKitchen fehlt Stufe 2 des Pixelraster-Konzepts (Einrasten beim Ziehen, „Pixelgenau machen“ mit
Gewichten aus den sichtbaren Pixeln); der Skill wertet `canvas.pixel` noch nicht aus (Toleranz 0, `--resnap`). Text-
Kacheln und native Karten haben in dwg kein Gegenstück.

## Templates und Kacheln aus der Kommandozeile

Die 47 Templates (ChartKitchen C01 bis C25, P&L T01A bis 12H, ab P&L 1.7 Bilanz T05A und Cashflow T05B, ab P&L 1.8 die Ansichtsvorlage 11A ROI-Baum) stehen als Katalog
in `visuals/dist/templates.json`. Ihn erzeugt
`dwg visuals build` aus dem Code der Visuals ([`visuals/templates.mjs`](visuals/templates.mjs)): die Schalter, die ein
Template beim Anwenden setzt (ChartKitchen `CHART_TEMPLATES`, P&L `templateSwitches()`), Gruppe, Titel und Zweck in DE
und EN aus den Sprachressourcen, dazu die Datenrollen als Pflicht, empfohlen oder optional. Die Rollen leitet dwg aus den
Schaltern ab (Vergleich mit dem Vorjahr → PY Pflicht, zweiter Block → Periode empfohlen, GuV-Statement → Kontologik
empfohlen); geprüft gegen die abgenommenen Showcase-Kacheln. Derselbe Katalog ist für MockupKitchen gedacht.
AC ist überall Pflicht, außer bei den Forecast-Strukturtabellen T01D, T02E und T02F (Minuend FC): dort ist AC empfohlen.
Sie zeigen den Forecast im Monats- und YTD-Block; seit P&L 1.9 ist der Berichtsmonat wählbar (`columns.reportMonth`, die
FC-Vorlagen schreiben `minuend`), ohne AC-Daten folgt er FC. `tile add` bindet AC weiter, wenn das Modell eine Ist-Kennzahl im Stamm hat; den Stamm nimmt es aus `--measure`, aus
AC oder ersatzweise aus der Minuend-Rolle (`--fc 'Fakten'[Umsatz FC]` → „umsatz“). Die Rolle AC bleibt im Visual Pflicht
(Hinweis „AC (Ist)“, ein leeres AC-Measure genügt): fehlt sie trotzdem, warnen `tile add` und `dwg lint` (Code `PNL_NO_AC`, Warnung,
kein Fehler; mit `--strict` Exit 1). Die FC-Statements T03B, T04D und T04E behalten AC als Pflicht.
Bei den Scatter-Templates (C10, C18, C23, C24) heißt die Rolle `series` „Serie“: sie färbt oder gruppiert die Punkte und
stapelt nichts. C24 führt sie optional und nie mit demselben Feld wie `category` (sonst doppelte, gekürzte Namen); `tile add`
schlägt dieses Feld für `series` nicht vor und warnt, wenn beide Rollen dasselbe Feld bekommen.

**Bestände (P&L 1.7, Gruppe „Bilanz & Cashflow“).** T05A und T05B schreiben zusätzlich `statement.stockMode`
(T05A `allStock`, T05B `auto`). Das Visual liest Bestand oder Fluss aus Token im Zeilentyp: `stock` (Stand am
Periodenende, z. B. `Account stock`), `opening` (Stand am Periodenbeginn, `Account opening`), ohne Token Fluss.
Bestände summiert es nicht über die Monate, sondern zeigt den Stand am Stichtag. Rollen: Periode empfohlen (den
Stichtag wählt das Visual aus den Monatswerten), Zeilentyp bei T05B Pflicht (Anfangs- und Endbestand), bei T05A
empfohlen (ohne Token setzt das Template „Alle Zeilen Bestand“). Beispiel: Showcase-Seiten T05A und T05B auf
'Bilanzkonto'/'Bilanz' und 'Cashflowkonto'/'Cashflow' (`examples/showcase/CONTRACT.md`). Hat ein Modell mehrere
Kontentabellen mit Ebenen und Zeilentyp, nimmt `tile add` die, die mit der Tabelle der Kennzahl verbunden ist.

```bash
node dwg.mjs templates                 # Übersicht nach Zweck, mit Pflichtrollen
node dwg.mjs templates T04B --lang en  # ein Template: Rollen, was es im Visual einstellt
node dwg.mjs templates --json          # Katalog für Werkzeuge

# Kachel anlegen: --page nimmt eine vorhandene Seite, --new-page legt eine an (neue Spec mit App-Rahmen in Full HD)
node dwg.mjs tile add --spec specs/neu.json --new-page "GuV" --template T04B --model "<Y>.SemanticModel"
node dwg.mjs tile add --spec specs/neu.json --page umsatz --template C04 --model "<Y>.SemanticModel" \
  --measure Umsatz --category Kunde.Region --rect 327,700,780,300 --dry-run
```

Felder: `--<rolle> <feld>` setzt eine Rolle (`'Kunde'[Region]`, `Kunde.Region`, ein eindeutiger Spalten- oder
Measure-Name; mehrere Ebenen mit Komma oder mehrfach `--levels`). Was fehlt, schlägt dwg aus dem TMDL vor:

- **Kennzahlen** über den Stamm: „Umsatz AC“ → Stamm „umsatz“, Szenario AC; PY, PL, FC derselben Kachel kommen aus
  demselben Stamm. Den Stamm gibt `--measure` vor, eine gesetzte Ist-Kennzahl oder das Modell, wenn es nur eine Familie
  gibt (bei GuV-Templates die GuV-Familie mit den meisten Szenarien). Abweichungs-Measures (Δ, Abw.) fallen weg,
  Varianten (YTD, R12, FC2, ±) bleiben Alternativen. Vergleicht ein P&L-Template Ist über das laufende Jahr ohne
  Periodenfeld, nimmt dwg „PY/PL bis Ist“, damit Ist und Plan dieselben Monate zeigen.
- **Spalten**: Zeitachse aus der Kalendertabelle (Monatsname mit Sortierspalte), Ebenen L1..Ln und die GuV-Logik
  (Zeilentyp, Formel, Vorzeichen, Umkehr, Sortierung, Konto) aus derselben Tabelle. Strukturachsen (Region, Kanal, Kunde)
  und die Ebenen der Strukturtabellen T01/T02 gibt man an; dwg nennt Kandidaten.

Übernommen wird ein Vorschlag nur, wenn er eindeutig vorn liegt; sonst bricht `tile add` ab und nennt Kandidaten. Die
Kachel bekommt die Schalter des Templates, Sortierspalte und Anzeigenamen (ChartKitchen), den Template-Titel und auf
einer leeren Seite den ganzen Inhaltsbereich; daneben braucht sie `--rect`. Danach gelten `checkSpec`, `dwg lint`,
`app page` und `pbip pages` wie für jede Spec.

Tests: `templates/test/unit.mjs` (31: Katalog, Schalter und Pflichtrollen gegen die 47 Showcase-Kacheln, Vorschläge
treffen deren Felder, Kurzangaben, Kommandozeile, T02E ohne AC bis zur Power-BI-Seite, Serie bei Scatter und C24). Von Hand geprüft: drei Seiten aus `tile add` (C03, T04B, T01A) als
schemagültiger Bericht (`pbip pages`, `validate`) und im Browser-Testrahmen gerendert, Zahlen wie die Showcase-Seiten;
Gegenprobe auf dem Modell „ChartKitchen byDatenWG Demo“ (L1..L6, Measures ohne Stamm).

**Offen:** Lage neben vorhandenen Kacheln automatisch (heute `--rect`), Format-Vorgaben wie `numbers.scaling` per
Option, MockupKitchen liest den Katalog (Template-Auswahl je Kachel, Rollen-Checkliste).

## Beispiel GuV

Spec [`specs/guv.json`](../specs/guv.json) auf dem Modell „ChartKitchen byDatenWG Demo“, Bericht
`examples/DWG GuV.Report`. Zwei Seiten mit dem P&L Statement: GuV-Statement und GuV-Baum, Jan bis Aug 2026 mit
FY-Ausblick. Getestet mit den CSV-Quellen des Modells (5.000 Konten): `app/test/guv.mjs` (Kontrollwerte),
`app/test/e2e.mjs --page guv-statement|guv-baum`.

- `tiles[].filters` (Kachelfilter; App TREATAS, Power BI Visual-Filter).
- Keine Monatsspalten: 5.000 Konten × 12 Monate sprengen die executeQuery-Grenzen.

## Sandbox: mit KI bauen, ohne echte Daten (`dwg sandbox`)

Ein Agent soll Bericht und Modell bauen, darf aber keine echten Daten sehen, höchstens Metadaten. `dwg sandbox` zieht
die **Struktur** aus einem TMDL-Modell (Power BI) oder einem Gold-Lakehouse (Fabric), erzeugt dazu **synthetische
Beispieldaten** mit festem Seed (Kunden mit Pareto-Verteilung, Saison, Trend, Szenarien AC/PY/PL/FC, GuV mit
Formelzeilen, Bilanz mit Aktiva = Passiva, Kapitalfluss, Liquidität, Rendite) und stellt sie lokal oder in einem
Sandbox-Workspace bereit. Am Ende wird **nur die Verbindung** getauscht, nie Daten. Vertrag und Regeln:
[`sandbox/DESIGN.md`](../sandbox/DESIGN.md).

```bash
# 0. Vor der Arbeit mit einem Agenten: sieht die fab-Anmeldung nur Sandbox-Workspaces?
node dwg.mjs sandbox doctor --workspace "Finance Sandbox"

# 1. Power BI (TMDL vorhanden): alles in einem Lauf (schema, scan, profile, generate, check)
node dwg.mjs sandbox build --model "Vertrieb.SemanticModel" --out sandbox-daten --from 2025-01 --to 2026-12 --actual-to 2026-08
#    erster Lauf: Literale aus DAX (Pflichtwerte wie Kontengruppen) sind gelb, bis der Mensch sie freigibt
node dwg.mjs sandbox scan --model "Vertrieb.SemanticModel" --write-approval sandbox-freigabe.json

# 1b. Fabric ohne Modell (nur Gold-Lakehouse): Struktur lesen, Modell anlegen, Daten erzeugen
node dwg.mjs sandbox schema --lakehouse "Finance/Gold" --out schema.json        # oder --from-export (Notebook)
node dwg.mjs sandbox model --schema schema.json --out "Vertrieb.SemanticModel"
node dwg.mjs sandbox profile --schema schema.json --out profile.json --from 2025-01 --to 2026-12
node dwg.mjs sandbox generate --schema schema.json --profile profile.json --out sandbox-daten
node dwg.mjs sandbox check --schema schema.json --data sandbox-daten --model "Vertrieb.SemanticModel"

# 2. Lokal testen (ohne Fabric): Mini-DAX und Browser-Harness nehmen den Datensatz direkt
node dwg.mjs scale snapshot --spec app-spec.json --model "Vertrieb.SemanticModel" --data sandbox-daten/dataset.mjs

# 3. Sandbox in Fabric: Lakehouse, Laden, Typprüfung, Kopie des Modells „Vertrieb (Sandbox)“
node dwg.mjs sandbox up --model "Vertrieb.SemanticModel" --data sandbox-daten --workspace "Finance Sandbox" [--swap-local] --yes

#    … Agent baut Seiten (dwg tile add, dwg mockup, dwg app page, dwg model scaffold) im Sandbox-Workspace …

# 4. Am Ende, durch den Menschen: Verbindung zurück, Modell und Bericht nach Produktion
node dwg.mjs sandbox swap --model "Vertrieb.SemanticModel" --to real
node dwg.mjs sandbox promote --model "Vertrieb.SemanticModel" --workspace "Finance" --yes
node dwg.mjs deploy --spec app-spec.json --workspace "Finance" --model "Vertrieb" --yes
```

- **Was die KI sieht:** `schema.json` (Tabellen, Spalten, Typen, Beziehungen, Measure-Namen, Pflichtwerte aus DAX),
  `profile.json`, die CSV und `dataset.mjs`. Keine Ausdrücke, Server oder Beschreibungen. Pflichtwerte sind Metadaten
  des Modells (z. B. `'Konto'[L1] = "Umsatz"`); ohne sie blieben Measures leer. Der Scan zeigt sie gelb, bis sie
  freigegeben sind; `neverGenerateFrom` sperrt Spalten ganz (Werte fallen aus Schema, Daten und `dataset.mjs`).
- **Schutz:** `up` lädt nur eine positiv geprüfte Kopie (genau eine Verbindung, auf die Sandbox getauscht, Rollen
  entfernt) und nur in Workspaces mit „sandbox“ im Namen. `swap --to real` verweigert die Sandbox-Verbindung oder
  Platzhalter. `promote` und `dwg deploy` sperren Modelle mit Sandbox-Kennzeichnung in echten Workspaces. Die echte
  Verbindung liegt nur in `~/.dwg/sandbox/`, im Modellordner steht eine Markierung ohne Verbindung.
- **Identität:** Die Trennung ist so gut wie die Anmeldung des Agenten. Agenten mit eigener Identität anmelden
  (Service Principal oder Zweitkonto), die nur Sandbox-Workspaces sieht; `doctor` prüft das.
- **Einstellungen** für Teams und eigene CLIs auf dwg: Block `sandbox` in `dwg-profile.json` (über `DWG_PROFILE`)
  oder `--config`, mit `locked` für Werte, die Flags nicht lockern dürfen (siehe DESIGN.md).
- **Grenzen:** Ausgaben von `fab table schema`, `fab get` und die Typen nach `fab table load` sind noch nicht gegen
  ein echtes Fabric geprüft; Lakehouses mit Schemas sperrt `up` (Notebook-Weg folgt). Der Scan ist ein Regelwerk,
  keine Garantie: Literale bitte ansehen, bevor sie geteilt werden.

## Welche Datei führt

Die **App-Spec** ist die führende Wahrheit für Seiten, Kacheln, Bindungen, Layout und Format. Alles andere wird aus ihr
erzeugt oder liefert ihr zu. Was wo geändert werden darf:

| Teil | Führt bei | Darf von Hand geändert werden | Was der nächste Build tut |
|---|---|---|---|
| App-Spec (`*.json`) | Seiten, Kacheln, Rollen, Layout, Filter, Format, `design` | ja, oder über `tile add`, MockupKitchen, Claude | – |
| MockupKitchen-Entwurf | nichts dauerhaft; Arbeitsstand für Layout und Inhalte im Workshop | ja | `mockup import --base` führt ihn in die Spec zurück |
| Semantikmodell (TMDL) | Tabellen, Measures, Formatstrings, Beziehungen | ja (Desktop, `te`, `model scaffold`) | dwg liest es nur (`check`, Formate für `app page`) |
| Power-BI-Bericht: Seiten aus der Spec (Annotation `dwg.spec`) | – | besser nicht | `pbip pages` ersetzt gleichnamige Seiten ganz; ID und Position bleiben |
| Power-BI-Bericht: von Hand gebaute Seiten | diese Seiten | ja | bleiben immer, auch mit `--prune` |
| Fabric App: `src/dwg/`, `src/vendor/dwg-*` | – | nein | `app page` ersetzt sie bei jedem Lauf |
| Fabric App: übriger Code (eigene Komponenten, Routen) | eigener Code | ja | bleibt unberührt |

Daraus folgt: **Eine Änderung an einer erzeugten Seite in Desktop geht beim nächsten `pbip pages` verloren.** Wer dort
etwas ändern will, ändert die Spec (oder öffnet sie in MockupKitchen) und baut neu. Gleiches gilt für die Dateien unter
`src/dwg/` der App.

### Was der Rückweg verliert

`mockup export` macht aus einer Spec einen Entwurf, `mockup import --base <spec>` bringt ihn zurück. MockupKitchen
kann nicht alles halten, was die Spec kann. Mit `--base` kommt aus der Ausgangs-Spec zurück: Einstellungen des
Format-Bereichs, Sortierung, Anzeigenamen, Filter, Fußzeile, IDs, Seitengrößen, Bilddateien. **Ohne `--base`** fehlen
diese, dazu einzelne P&L-Rollen und Szenario-Eigenschaften, und überlappende Kacheln werden neu angeordnet. Darum immer
mit `mockup open` (macht `--base` von selbst) oder mit `--base` arbeiten. Kacheln, die MockupKitchen nicht kennt
(Gantt, Deneb, native Karte …), überleben als `placeholder`.

- **Herkunft bleibt:** `deploy.addOnly` und `pages[].framedFrom` gehen als `meta.addOnly` und `framedFrom` nach
  MockupKitchen (in der Arbeitsdatei als `source.pbir`) und kommen mit dem nächsten Export wieder zurück.
- **Seiten-IDs** mit Leerzeichen oder Sonderzeichen bereinigt `mockup export` (`Umsatz Übersicht` → `Umsatz_Übersicht`),
  Sprungziele und Ansichten ziehen mit; mit `--base` kommt die ID der Spec zurück.
- **Enge Abstände:** Liegen Kacheln enger als das Raster (Fabric Apps mit 16 px bei 18 px Rasterabstand), rückt der
  Export ihre gemeinsamen Kanten auf eine Rasterlinie, statt Kacheln wegzulassen. Nur Kacheln, die sich wirklich
  überdecken, fallen mit Hinweis weg (mit `--base` kommen sie zurück).

### Spec verloren, App noch da

Fehlt die Spec, aber die Rayfin-App mit `src/dwg/` ist da, holt `mockup export --app <Rayfin-App>` den Stand zurück:
dwg liest die Seiten- und App-Dateien, die `app page` geschrieben hat, wieder als Spec. Seiten, Kacheln, Lage, Rollen,
Format-Bereich, Filter, Links und Slicer kommen exakt zurück, die Gestaltung nicht (in der App steht sie nur
aufgelöst). `--spec-out <app-spec.json>` legt die gelesene Spec ab, sie dient danach als `--base`.

```bash
node dwg.mjs mockup export --app ../vertrieb-app --spec-out vertrieb.app.json --out vertrieb.mockup.json
```

MockupKitchen nutzt denselben Weg beim Einstieg „Bestehendes Projekt“ in der Claude-App (`--out -` gibt die
Arbeitsdatei auf stdout aus). Fremde Rayfin-Apps ohne `src/dwg` liest MockupKitchen selbst, genähert aus den
DAX-Abfragen und Chart-Komponenten. Die gerahmte Fassung bekommt einen eigenen App-Namen („… (Standard)“), `app page`
legt sie unter `src/dwg/` neben die alte. Der übrige Code der App bleibt nur dann unverändert, wenn die Spec
`deploy.addOnly` trägt (MockupKitchen ab 0.16.0, `meta.addOnly`); siehe „Bestehende App“ unter „Was `dwg app page` in
die App schreibt“. Einbinden (Route, Schriften) muss der Nutzer die neue App selbst.

### Bericht aus dem Fabric-Workspace

Liegt der Bericht nur im Fabric-Workspace, holt `fabric pull` ihn mit deiner `fab`-Anmeldung als PBIP-Ordner auf den
Rechner. Nur lesend: im Workspace ändert sich nichts. Das Modell kommt mit, wenn der Bericht es über seine Verbindung
nennt (auch aus einem anderen Workspace) oder du es mit `--model` angibst; `--no-model` holt nur den Bericht.

```bash
node dwg.mjs fabric pull --workspace Vertrieb --report Umsatz --out ./vertrieb-pbip
```

Welche Workspaces, Berichte und Fabric Apps es gibt, zeigt `fabric list` (ohne `--workspace` die Workspaces, mit die
Berichte und Apps darin). Eine Fabric App liegt im Workspace nur gebaut, ohne Quellcode: `--local ~/Projekte` sucht
darunter den Quellordner, dessen `rayfin/.deployments.json` diesen Workspace und dieses Item nennt. Ob `fab` bereit
ist, sagt `fabric status` (mit `--json` für die App: Satz und nächster Schritt je Punkt).

Die Claude-App bindet einen Workspace: Sie merkt ihn sich, zeigt seine Berichte und Apps und frischt die Kopie beim
Öffnen mit `fabric pull --update` auf. Das holt nur neu, was sich im Workspace geändert hat, und legt den alten Stand
dann beiseite: Bericht und Modell, oder nur das Modell, wenn der Bericht gleich geblieben ist. Sonst bleibt alles, wie
es ist. Zum Vergleichen wird das Modell jedes Mal mit exportiert (`--no-model` spart das).

Danach ist der Ordner ein normales PBIP: in MockupKitchen „Bestehendes Projekt“ öffnen und rahmen, dann mit
`deploy --add-only` zurück. Die Verbindung zum Modell im Workspace liegt als `definition.pbir.fabric` daneben.
In der Claude-App heißt der Weg „Aus Fabric holen“.

- **Wiederholbar:** `fab` schreibt in einen Temp-Ordner im Ziel (`.dwg-pull-…`); erst wenn Bericht und Modell da sind,
  kommen sie an ihren Platz. Bricht `fab` ab (Timeout, Netz), bleibt das Ziel unverändert, derselbe Befehl läuft noch
  einmal.
- **Ziel gibt es schon:** Die Meldung nennt zwei Wege: einen neuen Zielordner mit Datum (`--out ./vertrieb-pbip-2026-12-21`)
  oder `--force`. **`--force`** holt einen früheren Pull neu. Der alte Ordner wird nicht gelöscht, sondern beiseitegelegt
  (`Umsatz.Report.vorher-20261221-112300`); der Hinweis nennt ihn. Einen Ordner, der nicht aus einem vollständigen
  `fabric pull` stammt, ersetzt `--force` nie.
- **Merkdatei** `.dwg-fabric-pull.json` im Ziel: je Bericht Zeitpunkt, Workspace, Modell (mit Workspace) und die
  Prüfsumme der Definition, wie sie geholt wurde.
- **Modell in einem anderen Workspace:** `--json` gibt `modelWorkspace` und `modelName` aus. `deploy --model` nimmt
  dann `"<Workspace>/<Modell>"` (der Hinweis am Ende von `fabric pull` nennt den fertigen Befehl).

`dwg deploy` ersetzt den Bericht im Workspace per `fab import -f` durch die lokale Kopie. Für einen geholten Bericht
warnt der Plan deshalb (`SERVICE_REPLACE`: „Der Bericht im Workspace wird ersetzt. Änderungen im Service seit dem Holen
am … gehen verloren.“) und vergleicht per `fab export` (nur lesend, Temp-Ordner), ob sich der Bericht im Workspace
seitdem geändert hat. Abweichend ist ein Problem im Plan, der Lauf startet nicht: erst neu holen (`fabric pull …
--force`), dann erneut deployen; die Seiten baut dwg aus der Spec neu. Geht der Vergleich nicht (nicht angemeldet, kein
Zugriff), bleibt es bei der Warnung. Nach dem Rebind merkt sich der Lauf den neuen Stand (Schritt „Stand merken“), der
nächste Plan vergleicht dagegen.

### Konflikte

- `mockup open` und `kitchen_handover`: hat sich die Spec-Datei inzwischen geändert, schreibt dwg daneben
  `<name>.aus-mockup.json` statt zu überschreiben.
- `mockup push --if-rev <n>` schreibt nur, wenn die offene Seite noch auf Stand `n` ist.
- Eine automatische Erkennung von Handänderungen an erzeugten Berichtsseiten gibt es noch nicht.

### Was nicht zurückgeführt wird

Änderungen in Power BI Desktop an erzeugten Seiten, Lesezeichen, Drill-through-Seiten und eigener App-Code gehen nicht
in die Spec zurück. Lesezeichen und Drill-through gehören deshalb auf von Hand gebaute Seiten.

## Stand und Grenzen

- **Geprüft (npm test):** Adapter, Generator, Templates und Feldvorschläge, Mini-DAX gegen Kontrollwerte, App-Seiten
  und App-Rahmen im Browser mit Mock-Konnektor (Rendern, eine Abfrage je Kachel, Querfilter mit TREATAS, Dark Mode,
  schmal, keine Konsolenfehler), PBIR gegen die offiziellen Schemas, Parität Power BI gegen App (Struktur und
  Darstellung im Testaufbau; wie weit Daten, Interaktion und Dienst belegt sind, steht in [RELEASES.md](../RELEASES.md)).
- **Deploy:** erst prüfen, dann veröffentlichen, Release-ID und Protokoll je Lauf; keine Transaktion, bei Teilerfolg
  nennt das Ergebnis den Wiederanlauf. Lizenzen der externen Werkzeuge: [LIZENZEN.md](../LIZENZEN.md).
- **Nicht geprüft:** echte Abfragen gegen das Semantikmodell in Fabric und die Anmeldung (braucht Fabric-SSO), der
  Bericht in Desktop/Service. Das macht ein Mensch.
- Querfilter in der App: eine Auswahl gleichzeitig, Filter je Spalte (TREATAS). Kein Drill-through, keine Lesezeichen.
- Private Visuals im Bericht brauchen im Tenant die Einstellung für SDK-Visuals (bis zum AppSource-Listing).

Alle Zahlen im Demo-Modell sind Demodaten. IBCS® ist eine eingetragene Marke des IBCS Institute.
