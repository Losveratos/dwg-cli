// dwg sandbox schema ohne fab und ohne Netz:
//   1. DAX-Leser: Strings, 'Tabellen', [Spalten], Kommentare, Aggregationen, Pflichtwerte, Wahrheitswerte
//   2. TMDL: Showcase (15 Tabellen, kind, Beziehungen, Sortierung, usage, nichts Geheimes im Text), Demo-Modell
//      (Parameter, Calculation Group, berechneter Kalender, functions.tmdl), Kardinalität und Filterrichtung
//   3. Lakehouse über Runner-Attrappe: JSON-Ausgabe, Textausgabe, Lakehouse mit Schemas, Beziehungen abgeleitet
//   4. Notebook-Export (schema_export.py) und inferRelationships direkt (Schlüssel in jeder Schreibweise)
//   5. neverGenerateFrom zentral auflösen, maskDax, Spark-Typen ohne CSV-Form
//
//   node sandbox/test/schema.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeDax, tokenizeDax, readSchemaFromTmdl, readSchemaFromLakehouse, readSchemaFromExport, inferRelationships,
    parseTableSchema, parseLs, sparkType, unsupportedSpark, maskDax, keyStem, resolveNeverGenerate, applyNeverToSchema, requiredSummary } from "../lib/schema.mjs";
import { UsageError } from "../lib/errors.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SHOW = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const DEMO = path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel");
const LEAKY = path.join(HERE, "fixtures", "leaky.SemanticModel");

let n = 0, failed = 0;
const pending = [];
const ok = (label, fn) => pending.push([label, fn]);
const kinds = s => Object.fromEntries(s.tables.map(t => [t.name, t.kind]));
const rel = r => `${r.from.join(".")}>${r.to.join(".")}${r.active ? "" : " (inaktiv)"}`;

// ---- 1 · DAX
ok("DAX: Tokens mit Strings, maskierten Namen und Kommentaren", () => {
    const t = tokenizeDax(`CALCULATE ( SUM ( 'It''s'[A]]B] ), "x "" [y]" ) // 'Fake'[Z] = "nein"\n/* 'Fake'[Q] */ -- Kalender[Ist]`);
    assert.deepEqual(t.filter(x => x.t === "ref").map(x => [x.table, x.column]), [["It's", "A]B"]]);
    assert.deepEqual(t.filter(x => x.t === "str").map(x => x.v), ['x " [y]']);
    // T[C] nur direkt aneinander, RETURN [x] ist kein Verweis
    assert.deepEqual(tokenizeDax("VAR a = 1 RETURN [x] + Kalender[Ist]").filter(x => x.t === "ref").map(x => x.table), ["Kalender"]);
});
ok("DAX: Aggregationen, Pflichtwerte (=, IN, TREATAS, umgekehrt), Wahrheitswerte", () => {
    const a = analyzeDax(`
        VAR s = SUMX ( VALUES ( 'Konto'[ID] ), 'Fakten'[Menge] * 'Fakten'[Preis] )
        RETURN CALCULATE ( SUM ( Fakten[AC] ) + AVERAGEX ( VALUES ( 'K'[P] ), CALCULATE ( MAX ( 'Fakten'[FY] ) ) ),
            'Konto'[L1] = "Umsatz", "Kosten" = 'Konto'[L2], 'Kunde'[Kanal] IN { "Handel", "Export" },
            TREATAS ( { "PL1" }, 'Szenario'[Code] ), TREATAS ( { ( "DE", 2025 ) }, 'Markt'[Land], 'Markt'[Jahr] ),
            'Kalender'[Ist] = TRUE (), 'Kalender'[Offen], KEEPFILTERS ( 'Kalender'[Jahr] = 2026 ),
            'Konto'[L3] = "a" & "b", 'Konto'[L4] <> "nicht" )`);
    assert.deepEqual(a.aggregated.map(x => `${x.fn} ${x.table}.${x.column}`),
        ["SUMX Fakten.Menge", "SUMX Fakten.Preis", "SUM Fakten.AC", "MAX Fakten.FY"]);
    assert.deepEqual(a.required.map(x => `${x.table}.${x.column}=${x.value}`),
        ["Konto.L1=Umsatz", "Konto.L2=Kosten", "Kunde.Kanal=Handel", "Kunde.Kanal=Export", "Szenario.Code=PL1", "Markt.Land=DE", "Markt.Jahr=2025", "Kalender.Jahr=2026"]);
    assert.deepEqual(a.bools.map(x => x.column), ["Ist"]);
    assert.deepEqual(a.boolCandidates.map(x => x.column), ["Offen"]);
});
ok("DAX: SELECTEDVALUE, SWITCH, FILTER mit [Spalte], NOT … IN, <> und CONTAINSSTRING binden Werte; Pflichtwerte nur, wo verlangt", () => {
    const a = analyzeDax(`
        IF ( SELECTEDVALUE ( 'Kunde'[Region] ) = "Nord", 1,
            SWITCH ( SELECTEDVALUE ( Konto[L1] ), "Umsatz", 1, "Kosten", 2, 0 ) )
        + CALCULATE ( 1, FILTER ( ALL ( 'Kunde' ), [Kanal] = "Online" ), FILTER ( Produkt, [Marke] IN { "Nova" } ),
            NOT 'Kunde'[Typ] IN { "Intern" }, NOT ( 'Kunde'[Land] = "XX" ), 'Kunde'[Status] <> "alt",
            "Gold" IN VALUES ( 'Kunde'[Stufe] ), CONTAINSSTRING ( 'Kunde'[Name], "GmbH" ), 'Kunde'[Offen] )`);
    assert.deepEqual(a.required.map(x => `${x.table}.${x.column}=${x.value}`),
        ["Kunde.Region=Nord", "Konto.L1=Umsatz", "Konto.L1=Kosten", "Kunde.Kanal=Online", "Produkt.Marke=Nova", "Kunde.Stufe=Gold"]);
    assert.deepEqual(a.literals.map(l => `${l.column ?? "-"}=${l.value}`),
        ["Region=Nord", "L1=Umsatz", "L1=Kosten", "Kanal=Online", "Marke=Nova", "Typ=Intern", "Land=XX", "Status=alt", "Stufe=Gold", "Name=GmbH"]);
    assert.deepEqual(a.boolCandidates.map(x => x.column), ["Offen"], "[Spalte] in FILTER ist kein Wahrheitswert-Kandidat");
});
ok("maskDax: Kommentare weg, Literale gesperrter Spalten ersetzt (auch ungebunden), Rest unverändert", () => {
    const e = `CALCULATE ( [Umsatz], 'Kunde'[Name] = "Brauhaus Muster GmbH" ) // nur der eine\n + IF ( "Brauhaus Muster GmbH" = "x", 1 ) /* Notiz */ + CALCULATE ( [U], Konto[L1] = "Umsatz" ) -- Ende`;
    const m = maskDax(e, [{ table: "kunde", column: "NAME" }]);
    assert.equal(m, `CALCULATE ( [Umsatz], 'Kunde'[Name] = "gesperrt" )\n + IF ( "gesperrt" = "x", 1 )   + CALCULATE ( [U], Konto[L1] = "Umsatz" )`);
    assert.equal(maskDax(`SUM ( 'F'[A] ) // x`), "SUM ( 'F'[A] )");
    assert.deepEqual(tokenizeDax("1 // a\n/* b */", { comments: true }).filter(t => t.t === "comment").map(t => t.v), ["// a", "/* b */"]);
});
ok("Typen: Spark/Delta → dataType", () => {
    const m = { string: "string", long: "int64", bigint: "int64", int: "int64", short: "int64", byte: "int64", tinyint: "int64", double: "double", float: "double",
        "decimal(18,2)": "decimal", timestamp: "dateTime", timestamp_ntz: "dateTime", date: "dateTime", boolean: "boolean", LongType: "int64", "DecimalType(10,0)": "decimal" };
    for (const [k, v] of Object.entries(m)) { assert.equal(sparkType(k), v, k); }
    assert.equal(sparkType("array<string>"), null);
    for (const [t, v] of [["array<string>", "array"], ["struct<a:int>", "struct"], ["map<string,int>", "map"], ["binary", "binary"], ["BinaryType", "binary"], ["string", null], ["decimal(18,2)", null]]) {
        assert.equal(unsupportedSpark(t), v, t);
    }
});

// ---- 2 · TMDL
ok("TMDL Showcase: 15 Tabellen, kind, Beziehungen wie relationships.tmdl, Sortierung, Quelle", () => {
    const s = readSchemaFromTmdl(SHOW);
    assert.equal(s.schemaVersion, 1);
    assert.deepEqual(s.source, { kind: "tmdl", name: "ZlatyLev Showcase" });
    assert.equal(s.tables.length, 15);
    const k = kinds(s);
    assert.equal(k.Kalender, "date");
    for (const f of ["Fakten", "Bilanz", "Cashflow", "Liquiditaet", "Markt", "Rendite"]) { assert.equal(k[f], "fact", f); }
    for (const d of ["Konto", "Kunde", "Produkt", "Bilanzkonto", "Cashflowkonto", "Liquiditaetsart", "Marktsegment", "Renditekonto"]) { assert.equal(k[d], "dimension", d); }
    const kal = s.tables.find(t => t.name === "Kalender");
    assert.equal(kal.isDateTable, true);
    assert.equal(kal.entity, "kalender");
    assert.deepEqual(s.relationships.map(rel), [
        "Fakten.Datum>Kalender.Datum", "Fakten.KontoID>Konto.KontoID", "Fakten.KundeID>Kunde.KundeID", "Fakten.ProduktID>Produkt.ProduktID",
        "Bilanz.Datum>Kalender.Datum", "Bilanz.KontoID>Bilanzkonto.KontoID", "Cashflow.Datum>Kalender.Datum", "Cashflow.KontoID>Cashflowkonto.KontoID",
        "Liquiditaet.Datum>Kalender.Datum", "Liquiditaet.ArtID>Liquiditaetsart.ArtID", "Markt.Datum>Kalender.Datum", "Markt.SegmentID>Marktsegment.SegmentID",
        "Rendite.KontoID>Renditekonto.KontoID"]);
    assert.ok(s.relationships.every(r => r.cardinality === "manyToOne" && r.active && !r.inferred));
    const kanal = s.tables.find(t => t.name === "Kunde").columns.find(c => c.name === "Kanal");
    assert.equal(kanal.sortBy, "Kanal Sort");
    const sort = s.tables.find(t => t.name === "Kunde").columns.find(c => c.name === "Kanal Sort");
    assert.deepEqual([sort.sourceColumn, sort.dataType, sort.hidden], ["KanalSort", "int64", true]);
    assert.equal(s.tables.find(t => t.name === "Kunde").columns.find(c => c.name === "KundeID").isKey, true);
    assert.equal(kal.columns.find(c => c.name === "Datum").formatString, "dd.MM.yyyy");
    assert.equal(s.measures.length, 83);
    assert.deepEqual(s.measures[0], { table: "Bilanz", name: "Bilanz AC" });
});
ok("TMDL Showcase: usage (SUM über 'Fakten'[AC], Pflichtwerte, Kalender[Ist])", () => {
    const s = readSchemaFromTmdl(SHOW);
    assert.ok(s.usage.aggregated.some(a => a.table === "Fakten" && a.column === "AC" && a.fn === "SUM"));
    assert.ok(!s.usage.aggregated.some(a => a.column === "FC_FY" && a.fn === "AVERAGEX"), "SUM in AVERAGEX zählt nur einmal");
    assert.deepEqual(s.usage.filteredBool, [{ table: "Bilanz", column: "Stichtag" }, { table: "Kalender", column: "Ist" }]);
    const req = Object.fromEntries(s.usage.requiredValues.map(r => [`${r.table}.${r.column}`, r.values]));
    assert.deepEqual(req["Konto.L1"], ["Nettoumsatz", "Wareneinsatz"]);
    assert.deepEqual(req["Konto.Bereich"], ["Kosten"]);
    assert.deepEqual(req["Liquiditaetsart.Fluss"], ["stock"]);
});
ok("TMDL Showcase: schema.json ohne Ausdrücke, Beschreibungen, Server; deterministisch", () => {
    const text = JSON.stringify(readSchemaFromTmdl(SHOW), null, 2);
    for (const bad of ["Sql.Database", "CALCULATE", "KEEPFILTERS", "sql-endpoint", "datawarehouse", "00000000-0000", "lineageTag", "Vorzeichen", "displayFolder", "annotation", "DatabaseQuery"]) {
        assert.ok(!text.includes(bad), `${bad} steht in schema.json`);
    }
    assert.equal(JSON.stringify(readSchemaFromTmdl(SHOW), null, 2), text);
});
ok("TMDL Demo-Modell: liest ohne Fehler, Parameter, Calculation Group, berechneter Kalender, Fakten", () => {
    const s = readSchemaFromTmdl(DEMO);
    const k = kinds(s);
    assert.equal(s.tables.length, 16);
    assert.equal(k.Calender, "date");
    assert.equal(s.tables.find(t => t.name === "Calender").calculatedTable, true);
    assert.equal(k.Parameter, "parameter");
    assert.equal(k["Parameter Tree"], "parameter");
    assert.equal(k["GuV Bruecke"], "calculated");
    for (const f of ["Sales Demo", "fact-guv", "fact-klima"]) { assert.equal(k[f], "fact", f); }
    for (const d of ["dim-jahr", "dim-konten", "dim-kpi", "dim-markt", "dim-ort", "dim-produkt", "dim-szenario", "gantt_demo_daten", "guv_wasserfall_demo"]) { assert.equal(k[d], "dimension", d); }
    // Beziehung mit Tabellenname in Anführungszeichen
    assert.ok(s.relationships.some(r => rel(r) === "Sales Demo.Date>Calender.Date"));
    // berechnete Spalte ohne Datentyp, Calculation-Group-Spalte mit eigener Quellspalte
    const filter = s.tables.find(t => t.name === "Sales Demo").columns.find(c => c.name === "Filter");
    assert.deepEqual([filter.calculated, filter.sourceColumn, filter.dataType], [true, null, "string"]);
    assert.equal(s.tables.find(t => t.name === "GuV Bruecke").columns.find(c => c.name === "Position").sourceColumn, "Name");
    // Pflichtwerte aus Measures und Calculation Items
    const kpi = s.usage.requiredValues.find(r => r.table === "Sales Demo" && r.column === "KPI");
    assert.ok(kpi.values.includes("Revenue") && kpi.values.includes("Cost"));
    const text = JSON.stringify(s);
    for (const bad of ["dwg-demo", "githubusercontent", "Csv.Document", "SELECTEDMEASURE", "NAMEOF"]) { assert.ok(!text.includes(bad), bad); }
});
ok("TMDL: Kardinalität 1:n gedreht, isActive, crossFilteringBehavior, Schlüssel der 1-Seite", () => {
    const s = readSchemaFromTmdl(LEAKY);
    assert.deepEqual(s.relationships.map(r => [rel(r), r.cardinality, r.crossFilter]), [
        ["Fakten.Datum>Kalender.Datum", "manyToOne", "single"],
        ["Fakten.KundeID>Kunde.KundeID", "manyToOne", "both"],
        ["Fakten.Lieferdatum>Kalender.Datum (inaktiv)", "manyToOne", "single"]]);
    assert.equal(s.tables.find(t => t.name === "Kunde").columns.find(c => c.name === "KundeID").isKey, true);
    assert.deepEqual(kinds(s), { Fakten: "fact", Kalender: "date", Kunde: "dimension" });
    assert.ok(!JSON.stringify(s).includes("database.windows.net"));
});

// ---- 3 · Lakehouse
const LAKE = {
    kalender: [["Datum", "date"], ["Jahr", "int"], ["Monat", "int"], ["Ist", "boolean"]],
    kunde: [["KundeID", "string"], ["Kunde", "string"], ["Kanal", "string"]],
    produkt: [["ProduktID", "string"], ["Produkt", "string"]],
    konto: [["KontoID", "string"], ["L1", "string"]],
    bilanzkonto: [["KontoID", "string"], ["Konto", "string"]],
    fakten: [["Datum", "date"], ["KundeID", "string"], ["ProduktID", "string"], ["KontoID", "string"], ["AC", "decimal(18,2)"], ["PY", "double"], ["Menge", "long"]],
    bilanz: [["Datum", "timestamp_ntz"], ["KontoID", "string"], ["AC", "double"]],
};
const EXPECTED_RELS = ["bilanz.KontoID>bilanzkonto.KontoID", "fakten.KontoID>konto.KontoID", "fakten.KundeID>kunde.KundeID", "fakten.ProduktID>produkt.ProduktID",
    "bilanz.Datum>kalender.Datum", "fakten.Datum>kalender.Datum"];

/** Runner-Attrappe für fab: json (mit --output_format json) oder Text (Option unbekannt), optional Schema dbo */
function fakeFab({ json, schemaDir = false }) {
    const calls = [];
    const runner = async ({ tool, cmd, args }) => {
        calls.push([tool, cmd, ...args].join(" "));
        const wantsJson = args.includes("--output_format");
        if (wantsJson && !json) { return { code: 2, stdout: "", stderr: "fab: error: unrecognized arguments: --output_format json" }; }
        const a = args.filter(x => x !== "--output_format" && x !== "json");
        const p = a[a.length - 1].split("/Tables")[1] ?? "";
        const parts = p.split("/").filter(Boolean);
        if (a[0] === "ls") {
            let names;
            if (parts.length === 0) { names = schemaDir ? ["dbo"] : Object.keys(LAKE); }
            else if (schemaDir && parts[0] === "dbo" && parts.length === 1) { names = Object.keys(LAKE); }
            else { return { code: 1, stdout: "", stderr: "[NotFound] Pfad nicht gefunden" }; }
            return json ? { code: 0, stdout: JSON.stringify({ status: "Success", command: "ls", result: { data: names.map(name => ({ name })) } }), stderr: "" }
                : { code: 0, stdout: `${names.join("\n")}\n`, stderr: "" };
        }
        if (a[0] === "table" && a[1] === "schema") {
            const name = schemaDir ? (parts[0] === "dbo" ? parts[1] : null) : parts[0];
            const cols = LAKE[name];
            if (!cols) { return { code: 1, stdout: "", stderr: `[NotFound] ${p} ist keine Tabelle` }; }
            if (json) { return { code: 0, stdout: JSON.stringify({ status: "Success", result: { data: cols.map(([n, t]) => ({ name: n, type: t, nullable: true })) } }), stderr: "" }; }
            const w = Math.max(4, ...cols.map(c => c[0].length));
            const lines = [`${"name".padEnd(w)}  type`, `${"-".repeat(w)}  ${"-".repeat(14)}`, ...cols.map(([nn, t]) => `${nn.padEnd(w)}  ${t}`)];
            return { code: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
        }
        return { code: 1, stdout: "", stderr: "unbekannt" };
    };
    return { runner, calls };
}

function checkLake(s, kind) {
    assert.equal(s.schemaVersion, 1);
    assert.deepEqual(s.source, { kind, name: "Gold" });
    assert.deepEqual(s.tables.map(t => t.name), ["bilanz", "bilanzkonto", "fakten", "kalender", "konto", "kunde", "produkt"]);
    assert.ok(s.tables.every(t => t.entity === t.name));
    assert.deepEqual(kinds(s), { bilanz: "fact", bilanzkonto: "dimension", fakten: "fact", kalender: "date", konto: "dimension", kunde: "dimension", produkt: "dimension" });
    assert.equal(s.tables.find(t => t.name === "kalender").isDateTable, false, "kein dataCategory im Lakehouse");
    assert.deepEqual(s.relationships.map(rel), EXPECTED_RELS);
    assert.ok(s.relationships.every(r => r.inferred && r.cardinality === "manyToOne"));
    const f = Object.fromEntries(s.tables.find(t => t.name === "fakten").columns.map(c => [c.name, c.dataType]));
    assert.deepEqual(f, { Datum: "dateTime", KundeID: "string", ProduktID: "string", KontoID: "string", AC: "decimal", PY: "double", Menge: "int64" });
    assert.equal(s.tables.find(t => t.name === "bilanz").columns[0].dataType, "dateTime");
    assert.equal(s.tables.find(t => t.name === "kunde").columns[0].isKey, true);
    assert.equal(s.tables.find(t => t.name === "kalender").columns[0].isKey, true);
    assert.deepEqual(s.measures, []);
    assert.deepEqual(s.usage, { aggregated: [], requiredValues: [], filteredBool: [] });
}

ok("Lakehouse: fab mit JSON-Ausgabe, Beziehungen und Datumstabelle abgeleitet", async () => {
    const { runner, calls } = fakeFab({ json: true });
    const s = await readSchemaFromLakehouse({ workspace: "Vertrieb.Workspace", lakehouse: "Gold", runner });
    checkLake(s, "lakehouse");
    assert.equal(calls[0], "fab fab ls Vertrieb.Workspace/Gold.Lakehouse/Tables --output_format json");
    assert.ok(calls.includes("fab fab table schema Vertrieb.Workspace/Gold.Lakehouse/Tables/fakten --output_format json"));
});
ok("Lakehouse: fab ohne JSON-Option (Textausgabe als Tabelle), danach nur noch Text", async () => {
    const { runner, calls } = fakeFab({ json: false });
    const s = await readSchemaFromLakehouse({ workspace: "Vertrieb", lakehouse: "Gold.Lakehouse", runner });
    checkLake(s, "lakehouse");
    assert.equal(calls.filter(c => c.includes("--output_format")).length, 1);
});
ok("Lakehouse mit Schemas: Tables/dbo/<t>, Schema in der Tabelle", async () => {
    const { runner } = fakeFab({ json: false, schemaDir: true });
    const s = await readSchemaFromLakehouse({ workspace: "Vertrieb", lakehouse: "Gold", runner });
    checkLake(s, "lakehouse");
    assert.ok(s.tables.every(t => t.schema === "dbo"));
});
ok("Lakehouse: fab ls scheitert → Fehler mit ganzer Ausgabe", async () => {
    const runner = async () => ({ code: 1, stdout: "", stderr: "[Unauthorized] Anmeldung fehlt\nRequest Id: 1" });
    await assert.rejects(readSchemaFromLakehouse({ workspace: "W", lakehouse: "L", runner }), /Anmeldung fehlt[\s\S]*Request Id/);
});
ok("fab-Ausgaben: Rahmen-Tabelle, Spark-Baum, ls mit Kopfzeile", () => {
    const box = "┌──────┬────────────┐\n│ name │ type       │\n├──────┼────────────┤\n│ ID   │ bigint     │\n│ Wert │ decimal(10,2) │\n└──────┴────────────┘";
    assert.deepEqual(parseTableSchema(box), [{ name: "ID", type: "bigint" }, { name: "Wert", type: "decimal(10,2)" }]);
    assert.deepEqual(parseTableSchema("root\n |-- ID: long (nullable = true)\n |-- Wert: decimal(10,2) (nullable = true)"),
        [{ name: "ID", type: "long" }, { name: "Wert", type: "decimal(10,2)" }]);
    assert.deepEqual(parseLs("name\n----\nkunde\nfakten/\n"), ["kunde", "fakten"]);
});

// ---- 4 · Export und inferRelationships
ok("Export: JSON aus schema_export.py", () => {
    const obj = { format: "dwg-sandbox-export", exportVersion: 1, lakehouse: "Gold",
        tables: Object.entries(LAKE).map(([name, cols]) => ({ schema: null, name, columns: cols.map(([nn, t]) => ({ name: nn, type: t === "long" ? "bigint" : t, nullable: true })) })) };
    checkLake(readSchemaFromExport(obj), "export");
    assert.throws(() => readSchemaFromExport({ tables: "x" }), /tables/);
    assert.throws(() => readSchemaFromExport({ exportVersion: 2, tables: [] }), /Exportversion 2/);
});
ok("inferRelationships: snake_case, Plural, generische ID, mehrere Datumsspalten", () => {
    const T = (name, cols) => ({ name, columns: cols.map(([c, dt]) => ({ name: c, dataType: dt })) });
    const rels = inferRelationships([
        T("dim_customers", [["customer_id", "string"], ["name", "string"]]),
        T("Produkt", [["ID", "string"], ["Name", "string"]]),
        T("Date", [["Date", "dateTime"], ["Year", "int64"]]),
        T("fact_sales", [["OrderDate", "dateTime"], ["Date", "dateTime"], ["customer_id", "string"], ["ProduktID", "string"], ["Amount", "double"]]),
    ]);
    assert.deepEqual(rels.map(rel), ["fact_sales.customer_id>dim_customers.customer_id", "fact_sales.ProduktID>Produkt.ID",
        "fact_sales.Date>Date.Date", "fact_sales.OrderDate>Date.Date (inaktiv)"]);
});

ok("inferRelationships: Schlüssel in Großschrift mit Trenner (CUSTOMER_KEY, KUNDE_NR), PAID/VALID/RISK keine Schlüssel", () => {
    assert.equal(keyStem("CUSTOMER_KEY"), "CUSTOMER");
    assert.equal(keyStem("KUNDE_NR"), "KUNDE");
    assert.equal(keyStem("kunde_id"), "kunde");
    assert.equal(keyStem("KundeID"), "Kunde");
    assert.equal(keyStem("CustomerKey"), "Customer");
    for (const c of ["PAID", "VALID", "RISK", "Valid", "Risk", "Paid", "ID", "customerid"]) { assert.equal(keyStem(c), null, c); }
    const T = (name, cols) => ({ name, columns: cols.map(([c, dt]) => ({ name: c, dataType: dt })) });
    const rels = inferRelationships([
        T("DIM_CUSTOMER", [["CUSTOMER_KEY", "int64"], ["NAME", "string"]]),
        T("Kunde", [["KUNDE_NR", "string"], ["Name", "string"]]),
        T("FACT_SALES", [["CUSTOMER_KEY", "int64"], ["kunde_nr", "string"], ["PAID", "double"], ["VALID", "boolean"], ["RISK", "string"], ["AMOUNT", "double"]]),
        T("Risiko", [["ID", "string"], ["Wert", "double"]]),
    ]);
    assert.deepEqual(rels.map(rel), ["FACT_SALES.CUSTOMER_KEY>DIM_CUSTOMER.CUSTOMER_KEY", "FACT_SALES.kunde_nr>Kunde.KUNDE_NR"]);
});
ok("Export: array/struct/map/binary werden Notiz und nicht erzeugt", () => {
    const s = readSchemaFromExport({ format: "dwg-sandbox-export", exportVersion: 1, tables: [{ name: "fakten", columns: [
        { name: "ID", type: "bigint" }, { name: "Tags", type: "array<string>" }, { name: "Meta", type: "struct<a:int>" }, { name: "Bild", type: "binary" }] }] });
    const cols = Object.fromEntries(s.tables[0].columns.map(c => [c.name, c.unsupported ?? null]));
    assert.deepEqual(cols, { ID: null, Tags: "array", Meta: "struct", Bild: "binary" });
    assert.equal(s.notes.length, 3);
    assert.match(s.notes[0], /'fakten'\[Tags\]: Typ array, wird nicht erzeugt/);
    assert.throws(() => readSchemaFromExport({ tables: "x" }), UsageError, "Lesefehler → Exit 2");
});
ok("neverGenerateFrom: einmal auflösen (Groß-/Kleinschreibung egal), unbekannt oder Text → UsageError; Schema ohne Pflichtwerte", () => {
    const s = readSchemaFromTmdl(LEAKY);
    const refs = resolveNeverGenerate(s, ["kunde[betreuer]", "'Kunde'[KundeID]", "'KUNDE'[Betreuer]"]);
    assert.deepEqual(refs, [{ table: "Kunde", column: "Betreuer", key: false }, { table: "Kunde", column: "KundeID", key: true }]);
    assert.throws(() => resolveNeverGenerate(s, "'Kunde'[Betreuer]"), UsageError);
    assert.throws(() => resolveNeverGenerate(s, ["'Kunde'[Fehlt]"]), /Spalte \[Fehlt\] gibt es in 'Kunde' nicht/);
    assert.throws(() => resolveNeverGenerate(s, ["'Fehlt'[X]"]), /Tabelle 'Fehlt'/);
    assert.throws(() => resolveNeverGenerate(s, ["Kunde.Betreuer"]), /Form 'Tabelle'\[Spalte\]/);
    assert.deepEqual(resolveNeverGenerate(s, undefined), []);
    const { schema, dropped } = applyNeverToSchema(s, ["kunde[betreuer]"]);
    assert.deepEqual(dropped, ["'Kunde'[Betreuer]"]);
    assert.ok(!schema.usage.requiredValues.some(r => r.column === "Betreuer"));
    assert.ok(s.usage.requiredValues.some(r => r.column === "Betreuer"), "Eingabe bleibt");
    assert.deepEqual(requiredSummary(s), { values: 4, columns: 3 });
});

for (const [label, fn] of pending) {
    try { await fn(); n++; console.log(`  ok   ${label}`); }
    catch (e) { failed++; console.log(`  FEHL ${label}\n       ${String(e.stack ?? e.message).split("\n").slice(0, 6).join("\n       ")}`); process.exitCode = 1; }
}
console.log(failed ? `\nSandbox-Schema: ${failed} Fehler` : `\nSandbox-Schema: ${n}/${n} grün`);
