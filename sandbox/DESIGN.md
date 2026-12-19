# dwg sandbox · Datenvertrag und Aufbau

Ziel: Bericht (und bei Bedarf das Semantikmodell) mit KI in einem Workspace bauen, ohne echte Daten zu zeigen.
Aus der **Struktur** (TMDL-Modell für Power BI, Gold-Lakehouse für Fabric) entstehen sinnvolle synthetische Daten mit
exakt denselben Tabellen-, Spalten- und Typnamen. Getauscht wird später nur die **Verbindung**, nie Daten.

Regeln für alle Teile:

- Node ≥ 20, ESM, keine neuen Abhängigkeiten (devDependencies bleiben wie sie sind). Meldungen und Kommentare
  deutsch, knapp, im Stil der übrigen Module (`model/`, `deploy/`). Keine Gedankenstriche in Texten.
- Deterministisch: gleicher Seed, gleiche Eingabe → byte-gleiche Ausgabe. Zufall nur über `lib/rng.mjs`.
- Externe Werkzeuge (`fab`) nur über einen Runner (`defaultRunner` aus `deploy/lib/deploy.mjs`, in Tests eine
  Attrappe). Kein Netz in Tests.
- Nichts aus der echten Welt in den Ausgaben: keine echten Firmen, Personen, E-Mails (nur `example.com`/`example.org`),
  keine IBANs. Werte in DAX-Filtern sind Metadaten des Modells und kommen vor, siehe `requiredValues`; der Scan zeigt
  sie gelb, bis ein Mensch sie freigibt (Abschnitt Scan). Ausgaben heißen „synthetisch“, nicht „ohne echte Werte“.
- Tests: `sandbox/test/*.mjs`, im Stil von `model/test/unit.mjs` (`node:assert/strict`, `ok  name`), werden in
  `package.json` `test` eingetragen.

## Befehle

| Befehl | Eingabe | Ausgabe |
| --- | --- | --- |
| `dwg sandbox schema --model <X.SemanticModel> --out <schema.json> [--json]` | TMDL | schema.json, Meldung „n Pflichtwerte aus DAX in m Spalten“ |
| `dwg sandbox schema --lakehouse <ws>/<lh> --out <schema.json>` | `fab table schema` je Tabelle (Runner aus `DWG_DEPLOY_RUNNER`) | schema.json (Beziehungen abgeleitet) |
| `dwg sandbox schema --from-export <export.json> --out <schema.json>` | Ausgabe von `sandbox/notebook/schema_export.py` (reines JSON oder ganze Zellausgabe) | schema.json |
| `dwg sandbox scan --schema <schema.json> [--model <X.SemanticModel>] [--report <X.Report>] [--write-approval <datei>] [--json] [--strict]` | | Befunde Metadaten, Freigabedatei |
| `dwg sandbox profile --schema <schema.json> --out <profile.json> [--rows T=n …] [--from YYYY-MM --to YYYY-MM] [--actual-to YYYY-MM] [--seed n] [--lang de\|en]` | | Profil-Vorschlag; ohne Zeitraum Warnung (Zeitraum aus heutigem Datum) |
| `dwg sandbox build --model <X.SemanticModel> --out <ordner> [--from … --to … --actual-to …] [--json]` | TMDL | scan zuerst (bei Rot Abbruch, nichts geschrieben), dann schema, profile (vorhandenes profile.json gilt), generate, check |
| `dwg sandbox generate --schema <schema.json> --profile <profile.json> --out <ordner>` | | CSV je Tabelle, `dataset.mjs`, `control.json`, `_Sandbox.csv` |
| `dwg sandbox check --schema <schema.json> --data <ordner> [--model <X.SemanticModel>] [--json]` | | Integrität, Pflichtwerte, Measures in Mini-DAX |
| `dwg sandbox model --schema <schema.json> --out <X.SemanticModel> [--mode directlake\|import] [--force]` | | TMDL-Modell (wenn keins da ist: Lakehouse-Fall) |
| `dwg sandbox up --model <X.SemanticModel> --data <ordner> --workspace <ws> [--lakehouse <name>] [--name <Modellname>] [--plan\|--yes] [--json]` | | Lakehouse, Laden, Modell auf Sandbox, Plan wie `dwg deploy` (Runner aus `DWG_DEPLOY_RUNNER`) |
| `dwg sandbox swap --model <X.SemanticModel> --to sandbox\|real (--endpoint <sql> --database <id> \| --folder <pfad>)` | | Verbindung im Modell tauschen (lokal) |

Exit-Codes wie überall: 0 gut, 1 Befunde oder Abbruch, 2 Aufruf- oder Lesefehler. Bibliotheken werfen bei
Aufruffehlern `UsageError` (`lib/errors.mjs`); die CLI macht daraus Exit 2, ebenso aus Lesefehlern (Datei fehlt,
kein gültiges JSON, keine Rechte).

## schema.json (Version 1)

Nur Struktur. **Keine** Measure-Ausdrücke, keine M-Ausdrücke, keine Beschreibungen, keine Annotations, keine
Servernamen. Was der Generator aus den Measures braucht, steht abgeleitet in `usage`.

```json
{
  "schemaVersion": 1,
  "source": { "kind": "tmdl" | "lakehouse" | "export", "name": "ZlatyLev Showcase" },
  "tables": [
    {
      "name": "Kunde",
      "entity": "kunde",                    // Quelltabelle im Lakehouse (Partition entityName) oder null
      "kind": "dimension" | "fact" | "date" | "bridge" | "parameter" | "calculated",
      "isDateTable": false,                  // dataCategory: Time
      "hidden": false,
      "columns": [
        {
          "name": "Kanal",
          "sourceColumn": "Kanal",           // Spaltenname im Lakehouse/CSV (Direct Lake: ohne Leerzeichen)
          "dataType": "string" | "int64" | "double" | "decimal" | "dateTime" | "boolean",
          "isKey": false,
          "hidden": false,
          "sortBy": "Kanal Sort",            // Spaltenname im Modell oder null
          "calculated": false,               // berechnete Spalte: wird nicht generiert
          "unsupported": "array",            // nur Lakehouse/Export/TMDL-binary: array, struct, map, binary; wird nicht generiert
          "formatString": "#,##0"            // optional, nur Format
        }
      ]
    }
  ],
  "relationships": [
    { "from": ["Fakten", "KundeID"], "to": ["Kunde", "KundeID"],
      "cardinality": "manyToOne" | "oneToOne" | "manyToMany",
      "active": true, "inferred": false }
  ],
  "measures": [ { "table": "Fakten", "name": "Umsatz AC" } ],
  "usage": {
    "aggregated": [ { "table": "Fakten", "column": "Umsatz AC", "fn": "SUM" } ],
    "requiredValues": [ { "table": "Konto", "column": "L1", "values": ["Umsatz", "Materialaufwand"] } ],
    "filteredBool": [ { "table": "Kalender", "column": "Ist" } ]
  },
  "notes": [ "'kunde'[Tags]: Typ array, wird nicht erzeugt (in Bericht und Modell nicht nutzbar)." ]   // nur wenn nicht leer
}
```

- `kind`: `date` bei `dataCategory: Time` oder Name Kalender/Calendar/Date mit Datumsschlüssel; `fact`, wenn die
  Tabelle auf der n-Seite von mindestens einer Beziehung steht und Zahlenspalten hat; `bridge` bei n:m; `parameter`
  für Feldparameter/What-if (`NAMEOF`, `GENERATESERIES`); `calculated` für berechnete Tabellen und Calculation Groups
  (werden nicht generiert, nur gelistet); sonst `dimension`.
- `usage` kommt aus den Measure-Ausdrücken (nur TMDL): `SUM/AVERAGE/MIN/MAX/SUMX(…, 'T'[C])` → `aggregated`;
  Literale in Filtern `'T'[C] = "x"`, `'T'[C] IN {"x","y"}`, `TREATAS({"x"}, 'T'[C])`, `FILTER(T, [C] = "x")`,
  `SELECTEDVALUE('T'[C]) = "x"` (auch MAX/MIN/VALUES/FIRSTNONBLANK), `"x" IN VALUES('T'[C])`, `SWITCH('T'[C], "x", …)`
  → `requiredValues` (ohne diese Werte bleiben Measures leer); `'T'[C] = TRUE()` → `filteredBool`. Nicht
  Pflicht: `<>`, `NOT … IN {…}`, `CONTAINSSTRING/SEARCH/FIND` (Literal nur der Spalte zugeordnet, für Scan und
  Maskierung). Groß- und Kleinschreibung egal. Dieselbe Auswertung auf RLS-Filtern landet nicht in schema.json,
  sondern als Befund in `scan`.
- Lakehouse-Fall: `entity` = Tabellenname, `name` = Tabellenname, Beziehungen `inferred: true` nach Schlüsselnamen
  (Spalte `XyzID`/`XyzKey`/`XyzNr`/`Xyz_id`/`XYZ_KEY`/`KUNDE_NR` in Tabelle A, gleiche Spalte eindeutig als Schlüssel
  in Tabelle B, Groß- und Kleinschreibung egal; `PAID`/`VALID`/`RISK` sind keine Schlüssel; Datumsspalte einer
  Faktentabelle → Datumstabelle). Spark `array`, `struct`, `map`, `binary` → `unsupported` und ein Eintrag in `notes`.

## profile.json (Version 1)

Lesbar, von Hand änderbar, wird im Repo abgelegt. `profile` schlägt vor, der Mensch gibt frei.

```json
{
  "profileVersion": 1,
  "seed": 1882,
  "period": { "from": "2025-01", "to": "2026-12", "actualTo": "2026-08" },
  "locale": "de",
  "tables": {
    "Kunde": { "rows": 40, "columns": {
      "KundeID": { "role": "key", "pattern": "K{00}" },
      "Kunde":   { "role": "name", "kind": "company" },
      "Kanal":   { "role": "category", "values": ["Handel", "Gastronomie", "Export"], "weights": [0.5, 0.3, 0.2] },
      "Kanal Sort": { "role": "sortOf", "of": "Kanal" }
    }},
    "Fakten": { "rows": 60000, "grain": ["Datum", "KundeID", "ProduktID"], "columns": {
      "Datum":      { "role": "foreignKey", "to": ["Kalender", "Datum"], "grainMonth": true },
      "KundeID":    { "role": "foreignKey", "to": ["Kunde", "KundeID"], "skew": "pareto" },
      "Umsatz AC":  { "role": "amount", "base": true, "mean": 12000, "spread": 0.6, "season": "summer", "trend": 0.04, "onlyActual": true },
      "Umsatz PY":  { "role": "scenario", "of": "Umsatz AC", "scenario": "PY", "factor": [0.9, 1.02] },
      "Umsatz PL":  { "role": "scenario", "of": "Umsatz AC", "scenario": "PL", "factor": [1.0, 1.08] },
      "Umsatz FC":  { "role": "scenario", "of": "Umsatz AC", "scenario": "FC", "factor": [0.97, 1.04] }
    }}
  }
}
```

Rollen: `key`, `foreignKey`, `date` (Datumstabelle: eine Zeile je Tag oder Monat), `datepart` (`part`: year, month,
monthName, quarter, period, yearMonth, weekday, isActual), `amount`, `quantity`, `price`, `percent`, `scenario`,
`category`, `level` (Hierarchie L1..Ln, `parent`), `name` (`kind`: company, person, product, city, region, country,
account), `email`, `phone`, `code`, `text`, `bool`, `sortOf`, `constant`, `null`. Jede Rolle hat Standardwerte, das
Profil nennt nur Abweichungen. `requiredValues` aus schema.json landen in `values` der Kategorie bzw. Ebene.

Szenarien: Spalten mit Suffix ` AC`/` PY`/` PL`/` FC`/` BU`/` FY` (auch `_AC`, `Ist`/`Vorjahr`/`Plan`/`Forecast`)
oder eine Szenario-Spalte mit diesen Werten. AC nur bis `actualTo` (danach leer), PY/PL/FC ganzes Jahr, FC nach
`actualTo` aus PL mit Faktor, sonst aus AC.

## Ausgabeordner von generate

```
<out>/
  tables/<entity oder name>.csv   UTF-8 ohne BOM, Komma, Kopfzeile = sourceColumn, Punkt als Dezimalzeichen,
                                   Datum ISO (2026-08-31), leer = BLANK, Wahrheitswerte true/false
                                   Kommazahl-Spalten (double, decimal) immer mit Dezimalstelle (73.0), damit
                                   `fab table load` sie nicht als long liest
  _Sandbox.csv                     eine Zeile: Hinweis „Synthetische Daten (dwg sandbox); Pflichtwerte aus DAX sind
                                   Metadaten des Modells“, Seed, Hash der Schema-Datei
  dataset.mjs                      export const model = { fact, tables: { <Modellname>: { columns, rows } }, relationships, measures }
                                   (Format wie app/test/datasets/showcase.mjs; measures nur mit --model, sonst {};
                                   Measures ohne Kommentare, Literale aus neverGenerateFrom durch "gesperrt" ersetzt)
  control.json                     Zeilen je Tabelle, Summen je Zahlenspalte, Summen je Jahr für Fakten, hinweis,
                                   files: { "tables/<x>.csv": "sha256:<hex>", "_Sandbox.csv": "sha256:<hex>" }
```

`up` prüft mit `files`, ob die CSV seit `generate` unverändert sind. Spalten mit `calculated` oder `unsupported`
fehlen in CSV und `dataset.mjs` und stehen in `control.json` unter den nicht erzeugten Spalten.

`dataset.mjs` lädt `tables/*.csv` nicht, sondern enthält die Zeilen als JSON-Import (`with { type: "json" }` auf
`data/<name>.json`, wie beim Showcase), damit `dwg scale snapshot --data` und der Harness ihn direkt nutzen.

## Tausch, Schutz und Rückweg

- Direct Lake: das Modell bleibt gleich, nur `expression DatabaseQuery` (`Sql.Database("<endpoint>", "<id>")` oder
  `AzureStorage.DataLake`) zeigt auf das Sandbox-Lakehouse bzw. das echte. Import (Power BI ohne Fabric):
  Partitionen lesen über den Parameter `SandboxFolder` die CSV.
- Zustand: Die echte Verbindung (Direct Lake der ursprüngliche Aufruf, Import die Originalpartitionen) liegt nur
  außerhalb des Repos in `~/.dwg/sandbox/<sha256 des Modellpfads>.json` (Ordner 0700, Datei 0600, `DWG_STATE_DIR`
  ändert den Ort). Im Modellordner steht nur die Markierung `.dwg-sandbox.json` mit `{version, target, mode, state}`,
  ohne Verbindung; sie darf eingecheckt werden. Grund: `.gitignore` schützt nur bei Git, nicht beim Zippen, Kopieren
  oder `fab import` des Ordners.
- `swap --to sandbox` merkt sich auch die Sandbox-Verbindung. `swap --to real` ohne Angaben stellt die gesicherte
  echte Verbindung her; es bricht ab, wenn das Ziel die Sandbox-Verbindung oder ein Platzhalter (`<sql-endpoint>`,
  Null-GUID) wäre. Auf einem Modell, das schon echt ist: „steht schon auf real“, Exit 0.
- Kennzeichnung: Tabelle `_Sandbox` (ausgeblendet) solange Sandbox; `swap --to real` entfernt sie.
- `up` prüft die Kopie positiv (`verifySandboxCopy`): genau ein `Sql.Database` oder `AzureStorage.DataLake` mit
  Textwerten, jede Datenpartition `entity` darauf, CSV aus `SandboxFolder` oder berechnet; jeder andere Konnektor,
  `Expression.Evaluate` und Parameter als Konnektor-Argument sperren. Rollen werden in der Kopie entfernt. Workspace
  muss zum Muster `(^|[\s_.-])sandbox($|[\s_.])` passen und darf nicht PROD/Produktion/Live heißen (`workspacePattern`
  ändert das Muster). Ein vorhandenes Lakehouse nur mit Marker `Files/sandbox/_Sandbox.csv`; `--data` nur mit
  `control.json` und Prüfsumme je CSV. Nach dem Laden vergleicht `up` die Typen im Lakehouse mit dem Modell.
  Modellname in der Sandbox: „<Modell> (Sandbox)“.
- `promote` bringt das lokale Modell nach `swap --to real` per `fab import` in den echten Workspace (die in der
  Sandbox gebauten Measures). Gesperrt bei Markierung, Zustand, `_Sandbox`, CSV-Partitionen, Platzhalter oder einem
  Sandbox-Workspace als Ziel. Den Bericht bringt danach `dwg deploy`.
- `dwg deploy`: `SANDBOX_DATA` (Modell mit `_Sandbox` oder Markierung in einem Workspace ohne „sandbox“) ist ein
  Problem, übersteuerbar nur mit `--allow-sandbox-data` (nicht über MCP); `REAL_IN_SANDBOX` warnt im Umkehrfall.
- `doctor`: Die Trennung hängt an der Identität. Agenten arbeiten mit einer eigenen Anmeldung (Service Principal oder
  Zweitkonto), die nur Sandbox-Workspaces sieht. `doctor` meldet rot, wenn die angemeldete fab-Identität andere
  Workspaces sieht oder echte Daten (`.pbi/cache.abf`, `*.pbix`) neben dem Modell liegen.
- Schritte des Menschen, nicht des Agenten: `schema --lakehouse` (liest echte Metadaten), Freigabe der Literale im
  Scan, `swap --to real`, `promote`, `deploy` nach Produktion.

## Einstellungen (Block "sandbox")

Schichten, spätere gehen vor:

1. Vorgaben (`DEFAULTS` in `cli.mjs`).
2. `DWG_PROFILE`: Ordner mit `dwg-profile.json` oder eine Datei. Rückfall im Ordner: `profile.json`, aber nur mit
   Block `sandbox`. Ein Datenprofil (`profileVersion` und `tables`, Ausgabe von `dwg sandbox profile`) wird nie als
   Einstellung gelesen (Exit 2). Eine Datei ohne Block `sandbox` liefert keine Einstellungen (andere Werkzeuge teilen
   sich die Datei). Eigene CLIs auf dwg rufen statt dessen `main(argv, { settings })` mit einem Objekt (Form wie
   die Datei oder nur der Block); `--config` zusätzlich dazu ist ein Aufruffehler.
3. `--config <datei>`: Block `sandbox` oder die ganze Datei als Block.
4. Flags (`--from`, `--seed`, `--workspace`, `--allow-any-workspace`, …).

Relative Pfade (`scan.approved`) gelten vom Ordner der Datei aus.

```json
{
  "locked": ["scan.allow", "scan.allowRed", "neverGenerateFrom", "up.allowAnyWorkspace"],
  "sandbox": {
    "data": { "locale": "de", "seed": 1882, "from": "2025-01", "to": "2026-12", "actualTo": "2026-08",
              "years": null, "rows": { "Fakten": 60000 }, "rowsPerFact": null, "maxRows": 200000 },
    "neverGenerateFrom": ["'Kunde'[IBAN]"],
    "scan": { "failOn": "red", "allow": ["META_GUID"], "allowRed": false, "allowValues": ["Kosten"],
              "approved": "sandbox.approved.json" },
    "model": { "mode": "directlake" },
    "up": { "workspace": "Finance Sandbox", "lakehouse": null, "allowAnyWorkspace": false }
  },
  "deploy": { "…": "Schlüssel anderer Werkzeuge neben sandbox sind erlaubt" }
}
```

- Prüfung: unbekannte Schlüssel im Block `sandbox` und falsche Werte → Exit 2 mit Liste der bekannten Schlüssel.
  `sanitize`, `host` und `data.scenarios` sind bekannt, werden aber noch nicht gelesen (Hinweis auf stderr).
- `years` gilt, wenn `from`/`to` fehlen (letzte n Kalenderjahre bis heute). `rowsPerFact` gilt für jede Faktentabelle
  ohne eigenen Wert in `rows`. `locale` `de-DE` wird zu `de`. Ohne `from`/`to` (Flag oder Einstellung) warnen
  `profile` und `build`: Zeitraum aus heutigem Datum; für gleiche Daten profile.json speichern oder `--from/--to`.
- `neverGenerateFrom`: Liste von `'Tabelle'[Spalte]` (Text statt Liste, unbekannte Tabelle oder Spalte → Exit 2;
  Groß- und Kleinschreibung egal, einmal zentral aufgelöst). Wirkung:
  - schema.json: Pflichtwerte dieser Spalten fallen weg (`schema`, `build`, `profile` filtern).
  - profile/generate: Spalte bleibt leer (`role: "null"`), auch wenn ein vorhandenes profile.json etwas anderes sagt
    (`build` meldet den Widerspruch, `generate` erzwingt). Schlüssel bleiben synthetisch, vorgegebene Werte fallen weg.
  - dataset.mjs: Literale dieser Spalten in Measures werden zu `"gesperrt"`, Kommentare fallen weg.
  - check: rot `NEVER_SCHEMA` (schema.json trägt noch Pflichtwerte der Spalte), rot `NEVER_VALUES` (Daten enthalten
    Werte aus requiredValues oder, mit `--model`, Literale der Spalte aus dem Modell), gelb `NEVER_FILLED` (Spalte
    nicht leer).
  - scan: PII-Befunde gesperrter Spalten werden Hinweise.
- `locked`: Pfade (ganzer Block oder einzelner Wert) neben dem Block `sandbox`. Spätere Schichten und Flags dürfen
  diese Werte nicht lockern, nur verschärfen (Exit 2): Erlaubt-Listen (`scan.allow`, `scan.allowValues`) nicht
  erweitern, `neverGenerateFrom` nicht kürzen, Schalter (`scan.allowRed`, `up.allowAnyWorkspace`) nicht auf true,
  `scan.failOn` nicht von yellow auf red; alle anderen gesperrten Werte gar nicht ändern. So legt eine Firma in
  `DWG_PROFILE` Regeln fest, die ein Projekt per `--config` nicht aufweicht.
- `scan.failOn: "yellow"` wirkt wie `--strict`. `scan.allow`: diese Befundcodes werden Hinweise, Rot aber nur mit
  `scan.allowRed: true` (sonst bleibt Rot rot, mit Hinweis im Text). `scan.allowValues`: Werte, die nie als Literal
  gemeldet werden. `scan.approved`: Freigabe (Pfad zur Datei, Liste oder Objekt, siehe Scan).

## Scan

`dwg sandbox scan` prüft, was Metadaten verraten könnten, bevor schema.json, Modell oder Bericht einer KI oder einem
Repo gezeigt werden. `build` scannt zuerst und schreibt bei Rot nichts. Grün heißt „nach diesen Regeln keine
Befunde“, nicht „verrät nichts“: was die Regeln nicht kennen, sieht der Scan nicht. Werte erscheinen im Bericht nur
gekürzt (erste 3 Zeichen + …).

Gelesen werden schema.json und, mit `--model`, alle Textdateien im Modellordner: DAX (Measures,
Berechnungselemente, berechnete Spalten und Tabellen, `formatStringDefinition`, `detailRowsDefinition`), M (alle
Konnektoren, Parameter, Filter, Native Queries), Beschreibungen, Annotations und extendedProperties (auch
mehrzeilig), Hierarchie-, Ebenen-, Perspektiven- und Ordnernamen (`displayFolder`), RLS-Rollen, cultures
(Übersetzungen, `linguisticMetadata`), `diagramLayout.json`, `.platform` (`displayName`), sonstige JSON-Dateien.
Datenkopien sind rot: `.pbi/cache.abf`, `*.abf`, `*.pbix` im Modellordner oder daneben; CSV/Excel/Parquet gelb.
`--report <X.Report>` prüft zusätzlich einen PBIR-Bericht (Filterwerte in Seiten, Visuals, Bookmarks; Titel und
Texte nach Mustern).

**Literale.** Jedes String-Literal aus DAX, M, Berichtsfiltern und requiredValues ist gelb, gruppiert je Spalte:
`META_VALUES` „n Werte in 'T'[C], bitte freigeben (aus DAX: Abc…, …)“. Ausgenommen (Erlaubt-Liste): leere und
einstellige Werte, Szenario-Codes (AC, PY, Plan, Ist, …), Wahrheitswerte, Zahlen bis 4 Stellen, Format- und
Datumsmuster, Kulturnamen (de-DE), Namen aus dem Modell selbst (Tabellen, Spalten, Measures), `scan.allowValues` und
die Freigabe `scan.approved`. Freigegebene Werte zählt ein Hinweis `META_APPROVED`.

**Rot** (vor dem Teilen entfernen): Server (`META_SERVER`), Datenbankname als Konnektor-Argument (`META_DATABASE`,
auch über M-Parameter), echte E-Mail-Adressen (`META_EMAIL`), Benutzerpfade (`META_PATH`), Datenkopien
(`META_DATA_FILE`), PII-Spalten besonderer Kategorien (Gesundheit, Diagnose, Religion, Herkunft, Biometrie,
Gewerkschaft, Kreditkarte, Ausweis, …). **Gelb**: Literale (`META_VALUES`), Native Queries (`META_NATIVE_QUERY`),
URLs, andere Pfade, GUIDs, RLS, `.dwg-sandbox.json` im Modellordner (`META_STATE_FILE`), PII wie Personalnummer,
Kontonummer, Geschlecht, Nationalität, customer_name.

**Freigabe-Ablauf.**

1. Erster Lauf: `dwg sandbox scan --model <X.SemanticModel> [--report <X.Report>]` → Literale gelb.
2. Freigabedatei schreiben: `… --write-approval sandbox.approved.json` (ergänzt eine vorhandene Datei). Sie enthält
   die offenen Werte vollständig, gehört also selbst nicht ungeprüft ins Repo.
3. Ein Mensch liest die Datei und streicht, was nicht geteilt werden darf (dafür lieber das Modell ändern oder die
   Spalte in `neverGenerateFrom`).
4. In den Einstellungen eintragen: `"scan": { "approved": "sandbox.approved.json" }`. Danach sind die Werte kein
   Befund mehr; neue Literale erscheinen wieder gelb.

Format der Freigabedatei (auch eine bloße Liste oder nur die Zuordnung `values` wird gelesen; `"*"` = Werte ohne
Spalte):

```json
{ "approvedVersion": 1, "hinweis": "…", "values": { "'Konto'[L1]": ["Nettoumsatz", "Wareneinsatz"], "*": [] } }
```

Beispiel im Repo: `sandbox/test/fixtures/showcase.approved.json` mit `sandbox/test/fixtures/showcase.dwg-profile.json`
(`DWG_PROFILE=sandbox/test/fixtures/showcase.dwg-profile.json dwg sandbox build --model "examples/showcase/ZlatyLev
Showcase.SemanticModel" --out <ordner>` läuft ohne Gelb).
