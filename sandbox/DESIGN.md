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
  keine IBANs. Werte in DAX-Filtern sind Metadaten und dürfen (und müssen) vorkommen, siehe `requiredValues`.
- Tests: `sandbox/test/*.mjs`, im Stil von `model/test/unit.mjs` (`node:assert/strict`, `ok  name`), werden in
  `package.json` `test` eingetragen.

## Befehle

| Befehl | Eingabe | Ausgabe |
| --- | --- | --- |
| `dwg sandbox schema --model <X.SemanticModel> --out <schema.json>` | TMDL | schema.json |
| `dwg sandbox schema --lakehouse <ws>/<lh> --out <schema.json>` | `fab table schema` je Tabelle | schema.json (Beziehungen abgeleitet) |
| `dwg sandbox schema --from-export <export.json> --out <schema.json>` | JSON aus `sandbox/notebook/schema_export.py` | schema.json |
| `dwg sandbox scan --schema <schema.json> [--model <X.SemanticModel>] [--json] [--strict]` | | Befunde Metadaten |
| `dwg sandbox profile --schema <schema.json> --out <profile.json> [--rows T=n …] [--from YYYY-MM --to YYYY-MM] [--actual-to YYYY-MM] [--seed n] [--lang de\|en]` | | Profil-Vorschlag |
| `dwg sandbox generate --schema <schema.json> --profile <profile.json> --out <ordner>` | | CSV je Tabelle, `dataset.mjs`, `control.json`, `_Sandbox.csv` |
| `dwg sandbox check --schema <schema.json> --data <ordner> [--model <X.SemanticModel>] [--json]` | | Integrität, Pflichtwerte, Measures in Mini-DAX |
| `dwg sandbox model --schema <schema.json> --out <X.SemanticModel> [--mode directlake\|import]` | | TMDL-Modell (wenn keins da ist: Lakehouse-Fall) |
| `dwg sandbox up --model <X.SemanticModel> --data <ordner> --workspace <ws> [--lakehouse <name>] [--plan\|--yes] [--json]` | | Lakehouse, Laden, Modell auf Sandbox, Plan wie `dwg deploy` |
| `dwg sandbox swap --model <X.SemanticModel> --to sandbox\|real (--endpoint <sql> --database <id> \| --folder <pfad>)` | | Verbindung im Modell tauschen (lokal) |

Exit-Codes wie überall: 0 gut, 1 Befunde oder Abbruch, 2 Aufruf- oder Lesefehler.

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
  }
}
```

- `kind`: `date` bei `dataCategory: Time` oder Name Kalender/Calendar/Date mit Datumsschlüssel; `fact`, wenn die
  Tabelle auf der n-Seite von mindestens einer Beziehung steht und Zahlenspalten hat; `bridge` bei n:m; `parameter`
  für Feldparameter/What-if (`NAMEOF`, `GENERATESERIES`); `calculated` für berechnete Tabellen und Calculation Groups
  (werden nicht generiert, nur gelistet); sonst `dimension`.
- `usage` kommt aus den Measure-Ausdrücken (nur TMDL): `SUM/AVERAGE/MIN/MAX/SUMX(…, 'T'[C])` → `aggregated`;
  Literale in Filtern `'T'[C] = "x"`, `'T'[C] IN {"x","y"}`, `TREATAS({"x"}, 'T'[C])` → `requiredValues` (ohne diese
  Werte bleiben Measures leer); `'T'[C] = TRUE()` → `filteredBool`. Dieselbe Auswertung auf RLS-Filtern landet nicht
  in schema.json, sondern als Befund in `scan`.
- Lakehouse-Fall: `entity` = Tabellenname, `name` = Tabellenname, Beziehungen `inferred: true` nach Schlüsselnamen
  (Spalte `XyzID`/`XyzKey`/`Xyz_id` in Tabelle A, gleiche Spalte eindeutig als Schlüssel in Tabelle B; Datumsspalte
  einer Faktentabelle → Datumstabelle).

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
  _Sandbox.csv                     eine Zeile: Hinweis „synthetische Daten“, Seed, Zeitpunkt der Schema-Datei (Hash)
  dataset.mjs                      export const model = { fact, tables: { <Modellname>: { columns, rows } }, relationships, measures }
                                   (Format wie app/test/datasets/showcase.mjs; measures nur mit --model, sonst {})
  control.json                     Zeilen je Tabelle, Summen je Zahlenspalte, Summen je Jahr für Fakten
```

`dataset.mjs` lädt `tables/*.csv` nicht, sondern enthält die Zeilen als JSON-Import (`with { type: "json" }` auf
`data/<name>.json`, wie beim Showcase), damit `dwg scale snapshot --data` und der Harness ihn direkt nutzen.

## Tausch

- Direct Lake: das Modell bleibt gleich, nur `expression DatabaseQuery` (`Sql.Database("<endpoint>", "<id>")` oder
  `AzureStorage.DataLake`) zeigt auf das Sandbox-Lakehouse bzw. das echte. `swap --to sandbox` sichert beim ersten
  Wechsel die ursprüngliche Verbindung lokal in `<X.SemanticModel>/.dwg-sandbox.json` (gehört in `.gitignore`);
  `swap --to real` ohne weitere Angaben stellt sie wieder her, `--endpoint/--database` gehen vor.
- Import (Power BI ohne Fabric): Partitionen lesen über den Parameter `SandboxFolder` die CSV; `swap --to real`
  schreibt die ursprünglichen Partitionen zurück, die `model`/`up` vorher in `.dwg-sandbox.json` gesichert hat.
- Kennzeichnung: Tabelle `_Sandbox` (ausgeblendet) im Modell solange `target: sandbox`; `swap --to real` entfernt sie.
  `dwg deploy` warnt, wenn ein Modell mit `_Sandbox` in einen Workspace ohne „sandbox“ im Namen geht.

## Einstellungen (Block "sandbox")

Vorgaben, dann `--config <datei>` oder `DWG_PROFILE` (Ordner mit `profile.json` oder Datei; gelesen wird der Block
`sandbox`, sonst die ganze Datei), dann Flags. Eigene CLIs auf dwg rufen `main(argv, { settings })` mit einem Objekt.

```json
{
  "sandbox": {
    "data": { "locale": "de", "seed": 1882, "from": "2025-01", "to": "2026-12", "actualTo": "2026-08",
              "years": null, "rows": { "Fakten": 60000 }, "rowsPerFact": null, "maxRows": 200000 },
    "neverGenerateFrom": ["'Kunde'[IBAN]"],
    "scan": { "failOn": "red", "allow": ["META_GUID"] },
    "model": { "mode": "directlake" },
    "up": { "workspace": "Finance Sandbox", "lakehouse": null, "allowAnyWorkspace": false }
  }
}
```

- `years` gilt, wenn `from`/`to` fehlen (letzte n Kalenderjahre bis heute). `rowsPerFact` gilt für jede Faktentabelle
  ohne eigenen Wert in `rows`. `locale` `de-DE` wird zu `de`.
- `neverGenerateFrom`: Literale dieser Spalten aus DAX fallen aus schema.json, die Spalten bleiben im Profil leer
  (Schlüssel ausgenommen).
- `scan.allow`: diese Befundcodes werden Hinweise. `scan.failOn: "yellow"` wirkt wie `--strict`.
