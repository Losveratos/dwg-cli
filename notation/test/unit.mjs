// Unit-Tests der Notationsschicht (docs/notation.md, Paket 2.1): notation.json, resolveNotation, Einheiten,
// Skalengruppen, applyNotation (rein, idempotent, explizite objects gewinnen), Spec-Prüfung, --model-Pflicht und
// Parität: dieselbe Notations-Spec ergibt über generateAppPages und addPages dieselben objects je Kachel.
// Braucht visuals/dist (Skalengruppen aus dem Adapter, Katalog templates.json).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { applyNotation, VISUAL_DEFAULTS } from "../lib/apply.mjs";
import { isNotationSpec, loadNotation, resolveNotation, scenarioPair, notationProblems } from "../lib/source.mjs";
import { unitFromFormat, unitFromName, deriveMeasure, measureStem } from "../lib/unit.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";
import { parseMeasureName } from "../../templates/lib/suggest.mjs";
import { readModel } from "../../pbip/lib/tmdl.mjs";
import { specProblems, generateAppPages, slug } from "../../app/lib/app.mjs";
import { addPages, registeredVisuals } from "../../pbip/lib/report.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const DEMO = path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel");
const SHOWCASE = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const { scaleGroup } = await import(pathToFileURL(path.join(ROOT, "visuals", "dist", "dwg-visuals.js")).href);
const catalog = loadCatalog();
const demo = readModel(DEMO);
const showcase = readModel(SHOWCASE);
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const clone = o => JSON.parse(JSON.stringify(o));

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };

/** kleine Notations-Spec auf dem Demo-Modell (Felder wie specs/spike.json) */
const SPEC = {
    name: "Notation Test",
    specVersion: 2,
    notation: { entity: "Muster Holding · Konzern", terms: { AC: "Ist", PL: "Budget" }, colors: { preset: "blueOrange" }, scaling: "m" },
    pages: [{
        name: "Notation",
        filters: [{ column: "'Calender'[Year]", values: [2026] }],
        tiles: [
            {
                id: "laender", visual: "chartkitchen", rect: [24, 24, 900, 400],
                bindings: { category: "'Sales Demo'[Country]", actual: "'Sales Demo'[AC]", plan: "'Sales Demo'[PL]" },
                objects: { chart: { orientation: "bars", comparisonMode: "plan" }, labels: { labelPl: "PL" } },
                measure: { unit: "EUR" },
            },
            {
                id: "kosten", visual: "chartkitchen", rect: [948, 24, 900, 400],
                bindings: { category: "'Calender'[Month Name Short]", actual: "'Sales Demo'[Kosten]" },
                sortBy: { "'Calender'[Month Name Short]": "'Calender'[Month]" },
                objects: { chart: { orientation: "columns" } },
                measure: { unit: "EUR" },
            },
            {
                id: "marge", visual: "chartkitchen", rect: [24, 448, 900, 400],
                bindings: { category: "'Sales Demo'[Country]", actual: "'Sales Demo'[Marge %]" },
                objects: { chart: { orientation: "bars" } },
            },
            {
                id: "guv", visual: "pnl", rect: [948, 448, 900, 600], showItemsWithNoData: true,
                bindings: {
                    levels: ["'dim-konten'[L1]", "'dim-konten'[L2]"], account: "'dim-konten'[AccountID]", accountName: "'dim-konten'[Name]",
                    sortOrder: "'dim-konten'[SortOrder]", rowType: "'dim-konten'[RowType]", formulaDef: "'dim-konten'[FormulaDef]",
                    ac: "'fact-guv'[GuV AC]", py: "'fact-guv'[GuV PY]",
                },
                objects: { columns: { template: "12G" } },
                measure: { unit: "EUR" },
            },
        ],
    }],
};

await test("notation.json: Szenarien, Paare, Farben wie die Visual-Standards", () => {
    const nj = loadNotation();
    assert.deepEqual(Object.keys(nj.scenarios), ["AC", "PY", "PL", "FC", "BM"]);
    assert.deepEqual(nj.scenarioPairs, [["AC", "FC"]]);
    assert.equal(nj.colors.good, VISUAL_DEFAULTS.chartkitchen.colors.goodColor);
    assert.equal(nj.colors.AC, VISUAL_DEFAULTS.chartkitchen.colors.actualColor);
    assert.equal(nj.colors.PY, VISUAL_DEFAULTS.chartkitchen.colors.previousYearColor);
    assert.ok(Object.isFrozen(nj));
});

await test("parseMeasureName: Aliasse aus notation.json, Paar AC FC zulässig, sonst MIX ohne Paar", () => {
    assert.equal(parseMeasureName("Umsatz Hochrechnung").scen, "FC");
    const ac = parseMeasureName("Umsatz AC FC");
    assert.equal(ac.scen, "MIX");
    assert.deepEqual(ac.pair, ["AC", "FC"]);
    assert.equal(parseMeasureName("Umsatz FC Ist").pair?.join(), "AC,FC");
    assert.equal(parseMeasureName("Umsatz AC PL").pair, null);
    assert.equal(parseMeasureName("Umsatz AC").pair, null);
    assert.equal(scenarioPair(["AC", "PY"]), null);
});

await test("isNotationSpec: specVersion 2 oder notation-Block", () => {
    assert.equal(isNotationSpec({ pages: [] }), false);
    assert.equal(isNotationSpec({ specVersion: 1, pages: [] }), false);
    assert.equal(isNotationSpec({ specVersion: 2, pages: [] }), true);
    assert.equal(isNotationSpec({ notation: {}, pages: [] }), true);
    assert.equal(isNotationSpec({ notation: [], pages: [] }), false);
});

await test("resolveNotation: Vorrang notation.json < spec.notation < pages[i].notation", () => {
    const spec = {
        notation: { entity: "Konzern", terms: { AC: "Ist", PY: "VJ" }, scaling: "m", colors: { preset: "blueOrange" }, waive: [{ rule: "SCALE_MIXED", reason: "x" }] },
        pages: [
            { name: "A", tiles: [] },
            { name: "B", tiles: [], notation: { entity: "Segment Nord", terms: { AC: "Actual" }, scaling: "k", colors: { good: "#00AA00" }, waive: [{ rule: "DIGITS", reason: "y" }] } },
        ],
    };
    const base = resolveNotation({ pages: [] });
    assert.deepEqual([base.entity, base.terms.AC, base.terms.FC, base.scaling, base.scale, base.currency], [null, "AC", "FC", "auto", "page", null]);
    const a = resolveNotation(spec, 0);
    assert.deepEqual([a.entity, a.terms.AC, a.terms.PY, a.terms.PL, a.scaling, a.houseColors.preset, a.colors.good], ["Konzern", "Ist", "VJ", "PL", "m", "blueOrange", "#2C7BB6"]);
    const b = resolveNotation(spec, 1);
    assert.deepEqual([b.entity, b.terms.AC, b.terms.PY, b.scaling], ["Segment Nord", "Actual", "VJ", "k"]);
    // Farben der Seite ersetzen das Preset der Spec
    assert.deepEqual(b.houseColors, { good: "#00AA00" });
    assert.equal(b.colors.good, "#00AA00");
    assert.deepEqual(b.waive.map(w => [w.rule, w.page ?? null]), [["SCALE_MIXED", null], ["DIGITS", "B"]]);
    assert.equal(resolveNotation(spec).entity, "Konzern");
});

await test("Einheit aus dem Formatstring (Konzept 2.4)", () => {
    const u = (f, c) => unitFromFormat(f, c).unit;
    assert.equal(u('#,##0 "EUR"'), "EUR");
    assert.equal(u('#,##0.0 "Mio. EUR"'), "EUR");
    assert.equal(u("[$€-407] #,##0"), "EUR");
    assert.equal(u("#,##0 €"), "EUR");
    assert.equal(u("£#,##0"), "GBP");
    assert.equal(u("[$$-409]#,##0.00"), "USD");
    assert.deepEqual(unitFromFormat("$#,##0"), { unit: null, ambiguous: true });
    assert.equal(u("$#,##0", "CAD"), "CAD");
    assert.equal(u("0.0 %"), "%");
    assert.equal(u("+0.0 %;-0.0 %;0.0 %"), "%");
    assert.equal(u('#,##0" Stk."'), "Stk");
    assert.equal(u('#,##0.0 " hl"'), "hl");
    assert.equal(u('"ca. "#,##0" Stk."'), "Stk");
    assert.equal(u('0.0 "°C"'), "°C");
    assert.deepEqual(unitFromFormat("#,##0"), { unit: null, ambiguous: false });
    assert.equal(u("0"), null);
    assert.equal(u("General Date"), null);
    assert.equal(u(null), null);
});

await test("Einheit aus dem Rohnamen, sonst unbekannt", () => {
    assert.equal(unitFromName("Retourenquote % AC"), "%");
    assert.equal(unitFromName("Quote Neukunden"), "%");
    assert.equal(unitFromName("DB-Marge AC"), "%");
    assert.equal(unitFromName("€ Umsatz AC"), "EUR");
    assert.equal(unitFromName("# Kunden"), "Stk");
    assert.equal(unitFromName("Anzahl Kunden"), "Stk");
    assert.equal(unitFromName("Umsatz AC"), null);
    assert.equal(measureStem("GuV AC"), "GuV");
    assert.equal(measureStem("€ Umsatz FC FY"), "Umsatz");
});

await test("measure ableiten: Quelle measure > Format > Name, good über costTokens, kind ratio bei %", () => {
    const tile = (actual, extra = {}) => ({ visual: "chartkitchen", bindings: { actual }, ...extra });
    // #,##0 im Modell ergibt keine Währung
    let m = deriveMeasure(tile("'Fakten'[Umsatz AC]"), showcase);
    assert.deepEqual([m.unit, m.source.unit, m.kind, m.good, m.format], [null, null, "flow", "up", "#,##0"]);
    m = deriveMeasure(tile("'Fakten'[DB-Marge % AC]"), showcase);
    assert.deepEqual([m.unit, m.source.unit, m.kind, m.source.kind], ["%", "format", "ratio", "unit"]);
    m = deriveMeasure(tile("'Fakten'[Kosten AC]"), showcase);
    assert.deepEqual([m.good, m.source.good], ["down", "name"]);
    m = deriveMeasure(tile("'Fakten'[Wareneinsatz AC]", { measure: { good: "down", unit: "EUR", kind: "flow" } }), showcase);
    assert.deepEqual([m.unit, m.source.unit, m.good, m.source.good, m.source.kind], ["EUR", "measure", "down", "measure", "measure"]);
    m = deriveMeasure({ visual: "pnl", bindings: { ac: "'Fakten'[Materialaufwand AC]" } }, null);
    assert.equal(m.good, "down");
    // formats der Kachel gehen vor dem Modell (wie tileFormats)
    m = deriveMeasure(tile("'Fakten'[Umsatz AC]", { formats: { "[actual]": '#,##0 "EUR"' } }), showcase);
    assert.deepEqual([m.unit, m.source.unit], ["EUR", "format"]);
    // nacktes $ mit notation.currency
    m = deriveMeasure(tile("[X]", { formats: { "[actual]": "$#,##0" } }), null, resolveNotation({ notation: { currency: "USD" }, pages: [] }));
    assert.equal(m.unit, "USD");
    // Rohname mit # ergibt Stk
    m = deriveMeasure(tile("'T'[# Kunden]"), null);
    assert.deepEqual([m.unit, m.source.unit], ["Stk", "name"]);
});

await test("Gruppenschlüssel unit | dir | scaleGroup (Konzept 4.2)", () => {
    const g = (objects, extra = {}) => scaleGroup({ visual: "chartkitchen", objects, unit: "EUR", ...extra });
    assert.deepEqual(g({ chart: { orientation: "columns" } }), { group: "EUR|v|page", unit: "EUR", dir: "v" });
    assert.equal(g({}).group, "EUR|v|page", "Standard columns");
    assert.equal(g({ chart: { orientation: "line" } }).dir, "v");
    assert.equal(g({ chart: { orientation: "intwaterfall" } }).dir, "v");
    assert.equal(g({ chart: { orientation: "bars" } }).group, "EUR|h|page");
    assert.equal(g({ chart: { orientation: "dumbbell" } }).dir, "h");
    assert.equal(g({ chart: { orientation: "catbridge", bridgeOrientation: "columns" } }).dir, "v");
    assert.equal(g({ chart: { orientation: "catbridge", bridgeOrientation: "bars" } }).dir, "h");
    assert.equal(g({ chart: { orientation: "catbridge" } }).group, null, "auto: das Visual wählt");
    assert.equal(g({ chart: { orientation: "table" } }).dir, "h");
    assert.equal(g({ chart: { orientation: "table", showAbsoluteVariance: false, showRelativeVariance: false } }).dir, null);
    for (const o of ["cards", "scatter", "slope"]) { assert.deepEqual(g({ chart: { orientation: o } }), { group: null, unit: "EUR", dir: null }, o); }
    assert.deepEqual(g({ chart: { orientation: "bars", stackNormalize: "pct100" } }), { group: "Anteil %|h|page", unit: "Anteil %", dir: "h" });
    assert.equal(g({ chart: { orientation: "line", lineIndex: "base100" } }).unit, "Index");
    assert.equal(g({ chart: { orientation: "columns" }, }, { scaleGroup: false }).group, null);
    assert.equal(g({ chart: { orientation: "columns" } }, { scaleGroup: "lupe" }).group, "EUR|v|lupe");
    assert.equal(g({ chart: { orientation: "columns" } }, { unit: null }).group, null);
    // Small Multiples: eigene Gruppe je Kachel
    assert.equal(g({ chart: { template: "C13" } }, { bindings: { multiples: "'T'[Region]" }, id: "sm" }).group, "EUR|v|multiples:sm");
    assert.equal(g({ chart: { template: "C13", multiplesAgg: "mean" } }, { bindings: { multiples: "'T'[Region]" }, id: "sm" }).unit, "Ø EUR");
    // P&L: 12A/12G/12H und Δ-Balken waagrecht, reine Tabelle und Baum ohne Gruppe
    const p = (objects) => scaleGroup({ visual: "pnl", objects, unit: "EUR" });
    assert.equal(p({ columns: { template: "12G" } }).group, "EUR|h|page");
    assert.equal(p({ columns: { dPlBar: true } }).dir, "h");
    assert.equal(p({ columns: { template: "T03A", dPyBar: false } }).dir, null);
    assert.equal(p({ columns: { template: "12A" }, state: { uiState: '{"view":"tree","treeV":2}' } }).dir, null);
});

await test("Spec ohne Notation: unverändert, dieselben Objekte", () => {
    const spec = readJson(path.join(ROOT, "specs", "showcase.json"));
    const before = JSON.stringify(spec);
    const r = applyNotation(spec, catalog, showcase);
    assert.equal(r.spec, spec);
    assert.equal(r.spec.pages[0].tiles[0].objects, spec.pages[0].tiles[0].objects);
    assert.deepEqual([r.findings, r.tiles], [[], []]);
    assert.equal(JSON.stringify(spec), before);
    assert.deepEqual(notationProblems(spec), []);
});

await test("applyNotation: rein und idempotent, measure weg, scale da", () => {
    const spec = clone(SPEC);
    const r = applyNotation(spec, catalog, demo);
    assert.deepEqual(spec, SPEC, "Eingabe unverändert");
    const r2 = applyNotation(r.spec, catalog, demo);
    assert.deepEqual(r2.spec, r.spec);
    assert.deepEqual(applyNotation(r2.spec, catalog, demo).spec, r.spec);
    for (const t of r.spec.pages[0].tiles) {
        assert.equal(t.measure, undefined, t.id);
        assert.ok(t.scale && "group" in t.scale && "unit" in t.scale && "dir" in t.scale, t.id);
    }
    assert.equal(r.spec.specVersion, 2);
    assert.equal(r.tiles.length, 4);
    assert.deepEqual(r.tiles.map(t => [t.page, t.tile, t.pageName, t.id, t.visual]),
        [[0, 0, "Notation", "laender", "chartkitchen"], [0, 1, "Notation", "kosten", "chartkitchen"], [0, 2, "Notation", "marge", "chartkitchen"], [0, 3, "Notation", "guv", "pnl"]]);
});

await test("Zuordnung: Begriffe, Farben, Titel, Berichtseinheit, Einheit im Titel, invert bei Kosten", () => {
    const r = applyNotation(clone(SPEC), catalog, demo);
    const [laender, kosten, marge, guv] = r.spec.pages[0].tiles;
    assert.deepEqual(laender.objects.labels, { labelPl: "PL", labelAc: "Ist", displayUnits: "m", unitSuffix: false, roundedZero: "plain" });
    assert.deepEqual(laender.objects.colors, { variancePreset: "blueOrange" });
    // Stamm von „AC“ ist leer: kein kpi, das Visual nimmt den Namen
    assert.deepEqual(laender.objects.ibcsTitle, { period: "2026" });
    assert.equal(laender.objects.chart.invert, undefined);
    assert.deepEqual(laender.scale, { group: "EUR|h|page", unit: "EUR", dir: "h" });
    assert.equal(kosten.objects.chart.invert, true);
    assert.equal(kosten.objects.ibcsTitle.kpi, "Kosten in EUR");
    assert.deepEqual(kosten.scale, { group: "EUR|v|page", unit: "EUR", dir: "v" });
    // Marge %: Einheit aus dem Formatstring 0.0 %
    assert.deepEqual(marge.scale, { group: "%|h|page", unit: "%", dir: "h" });
    assert.equal(marge.objects.ibcsTitle.kpi, "Marge %", "Einheit steht schon im Namen");
    // P&L: wer, Berichtseinheit, Einheitentext (EUR ist Standard, nicht geschrieben), Farben
    assert.deepEqual(guv.objects.titleBlock, { unitLine: "Muster Holding · Konzern" });
    assert.deepEqual(guv.objects.numbers, { scaling: "m", roundedZero: "plain" });
    assert.deepEqual(guv.objects.style, { variancePreset: "blueOrange" });
    assert.deepEqual(guv.objects.labels, { labelAc: "Ist", labelPl: "Budget" });
    assert.deepEqual(guv.scale, { group: "EUR|h|page", unit: "EUR", dir: "h" });
    // keine Skalenwerte (Paket 2.5)
    assert.ok(!JSON.stringify(r.spec).includes("fixedMax"));
    // Einheit unbekannt: kein unitSuffix, keine Gruppe
    const unknown = applyNotation({ specVersion: 2, pages: [{ name: "X", tiles: [{ id: "u", visual: "chartkitchen", rect: [0, 0, 9, 9], bindings: { actual: "'Sales Demo'[Umsatz]" } }] }] }, catalog, demo);
    const u = unknown.spec.pages[0].tiles[0];
    assert.deepEqual(u.objects, { labels: { roundedZero: "plain" }, ibcsTitle: { kpi: "Umsatz" } });
    assert.deepEqual(u.scale, { group: null, unit: null, dir: "v" });
    assert.equal(unknown.tiles[0].measure.source.unit, null);
    // °C erkennt das Visual im Titel nicht: kein „in °C“ (es hängt die Einheit aus dem Format selbst an)
    const klima = applyNotation({ specVersion: 2, pages: [{ name: "K", tiles: [{ id: "k", visual: "chartkitchen", rect: [0, 0, 9, 9], bindings: { actual: "'fact-klima'[Temperatur Ø]" } }] }] }, catalog, demo);
    assert.equal(klima.spec.pages[0].tiles[0].objects.ibcsTitle.kpi, "Temperatur Ø");
    assert.equal(klima.spec.pages[0].tiles[0].scale.unit, "°C");
});

await test("explizite objects gewinnen je Eigenschaft und stehen in overrides", () => {
    const r = applyNotation(clone(SPEC), catalog, demo);
    const row = r.tiles.find(t => t.id === "laender");
    assert.equal(r.spec.pages[0].tiles[0].objects.labels.labelPl, "PL");
    assert.deepEqual(row.overrides, [{ object: "labels", prop: "labelPl", explicit: "PL", notation: "Budget" }]);
    assert.equal(row.derived.labels.labelPl, "Budget");
    // explizit gleich dem Standard („Kosten, aber invert aus“) ist auch eine Überschreibung
    const spec = clone(SPEC);
    spec.pages[0].tiles[1].objects.chart.invert = false;
    const r2 = applyNotation(spec, catalog, demo);
    assert.equal(r2.spec.pages[0].tiles[1].objects.chart.invert, false);
    assert.deepEqual(r2.tiles[1].overrides, [{ object: "chart", prop: "invert", explicit: false, notation: true }]);
    // gleicher Wert ist keine Überschreibung, leerer Begriff heißt Kürzel
    const spec3 = clone(SPEC);
    spec3.notation.terms = {};
    spec3.pages[0].tiles[0].objects.labels = { labelAc: "", labelPl: "PL" };
    assert.deepEqual(applyNotation(spec3, catalog, demo).tiles[0].overrides, []);
    // Vorrang Seite vor Spec auch in den Objekten
    const spec4 = clone(SPEC);
    spec4.pages[0].notation = { terms: { AC: "Actual" }, scaling: "k" };
    const t4 = applyNotation(spec4, catalog, demo).spec.pages[0].tiles;
    assert.equal(t4[0].objects.labels.labelAc, "Actual");
    assert.equal(t4[0].objects.labels.displayUnits, "k");
    assert.equal(t4[3].objects.numbers.scaling, "k");
});

await test("scale off und scaleGroup false nehmen Kacheln aus der Gruppe", () => {
    const spec = clone(SPEC);
    spec.pages[0].notation = { scale: "off" };
    const tiles = applyNotation(spec, catalog, demo).spec.pages[0].tiles;
    assert.ok(tiles.every(t => t.scale.group === null));
    assert.equal(tiles[0].scale.unit, "EUR");
    const spec2 = clone(SPEC);
    spec2.pages[0].tiles[0].measure.scaleGroup = false;
    assert.equal(applyNotation(spec2, catalog, demo).spec.pages[0].tiles[0].scale.group, null);
});

await test("Visual-Standards: jede Eigenschaft gibt es in den Capabilities der .pbiviz", () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-notation-")), "Test.Report");
    fs.cpSync(path.join(ROOT, "examples", "DWG GuV.Report"), dir, { recursive: true });
    const vis = registeredVisuals(dir);
    const caps = { chartkitchen: Object.entries(vis).find(([g]) => g.startsWith("chartKitchen"))[1], pnl: Object.entries(vis).find(([g]) => g.startsWith("pnl"))[1] };
    for (const [visual, objs] of Object.entries(VISUAL_DEFAULTS)) {
        for (const [o, props] of Object.entries(objs)) {
            for (const p of Object.keys(props)) { assert.ok(caps[visual].objects[o]?.includes(p), `${visual} ${o}.${p}`); }
        }
    }
});

await test("Spec-Prüfung: specVersion, notation, pages[].notation, measure, waive", () => {
    const ok = clone(SPEC);
    ok.notation.waive = [{ rule: "SCALE_MIXED", page: "Notation", reason: "Vorführung" }];
    ok.pages[0].notation = { scale: "off", waive: [{ rule: "DIGITS", tile: "guv", reason: "Tabelle" }] };
    ok.pages[0].tiles[1].measure = { unit: "EUR", kind: "flow", good: "down", scaleGroup: false };
    assert.deepEqual(specProblems(ok), []);
    const bad = clone(SPEC);
    bad.specVersion = 3;
    bad.notation = { entity: "", currency: "€", terms: { XY: "?", AC: "" }, colors: { preset: "rot", good: "grün", farbe: 1 }, scaling: "mio", scale: "seite", waive: [{ rule: "SCALE_MIXED" }, { reason: "x" }, 1], extra: true };
    bad.pages[0].notation = { scaling: "t" };
    bad.pages[0].tiles[0].measure = { unit: "", kind: "bestand", good: "mehr", scaleGroup: 3, typ: 1 };
    const p = specProblems(bad).join("\n");
    for (const rx of [/specVersion „3“/, /Feld „extra“ gibt es in notation nicht/, /entity muss ein Text/, /currency „€“ ist kein ISO-Code/, /terms\.XY: Szenario gibt es nicht/,
        /terms\.AC muss ein Text/, /colors\.preset „rot“/, /colors\.good „grün“/, /colors\.farbe gibt es nicht/, /preset und good\/bad zugleich/,
        /scaling „mio“/, /scale „seite“/, /waive 1: reason fehlt/, /waive 2: rule fehlt/, /waive 3: erwartet/, /Seite „Notation“, notation: scaling „t“/,
        /Kachel laender: measure\.unit muss/, /measure\.kind „bestand“/, /measure\.good „mehr“/, /measure\.scaleGroup muss/, /measure\.typ gibt es nicht/]) {
        assert.match(p, rx);
    }
    // Specs ohne Notation: keine neuen Meldungen
    for (const f of ["showcase.json", "guv.json", "spike.json", "budapest-demo.json"]) {
        assert.deepEqual(notationProblems(readJson(path.join(ROOT, "specs", f))), [], f);
    }
});

// ---------------------------------------------------------------- App und Bericht

function fakeApp() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-notation-app-"));
    fs.mkdirSync(path.join(dir, "rayfin"), { recursive: true });
    fs.mkdirSync(path.join(dir, "packages/frontend/src/hooks"), { recursive: true });
    fs.writeFileSync(path.join(dir, "packages/frontend/src/hooks/use-semantic-model-query.ts"), "");
    fs.writeFileSync(path.join(dir, "rayfin/rayfin.yml"), "connectors:\n  - name: demo\n    type: fabric-semanticmodel\n");
    return dir;
}

function reportCopy() {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-notation-pbip-")), "Test.Report");
    fs.cpSync(path.join(ROOT, "examples", "DWG GuV.Report"), dir, { recursive: true });
    const pbir = readJson(path.join(dir, "definition.pbir"));
    pbir.datasetReference.byPath.path = path.relative(dir, DEMO).split(path.sep).join("/");
    fs.writeFileSync(path.join(dir, "definition.pbir"), JSON.stringify(pbir, null, 2));
    return dir;
}

/** PBIR-Literal → JS-Wert, Objekte eines visual.json → { objekt: { eigenschaft: wert } } (wie pbip/test/parity.mjs) */
function literal(v) {
    if (v === "true" || v === "false") { return v === "true"; }
    if (/^'.*'$/s.test(v)) { return v.slice(1, -1).replace(/''/g, "'"); }
    const m = /^(-?\d+(?:\.\d+)?)[DLM]?$/.exec(v);
    return m ? Number(m[1]) : v;
}
function plainObjects(objs = {}) {
    const out = {};
    for (const [o, arr] of Object.entries(objs)) {
        out[o] = {};
        for (const [k, p] of Object.entries(arr[0]?.properties ?? {})) {
            const lit = p?.expr?.Literal?.Value ?? p?.solid?.color?.expr?.Literal?.Value;
            if (lit !== undefined) { out[o][k] = literal(lit); }
        }
    }
    return out;
}

await test("--model-Pflicht: app page mit Notation ohne Modell bricht ab", async () => {
    await assert.rejects(generateAppPages({ appDir: fakeApp(), spec: clone(SPEC), connector: "demo" }), /Notation.*braucht dann --model/);
});

await test("Parität: generateAppPages und addPages ergeben dieselben objects je Kachel", async () => {
    const app = fakeApp();
    await generateAppPages({ appDir: app, spec: clone(SPEC), connector: "demo", model: DEMO });
    const ts = fs.readFileSync(path.join(app, "packages/frontend/src/dwg/pages", `${slug("Notation")}.ts`), "utf8");
    const page = JSON.parse(ts.slice(ts.indexOf("= ") + 2, ts.lastIndexOf(";")));
    const appObjects = Object.fromEntries(page.tiles.map(t => [t.id, t.objects]));
    // App-Feld scale steht in der Seiten-Spec, measure nicht
    assert.deepEqual(page.tiles.find(t => t.id === "laender").scale, { group: "EUR|h|page", unit: "EUR", dir: "h" });
    assert.ok(page.tiles.every(t => t.measure === undefined));

    const dir = reportCopy();
    const { created } = addPages(dir, clone(SPEC));
    const vdir = path.join(dir, "definition", "pages", created[0].id, "visuals");
    const visuals = fs.readdirSync(vdir).map(v => readJson(path.join(vdir, v, "visual.json")));
    assert.equal(visuals.length, 4);
    // Kacheln in Spec-Reihenfolge (z = (i + 1) * 1000)
    const byZ = visuals.sort((a, b) => a.position.z - b.position.z);
    SPEC.pages[0].tiles.forEach((t, i) => {
        assert.deepEqual(plainObjects(byZ[i].visual.objects), appObjects[t.id], t.id);
        assert.ok(!JSON.stringify(byZ[i]).includes('"scale"'), `${t.id}: kein scale im Bericht`);
    });
    // dasselbe Ergebnis wie applyNotation direkt
    const applied = applyNotation(clone(SPEC), catalog, demo).spec.pages[0].tiles;
    for (const t of applied) { assert.deepEqual(appObjects[t.id], t.objects, t.id); }
});

console.log(`${n} Tests ok`);
