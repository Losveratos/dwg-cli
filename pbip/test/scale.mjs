// Unit-Tests für die gemeinsame Skala in Power BI (Paket 2.5b, pbip/lib/scale.mjs): DAX der Bericht-Measures,
// Begleitdatei, reportExtensions.json und Bindung an scaleMax/scaleVarMax in `pbip pages`, dazu die Rechnung des
// Harness (f · R aus den Termen). Ohne Browser; den Lauf mit Messung macht pbip/test/scale-run.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { addPages, newReport, registerVisual, pageLabel } from "../lib/report.mjs";
import { readModel } from "../lib/tmdl.mjs";
import {
    ANNOTATION, EXTENSION_SCHEMA, daxNumber, guardOf, measureName, readExtensions, referenceDax, scaleBindings, scaleFileOf,
    scaleMeasureDax, scaleNote, termOf, tileFingerprint, writeExtensions, readScaleFile,
} from "../lib/scale.mjs";
import { reportJobs, referenceValue, valueMax, withRoleValues } from "../lib/jobs.mjs";
import { applyNotation } from "../../notation/lib/apply.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";
import { createEngine } from "../../app/test/minidax.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const MODEL_DIR = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const TEMPLATE = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.Report");
const PBIVIZ = path.join(ROOT, "visuals", "pbiviz");
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const model = readModel(MODEL_DIR);
const { daxQuery, ROLES } = await import(pathToFileURL(path.join(ROOT, "visuals", "dist", "dwg-visuals.js")).href);
const { model: data } = await import(pathToFileURL(path.join(ROOT, "app", "test", "datasets", "showcase.mjs")).href);
const engine = createEngine(data);

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };

// Testspec: Seiten „Skala je Einheit“ und „Negative Werte“ aus specs/notation.json
const full = readJson(path.join(ROOT, "specs", "notation.json"));
const SPEC = { ...full, pages: full.pages.filter(p => ["Skala je Einheit", "Negative Werte"].includes(p.name)) };
const nspec = applyNotation(SPEC, loadCatalog(), model).spec;
const [P1, P2] = nspec.pages;
const tileOf = (page, id) => page.tiles.find(t => t.id === id);
const kinds = visual => ROLES[visual].kind;
const balanced = s => { let d = 0; for (const c of s) { d += c === "(" ? 1 : c === ")" ? -1 : 0; if (d < 0) { return false; } } return d === 0; };

/** Begleitdatei wie aus dem Snapshot, für die Seite „Negative Werte“ (Gruppe ebit + umsatz) */
function scaleFile(over = {}) {
    const fp = id => tileFingerprint(nspec, P2, tileOf(P2, id));
    return {
        version: 1, spec: "notation.json", stand: "2026-11-29",
        pages: [
            { page: pageLabel(P1), groups: [] },
            { page: pageLabel(P2), groups: [{
                group: "EUR|v|page", s: 0.0001, r: 4000000, measures: 2, converged: true, problems: [],
                tiles: {
                    ebit: { visual: "chartkitchen", fingerprint: fp("ebit"), fixed: false, max: 3000000, factor: 0.75, varMax: 500000, varFactor: 0.125, objects: { scale: { fixedMin: -173043 } } },
                    umsatz: { visual: "chartkitchen", fingerprint: fp("umsatz"), fixed: false, max: 4000000, factor: 1, varMax: null, varFactor: null, objects: null },
                    ...over,
                },
            }] },
        ],
        findings: [],
    };
}

/** Wegwerf-Bericht mit ChartKitchen 1.60 und P&L 1.10 neben dem Showcase-Modell */
function freshReport() {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-scale-unit-")), "Skala.Report");
    newReport({ out: dir, name: "Skala", modelDir: MODEL_DIR, template: TEMPLATE });
    for (const f of fs.readdirSync(PBIVIZ).filter(f => f.endsWith(".pbiviz"))) { registerVisual(dir, path.join(PBIVIZ, f)); }
    return dir;
}
const visualsOf = (dir, label) => {
    const pagesDir = path.join(dir, "definition", "pages");
    const id = readJson(path.join(pagesDir, "pages.json")).pageOrder.find(p => readJson(path.join(pagesDir, p, "page.json")).displayName === label);
    return fs.readdirSync(path.join(pagesDir, id, "visuals")).map(v => readJson(path.join(pagesDir, id, "visuals", v, "visual.json")));
};

test("Begleitdatei liegt neben der Spec: notation.json → notation.scale.json", () => {
    assert.equal(scaleFileOf("specs/notation.json"), "specs/notation.scale.json");
    assert.equal(scaleFileOf("a/b.scale.json"), "a/b.scale.json");
    assert.equal(scaleFileOf("X.JSON"), "X.scale.json");
});

test("Zahlen für DAX: Punkt, kein Exponent, höchstens 10 signifikante Stellen", () => {
    assert.equal(daxNumber(0.28646191969565965), "0.2864619197");
    assert.equal(daxNumber(17.667289621), "17.66728962");
    assert.equal(daxNumber(2), "2");
    assert.equal(daxNumber(1e-7), "0.0000001");
    assert.equal(daxNumber(1234567.891), "1234567.891");
    assert.equal(daxNumber(-0.5), "-0.5");
    assert.throws(() => daxNumber(NaN));
});

test("Term einer Kachel: Spalten mit Sortierspalte aus dem Modell, Wert-Measures in Rollenfolge, Filter", () => {
    const t = termOf(tileOf(P1, "umsatz"), model, kinds("chartkitchen"));
    assert.deepEqual(t.columns, ["'Kalender'[Monatsname]"]);
    assert.deepEqual(t.sortColumns, ["'Kalender'[Monat]"]);
    assert.deepEqual(t.values, ["actual", "previousYear"]);
    assert.deepEqual(t.measures, ["'Fakten'[Umsatz AC]", "'Fakten'[Umsatz PY]"]);
    assert.deepEqual(t.filters, [{ column: "'Kalender'[Ist]", values: [true] }]);
    assert.deepEqual(Object.keys(t.bindings).sort(), ["actual", "category", "previousYear"]);
    assert.deepEqual(guardOf(tileOf(P1, "umsatz")), { role: "actual", ref: "'Fakten'[Umsatz AC]" });
    // P&L: alle gruppierenden Rollen, Wert-Rollen ohne fcFy/plFy
    const pnl = { id: "g", visual: "pnl", bindings: full.pages[1].tiles[0].bindings };
    const tp = termOf(pnl, model, kinds("pnl"));
    assert.deepEqual(tp.values, ["ac", "py", "pl", "fc"]);
    assert.ok(tp.columns.includes("'Konto'[KontoID]") && tp.sortColumns.includes("'Konto'[L1 Sort]"));
    assert.equal(guardOf(pnl).role, "ac");
    // Drill-Rolle (ChartKitchen category): Power BI fragt nur die oberste Ebene ab, der Term auch (Review M4)
    const drillTile = { ...tileOf(P1, "umsatz"), bindings: { ...tileOf(P1, "umsatz").bindings, category: ["'Kalender'[Monatsname]", "'Kalender'[Datum]"] } };
    const td = termOf(drillTile, model, kinds("chartkitchen"), ["category"]);
    assert.ok(td.columns.includes("'Kalender'[Monatsname]") && !td.columns.includes("'Kalender'[Datum]"), td.columns.join(", "));
    assert.ok(termOf(drillTile, model, kinds("chartkitchen")).columns.includes("'Kalender'[Datum]"));
});

test("DAX für R: SUMMARIZE je Kachel, ALLSELECTED über alle Spalten der Gruppe samt Sortierspalten, Kachelfilter im Term", () => {
    const umsatz = tileOf(P1, "umsatz");
    const bruecke = { ...tileOf(P1, "bruecke"), filters: [] };   // ohne Ist-Filter: im Term fällt der Ist-Filter der anderen weg
    const terms = [umsatz, bruecke].map(t => termOf(t, model, kinds("chartkitchen")));
    const dax = referenceDax(terms, model);
    assert.ok(balanced(dax), dax);
    assert.match(dax, /SUMMARIZE \( 'Fakten', 'Kalender'\[Monatsname\], 'Kalender'\[Monat\] \)/);
    assert.match(dax, /SUMMARIZE \( 'Fakten', 'Konto'\[L1\], 'Konto'\[L1 Sort\] \)/);
    assert.equal(dax.match(/ALLSELECTED \( 'Kalender'\[Monatsname\], 'Kalender'\[Monat\] \)/g).length, 2);
    assert.equal(dax.match(/ALLSELECTED \( 'Konto'\[L1\], 'Konto'\[L1 Sort\] \)/g).length, 2);
    assert.equal(dax.match(/'Kalender'\[Ist\] IN \{ TRUE \(\) \}/g).length, 1);
    assert.equal(dax.match(/REMOVEFILTERS \( 'Kalender'\[Ist\] \)/g).length, 1);
    assert.match(dax, /MAX \( \[Umsatz AC\], \[Umsatz PY\] \)/);
    assert.match(dax, /MAX \( \[GuV ± AC\], \[GuV ± PY\] \)/);
    assert.match(dax, /^MAX \(\n {4}CALCULATE \(/);
    // Messwert pro Kachel: Schutz gegen leere Kategorien, Faktor mal R
    const m = scaleMeasureDax({ guard: guardOf(umsatz), factor: 0.5, terms, model });
    assert.match(m, /^VAR _r =\n {4}MAX \(/);
    assert.match(m, /\nRETURN\n {4}IF \( NOT ISBLANK \( \[Umsatz AC\] \), 0\.5 \* _r \)$/);
    assert.ok(balanced(m));
    // Datum und Text als Filterwert
    const t3 = termOf({ ...umsatz, filters: [{ column: "'Kalender'[Datum]", values: ["2026-03-01"] }, { column: "'Kunde'[Region]", values: ["Nord \"A\""] }] }, model, kinds("chartkitchen"));
    const d3 = referenceDax([t3], model);
    assert.match(d3, /'Kalender'\[Datum\] IN \{ DATE \( 2026, 3, 1 \) \}/);
    assert.match(d3, /'Kunde'\[Region\] IN \{ "Nord ""A""" \}/);
    // ohne Beziehung von der Faktentabelle zur Kategorie: klare Meldung statt eines Measures, das in Power BI scheitert
    assert.throws(() => referenceDax([t3], { ...model, relationships: [] }), /führt über keine Beziehung zu 'Kalender'\[Monatsname\]/);
});

test("Bindung aus der Begleitdatei: ein Bericht-Measure je Rolle mit Annotation, Verweisen und Objekten", () => {
    const r = scaleBindings(nspec, model, scaleFile(), { labelOf: pageLabel, kinds });
    assert.deepEqual(r.warnings, []);
    assert.deepEqual(r.measures.map(m => m.measure.name), [
        measureName("Negative Werte", "ebit", "scaleMax"), measureName("Negative Werte", "ebit", "scaleVarMax"), measureName("Negative Werte", "umsatz", "scaleMax"),
    ]);
    assert.equal(measureName("Negative Werte", "ebit", "scaleVarMax"), "Skala Δ max (Negative Werte, ebit)");
    const ebit = r.measures[0];
    assert.equal(ebit.entity, "Fakten");
    assert.equal(ebit.measure.dataType, "Double");
    assert.match(ebit.measure.expression, /IF \( NOT ISBLANK \( \[EBIT AC\] \), 0\.75 \* _r \)$/);
    assert.match(r.measures[1].measure.expression, /0\.125 \* _r \)$/);
    const note = scaleNote(ebit.measure);
    assert.equal(note.factor, 0.75);
    assert.equal(note.guard, "actual");
    assert.equal(note.converged, true);
    assert.deepEqual(note.terms.map(t => t.tile), ["ebit", "umsatz"]);
    assert.deepEqual(ebit.measure.annotations.map(a => a.name), [ANNOTATION]);
    assert.deepEqual(ebit.measure.references.measures.map(m => m.name).sort(), ["EBIT AC", "EBIT PY", "Umsatz AC", "Umsatz PY"]);
    const entry = r.tiles.get(`${pageLabel(P2)}\u0000ebit`);
    assert.deepEqual(entry.roles, { scaleMax: { entity: "Fakten", name: "Skala max (Negative Werte, ebit)" }, scaleVarMax: { entity: "Fakten", name: "Skala Δ max (Negative Werte, ebit)" } });
    assert.deepEqual(entry.objects, { scale: { fixedMin: -173043 } });
});

test("Veralteter Snapshot (Kachel geändert, Kachel neu in der Gruppe, R fehlt) und Visual ohne Rolle: Hinweis, keine Bindung", () => {
    const moved = structuredClone(nspec);
    tileOf(moved.pages[1], "ebit").rect = [327, 123, 700, 894];
    let r = scaleBindings(moved, model, scaleFile(), { labelOf: pageLabel, kinds });
    assert.equal(r.measures.length, 0);
    assert.match(r.warnings[0], /Gruppe EUR\|v\|page: Snapshot veraltet \(Kachel ebit geändert\)/);
    const added = structuredClone(nspec);
    added.pages[1].tiles.push({ ...structuredClone(tileOf(added.pages[1], "umsatz")), id: "umsatz2" });
    r = scaleBindings(added, model, scaleFile(), { labelOf: pageLabel, kinds });
    assert.equal(r.measures.length, 0);
    assert.match(r.warnings[0], /Kacheln der Gruppe jetzt ebit, umsatz, umsatz2/);
    const noR = scaleFile();
    noR.pages[1].groups[0].r = null;
    r = scaleBindings(nspec, model, noR, { labelOf: pageLabel, kinds });
    assert.equal(r.measures.length, 0);
    assert.match(r.warnings[0], /keine Bezugsgröße R/);
    const old = v => Object.fromEntries(Object.entries(ROLES[v].kind).filter(([k]) => !k.startsWith("scale")));
    r = scaleBindings(nspec, model, scaleFile(), { labelOf: pageLabel, kinds: old });
    assert.equal(r.measures.length, 0);
    assert.match(r.warnings[0], /kennt die Rolle scaleMax nicht \(ChartKitchen ab 1\.60, P&L ab 1\.10\)/);
    // Seite ohne Eintrag: nur ein Hinweis, wenn sie eine Gruppe mit zwei Kacheln hat
    const onlyP1 = { ...scaleFile(), pages: [scaleFile().pages[0]] };
    r = scaleBindings(nspec, model, onlyP1, { labelOf: pageLabel, kinds });
    assert.match(r.warnings[0], /Seite „Negative Werte“ fehlt in der Begleitdatei/);
});

test("reportExtensions.json: Measures je Seite ersetzt, fremde bleiben, ohne Measures keine Datei", () => {
    const dir = freshReport();
    const file = path.join(dir, "definition", "reportExtensions.json");
    assert.equal(writeExtensions(dir, ["Negative Werte"], []), 0);
    assert.equal(fs.existsSync(file), false);
    const { measures } = scaleBindings(nspec, model, scaleFile(), { labelOf: pageLabel, kinds });
    assert.equal(writeExtensions(dir, ["Negative Werte"], measures), 3);
    const ext = readJson(file);
    assert.equal(ext.$schema, EXTENSION_SCHEMA);
    assert.equal(ext.name, "extension");
    assert.deepEqual(ext.entities.map(e => [e.name, e.measures.length]), [["Fakten", 3]]);
    // fremdes Bericht-Measure kommt dazu und bleibt
    ext.entities[0].measures.push({ name: "Eigenes", dataType: "Double", expression: "1" });
    fs.writeFileSync(file, JSON.stringify(ext));
    writeExtensions(dir, ["Negative Werte"], measures);
    assert.deepEqual(readExtensions(dir).entities[0].measures.map(m => m.name).sort(), ["Eigenes", ...measures.map(m => m.measure.name)].sort());
    // andere Seite neu: die Measures von „Negative Werte“ bleiben
    writeExtensions(dir, ["Skala je Einheit"], []);
    assert.equal(readExtensions(dir).entities[0].measures.length, 4);
    writeExtensions(dir, ["Negative Werte"], []);
    assert.deepEqual(readExtensions(dir).entities[0].measures.map(m => m.name), ["Eigenes"]);
    const e2 = readExtensions(dir);
    e2.entities[0].measures = [];
    fs.writeFileSync(file, JSON.stringify(e2));
    writeExtensions(dir, ["Negative Werte"], []);
    assert.equal(fs.existsSync(file), false, "leere Liste ließe Desktop scheitern");
});

const dir = freshReport();
const extFile = path.join(dir, "definition", "reportExtensions.json");
const scaleFileOnDisk = path.join(path.dirname(dir), "notation.scale.json");
fs.writeFileSync(scaleFileOnDisk, JSON.stringify(scaleFile()));

test("pbip pages ohne Begleitdatei: kein reportExtensions.json, keine Rolle scaleMax", () => {
    const r = addPages(dir, SPEC);
    assert.equal(r.scaleMeasures, 0);
    assert.equal(fs.existsSync(extFile), false);
    for (const v of visualsOf(dir, "Negative Werte")) { assert.equal(v.visual.query?.queryState?.scaleMax, undefined); }
});

test("pbip pages mit Begleitdatei: Bericht-Measures in reportExtensions.json, gebunden mit Schema extension, fixedMin als Objekt", () => {
    const r = addPages(dir, SPEC, { scale: readScaleFile(scaleFileOnDisk) });
    assert.equal(r.scaleMeasures, 3);
    assert.deepEqual(r.warnings.filter(w => w.startsWith("Skala")), []);
    const tiles = visualsOf(dir, "Negative Werte").filter(v => v.visual.visualType.startsWith("chartKitchen")).sort((a, b) => a.position.z - b.position.z);
    const [ebit, umsatz] = tiles;
    const p = ebit.visual.query.queryState.scaleMax.projections[0];
    assert.deepEqual(p.field, { Measure: { Expression: { SourceRef: { Schema: "extension", Entity: "Fakten" } }, Property: "Skala max (Negative Werte, ebit)" } });
    assert.equal(p.queryRef, "Fakten.Skala max (Negative Werte, ebit)");
    assert.equal(ebit.visual.query.queryState.scaleVarMax.projections[0].field.Measure.Property, "Skala Δ max (Negative Werte, ebit)");
    assert.equal(ebit.visual.objects.scale[0].properties.fixedMin.expr.Literal.Value, "-173043D");
    assert.equal(umsatz.visual.query.queryState.scaleVarMax, undefined);
    assert.equal(umsatz.visual.objects.scale, undefined);
    // Seite ohne Gruppe bleibt unberührt
    for (const v of visualsOf(dir, "Skala je Einheit")) { assert.equal(v.visual.query?.queryState?.scaleMax, undefined); }
    const v = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), dir], { encoding: "utf8" });
    assert.equal(v.status, 0, v.stdout + v.stderr);
    assert.match(v.stdout, /ok {3}Skala\.Report/);
});

test("Harness rechnet das Bericht-Measure nach: f · R, R gleich dem größten Wert der Abfragen der Gruppe", () => {
    const value = reportJobs(dir, { model, engine, daxQuery }).filter(j => j.pageName === "Negative Werte").sort((a, b) => a.z - b.z);
    const omit = reportJobs(dir, { model, engine, daxQuery, extensions: "omit" }).filter(j => j.pageName === "Negative Werte").sort((a, b) => a.z - b.z);
    const R = Math.max(...omit.map(j => valueMax(j.visual, j.table, j.bindings)));
    const sm = value[0].scale.scaleMax;
    assert.equal(sm.r, R);
    assert.ok(Math.abs(sm.value - 0.75 * R) < 1e-6);
    assert.ok(Math.abs(value[0].scale.scaleVarMax.value - 0.125 * R) < 1e-6);
    assert.equal(referenceValue(sm.note.terms, omit[0].filters.filter(f => f.column !== "'Kalender'[Ist]"), { engine, daxQuery }), R);
    // Spalte scaleMax in jeder Zeile mit Ist-Wert, sonst leer (IF NOT ISBLANK)
    const t = value[0].table, b = value[0].bindings;
    const col = name => t.columns.findIndex(c => c.name === name);
    for (const row of t.rows) { assert.equal(row[col(b.scaleMax)], row[col(b.actual)] == null ? null : sm.value); }
    assert.equal(omit[0].bindings.scaleMax, undefined);
});

test("Rollenwerte an der Abfragetabelle: nur in Zeilen mit Schutzwert, ohne Werte unverändert", () => {
    const table = { columns: [{ name: "K[x]" }, { name: "[actual]" }], rows: [["a", 1], ["b", null]] };
    const r = withRoleValues(table, { category: "K[x]", actual: "[actual]" }, { scaleMax: 10, scaleVarMax: null }, "[actual]");
    assert.deepEqual(r.table.rows, [["a", 1, 10], ["b", null, null]]);
    assert.equal(r.bindings.scaleMax, "[scaleMax]");
    assert.equal(r.bindings.scaleVarMax, undefined);
    assert.equal(withRoleValues(table, {}, { scaleMax: null }, "[actual]").table, table);
});

test("pbip pages erneut ohne Begleitdatei räumt die Bericht-Measures der Seiten ab; Spec ohne Notation nutzt keine", () => {
    addPages(dir, SPEC);
    assert.equal(fs.existsSync(extFile), false);
    const plain = structuredClone(SPEC);
    delete plain.notation;
    delete plain.specVersion;
    const r = addPages(dir, plain, { scale: readScaleFile(scaleFileOnDisk) });
    assert.ok(r.warnings.some(w => /Spec ohne Notation/.test(w)));
    assert.equal(fs.existsSync(extFile), false);
    assert.throws(() => readScaleFile(path.join(path.dirname(dir), "fehlt.json")), /nicht gefunden/);
});

test("CLI: pbip pages findet <spec>.scale.json neben der Spec, --no-scale lässt sie weg", () => {
    const specFile = path.join(path.dirname(dir), "notation.json");
    fs.writeFileSync(specFile, JSON.stringify(SPEC));
    const run = (...extra) => spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "pbip", "pages", "--report", dir, "--spec", specFile, ...extra], { encoding: "utf8" });
    let r = run();
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Skala: 3 Bericht-Measures aus notation\.scale\.json \(Stand 2026-11-29\)/);
    assert.equal(fs.existsSync(extFile), true);
    r = run("--no-scale");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(fs.existsSync(extFile), false);
});

console.log(`pbip scale: ${n} Tests grün`);
