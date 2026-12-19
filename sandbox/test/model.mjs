// dwg sandbox model: TMDL aus schema.json (Gold-Lakehouse), ohne te.
//   1. UUID v5 wie im Showcase (gen_model.py), Namen und M-Typen
//   2. Direct Lake: Dateien, Rundlauf über readModel (pbip) und readModelTree (model), Partitionen, Measures, Ausblenden
//   3. Import: Parameter SandboxFolder, CSV-Partitionen mit Typumwandlung
//   4. model check läuft (darf Gelb/Rot zeigen), deterministisch, Sonderfälle (berechnet, Namenskonflikt, usage)
//   5. writeModel: nur in leere Ordner, mit force überschreiben und alte Tabellen entfernen
//
//   node sandbox/test/model.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildModel, writeModel, uuid5, q, scenarioSuffix, SANDBOX_TABLE } from "../lib/model.mjs";
import { readModel } from "../../pbip/lib/tmdl.mjs";
import { readModelTree, parseTmdl } from "../../model/lib/read.mjs";
import { modelCheck } from "../../model/lib/check.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GOLD = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "gold.schema.json"), "utf8"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-model-test-"));
process.on("exit", () => fs.rmSync(TMP, { recursive: true, force: true }));
const clone = o => JSON.parse(JSON.stringify(o));

let n = 0, failed = 0;
const pending = [];
const ok = (label, fn) => pending.push([label, fn]);
const write = (name, files) => { const d = path.join(TMP, `${name}.SemanticModel`); writeModel(d, files); return d; };

// ---- 1 · Hilfen
ok("uuid5 wie Pythons uuid.uuid5(NAMESPACE_URL, …): lineageTags des Showcase", () => {
    assert.equal(uuid5("ZlatyLev Showcase/Kalender/"), "c77a0b0f-3578-5da3-afe3-a0c27fcbe7f6");
    assert.equal(uuid5("ZlatyLev Showcase/Kalender/Datum"), "2bb0a39e-e4f9-5339-a0b9-af1f3b136c07");
    assert.equal(uuid5("ZlatyLev Showcase/DatabaseQuery"), "039e36a7-c515-5b29-94bf-e17a47252573");
});
ok("Namen: einfache ohne, sonst in Hochkommas; Szenario-Suffixe", () => {
    assert.equal(q("Kunde"), "Kunde");
    assert.equal(q("Kanal Sort"), "'Kanal Sort'");
    assert.equal(q("O'Brien"), "'O''Brien'");
    assert.equal(q("Brückentyp"), "'Brückentyp'");
    assert.deepEqual(["Umsatz_AC", "Hektoliter PY", "UmsatzPL", "PL_FY", "Plan", "Rabatt", "Ist", "Liste"].map(scenarioSuffix), ["AC", "PY", "PL", "FY", "Plan", null, "Ist", null]);
});

// ---- 2 · Direct Lake
const dl = buildModel(GOLD);
const DL = write("dl", dl.files);
ok("Direct Lake: Dateien wie im Showcase", () => {
    assert.deepEqual(Object.keys(dl.files).sort(), [".platform", "definition.pbism", "definition/database.tmdl", "definition/expressions.tmdl", "definition/model.tmdl",
        "definition/relationships.tmdl", "definition/tables/_Sandbox.tmdl", "definition/tables/fakten.tmdl", "definition/tables/kalender.tmdl",
        "definition/tables/kunde.tmdl", "definition/tables/produkt.tmdl"]);
    assert.equal(JSON.parse(dl.files[".platform"]).metadata.displayName, "Gold Vertrieb");
    assert.match(dl.files["definition/model.tmdl"], /^model Model\n\tculture: de-DE\n\tdefaultPowerBIDataSourceVersion: powerBI_V3\n\tdiscourageImplicitMeasures\n\nref table kalender\nref table kunde\nref table produkt\nref table fakten\nref table _Sandbox\n$/);
    assert.match(dl.files["definition/expressions.tmdl"], /^expression DatabaseQuery =\n\t\tlet\n\t\t\tdatabase = Sql\.Database\("<sql-endpoint>", "<lakehouse-id>"\)\n\t\tin\n\t\t\tdatabase\n\tlineageTag: [0-9a-f-]{36}\n$/);
    assert.ok(Object.entries(dl.files).filter(([f]) => f.endsWith(".tmdl")).every(([, t]) => !/^ /m.test(t)), "Einrückung mit Tabs");
});
ok("Direct Lake: readModel (pbip) liest alle Tabellen, Spalten und Beziehungen", () => {
    const m = readModel(DL);
    assert.deepEqual([...m.tables.keys()].sort(), ["_Sandbox", "fakten", "kalender", "kunde", "produkt"]);
    for (const t of GOLD.tables) { assert.deepEqual([...m.tables.get(t.name).columns.keys()], t.columns.map(c => c.name), t.name); }
    assert.equal(m.tables.get("kalender").columns.get("Datum").dataType, "dateTime");
    assert.equal(m.tables.get("kunde").columns.get("Kanal").sortBy, "KanalSort");
    assert.deepEqual(m.relationships.map(r => `${r.from.join(".")}>${r.to.join(".")}`), GOLD.relationships.map(r => `${r.from.join(".")}>${r.to.join(".")}`));
    assert.deepEqual([...m.tables.get("fakten").measures].sort(), ["Menge AC", "Menge PL", "Umsatz AC", "Umsatz FC", "Umsatz PL", "Umsatz PY"]);
    assert.equal(m.tables.get("fakten").formats.get("Umsatz AC"), "#,##0");
});
ok("Direct Lake: readModelTree (Datumstabelle, Schlüssel, Sortierung, Ausblenden, summarizeBy, Partitionen)", () => {
    const m = readModelTree(DL);
    assert.equal(m.directLake, true);
    const kal = m.tables.get("kalender"), kunde = m.tables.get("kunde"), fakten = m.tables.get("fakten");
    assert.equal(kal.dataCategory, "Time");
    assert.equal(kal.columns.get("Datum").isKey, true);
    assert.equal(kal.columns.get("Monatsname").sortBy, "Monat");
    assert.equal(kal.columns.get("Monat").isHidden, false, "Sortierspalte der Datumstabelle bleibt sichtbar");
    assert.equal(kunde.columns.get("KundeID").isKey, true);
    assert.equal(kunde.columns.get("KanalSort").isHidden, true);
    assert.equal(kunde.columns.get("Kunde").summarizeBy, "none");
    assert.equal(m.tables.get("produkt").columns.get("Listenpreis").summarizeBy, "none");
    for (const c of ["Datum", "KundeID", "ProduktID", "Umsatz_AC", "Menge_PL"]) { assert.equal(fakten.columns.get(c).isHidden, true, c); }
    assert.equal(fakten.columns.get("Rabatt").isHidden, false);
    assert.equal(fakten.columns.get("Rabatt").summarizeBy, "sum");
    assert.equal(fakten.columns.get("Umsatz_AC").summarizeBy, "sum");
    assert.equal(fakten.columns.get("KundeID").summarizeBy, "none");
    assert.equal(fakten.columns.get("Umsatz_PY").sourceColumn, "Umsatz_PY");
    const ms = fakten.measures.get("Umsatz AC");
    assert.equal(ms.expr, "SUM ( 'fakten'[Umsatz_AC] )");
    assert.equal(ms.displayFolder, "Basis");
    assert.deepEqual(fakten.partitions, [{ name: "fakten", kind: "entity", mode: "directLake" }]);
    assert.equal(m.tables.get(SANDBOX_TABLE).isHidden, true);
    assert.deepEqual([...m.tables.get(SANDBOX_TABLE).columns.keys()], ["Hinweis"]);
    assert.equal(m.tables.get(SANDBOX_TABLE).partitions[0].kind, "calculated");
    const part = parseTmdl(dl.files["definition/tables/kunde.tmdl"]).children[0].children.find(c => c.type === "partition");
    assert.deepEqual([part.props.entityName, part.props.schemaName, part.props.expressionSource], ["kunde", "dbo", "DatabaseQuery"]);
    assert.match(dl.files["definition/tables/kunde.tmdl"], /\tsourceLineageTag: \[dbo\]\.\[kunde\]\n/);
});
ok("Direct Lake: Schema aus schema.json (t.schema) in Partition und sourceLineageTag, Hinweis bei Schema außer dbo", () => {
    const s = clone(GOLD);
    s.tables.find(t => t.name === "kunde").schema = "gold";
    const b = buildModel(s);
    const k = b.files["definition/tables/kunde.tmdl"];
    assert.match(k, /\t\t\tschemaName: gold\n/);
    assert.match(k, /\tsourceLineageTag: \[gold\]\.\[kunde\]\n/);
    assert.match(b.files["definition/tables/fakten.tmdl"], /\t\t\tschemaName: dbo\n/);
    assert.ok(b.notes.some(x => /'kunde' liegt im Schema „gold“.*Notebook/.test(x)));
    assert.ok(!dl.notes.some(x => /liegt im Schema/.test(x)));
});
ok("Direct Lake: Hinweise (Platzhalter, abgeleitete Beziehungen und Sortierung, scaffold)", () => {
    assert.ok(dl.notes.some(x => /Platzhalter/.test(x)));
    assert.ok(dl.notes.some(x => /fakten\.KundeID → kunde\.KundeID ist abgeleitet/.test(x)));
    assert.ok(dl.notes.some(x => /'kunde'\[Kanal\] sortiert nach KanalSort \(abgeleitet/.test(x)));
    assert.ok(dl.notes.some(x => /6 Basis-Measures.*model scaffold/.test(x)));
    assert.ok(dl.notes.every(x => !/[\u2013\u2014]/.test(x)), "keine Gedankenstriche");
});

// ---- 3 · Import
const im = buildModel(GOLD, { mode: "import", folder: "C:\\Daten\\sandbox\\", name: "Gold Import" });
const IM = write("import", im.files);
ok("Import: Parameter SandboxFolder und CSV-Partitionen mit Typumwandlung", () => {
    assert.match(im.files["definition/expressions.tmdl"], /^expression SandboxFolder = "C:\\Daten\\sandbox" meta \[IsParameterQuery=true, Type="Text", IsParameterQueryRequired=true\]\n\tlineageTag: /);
    const f = im.files["definition/tables/fakten.tmdl"];
    assert.match(f, /\tpartition fakten = m\n\t\tmode: import\n\t\tsource =\n/);
    assert.ok(f.includes('Csv.Document(File.Contents(SandboxFolder & "\\tables\\fakten.csv"), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv])'), f);
    assert.ok(f.includes("Table.PromoteHeaders(Quelle, [PromoteAllScalars=true])"));
    assert.ok(f.includes('{"Datum", type date}, {"KundeID", type text}') && f.includes('{"Positionen", Int64.Type}') && f.includes('{"Umsatz_AC", type number}') && f.includes('}, "en-US")'), f);
    assert.ok(!/sourceLineageTag/.test(f), "Import ohne sourceLineageTag");
    const m = readModelTree(IM);
    assert.equal(m.directLake, false);
    assert.equal(m.tables.get("kunde").mode, "import");
    assert.deepEqual([...readModel(IM).tables.keys()].sort(), ["_Sandbox", "fakten", "kalender", "kunde", "produkt"]);
    const b = parseTmdl(im.files["definition/tables/kalender.tmdl"]).children[0].children.find(c => c.type === "partition");
    assert.match(b.props.source, /^let\n.*\nin\nTypen$/s);
});

// ---- 4 · check, Determinismus, Sonderfälle
ok("model check läuft auf beiden Modellen (ohne Ausnahme)", async () => {
    for (const d of [DL, IM]) {
        const r = await modelCheck({ modelDir: d });
        assert.ok(Array.isArray(r.items) && r.items.length > 0);
        assert.ok(r.items.find(i => i.id === "DATE_TABLE")?.status === "green", JSON.stringify(r.items.find(i => i.id === "DATE_TABLE")));
    }
});
ok("deterministisch: gleiche Eingabe, gleiche Dateien", () => {
    assert.deepEqual(buildModel(clone(GOLD)).files, dl.files);
    assert.deepEqual(buildModel(clone(GOLD), { mode: "import", folder: "C:\\Daten\\sandbox\\", name: "Gold Import" }).files, im.files);
});
ok("Sonderfälle: berechnete Tabelle und Spalte, usage.aggregated, Namenskonflikt, Leerzeichen in Direct Lake", () => {
    const s = clone(GOLD);
    s.tables.push({ name: "Kennzahl", entity: null, kind: "calculated", isDateTable: false, hidden: false, columns: [] });
    const f = s.tables.find(t => t.name === "fakten");
    f.columns.push({ name: "Marge", sourceColumn: "Marge", dataType: "double", isKey: false, hidden: false, sortBy: null, calculated: true });
    f.columns.push({ name: "AC", sourceColumn: "AC", dataType: "double", isKey: false, hidden: false, sortBy: null, calculated: false });
    f.columns.push({ name: "Fracht Kosten", sourceColumn: "Fracht Kosten", dataType: "decimal", isKey: false, hidden: false, sortBy: null, calculated: false });
    s.usage.aggregated.push({ table: "fakten", column: "Fracht Kosten", fn: "SUM" });
    const r = buildModel(s);
    assert.ok(!("definition/tables/Kennzahl.tmdl" in r.files));
    assert.ok(r.notes.some(x => /'Kennzahl' \(calculated\) nicht angelegt/.test(x)));
    assert.ok(r.notes.some(x => /'fakten'\[Marge\] ist berechnet/.test(x)));
    assert.ok(r.notes.some(x => /Fracht Kosten.*Leerzeichen/.test(x)));
    const t = r.files["definition/tables/fakten.tmdl"];
    assert.ok(!/column Marge/.test(t));
    assert.ok(t.includes("measure 'fakten AC' = SUM ( 'fakten'[AC] )"), "Measure heißt nicht wie die Spalte");
    assert.ok(t.includes("measure 'Fracht Kosten' = SUM") === false && t.includes("measure 'Summe Fracht Kosten' = SUM ( 'fakten'[Fracht Kosten] )"), t);
    assert.throws(() => buildModel({ ...s, schemaVersion: 2 }), /Version 2/);
    assert.throws(() => buildModel(s, { mode: "dual" }), /directlake und import/);
});

// ---- 5 · writeModel
ok("writeModel: nur in leere Ordner, force überschreibt und entfernt alte Tabellen", () => {
    assert.throws(() => writeModel(DL, dl.files), /nicht leer/);
    assert.throws(() => writeModel(path.join(TMP, "ohne-endung"), dl.files), /\.SemanticModel/);
    fs.writeFileSync(path.join(DL, "definition", "tables", "alt.tmdl"), "table alt\n");
    const out = writeModel(DL, dl.files, { force: true });
    assert.equal(out.length, Object.keys(dl.files).length);
    assert.ok(!fs.existsSync(path.join(DL, "definition", "tables", "alt.tmdl")));
    assert.equal(fs.readFileSync(path.join(DL, "definition", "tables", "fakten.tmdl"), "utf8"), dl.files["definition/tables/fakten.tmdl"]);
});

for (const [label, fn] of pending) {
    n++;
    try { await fn(); console.log(`  ok  ${label}`); }
    catch (e) { failed++; console.log(`  FAIL  ${label}\n        ${String(e.stack ?? e).split("\n").slice(0, 6).join("\n        ")}`); }
}
console.log(`dwg sandbox model: ${n - failed} von ${n} ok`);
process.exit(failed ? 1 : 0);
