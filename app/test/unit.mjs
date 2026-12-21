// Unit-Tests für `dwg app page` (Generator) an einer Minimal-App im Temp-Ordner.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { generateAppPages, connectorsOf, slug, checkSpec, tileFormats, checkFields, addOnlyOf } from "../lib/app.mjs";
import { readModel, unquoteFormat } from "../../pbip/lib/tmdl.mjs";
import { layoutOf, zonesOf, chromeOf } from "../lib/app.mjs";
import { place } from "../../layout/pixelgrid.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const MODEL = path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel");
const SPEC = JSON.parse(fs.readFileSync(path.join(ROOT, "specs", "spike.json"), "utf8"));

function fakeApp(yml) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-app-"));
    fs.mkdirSync(path.join(dir, "rayfin"), { recursive: true });
    fs.mkdirSync(path.join(dir, "packages/frontend/src/hooks"), { recursive: true });
    fs.writeFileSync(path.join(dir, "packages/frontend/src/hooks/use-semantic-model-query.ts"), "");
    fs.writeFileSync(path.join(dir, "rayfin/rayfin.yml"), yml ?? "id: x\nconnectors:\n  - name: guv\n    type: fabric-semanticmodel\n    config: {}\n");
    return dir;
}

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };

await test("slug", () => {
    assert.equal(slug("dwg Spike"), "dwg-spike");
    assert.equal(slug("Übersicht & Märkte"), "ubersicht-markte");
});

await test("connectorsOf liest Name und Typ", () => {
    const app = fakeApp("connectors:\n  - name: a\n    type: fabric-semanticmodel\n  - name: b\n    type: fabric-sqlanalytics\n");
    assert.deepEqual(connectorsOf(app), [{ name: "a", type: "fabric-semanticmodel" }, { name: "b", type: "fabric-sqlanalytics" }]);
});

await test("schreibt Adapter, Vorlagen, Seite und DAX", async () => {
    const app = fakeApp();
    const r = await generateAppPages({ appDir: app, spec: SPEC, connector: "guv", model: MODEL });
    const src = path.join(app, "packages/frontend/src");
    for (const f of ["vendor/dwg-visuals/dwg-visuals.js", "vendor/dwg-visuals/dwg-visuals.d.ts", "dwg/DwgPage.tsx", "dwg/DwgVisual.tsx", "dwg/dwg-page.ts", "dwg/pages/dwg-spike.ts", "dwg/pages/dwg-spike.dax"]) {
        assert.ok(fs.existsSync(path.join(src, f)), f);
    }
    assert.ok(!fs.readdirSync(path.join(src, "vendor/dwg-visuals/chunks")).some(f => f.endsWith(".map")), "keine Source-Maps");
    const dax = fs.readFileSync(path.join(src, "dwg/pages/dwg-spike.dax"), "utf8");
    assert.equal((dax.match(/^EVALUATE/gm) ?? []).length, 4);
    assert.match(dax, /ADDMISSINGITEMS/);
    assert.equal(r.connector, "guv");
});

await test("lehnt fehlenden oder falschen Konnektor ab", async () => {
    await assert.rejects(generateAppPages({ appDir: fakeApp(), spec: SPEC, connector: "sales" }), /Konnektor "sales" fehlt/);
    const app = fakeApp("connectors:\n  - name: guv\n    type: fabric-sqlanalytics\n");
    await assert.rejects(generateAppPages({ appDir: app, spec: SPEC, connector: "guv" }), /gebraucht wird fabric-semanticmodel/);
});

await test("prüft Rollen und Felder gegen das Modell", async () => {
    const bad = structuredClone(SPEC);
    bad.pages[0].tiles[0].bindings.kategorie = "'Sales Demo'[KPI]";
    await assert.rejects(generateAppPages({ appDir: fakeApp(), spec: bad, connector: "guv" }), /kennt die Rolle "kategorie" nicht/);
    const bad2 = structuredClone(SPEC);
    bad2.pages[0].tiles[1].bindings.actual = "'Sales Demo'[Umsatz AC]";
    await assert.rejects(generateAppPages({ appDir: fakeApp(), spec: bad2, connector: "guv", model: MODEL }), /Umsatz AC\] ist kein Measure/);
    // ohne Modell sind freie DAX-Ausdrücke in Measure-Rollen erlaubt (nur App)
    const free = structuredClone(SPEC);
    free.pages[0].tiles[1].bindings.actual = "CALCULATE('Sales Demo'[AC], 'Sales Demo'[Scenario] = \"AC\")";
    await generateAppPages({ appDir: fakeApp(), spec: free, connector: "guv", model: MODEL });
});

const RAHMEN = JSON.parse(fs.readFileSync(path.join(HERE, "rahmen-spec.json"), "utf8"));

await test("schreibt die App-Datei für DwgShell (Slicer, Seiten, Gruppen)", async () => {
    const app = fakeApp();
    const r = await generateAppPages({ appDir: app, spec: RAHMEN, connector: "guv", model: MODEL });
    const src = path.join(app, "packages/frontend/src");
    assert.ok(fs.existsSync(path.join(src, "dwg/DwgShell.tsx")));
    assert.equal(r.app, "dwg-rahmen-test");
    const ts = fs.readFileSync(path.join(src, "dwg/apps/dwg-rahmen-test.ts"), "utf8");
    assert.match(ts, /import \{ page as p0 \} from '\.\.\/pages\/saulen-im-zeitverlauf';/);
    assert.match(ts, /"pages": \[p0, p1, p2\]/);
    assert.match(ts, /"resolution": "fullhd"/);
    assert.match(ts, /"visualHeaders": false/);
    assert.match(ts, /"footer": "Demodaten/);
    assert.match(ts, /"label": "Jahr"/);
    const page = fs.readFileSync(path.join(src, "dwg/pages/saulen-im-zeitverlauf.ts"), "utf8");
    for (const k of ['"template": "C03"', '"group": "ChartKitchen · Zeitverlauf"', '"description": "Wie entwickelt']) { assert.ok(page.includes(k), k); }
    // Zonen nach dem Pixelraster (FHD: Kopf 96, Filter 300, Fuß 36, Rand 27, Inhalt 1566 × 894)
    const zones = JSON.parse(page.slice(page.indexOf('"zones": ') + 9, page.indexOf('"filters"')).trim().replace(/,$/, ""));
    assert.deepEqual(zones.content, { x: 327, y: 123, w: 1566, h: 894 });
    assert.deepEqual(zones.filter, { x: 0, y: 96, w: 300, h: 948 });
    assert.deepEqual(zones.footer, { x: 0, y: 1044, w: 1920, h: 36 });
    // Kachelfeld formats (nur App) und Boolean-Kachelfilter kommen in die Seiten-Spec bzw. die Abfrage
    const withFormats = structuredClone(RAHMEN);
    withFormats.pages[2].tiles[0].formats = { "[actual]": "0.0 %" };
    withFormats.pages[2].tiles[0].filters = [{ column: "'Calender'[Year]", values: [true] }];
    const app3 = fakeApp();
    await generateAppPages({ appDir: app3, spec: withFormats, connector: "guv" });
    const p3 = path.join(app3, "packages/frontend/src/dwg/pages/abweichung-nach-land");
    assert.match(fs.readFileSync(`${p3}.ts`, "utf8"), /"formats": \{\s*"\[actual\]": "0\.0 %"/);
    assert.match(fs.readFileSync(`${p3}.dax`, "utf8"), /TREATAS\(\{TRUE\(\)\}, 'Calender'\[Year\]\)/);
    const dax = fs.readFileSync(path.join(src, "dwg/apps/dwg-rahmen-test.dax"), "utf8");
    assert.match(dax, /EVALUATE\nSUMMARIZECOLUMNS\('Calender'\[Year\]\)\nORDER BY 'Calender'\[Year\]/);
    // ohne Slicer: App-Datei trotzdem (Navigation), aber keine Slicer-Abfragen
    const app2 = fakeApp();
    await generateAppPages({ appDir: app2, spec: SPEC, connector: "guv" });
    assert.match(fs.readFileSync(path.join(app2, "packages/frontend/src/dwg/apps/dwg-spike.ts"), "utf8"), /"slicers": \[\]/);
    assert.ok(!fs.existsSync(path.join(app2, "packages/frontend/src/dwg/apps/dwg-spike.dax")));
});

await test("Layout-Vertrag: Kacheln im Inhaltsbereich des Pixelrasters", async () => {
    const bad = structuredClone(RAHMEN);
    bad.pages[0].tiles[0].rect = [300, 123, 1593, 438];
    bad.pages[1].tiles[0].rect = [327, 123, 1566, 920];
    await assert.rejects(generateAppPages({ appDir: fakeApp(), spec: bad, connector: "guv" }),
        e => e.message.includes("Kachel monat: [300, 123, 1593, 438] liegt nicht im Inhaltsbereich (x 327 bis 1893, y 123 bis 1017")
            && /Kachel bruecke: .* liegt nicht im Inhaltsbereich/.test(e.message));
    // ohne Slicer und Auflösung gilt der Vertrag nicht (bestehende Seiten)
    const free = structuredClone(bad);
    delete free.slicers;
    delete free.resolution;
    await generateAppPages({ appDir: fakeApp(), spec: free, connector: "guv" });
});

await test("Pixelraster aus layout/pixelgrid.mjs: Generator prüft damit, App bekommt das Modul", async () => {
    const z = layoutOf(RAHMEN, RAHMEN.pages[0]);
    assert.deepEqual(z.content, { x: 327, y: 123, w: 1566, h: 894 });
    assert.deepEqual(place(z, 0, 6, 6, 12), RAHMEN.pages[0].tiles[1].rect);
    const app = fakeApp();
    await generateAppPages({ appDir: app, spec: RAHMEN, connector: "guv" });
    const grid = path.join(app, "packages/frontend/src/vendor/dwg-pixelgrid");
    assert.ok(fs.existsSync(path.join(grid, "pixelgrid.js")) && fs.existsSync(path.join(grid, "pixelgrid.d.ts")));
    assert.equal(fs.readFileSync(path.join(grid, "pixelgrid.js"), "utf8"), fs.readFileSync(path.join(HERE, "../../layout/pixelgrid.mjs"), "utf8"));
    const ts = fs.readFileSync(path.join(app, "packages/frontend/src/dwg/apps/dwg-rahmen-test.ts"), "utf8");
    assert.match(ts, /"chrome": {/);
});

await test("prüft Slicer und Seitenkennungen", async () => {
    const s1 = structuredClone(RAHMEN);
    s1.slicers.push({ column: "Jahr", label: "Kaputt" }, { column: "'Calender'[Year]", label: "Doppelt" });
    s1.slicers[0].default = [2025, 2026];
    s1.pages[2].template = "C03";
    await assert.rejects(generateAppPages({ appDir: fakeApp(), spec: s1, connector: "guv" }), e =>
        /Kaputt.*Spalte mit Tabelle/.test(e.message) && /Doppelt.*gibt es schon/.test(e.message)
        && /Einfachauswahl mit 2 Startwerten/.test(e.message) && /Kennung „c03“/.test(e.message));
    const s2 = structuredClone(RAHMEN);
    s2.slicers[1].column = "'Sales Demo'[Land]";
    await assert.rejects(generateAppPages({ appDir: fakeApp(), spec: s2, connector: "guv", model: MODEL }), /Slicer „Land“/);
});

await test("Datumswerte: Spaltentyp aus dem TMDL in die Spec, Filterwerte gegen den Datentyp geprüft", async () => {
    const bad = structuredClone(RAHMEN);
    bad.slicers[1].default = [2026];
    bad.pages[0].tiles[0].filters = [{ column: "'fact-guv'[Datum]", values: ["März"] }];
    bad.pages[1].filters = [{ column: "'fact-guv'[Datum]", values: [20260301] }];
    await assert.rejects(generateAppPages({ appDir: fakeApp(), spec: bad, connector: "guv", model: MODEL }), e =>
        e.message.includes("Slicer „Land“, default, 'Sales Demo'[Country]: 2026 ist kein Text")
        && e.message.includes(`Kachel monat, Filter, 'fact-guv'[Datum]: "März" ist kein Datum`)
        && e.message.includes("Seite „Brücke über die Monate“, Filter, 'fact-guv'[Datum]: 20260301 ist kein Datum"));
    const ok = structuredClone(RAHMEN);
    ok.pages[0].tiles[0].filters = [{ column: "'fact-guv'[Datum]", values: ["2026-03-01"] }];
    const app = fakeApp();
    await generateAppPages({ appDir: app, spec: ok, connector: "guv", model: MODEL });
    const dir = path.join(app, "packages/frontend/src/dwg");
    const page = fs.readFileSync(path.join(dir, "pages/saulen-im-zeitverlauf.ts"), "utf8");
    assert.match(page, /"columnTypes": \{[^}]*"'fact-guv'\[Datum\]": "dateTime"/);
    assert.match(page, /"'Sales Demo'\[Country\]": "string"/);
    assert.match(fs.readFileSync(path.join(dir, "pages/saulen-im-zeitverlauf.dax"), "utf8"), /TREATAS\(\{DATE\(2026, 3, 1\)\}, 'fact-guv'\[Datum\]\)/);
    assert.match(fs.readFileSync(path.join(dir, "apps/dwg-rahmen-test.ts"), "utf8"), /"columnTypes": \{\s*"'Sales Demo'\[Country\]": "string"\s*\}/);
    // ohne Modell keine Typen: die App liest ISO-Text als Datum (bisheriges Verhalten)
    const app2 = fakeApp();
    await generateAppPages({ appDir: app2, spec: ok, connector: "guv" });
    assert.ok(!fs.readFileSync(path.join(app2, "packages/frontend/src/dwg/pages/saulen-im-zeitverlauf.ts"), "utf8").includes("columnTypes"));
});

// Spec-Prüfung: jede Lücke eine Meldung mit Seite und Kachel, nie ein TypeError
const specMessage = spec => { try { checkSpec(spec); return ""; } catch (e) { return e.message; } };
const tileSpec = () => structuredClone({ name: "S", pages: [{ name: "P", tiles: [
    { id: "a", visual: "chartkitchen", rect: [0, 0, 100, 100], bindings: { category: "'T'[X]", actual: "'T'[Y]" } }] }] });

await test("checkSpec: pages, Seitenname, tiles", () => {
    assert.equal(specMessage(tileSpec()), "");
    const noPages = tileSpec(); delete noPages.pages;
    assert.match(specMessage(noPages), /pages fehlt oder ist keine Liste/);
    assert.match(specMessage({ name: "S", pages: "nope" }), /pages fehlt oder ist keine Liste/);
    const noName = tileSpec(); delete noName.pages[0].name;
    assert.match(specMessage(noName), /Seite 1: name fehlt/);
    const noTiles = tileSpec(); delete noTiles.pages[0].tiles;
    assert.match(specMessage(noTiles), /Seite „P“: tiles fehlt oder ist keine Liste/);
});

await test("checkSpec: deploy.addOnly und pages[].framedFrom (Herkunft aus einem bestehenden Projekt)", () => {
    const ok = tileSpec(); ok.deploy = { addOnly: true }; ok.pages[0].framedFrom = { name: "Alt", page: "abc" };
    assert.equal(specMessage(ok), "");
    assert.equal(addOnlyOf(ok), true);
    assert.equal(addOnlyOf(tileSpec()), false);
    const bad = tileSpec(); bad.deploy = { addOnly: "ja" }; bad.pages[0].framedFrom = { page: 3 };
    assert.match(specMessage(bad), /deploy\.addOnly muss true oder false sein/);
    assert.match(specMessage(bad), /Seite „P“: framedFrom braucht name/);
    assert.match(specMessage({ ...tileSpec(), deploy: true }), /deploy muss ein Objekt sein/);
});

await test("checkSpec: Kachel id, visual, bindings", () => {
    const noId = tileSpec(); delete noId.pages[0].tiles[0].id;
    assert.match(specMessage(noId), /Seite „P“, Kachel 1: id fehlt/);
    const dup = tileSpec(); dup.pages[0].tiles.push(structuredClone(dup.pages[0].tiles[0]));
    assert.match(specMessage(dup), /Seite „P“, Kachel a: id kommt auf der Seite mehrfach vor/);
    const big = tileSpec(); big.pages[0].tiles[0].visual = "chartKitchen";
    assert.match(specMessage(big), /Seite „P“, Kachel a: visual „chartKitchen“ gibt es nicht \(gültig: chartkitchen, pnl/);
    const noBind = tileSpec(); delete noBind.pages[0].tiles[0].bindings;
    assert.match(specMessage(noBind), /Seite „P“, Kachel a: bindings fehlt oder ist kein Objekt/);
    // gleiche id auf zwei Seiten ist erlaubt
    const two = tileSpec(); two.pages.push({ name: "Q", tiles: structuredClone(two.pages[0].tiles) });
    assert.equal(specMessage(two), "");
});

await test("checkSpec: sortBy je Kachel (Spalte oder Measure)", () => {
    const ok = tileSpec(); ok.pages[0].tiles[0].sortBy = { "'T'[X]": "'T'[XNr]" };
    assert.equal(specMessage(ok), "");
    ok.pages[0].tiles[0].sortBy = { "'T'[X]": { measure: "actual", desc: true } };
    assert.equal(specMessage(ok), "");
    const bad = (v, rx) => { const s = tileSpec(); s.pages[0].tiles[0].sortBy = v; assert.match(specMessage(s), rx); };
    bad("actual", /sortBy muss ein Objekt sein/);
    bad({ X: "'T'[N]" }, /sortBy-Schlüssel X muss eine Spalte/);
    bad({ "'T'[X]": "N" }, /sortBy für 'T'\[X\] muss eine Sortierspalte/);
    bad({ "'T'[X]": { desc: true } }, /measure fehlt/);
    bad({ "'T'[X]": { measure: "actual", desc: "ja" } }, /desc muss true oder false sein/);
    bad({ "'T'[X]": { measure: "actual", dir: 1 } }, /„dir“ gibt es nicht/);
});

await test("sortBy nach Measure über Mini-DAX: Reihenfolge, Zeilenmenge (IGNORE), Filter, showItemsWithNoData, P&L-Ebenen", async () => {
    const { daxQuery } = await import(pathToFileURL(path.join(HERE, "../../visuals/dist/dwg-visuals.js")).href);
    const { createEngine } = await import("./minidax.mjs");
    // Cat C hat keinen Ist-Wert (V leer), aber einen Vorjahreswert (W)
    const rows = [["A", "x", 1, 2], ["A", "y", 1, 2], ["B", "x", 5, 1], ["B", "y", 0, 1], ["C", "x", 3, 6], ["D", "x", null, 9]];
    const e = createEngine({ fact: "S", tables: { S: { columns: ["Cat", "Ser", "V", "W"], rows } }, relationships: [], measures: { AC: "SUM('S'[V])", PY: "SUM('S'[W])" } });
    const run = (kind, b, o) => { const q = daxQuery(kind, b, o); const r = e.query(q.query); return { q, r, cats: r.rows.map(x => x[0]) }; };
    const b = { category: "'S'[Cat]", actual: "[AC]" };
    assert.deepEqual(run("chartkitchen", b, { sortBy: { "'S'[Cat]": { measure: "actual", desc: true } } }).cats, ["B", "C", "A"]);
    assert.deepEqual(run("chartkitchen", b, { sortBy: { "'S'[Cat]": { measure: "actual" } } }).cats, ["A", "C", "B"]);
    // Rolle und Verweis auf dasselbe Measure geben dieselbe Reihenfolge
    assert.deepEqual(run("chartkitchen", b, { sortBy: { "'S'[Cat]": { measure: "[AC]", desc: true } } }).cats, ["B", "C", "A"]);
    // ungebundenes Measure: sortiert, ändert die Zeilenmenge nicht (D hat nur PY, kein AC: bleibt draußen)
    const ign = run("chartkitchen", b, { sortBy: { "'S'[Cat]": { measure: "[PY]", desc: true } } });
    assert.deepEqual(ign.cats, ["C", "A", "B"]);
    assert.deepEqual(ign.cats.slice().sort(), run("chartkitchen", b).cats.slice().sort());
    assert.equal(ign.r.columns.length, 3, "Zusatzspalte steht im Ergebnis");
    // mit Filter
    assert.deepEqual(run("chartkitchen", b, { filters: [{ column: "'S'[Cat]", values: ["A", "B"] }], sortBy: { "'S'[Cat]": { measure: "actual", desc: true } } }).cats, ["B", "A"]);
    // mit showItemsWithNoData: leere Zeilen bleiben, Reihenfolge nach Measure (leer zuletzt bei DESC)
    const all = run("chartkitchen", b, { showItemsWithNoData: true, sortBy: { "'S'[Cat]": { measure: "actual", desc: true } } });
    assert.deepEqual(all.cats.slice(0, 3), ["B", "C", "A"]);
    assert.ok(all.cats.includes("D"));
    // P&L mit mehreren Ebenen: nur die innerste sortiert nach Measure, die äußere bleibt in Spaltenreihenfolge
    const pl = run("pnl", { levels: ["'S'[Cat]", "'S'[Ser]"], ac: "[AC]" }, { sortBy: { "'S'[Ser]": { measure: "ac", desc: true } } });
    assert.deepEqual(pl.r.rows.filter(x => x[0] === "A").map(x => x[1]), ["x", "y"]);
    assert.deepEqual(pl.r.rows.filter(x => x[0] === "B").map(x => x[1]), ["x", "y"]);
    assert.deepEqual(pl.r.rows.map(x => x[0]), ["A", "A", "B", "B", "C"]);
    assert.throws(() => daxQuery("pnl", { levels: ["'S'[Cat]", "'S'[Ser]"], ac: "[AC]" }, { sortBy: { "'S'[Cat]": { measure: "ac" } } }), /nur für die innerste/);
});

await test("checkFields: sortBy nach Measure gegen das Modell (Rolle, Verweis, Spalte statt Measure)", async () => {
    const { ROLES } = await import(pathToFileURL(path.join(HERE, "../../visuals/dist/dwg-visuals.js")).href);
    const model = readModel(path.join(HERE, "../../examples/ChartKitchen byDatenWG Demo.SemanticModel"));
    const tile = sortBy => ({ id: "t", bindings: { category: "'Calender'[Month Name Short]", actual: "'Sales Demo'[AC]" }, sortBy });
    const probs = sortBy => checkFields(tile(sortBy), model, ROLES.chartkitchen);
    const col = "'Calender'[Month Name Short]";
    assert.deepEqual(probs({ [col]: { measure: "actual" } }), []);
    assert.deepEqual(probs({ [col]: { measure: "'Sales Demo'[PY]", desc: true } }), []);
    assert.equal(probs({ [col]: "'Calender'[Month]" }).length, 0);
    assert.equal(probs({ [col]: { measure: "'Calender'[Month]" } }).length, 1, "Spalte statt Measure");
    assert.match(probs({ [col]: { measure: "[actual]" } })[0], /gebundene Rolle heißt actual \(ohne Klammern\)/);
});

await test("checkSpec: filters auf Seite und Kachel", () => {
    const f1 = tileSpec(); f1.pages[0].filters = "nope";
    assert.match(specMessage(f1), /Seite „P“: filters muss eine Liste sein/);
    const f2 = tileSpec(); f2.pages[0].tiles[0].filters = [{ column: "'T'[Jahr]" }];
    assert.match(specMessage(f2), /Seite „P“, Kachel a, Filter 1: values fehlt oder ist keine Liste/);
    const f3 = tileSpec(); f3.pages[0].filters = [{ column: "'T'[Jahr]", values: [] }];
    assert.match(specMessage(f3), /Seite „P“, Filter 1: values ist leer/);
    const f4 = tileSpec(); f4.pages[0].filters = [{ column: "Jahr", values: [2026] }, "x"];
    assert.match(specMessage(f4), /Filter 1: column muss eine Spalte mit Tabelle sein[^]*Filter 2: erwartet/);
    const ok = tileSpec(); ok.pages[0].filters = [{ column: "'T'[Jahr]", values: [2026] }]; ok.pages[0].tiles[0].filters = [{ column: "'T'[Region]", values: ["Nord"] }];
    assert.equal(specMessage(ok), "");
});

await test("app page zeigt die checkSpec-Meldung bei ungültiger Spec", async () => {
    const bad = tileSpec(); bad.pages[0].tiles[0].filters = [{ column: "'T'[Jahr]" }];
    await assert.rejects(generateAppPages({ appDir: fakeApp(), spec: bad, connector: "guv" }), /Spec passt nicht[^]*Kachel a, Filter 1: values fehlt/);
});

// dwg check über die Kommandozeile
const DWG = path.join(ROOT, "dwg.mjs");
const dwg = (...a) => spawnSync(process.execPath, [DWG, ...a], { encoding: "utf8", cwd: ROOT });
const SHOWCASE = path.join(ROOT, "specs", "showcase.json");
const SHOWCASE_MODEL = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const checkTmp = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-check-"));

await test("dwg check: showcase.json gegen das Showcase-Modell ist grün", () => {
    const r = dwg("check", "--spec", SHOWCASE, "--model", SHOWCASE_MODEL);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // Kachelfilter 'Kalender'[Ist] = true ist ein Flag, kein fester Zeitraum; das Jahr ist ein Slicer mit Vorgabe
    assert.match(r.stdout, /^47 Seiten, 94 Kacheln, 0 Fehler, 0 Warnungen, 0 Hinweise$/m);
    const j = JSON.parse(dwg("check", "--spec", SHOWCASE, "--json").stdout);
    assert.deepEqual(j, { pages: 47, tiles: 94, findings: [], counts: { error: 0, warn: 0, info: 0, waived: 0 }, notes: [] });
});

await test("dwg check: kaputte Spec, Exit 1 und Meldungen mit Seite und Kachel", () => {
    const spec = JSON.parse(fs.readFileSync(SHOWCASE, "utf8"));
    const page = spec.pages[0], [t1, t2] = page.tiles;
    t1.visual = "chartKitchen";
    t2.bindings = { ...t2.bindings, gibtsnicht: "'Fakten'[Umsatz AC]" };
    const firstRole = Object.keys(spec.pages[1].tiles[0].bindings)[0];
    spec.pages[1].tiles[0].bindings[firstRole] = "'Fakten'[Gibt es nicht]";
    const file = path.join(checkTmp, "kaputt.json");
    fs.writeFileSync(file, JSON.stringify(spec));
    let r = dwg("check", "--spec", file, "--model", SHOWCASE_MODEL);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`Seite „${page.name}“, Kachel ${t1.id}: visual „chartKitchen“ gibt es nicht`), r.stdout);
    assert.ok(r.stdout.includes(`Seite „${page.name}“, Kachel ${t2.id}: `) && /gibtsnicht/.test(r.stdout), r.stdout);
    assert.ok(r.stdout.includes(`Seite „${spec.pages[1].name}“, Kachel ${spec.pages[1].tiles[0].id}, Rolle ${firstRole}`), r.stdout);
    assert.match(r.stdout, /^47 Seiten, 94 Kacheln, [3-9] Fehler, 0 Warnungen, 0 Hinweise$/m);
    const j = JSON.parse(dwg("check", "--spec", file, "--model", SHOWCASE_MODEL, "--json").stdout);
    assert.equal(j.pages, 47);
    assert.ok(j.findings.length >= 3);
    assert.equal(j.counts.error, j.findings.length);
    // Befundformat: Code SPEC für Aufbau und Bindungen, FIELD für Felder, die im Modell fehlen; Seite und Kachel gesetzt
    const vis = j.findings.find(f => f.text.includes("chartKitchen"));
    assert.deepEqual({ ...vis, text: undefined, hint: undefined }, { level: "error", code: "SPEC", page: page.name, tile: t1.id, text: undefined, hint: undefined, patch: null, rule: null });
    const fld = j.findings.find(f => f.text.includes(`Rolle ${firstRole}`));
    assert.deepEqual([fld.code, fld.page, fld.tile], ["FIELD", spec.pages[1].name, spec.pages[1].tiles[0].id]);
    assert.equal(j.findings.find(f => f.text.includes("gibtsnicht")).code, "SPEC");
    // Spec ohne pages: eine Meldung, kein TypeError
    fs.writeFileSync(file, "{}");
    r = dwg("check", "--spec", file);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /pages fehlt oder ist keine Liste/);
    assert.doesNotMatch(r.stdout + r.stderr, /TypeError|Cannot read/);
    // Aufruf- und Lesefehler: Exit 2
    assert.equal(dwg("check").status, 2);
    assert.equal(dwg("check", "--spec", path.join(checkTmp, "gibts-nicht.json")).status, 2);
    fs.writeFileSync(file, "{ kaputt");
    assert.equal(dwg("check", "--spec", file).status, 2);
});

await test("dwg check: feste Jahres- und Monatsfilter als Hinweis, Flags und Szenarien nicht", () => {
    const spec = structuredClone(SPEC);
    spec.pages[0].filters = [
        { column: "'Calender'[Year]", values: [2026] },
        { column: "'Calender'[Month]", values: [1, 2, 3] },
        { column: "'Sales Demo'[Scenario]", values: ["Actual"] },
        { column: "'Calender'[Is Current]", values: [true] },
    ];
    spec.pages[0].tiles[0].filters = [{ column: "'Calender'[Geschäftsjahr]", values: [2025] }];
    const file = path.join(checkTmp, "zeit.json");
    fs.writeFileSync(file, JSON.stringify(spec));
    let r = dwg("check", "--spec", file, "--json");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    let j = JSON.parse(r.stdout);
    const texts = j.findings.map(f => f.text);
    assert.equal(j.counts.error, 0, texts.join("\n"));
    assert.equal(j.findings.length, 3, texts.join("\n"));
    assert.ok(j.findings.every(f => f.level === "warn" && f.code === "TIME_FILTER" && f.page === "dwg Spike"));
    assert.deepEqual(j.findings.map(f => f.tile), [null, null, SPEC.pages[0].tiles[0].id]);
    assert.match(texts[0], /'Calender'\[Year\] = 2026: fester Jahreswert[^]*"default": \[2026\] \}\]/);
    assert.match(texts[1], /fester Monatswert[^]*"default": \[1, 2, 3\], "multi": true/);
    assert.ok(texts[2].includes(`Kachel ${SPEC.pages[0].tiles[0].id}, Filter 'Calender'[Geschäftsjahr] = 2025: fester Jahreswert`), texts[2]);
    assert.ok(!texts.some(w => /Scenario|Is Current/.test(w)), texts.join("\n"));
    assert.equal(dwg("check", "--spec", file, "--strict").status, 1, "--strict: feste Zeitfilter (Warnungen) ergeben Exit 1");
    // Spalte schon als Slicer: Schnittmenge, Hinweis auf default
    spec.slicers = [{ column: "'Calender'[Year]", label: "Jahr", default: [2026] }];
    fs.writeFileSync(file, JSON.stringify(spec));
    j = JSON.parse(dwg("check", "--spec", file, "--json").stdout);
    assert.match(j.findings.find(f => f.code === "TIME_FILTER").text, /auch Slicer[^]*Schnittmenge/);
    r = dwg("check", "--spec", file);
    assert.match(r.stdout, /^  Warnung TIME_FILTER: Seite „dwg Spike“, Filter 'Calender'\[Year\]/m);
    // mit Slicern gilt der Rahmen, die Spike-Kacheln liegen dann im Filter-Panel (Fehler); hier zählen die Warnungen
    assert.match(r.stdout, /^1 Seiten, 4 Kacheln, \d+ Fehler, 3 Warnungen, 0 Hinweise$/m);
});

/** Kopie von „DWG GuV.Report“ im Temp-Ordner, verbunden mit dem Demo-Modell (wie pbip/test/unit.mjs) */
function reportCopy() {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-check-pbip-")), "Test.Report");
    fs.cpSync(path.join(ROOT, "examples", "DWG GuV.Report"), dir, { recursive: true });
    const f = path.join(dir, "definition.pbir");
    const pbir = JSON.parse(fs.readFileSync(f, "utf8"));
    pbir.datasetReference.byPath.path = path.relative(dir, MODEL).split(path.sep).join("/");
    fs.writeFileSync(f, JSON.stringify(pbir, null, 2));
    return dir;
}

await test("dwg check --model: Werttypen wie die Generatoren (VALUE_TYPE); grün heißt, pbip pages und app page laufen", async () => {
    const { addPages } = await import("../../pbip/lib/report.mjs");
    const good = JSON.parse(fs.readFileSync(path.join(ROOT, "app", "test", "rahmen-spec.json"), "utf8"));
    good.slicers[0] = { column: "'dim-jahr'[Jahr]", label: "Jahr", default: [2026] };
    good.savedFilters = [{ name: "Vorjahr", filters: [{ column: "'dim-jahr'[Jahr]", values: [2025] }] }];
    good.chipRow = false;                                                                 // Rechtecke der Spec ohne Chip-Zeile
    const bad = structuredClone(good);
    bad.slicers[0].default = ["2026"];                                                    // Text auf int64
    bad.pages[2].filters = [{ column: "'Sales Demo'[Country]", values: [7] }];            // Zahl auf Text
    bad.pages[0].tiles[1].filters = [{ column: "'Sales Demo'[Region]", values: [7] }];
    bad.savedFilters[0].filters[0].values = ["2025"];
    const file = path.join(checkTmp, "werttypen.json");
    fs.writeFileSync(file, JSON.stringify(bad));
    const r = dwg("check", "--spec", file, "--model", MODEL, "--json");
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const j = JSON.parse(r.stdout);
    const vt = j.findings.filter(f => f.code === "VALUE_TYPE");
    assert.equal(vt.length, 4, JSON.stringify(j.findings, null, 1));
    assert.ok(vt.every(f => f.level === "error"));
    assert.deepEqual(vt.map(f => [f.page, f.tile]).sort((a, b) => String(a).localeCompare(String(b))),
        [[null, null], [null, null], ["Abweichung nach Land", null], ["Säulen im Zeitverlauf", "land"]].sort((a, b) => String(a).localeCompare(String(b))));
    const text = vt.map(f => f.text).join("\n");
    assert.match(text, /Slicer „Jahr“, default, 'dim-jahr'\[Jahr\]: "2026" ist keine ganze Zahl \(Spalte int64\)/);
    assert.match(text, /Seite „Abweichung nach Land“, Filter, 'Sales Demo'\[Country\]: 7 ist kein Text/);
    assert.match(text, /Kachel land, Filter, 'Sales Demo'\[Region\]: 7 ist kein Text/);
    assert.match(text, /Gespeicherter Filter „Vorjahr“, 'dim-jahr'\[Jahr\]: "2025" ist keine ganze Zahl/);
    assert.ok(!j.findings.some(f => f.code === "FIELD"), "Werttypen sind keine Feldfehler");
    // dieselben Fälle lehnen die Generatoren ab
    assert.throws(() => addPages(reportCopy(), bad), /Werte passen nicht zum Datentyp/);
    await assert.rejects(generateAppPages({ appDir: fakeApp(), spec: bad, connector: "guv", model: MODEL }), /ist keine ganze Zahl/);
    // grün in check: beide Generatoren laufen durch
    fs.writeFileSync(file, JSON.stringify(good));
    const g = dwg("check", "--spec", file, "--model", MODEL);
    assert.equal(g.status, 0, g.stdout + g.stderr);
    assert.match(g.stdout, / 0 Fehler, /);
    assert.equal(addPages(reportCopy(), good).created.length, 3);
    assert.ok((await generateAppPages({ appDir: fakeApp(), spec: good, connector: "guv", model: MODEL })).written.length);
});

await test("dwg check: DAX als Kennzahl ist ein Hinweis (nur App, pbip pages lehnt ab), kein Fehler", async () => {
    const { addPages } = await import("../../pbip/lib/report.mjs");
    const spec = structuredClone(SPEC);
    spec.pages[0].tiles[1].bindings.actual = "SUM('Sales Demo'[Value])";
    delete spec.pages[0].filters;                                         // fester Jahresfilter wäre eine Warnung
    const file = path.join(checkTmp, "dax.json");
    fs.writeFileSync(file, JSON.stringify(spec));
    for (const extra of [[], ["--model", MODEL]]) {
        const r = dwg("check", "--spec", file, ...extra, "--json");
        assert.equal(r.status, 0, r.stdout + r.stderr);
        const j = JSON.parse(r.stdout);
        const dax = j.findings.filter(f => f.code === "DAX_MEASURE");
        assert.equal(dax.length, 1, JSON.stringify(j.findings, null, 1));
        assert.deepEqual([dax[0].level, dax[0].page, dax[0].tile], ["info", "dwg Spike", spec.pages[0].tiles[1].id]);
        assert.match(dax[0].text, /Rolle actual: DAX-Ausdruck statt Feldreferenz, nur App, `pbip pages` lehnt ab/);
        assert.equal(j.counts.error, 0);
    }
    assert.equal(dwg("check", "--spec", file, "--model", MODEL, "--strict").status, 0, "ein Hinweis ist keine Warnung");
    assert.throws(() => addPages(reportCopy(), spec), /ist keine Feldreferenz/);
});

const GOOGLE_INDEX = `<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <title>App</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&display=swap" rel="stylesheet" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;

await test("app page mit deploy.addOnly: fremde App bleibt unverändert, nur neue Dateien, Hinweise zum Einbinden (E6)", async () => {
    const app = fakeApp();
    const front = path.join(app, "packages/frontend");
    fs.writeFileSync(path.join(front, "index.html"), GOOGLE_INDEX);
    fs.writeFileSync(path.join(front, "src/App.tsx"), "export const App = () => null;\n");
    fs.writeFileSync(path.join(app, "fabscan.json"), '{ "eigen": true }\n');
    const list = dir => fs.readdirSync(dir, { recursive: true }).sort().filter(f => fs.statSync(path.join(dir, f)).isFile()).map(f => `${f}:${fs.readFileSync(path.join(dir, f), "utf8")}`);
    const before = new Set(list(app));
    const spec = { ...structuredClone(SPEC), name: "Spike (Standard)", deploy: { addOnly: true } };
    const r = await generateAppPages({ appDir: app, spec, connector: "guv", model: MODEL });
    assert.ok(r.addOnly && r.foreign);
    for (const f of before) { assert.ok(list(app).includes(f), `unverändert: ${f.split(":")[0]}`); }
    assert.ok(!r.written.some(w => w.startsWith("index.html") || w.includes("fabscan.json")), r.written.join("\n"));
    assert.ok(r.manual.some(m => m.includes("/src/vendor/dwg-fonts/dwg-fonts.css")), r.manual.join("\n"));
    assert.ok(r.manual.some(m => /fabscan\.json der App nicht geändert/.test(m)));
    assert.ok(r.manual.some(m => /App\.tsx und Router .* nicht geändert.*dwg\/apps\/spike-standard/.test(m)));
    assert.ok(fs.existsSync(path.join(front, "src/dwg/apps/spike-standard.ts")));
    // zweiter Lauf derselben Spec: eigene Dateien, geht; Seite einer anderen Spec mit gleichem Namen: Abbruch vor dem Schreiben
    await generateAppPages({ appDir: app, spec, connector: "guv" });
    const pageFile = fs.readdirSync(path.join(front, "src/dwg/pages")).find(f => f.endsWith(".ts"));
    const snap = list(app).join("\n");
    await assert.rejects(generateAppPages({ appDir: app, spec: { ...spec, name: "Andere" }, connector: "guv" }),
        e => e.message.includes("nichts geschrieben") && e.message.includes("aus der App-Spec „Spike (Standard)“") && /Andere Namen wählen/.test(e.message));
    assert.equal(list(app).join("\n"), snap, "Abbruch lässt die App unverändert");
    assert.ok(pageFile);
    // ohne deploy.addOnly wie bisher: index.html wird umgestellt
    const plain = fakeApp();
    fs.writeFileSync(path.join(plain, "packages/frontend/index.html"), GOOGLE_INDEX);
    const g = await generateAppPages({ appDir: plain, spec: SPEC, connector: "guv" });
    assert.ok(!g.addOnly && !g.foreign && !g.manual.length && g.written.some(w => w.startsWith("index.html")));
});

await test("app page liefert die Schriften lokal mit und entfernt die Google-Links aus index.html", async () => {
    const app = fakeApp();
    const index = path.join(app, "packages/frontend/index.html");
    fs.writeFileSync(index, GOOGLE_INDEX);
    let r = dwg("check", "--app", app);
    assert.equal(r.status, 0, "Warnungen ohne --strict: Exit 0");
    assert.match(r.stdout, /index\.html:6: Schrift von einem fremden Server/);
    assert.match(r.stdout, /^0 Fehler, 3 Warnungen, 0 Hinweise$/m);
    assert.match(r.stdout, /^  Warnung FONT: App packages\/frontend\/index\.html:6: /m);
    const gen = await generateAppPages({ appDir: app, spec: SPEC, connector: "guv" });
    assert.ok(gen.written.includes("index.html (3 Links zu Schrift-Diensten entfernt, Schriften lokal eingebunden)"), gen.written.join("\n"));
    const html = fs.readFileSync(index, "utf8");
    assert.doesNotMatch(html, /googleapis|gstatic/);
    assert.equal((html.match(/dwg-fonts\.css/g) ?? []).length, 1);
    assert.match(html, /<link rel="stylesheet" href="\/src\/vendor\/dwg-fonts\/dwg-fonts\.css" \/>\n  <\/head>/);
    const fonts = path.join(app, "packages/frontend/src/vendor/dwg-fonts");
    for (const f of ["dwg-fonts.css", "OFL-Geist.txt", "OFL-JetBrainsMono.txt", "geist-normal-100-900-latin.woff2", "jetbrains-mono-normal-100-800-latin.woff2"]) {
        assert.ok(fs.existsSync(path.join(fonts, f)), f);
    }
    const css = fs.readFileSync(path.join(fonts, "dwg-fonts.css"), "utf8");
    assert.equal((css.match(/@font-face/g) ?? []).length, 4);
    for (const m of css.matchAll(/url\(([^)]+)\)/g)) { assert.ok(fs.existsSync(path.join(fonts, m[1])), m[1]); }
    // zweiter Lauf ändert index.html nicht mehr
    const again = await generateAppPages({ appDir: app, spec: SPEC, connector: "guv" });
    assert.ok(!again.written.some(w => w.startsWith("index.html")));
    assert.equal(fs.readFileSync(index, "utf8"), html);
    r = dwg("check", "--app", app, "--strict");
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /^0 Fehler, 0 Warnungen, 0 Hinweise$/m);
    // fremde Schrift an anderer Stelle (CSS der App) meldet check als Warnung FONT, app page lässt sie stehen
    fs.writeFileSync(path.join(app, "packages/frontend/src/extra.css"), "@import url('https://fonts.googleapis.com/css2?family=Inter');\n");
    r = dwg("check", "--app", app, "--strict", "--json");
    assert.equal(r.status, 1, "--strict: fremde Schriften ergeben Exit 1");
    const font = JSON.parse(r.stdout).findings;
    assert.equal(font.length, 1);
    assert.deepEqual([font[0].level, font[0].code], ["warn", "FONT"]);
    assert.match(font[0].text, /src\/extra\.css:1: Schrift von einem fremden Server/);
});

await test("app page --model schreibt fabscan.json (Konnektor → Modell) und behält eigene Einträge", async () => {
    const app = fakeApp();
    const cfg = path.join(app, "fabscan.json");
    const nofilter = structuredClone(SPEC);
    delete nofilter.pages[0].filters;
    await generateAppPages({ appDir: app, spec: nofilter, connector: "guv" });
    assert.ok(!fs.existsSync(cfg), "ohne --model und ohne feste Filter keine fabscan.json");
    fs.writeFileSync(cfg, JSON.stringify({ connectors: { "andere:x": "Y" }, models: ["../Y.SemanticModel"], ausnahmen: [{ id: "SEC-CDN" }] }));
    const r = await generateAppPages({ appDir: app, spec: SPEC, connector: "guv", model: MODEL });
    assert.equal(r.fabscan, cfg);
    const j = JSON.parse(fs.readFileSync(cfg, "utf8"));
    const rel = path.relative(fs.realpathSync.native(app), path.dirname(MODEL)).split(path.sep).join("/");
    assert.deepEqual(j.connectors, { "andere:x": "Y", [`${path.basename(app)}:guv`]: "ChartKitchen byDatenWG Demo" });
    assert.deepEqual(j.models, ["../Y.SemanticModel", rel]);
    assert.deepEqual(j.ausnahmen, [{ id: "SEC-CDN" }]);
    assert.ok(fs.existsSync(path.resolve(app, rel, path.basename(MODEL))), "Ordner des Modells relativ zur App");
    assert.ok(r.written.some(w => w.includes("fabscan.json (Konnektor guv → Modell „ChartKitchen byDatenWG Demo“, 1 feste Filter sichtbar")), r.written.join("\n"));
    // zweiter Lauf: kein doppelter Modellpfad
    await generateAppPages({ appDir: app, spec: SPEC, connector: "guv", model: MODEL });
    assert.deepEqual(JSON.parse(fs.readFileSync(cfg, "utf8")).models, ["../Y.SemanticModel", rel]);
    fs.writeFileSync(cfg, "{ kaputt");
    await assert.rejects(generateAppPages({ appDir: app, spec: SPEC, connector: "guv", model: MODEL }), /fabscan\.json: .*reparieren oder löschen/);
});

await test("fabscan.json: visibleFilters aus Seiten- und Kachelfiltern, je Seite mit ihrer .dax-Datei", async () => {
    const app = fakeApp();
    const cfg = path.join(app, "fabscan.json");
    const spec = structuredClone(SPEC);
    spec.pages[0].filters = [{ column: "'Calender'[Year]", values: [2026] }, { column: "'Calender'[Month]", values: [1, 2, 3, 4] }];
    spec.pages[0].tiles[0].filters = [{ column: "'Sales Demo'[Scenario]", values: ["AC"] }, { column: "'Calender'[Month]", values: [3, 4, 5] }];
    spec.pages[0].tiles[1].filters = [{ column: "'Calender'[Date]", values: ["2026-03-01"] }];
    spec.slicers = undefined;
    // ohne --model: nur visibleFilters, keine connectors/models
    const r = await generateAppPages({ appDir: app, spec, connector: "guv" });
    assert.ok(r.written.some(w => w === "../../fabscan.json (4 feste Filter sichtbar, für fabscan)" || w.includes("feste Filter sichtbar")), r.written.join("\n"));
    let j = JSON.parse(fs.readFileSync(cfg, "utf8"));
    assert.equal(j.connectors, undefined);
    const file = "packages/frontend/src/dwg/pages/dwg-spike.dax";
    assert.ok(fs.existsSync(path.join(app, file)), "Dateipfad relativ zum App-Ordner zeigt auf die Seiten-Abfragen");
    assert.deepEqual(j.visibleFilters, [
        { column: "'Calender'[Year]", values: [2026], file, source: "dwg" },
        { column: "'Calender'[Month]", values: [1, 2, 3, 4], file, source: "dwg" },
        { column: "'Sales Demo'[Scenario]", values: ["AC"], file, source: "dwg" },
        // Seite 1..4 und Kachel 3..5 auf derselben Spalte: in der Abfrage zwei TREATAS, also zwei Einträge
        { column: "'Calender'[Month]", values: [3, 4, 5], file, source: "dwg" },
        // Datum steht in der Abfrage als DATE(…), daher ohne values
        { column: "'Calender'[Date]", file, source: "dwg" },
    ]);
    const dax = fs.readFileSync(path.join(app, file), "utf8");
    assert.ok(dax.includes("TREATAS({3, 4, 5}, 'Calender'[Month])") && dax.includes("TREATAS({1, 2, 3, 4}, 'Calender'[Month])"), "Werte wie in der Abfrage");
    // eigene Einträge bleiben, die von dwg werden ersetzt (Filter aus der Spec entfernt → Eintrag weg)
    j.visibleFilters.push("'Kalender'[Ist] = TRUE", { column: "'X'[Y]", values: [1], file: "a.dax" });
    fs.writeFileSync(cfg, JSON.stringify(j));
    spec.pages[0].tiles[0].filters = undefined;
    spec.pages[0].tiles[1].filters = undefined;
    await generateAppPages({ appDir: app, spec, connector: "guv" });
    j = JSON.parse(fs.readFileSync(cfg, "utf8"));
    assert.deepEqual(j.visibleFilters, [
        "'Kalender'[Ist] = TRUE", { column: "'X'[Y]", values: [1], file: "a.dax" },
        { column: "'Calender'[Year]", values: [2026], file, source: "dwg" },
        { column: "'Calender'[Month]", values: [1, 2, 3, 4], file, source: "dwg" },
    ]);
    // Slicer landen nicht in visibleFilters; ohne feste Filter verschwindet der Schlüssel
    const onlySlicer = structuredClone(SPEC);
    delete onlySlicer.pages[0].filters;
    const app2 = fakeApp();
    fs.writeFileSync(path.join(app2, "fabscan.json"), JSON.stringify({ visibleFilters: [{ column: "'A'[B]", values: [1], file: "packages/frontend/src/dwg/pages/dwg-spike.dax", source: "dwg" }] }));
    await generateAppPages({ appDir: app2, spec: onlySlicer, connector: "guv" });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(app2, "fabscan.json"), "utf8")), {});
});

await test("fabscan.json: zwei Specs in einer App (zwei Konnektoren), jeder Lauf ersetzt nur seine Seiten", async () => {
    const app = fakeApp("connectors:\n  - name: guv\n    type: fabric-semanticmodel\n  - name: zweite\n    type: fabric-semanticmodel\n");
    const cfg = path.join(app, "fabscan.json");
    const a = structuredClone(SPEC);
    a.pages[0].filters = [{ column: "'Calender'[Year]", values: [2026] }];
    const b = structuredClone(SPEC);
    b.name = "Zweite";
    b.pages[0].name = "Zweite Seite";
    b.pages[0].filters = [{ column: "'Calender'[Month]", values: [1, 2] }];
    await generateAppPages({ appDir: app, spec: a, connector: "guv", model: MODEL });
    await generateAppPages({ appDir: app, spec: b, connector: "zweite" });
    let j = JSON.parse(fs.readFileSync(cfg, "utf8"));
    const fa = "packages/frontend/src/dwg/pages/dwg-spike.dax", fb = "packages/frontend/src/dwg/pages/zweite-seite.dax";
    assert.deepEqual(j.visibleFilters.map(e => [e.column, e.file]), [["'Calender'[Year]", fa], ["'Calender'[Month]", fb]]);
    assert.deepEqual(Object.keys(j.connectors), [`${path.basename(app)}:guv`], "zweiter Lauf ohne --model ändert die Zuordnung nicht");
    // erste Spec mit anderem Jahr: nur ihr Eintrag wird ersetzt
    a.pages[0].filters = [{ column: "'Calender'[Year]", values: [2025] }];
    await generateAppPages({ appDir: app, spec: a, connector: "guv", model: MODEL });
    j = JSON.parse(fs.readFileSync(cfg, "utf8"));
    assert.deepEqual(j.visibleFilters.map(e => [e.column, e.values, e.file]), [["'Calender'[Month]", [1, 2], fb], ["'Calender'[Year]", [2025], fa]]);
});

await test("visibleFiltersOf: Showcase-Spec, eine Datei je Seite, keine doppelten Einträge", async () => {
    const { visibleFiltersOf } = await import("../lib/fabscan.mjs");
    const show = JSON.parse(fs.readFileSync(SHOWCASE, "utf8"));
    const v = visibleFiltersOf(show, p => slug(p.name));
    const keys = v.map(e => JSON.stringify(e));
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(v.every(e => e.file.startsWith("packages/frontend/src/dwg/pages/") && e.file.endsWith(".dax") && e.source === "dwg"));
    assert.ok(v.some(e => e.column === "'Kalender'[Ist]" && e.values?.[0] === true));
    assert.ok(!v.some(e => e.column === "'Kalender'[Jahr]"), "Jahr ist in der Showcase-Spec ein Slicer, kein fester Filter");
});

await test("feste Filter als Chips (fixedFilterChips, fixedChipText)", async () => {
    const app = fakeApp();
    await generateAppPages({ appDir: app, spec: SPEC, connector: "guv" });
    const out = path.join(app, "chips.mjs");
    const { default: esbuild } = await import("esbuild");
    await esbuild.build({ entryPoints: [path.join(app, "packages/frontend/src/dwg/dwg-page.ts")], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error" });
    const { fixedFilterChips, fixedChipText } = await import(pathToFileURL(out).href);
    const tile = (id, filters, title) => ({ id, visual: "chartkitchen", rect: [0, 0, 10, 10], bindings: {}, ...(title ? { title } : {}), ...(filters ? { filters } : {}) });
    const page = {
        name: "P", width: 1920, height: 1080,
        filters: [{ column: "'Calender'[Year]", values: [2026] }, { column: "Calender[Month]", values: [3, 1, 2, 4, 5, 6, 7, 8] }],
        tiles: [
            tile("a", [{ column: "'Sales'[Scenario]", values: ["Actual"] }, { column: "'Sales'[Region]", values: ["Nord", "Süd", "Ost", "West"] }], "Umsatz"),
            tile("b", [{ column: "'Sales'[Scenario]", values: ["Actual"] }]),
        ],
    };
    const chips = fixedFilterChips(page);
    assert.deepEqual(chips.map(c => [c.label, c.values, c.tiles]), [
        ["Year", "2026", null],
        ["Month", "1 bis 8", null],
        ["Scenario", "Actual", null],                 // beide Kacheln: gilt für die ganze Seite
        ["Region", "Nord, Süd, Ost +1", ["Umsatz"]],
    ]);
    assert.deepEqual(fixedChipText(chips[3]), { text: "Region: Nord, Süd, Ost +1", scope: "nur Umsatz", title: "Fester Filter aus der App-Spec ('Sales'[Region]), gilt für Umsatz" });
    assert.equal(fixedChipText(chips[0]).scope, null);
    assert.deepEqual(fixedFilterChips({ ...page, filters: [], tiles: [tile("a")] }), []);
    // label ersetzt den Spaltennamen (englische App auf deutschem Modell); anderes label = eigener Chip
    const labeled = fixedFilterChips({ ...page, filters: [{ column: "'Kalender'[Ist]", label: "Actual", values: [true] }],
        tiles: [tile("a", [{ column: "'Kalender'[Ist]", label: "Actual months", values: [true] }]), tile("b")] }, "en");
    assert.deepEqual(labeled.map(c => [c.label, c.tiles]), [["Actual", null], ["Actual months", ["a"]]]);
    assert.equal(fixedChipText(labeled[0], "en").text, "Actual: Yes");
    const { filterProblems } = await import("../lib/app.mjs");
    assert.deepEqual(filterProblems([{ column: "'K'[Ist]", values: [true], label: "Actual" }], "S"), []);
    assert.match(filterProblems([{ column: "'K'[Ist]", values: [true], label: "" }], "S")[0], /label muss ein Text sein/);
    assert.match(filterProblems([{ column: "'K'[Ist]", values: [true], label: 3 }], "S")[0], /label muss ein Text sein/);
});

await test("Sprache, Gebietsschema und Live-Optionen (lang, locale, options): Prüfung, App-Datei, Texte", async () => {
    const spec = structuredClone(RAHMEN);
    spec.lang = "en";
    const opt = { id: "rows", label: "Rows", choices: [{ label: "L1", set: { hierarchy: { defaultLevel: 1 } } }, { label: "All", set: { hierarchy: { defaultLevel: 4 } } }] };
    spec.pages[0].tiles[0].options = [opt];
    const app = fakeApp();
    await generateAppPages({ appDir: app, spec, connector: "guv" });
    const src = path.join(app, "packages/frontend/src/dwg");
    assert.match(fs.readFileSync(path.join(src, "apps/dwg-rahmen-test.ts"), "utf8"), /"lang": "en"/);
    assert.doesNotMatch(fs.readFileSync(path.join(src, "apps/dwg-rahmen-test.ts"), "utf8"), /"locale"/);
    assert.match(fs.readFileSync(path.join(src, "pages/saulen-im-zeitverlauf.ts"), "utf8"), /"options": \[\s*\{\s*"id": "rows"/);
    // ohne lang: kein Eintrag, Deutsch bleibt Standard
    const de = fakeApp();
    await generateAppPages({ appDir: de, spec: RAHMEN, connector: "guv" });
    assert.doesNotMatch(fs.readFileSync(path.join(de, "packages/frontend/src/dwg/apps/dwg-rahmen-test.ts"), "utf8"), /"lang"/);
    // Prüfung
    const bad = structuredClone(spec);
    bad.lang = "fr";
    bad.locale = "english";
    bad.pages[0].tiles[0].options = [{ id: "rows", label: "Rows", choices: [] }, { id: "x", label: "X", choices: [{ label: "A", set: { hierarchy: 1 } }] }, { label: "ohne id" },
        { id: "y", label: "Y", choices: [{ label: "B", set: { columns: {} } }, { label: "C", set: { columns: { a: 1 } } }, { label: "C", set: { columns: { a: 2 } } }] }];
    assert.throws(() => checkSpec(bad), e => ["lang „fr“ gibt es nicht (de, en)", "locale „english“", "Option rows: choices fehlt oder ist leer",
        "Option x, Wahl 1: braucht label und set", "Option 3: braucht id und label", "Option y, Wahl „B“: set setzt keine Eigenschaft",
        "Option y: Wahl „C“ kommt mehrfach vor"].every(m => e.message.includes(m)), "Meldungen");
    checkSpec({ ...spec, locale: "en-GB" });
    // Texte und Werte der Vorlage dwg-page.ts je Sprache
    const out = path.join(app, "lang.mjs");
    const { default: esbuild } = await import("esbuild");
    await esbuild.build({ entryPoints: [path.join(src, "dwg-page.ts")], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error" });
    const m = await import(pathToFileURL(out).href);
    assert.equal(m.visualLocale(), "de-DE");
    assert.equal(m.visualLocale("en"), "en-US");
    assert.equal(m.visualLocale("en", "en-GB"), "en-GB");
    assert.equal(m.formatSlicerValue(1234.5), "1.234,5");
    assert.equal(m.formatSlicerValue(1234.5, "en"), "1,234.5");
    assert.equal(m.formatSlicerValue(null, "en"), "(blank)");
    assert.equal(m.formatSlicerValue(true, "en"), "Yes");
    assert.equal(m.formatSlicerValue("2026-03-01T00:00:00"), "01.03.2026");
    assert.equal(m.formatSlicerValue("2026-03-01T00:00:00", "en"), "03/01/2026");
    assert.equal(m.uiText().all, "Alle");
    assert.equal(m.uiText("en").all, "All");
    assert.equal(m.navGroups([{ name: "A", tiles: [] }], "en")[0].group, "Pages");
    const page = { name: "P", width: 1920, height: 1080, filters: [{ column: "'Calender'[Month]", values: [1, 2, 3] }], tiles: [] };
    const [chip] = m.fixedFilterChips(page, "en");
    assert.equal(chip.values, "1 to 3");
    assert.match(m.fixedChipText(chip, "en").title, /^Fixed filter from the app spec .*applies to all tiles/);
    assert.equal(m.selectionLabel({ tile: "a", keys: [{ "Calender[Month Name Short]": null }] }, "en"), "Month Name Short: (blank)");
    // Optionen: Startwahl aus den Objekten, Mischen in Reihenfolge, Übernahme nach persistProperties
    const options = [
        { id: "v", label: "V", choices: [{ label: "Zahlen", set: { columns: { dPyAbs: true } } }, { label: "Grafik", set: { columns: { dPyAbs: false, dPyBar: true } } }] },
        { id: "rows", label: "Rows", choices: [{ label: "L1", set: { hierarchy: { defaultLevel: 1 } } }, { label: "L2", set: { hierarchy: { defaultLevel: 2 } } }] },
    ];
    const objects = { columns: { dPyAbs: true, minuend: "ac" }, hierarchy: { defaultLevel: 2 } };
    assert.deepEqual(m.defaultChoices(options, objects), [0, 1]);
    assert.deepEqual(m.defaultChoices(options, {}), [-1, -1]);
    assert.deepEqual(m.applyOptions(objects, options, [1, 0]), { columns: { dPyAbs: false, dPyBar: true, minuend: "ac" }, hierarchy: { defaultLevel: 1 } });
    assert.deepEqual(m.applyOptions(objects, options, [-1, -1]), objects);
    // das Visual speichert Ebene 1 (eigene Bedienleiste): nur die Zeilen-Option folgt; Ebene 3 passt zu keiner Wahl: -1
    const after = { ...objects, hierarchy: { defaultLevel: 1 } };
    assert.deepEqual(m.persistedChoices(options, [0, 1], objects, after), [0, 0]);
    assert.deepEqual(m.persistedChoices(options, [0, 1], objects, { ...objects, hierarchy: { defaultLevel: 3 } }), [0, -1]);
    // genaueste Wahl gewinnt, Objektwerte per JSON, leeres set passt nie
    const nested = [{ id: "c", label: "C", choices: [
        { label: "leer", set: { columns: {} } }, { label: "A", set: { columns: { a: true } } }, { label: "AB", set: { columns: { a: true, b: true } } },
        { label: "Farbe", set: { colors: { ac: { solid: { color: "#333" } } } } }] }];
    assert.deepEqual(m.defaultChoices(nested, { columns: { a: true, b: true } }), [2]);
    assert.deepEqual(m.defaultChoices(nested, { columns: { a: true } }), [1]);
    assert.deepEqual(m.defaultChoices(nested, { colors: { ac: { solid: { color: "#333" } } } }), [3]);
    assert.deepEqual(m.defaultChoices(nested, {}), [-1]);
    assert.deepEqual(m.persistedChoices(options, [1, 1], objects, { ...objects, toolbar: { folded: true } }), [1, 1]);
});

await test("Zahlenformate aus dem Modell: Formatstring je Measure-Rolle, formats der Kachel geht vor", async () => {
    const { ROLES } = await import(pathToFileURL(path.join(ROOT, "visuals", "dist", "dwg-visuals.js")).href);
    const SHOWCASE = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
    const model = readModel(SHOWCASE);
    const ck = ROLES.chartkitchen;
    const tile = { bindings: { category: "'Produkt'[Produkt]", actual: "'Fakten'[Umsatz AC]", plan: "'Fakten'[Umsatz PL]" } };
    assert.deepEqual(tileFormats(tile, model, ck), { "[actual]": "#,##0", "[plan]": "#,##0" });
    // Rollenschlüssel der Kachel gewinnt, die Kachel-Einträge stehen vorn (das Visual nimmt den ersten Treffer)
    const own = tileFormats({ ...tile, formats: { "[actual]": "0.0 %" } }, model, ck);
    assert.deepEqual(own, { "[actual]": "0.0 %", "[plan]": "#,##0" });
    assert.equal(Object.keys(own)[0], "[actual]");
    // Eintrag unter dem Measure gilt in jeder Schreibweise und kommt unter den Rollenschlüssel
    for (const key of ["'Fakten'[Umsatz AC]", "Fakten[Umsatz AC]", "[Umsatz AC]"]) {
        assert.deepEqual(tileFormats({ ...tile, formats: { [key]: "0" } }, model, ck), { [key]: "0", "[actual]": "0", "[plan]": "#,##0" }, key);
    }
    // andere Richtung: Bindung unqualifiziert, Kachel-Eintrag qualifiziert (oder ebenfalls unqualifiziert)
    const bare = { bindings: { category: "'Produkt'[Produkt]", actual: "[Umsatz AC]", plan: "[Umsatz PL]" } };
    assert.deepEqual(tileFormats(bare, model, ck), { "[actual]": "#,##0", "[plan]": "#,##0" });
    for (const key of ["'Fakten'[Umsatz AC]", "Fakten[Umsatz AC]", "[Umsatz AC]"]) {
        assert.deepEqual(tileFormats({ ...bare, formats: { [key]: "0" } }, model, ck), { [key]: "0", "[actual]": "0", "[plan]": "#,##0" }, key);
    }
    // eine andere Tabelle mit gleichem Measure-Namen zählt nicht
    assert.deepEqual(tileFormats({ ...tile, formats: { "'Andere'[Umsatz AC]": "0" } }, model, ck),
        { "'Andere'[Umsatz AC]": "0", "[actual]": "#,##0", "[plan]": "#,##0" });
    // ohne Modell nur die Kachel, freie Ausdrücke und Measures ohne formatString ohne Format
    assert.equal(tileFormats(tile, null, ck), undefined);
    assert.deepEqual(tileFormats({ ...tile, formats: { "[actual]": "0" } }, null, ck), { "[actual]": "0" });
    assert.equal(tileFormats({ bindings: { actual: "SUM('Fakten'[Menge])" } }, model, ck), undefined);
    // TMDL mit Formatstring in Anführungszeichen
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-fmt-"));
    fs.mkdirSync(path.join(tmp, "definition", "tables"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "definition", "tables", "T.tmdl"), ["table T", "",
        "\tmeasure M = 1", '\t\tformatString: "#,##0 ""EUR"""', "",
        "\tmeasure L = 3", '\t\tformatString: "ca. "#,##0" Stk."', "",
        "\tmeasure D = 4", '\t\tformatStringDefinition = IF(SELECTEDVALUE(T[K]) = "x", "0.0 %", "#,##0")', "",
        "\tmeasure N = 2", "", "\tcolumn K", "\t\tdataType: string", ""].join("\n"));
    const tm = readModel(tmp);
    // ganzer Wert gequotet: entpackt, "" wird "; Literal-Anführungszeichen im Format (nicht ganz gequotet): bleibt
    assert.equal(tm.tables.get("T").formats.get("M"), '#,##0 "EUR"');
    assert.equal(tm.tables.get("T").formats.get("L"), '"ca. "#,##0" Stk."');
    assert.equal(unquoteFormat('"0.0 %"'), "0.0 %");
    assert.equal(unquoteFormat('"a"" b"'), 'a" b');
    assert.equal(unquoteFormat('"a" b"'), '"a" b"');
    const notes = [];
    assert.deepEqual(tileFormats({ id: "k", bindings: { category: "T[K]", actual: "T[M]", plan: "T[N]", forecast: "T[L]", previousYear: "T[D]" } }, tm, ck, notes),
        { "[actual]": '#,##0 "EUR"', "[forecast]": '"ca. "#,##0" Stk."' });
    // dynamischer Formatstring: kein Format, Hinweis mit Ausweg
    assert.equal(notes.length, 1);
    assert.match(notes[0], /Kachel k, Rolle previousYear: 'T'\[D\] hat einen dynamischen Formatstring .*formats der Kachel/);
    assert.ok(tm.tables.get("T").dynamicFormats.has("D") && !tm.tables.get("T").formats.has("D"));
    // Generator: C14 der Showcase (Biere nach Planabweichung) bekommt #,##0 für AC und PL, wie Power BI (8.978)
    const spec = JSON.parse(fs.readFileSync(path.join(ROOT, "specs", "showcase.json"), "utf8"));
    const c14 = spec.pages.find(p => p.template === "C14");
    const one = { ...spec, pages: [c14] };
    const app = fakeApp();
    await generateAppPages({ appDir: app, spec: one, connector: "guv", model: SHOWCASE });
    const ts = fs.readFileSync(path.join(app, "packages/frontend/src/dwg/pages", `${slug(c14.name)}.ts`), "utf8");
    const pageSpec = JSON.parse(ts.slice(ts.indexOf("= {") + 2).replace(/;\s*$/, ""));
    const vorlage = pageSpec.tiles.find(t => t.id === "vorlage");
    assert.deepEqual(vorlage.formats, { "[actual]": "#,##0", "[plan]": "#,##0" });
    // ohne --model bleibt es bei formats der Spec (hier keine)
    const app2 = fakeApp();
    await generateAppPages({ appDir: app2, spec: one, connector: "guv" });
    assert.ok(!fs.readFileSync(path.join(app2, "packages/frontend/src/dwg/pages", `${slug(c14.name)}.ts`), "utf8").includes('"formats"'));
});

// ---------------------------------------------------------------- Handy-Format, Tabs, gespeicherte Filter, Ansichten, Visual-Wechsel
const PHONE_SPEC = {
    name: "Handy Test", resolution: "phone",
    slicers: [{ column: "'Calender'[Year]", label: "Jahr", default: [2026] }],
    savedFilters: [{ name: "Deutschland", filters: [{ column: "'Sales Demo'[Country]", values: ["Germany"] }] }],
    pages: [
        { name: "Übersicht", tiles: [{ id: "k", visual: "chartkitchen", rect: [52, 284, 472, 245], bindings: { actual: "'Sales Demo'[AC]", plan: "'Sales Demo'[PL]" }, objects: { chart: { orientation: "cards" } },
            switchLabel: "Karte", alternatives: [{ label: "Säulen", visual: "chartkitchen", bindings: { category: "'Calender'[Month Name Short]", actual: "'Sales Demo'[AC]" }, sortBy: { "'Calender'[Month Name Short]": "'Calender'[Month]" } }] }] },
        { name: "Verlauf", viewGroup: "v", viewLabel: "Diagramm", tiles: [] },
        { name: "Verlauf · Tabelle", viewGroup: "v", viewLabel: "Tabelle", tiles: [] },
        { name: "Detail", tab: false, tiles: [] },
    ],
};

await test("Handy: Seite 1080 × 1920, Raster mit Basis 400, Chip-Zeile unter dem Kopf", async () => {
    const z = layoutOf(PHONE_SPEC, PHONE_SPEC.pages[0]);
    assert.equal(z.k, 2.7);
    assert.deepEqual([z.g, z.header.h, z.footer.h, z.pitch.x / 12], [32, 232, 151, 84]);
    assert.deepEqual(z.content, { x: 52, y: 284, w: 976, h: 1432 });
    assert.deepEqual(zonesOf(z, PHONE_SPEC).chips, { x: 0, y: 151, w: 1080, h: 81 });
    assert.equal(zonesOf(z, PHONE_SPEC).header.h, 151);
    assert.equal(chromeOf(PHONE_SPEC).filter.on, false, "Slicer im Burger, kein festes Panel");
    // ohne gespeicherte Filter: Kopf 151, Inhalt ab 202 (Karte 472 × 261 wie die MockupKitchen-Vorlage)
    const plain = layoutOf({ resolution: "phone" }, {});
    assert.deepEqual([plain.content.y, place(plain, 0, 6, 0, 2)[2]], [202, 472]);
    // Querformat mit Tabs: Fußleiste 56 Basis (84 bei Full HD)
    assert.equal(layoutOf({ resolution: "fullhd", navigation: "tabs" }, {}).footer.h, 84);
});

await test("Handy: Generator schreibt Auflösung, Navigation, gespeicherte Filter, Ansichten und Fassungen", async () => {
    const app = fakeApp();
    await generateAppPages({ appDir: app, spec: PHONE_SPEC, connector: "guv", model: MODEL });
    const dir = path.join(app, "packages/frontend/src/dwg");
    const appTs = fs.readFileSync(path.join(dir, "apps", "handy-test.ts"), "utf8");
    assert.match(appTs, /"resolution": "phone"/);
    assert.match(appTs, /"gridBase": 400/);
    assert.match(appTs, /"navigation": "tabs"/);
    assert.match(appTs, /"savedFilters": \[/);
    const pageTs = fs.readFileSync(path.join(dir, "pages", "ubersicht.ts"), "utf8");
    assert.match(pageTs, /"width": 1080,\s*"height": 1920/);
    assert.match(pageTs, /"chips": \{/);
    assert.match(pageTs, /"switchLabel": "Karte"/);
    assert.match(pageTs, /"label": "Säulen"/);
    assert.match(pageTs, /"\[actual\]": "/, "Formate der Fassung aus dem Modell");
    const dax = fs.readFileSync(path.join(dir, "pages", "ubersicht.dax"), "utf8");
    assert.match(dax, /Kachel k · Säulen \(chartkitchen, Visual-Wechsel\)/);
    assert.match(fs.readFileSync(path.join(dir, "pages", "verlauf-tabelle.ts"), "utf8"), /"viewGroup": "v",\s*"viewLabel": "Tabelle"/);
    assert.match(fs.readFileSync(path.join(dir, "pages", "detail.ts"), "utf8"), /"tab": false/);
});

await test("Handy und Shell-Felder: Spec-Prüfung meldet Fehler verständlich", () => {
    const bad = structuredClone(PHONE_SPEC);
    bad.navigation = "burger";
    bad.crossFilter = "ja";
    bad.savedFilters = [{ name: "X", filters: [] }, { filters: [{ column: "'A'[B]", values: [1] }] }];
    bad.pages[0].width = 1920;
    bad.pages[0].tab = "nein";
    bad.pages[0].tiles[0].alternatives = [{ label: "Y", visual: "deneb", bindings: {} }, { visual: "pnl" }];
    const msg = (() => { try { checkSpec(bad); return ""; } catch (e) { return e.message; } })();
    for (const rx of [/navigation „burger“ gibt es nicht/, /crossFilter muss true oder false/, /„X“: filters fehlt oder ist leer/, /Gespeicherter Filter 2: braucht name/,
        /Handy-Seiten sind 1080 px breit/, /tab muss true oder false/, /Fassung „Y“: visual „deneb“ geht hier nicht \(chartkitchen, pnl, table\)/, /Fassung 3: braucht label/]) {
        assert.match(msg, rx);
    }
});

await test("design (Zonentöne): Prüfung in checkSpec, Shell-Palette als Rückfall, aufgelöst in der App-Spec", async () => {
    const { designProblems, resolveDesign, surfacePreset, SHELL_LIGHT } = await import("../lib/design.mjs");
    const { shellPalette } = await import("../../mockup/lib/lint.mjs");
    const light = shellPalette().light;
    for (const k of ["bg", "surface", "border", "text", "muted", "accent"]) { assert.equal(SHELL_LIGHT[k], light[k].toUpperCase(), `SHELL_LIGHT.${k} wie palette() in DwgShell.tsx`); }
    assert.deepEqual(designProblems(undefined), []);
    assert.deepEqual(designProblems(surfacePreset("calm")), []);
    const bad = designProblems({ surface: "bunt", headerRule: "dick", tileStyle: "rund", cornerRadius: 3.5, typography: { mode: "auto", title: 12 }, colors: { panel: "grau", zone: "#FFFFFF" }, extra: 1 });
    for (const rx of [/design\.extra gibt es nicht/, /design\.surface „bunt“/, /design\.headerRule „dick“/, /design\.tileStyle „rund“/, /cornerRadius muss eine ganze Zahl/, /typography kennt nur mode/,
        /design\.colors\.panel muss eine Farbe/, /design\.colors\.zone gibt es nicht/]) { assert.ok(bad.some(x => rx.test(x)), `${rx} in ${bad.join(" | ")}`); }
    const spec = JSON.parse(fs.readFileSync(path.join(HERE, "rahmen-spec.json"), "utf8"));
    assert.throws(() => checkSpec({ ...spec, design: { tileStyle: "rund" } }), /design\.tileStyle/);
    checkSpec({ ...spec, design: surfacePreset("dark") });
    // ohne Farben: die Töne der Shell; dunkler Kopf ohne Schrift: weiß (wie MockupKitchen)
    const r0 = resolveDesign({ tileStyle: "flat" });
    assert.equal(r0.filter.bg, SHELL_LIGHT.bg); assert.equal(r0.header.ink, SHELL_LIGHT.text); assert.equal(r0.header.rule, "line"); assert.equal(r0.tile.shadow, "none");
    const r1 = resolveDesign({ colors: { headerBackground: "#0F1E2E", panel: "#0F1E2E" } });
    assert.equal(r1.header.ink, "#FFFFFF"); assert.equal(r1.header.rule, "none"); assert.equal(r1.filter.ink, "#F3F4F6"); assert.equal(r1.filter.slicerInk, "#E6E6E6");
    assert.equal(resolveDesign(undefined), null);
    // die erzeugte App-Spec trägt die aufgelösten Töne
    const dir = fakeApp("connectors:\n  - name: test\n    type: fabric-semanticmodel\n");
    const gen = await generateAppPages({ appDir: dir, spec: { ...spec, design: surfacePreset("calm") }, connector: "test", model: MODEL });
    const src = fs.readFileSync(path.join(dir, "packages", "frontend", "src", "dwg", "apps", `${gen.app}.ts`), "utf8");
    assert.match(src, /"design":\s*\{/); assert.match(src, /"rule":\s*"shadow"/); assert.match(src, /"#E6E8EC"/);
    const g0 = await generateAppPages({ appDir: dir, spec, connector: "test", model: MODEL });
    assert.ok(!/"design":/.test(fs.readFileSync(path.join(dir, "packages", "frontend", "src", "dwg", "apps", `${g0.app}.ts`), "utf8")), "ohne design kein Feld");
    fs.rmSync(dir, { recursive: true, force: true });
});

console.log(`app unit: ${n} Tests grün`);
