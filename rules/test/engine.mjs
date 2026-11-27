// Tests für die Regel-Engine (rules/lib/engine.mjs), JSON Patch (rules/lib/patch.mjs), den Fixture-Läufer und
// dwg check über die Kommandozeile. Test-Regeln liegen in rules/test/engine-rules/, nicht im echten Regelordner.
//   node rules/test/engine.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { applyPatch, applyPatches, parsePointer, formatPointer } from "../lib/patch.mjs";
import { loadRules, runCheck, fixSpec, applyWaivers, readInputs, InputError, ptr, RULES_DIR } from "../lib/engine.mjs";
import { runFixtures, listCases, BRAND_RX } from "./run.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const TEST_RULES = path.join(HERE, "engine-rules");
const TEST_FIXTURES = path.join(HERE, "engine-fixtures");
const SPIKE = JSON.parse(fs.readFileSync(path.join(ROOT, "specs", "spike.json"), "utf8"));
const MODEL = path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel");
const REPORT = path.join(ROOT, "examples", "DWG GuV.Report");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-rules-"));
/** leere Rayfin-App (nur packages/frontend/src) für --app */
const APP = path.join(tmp, "app");
fs.mkdirSync(path.join(APP, "packages", "frontend", "src"), { recursive: true });

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };

/** Spike-Spec mit Notation (specVersion 2) */
const notationSpec = () => { const s = structuredClone(SPIKE); s.specVersion = 2; s.notation = { entity: "Muster AG" }; return s; };
/** nur die Befunde der Test-Regeln (applyNotation aus 2.1 darf eigene Befunde liefern) */
const demo = findings => findings.filter(f => f.code.startsWith("DEMO_"));
const check = (spec, o = {}) => runCheck({ spec, notation: true, rulesDir: TEST_RULES, ...o });

// ---- JSON Patch

await test("JSON Pointer: ~0 und ~1 in beide Richtungen", () => {
    assert.deepEqual(parsePointer(""), []);
    assert.deepEqual(parsePointer("/a~1b/c~0d/0"), ["a/b", "c~d", "0"]);
    assert.equal(formatPointer("pages", 2, "tiles", 0, "a/b", "c~d"), "/pages/2/tiles/0/a~1b/c~0d");
    assert.equal(ptr.tile(1, 2, "objects", "chart"), "/pages/1/tiles/2/objects/chart");
    assert.equal(ptr.page(3, "notation", "scale"), "/pages/3/notation/scale");
    assert.equal(ptr.spec("notation", "waive", 0), "/notation/waive/0");
    assert.equal(ptr.spec(), "");
    assert.throws(() => parsePointer("a/b"), /muss mit \/ beginnen/);
    assert.throws(() => parsePointer("/a~2"), /~0 oder ~1/);
});

await test("applyPatch: add, remove, replace, move, copy, test nach RFC 6902", () => {
    const doc = { a: { b: 1, list: [1, 2, 3] }, "x/y": { "~": 5 } };
    const frozen = structuredClone(doc);
    assert.deepEqual(applyPatch(doc, [{ op: "add", path: "/a/c", value: { d: 1 } }]).a.c, { d: 1 });
    assert.deepEqual(applyPatch(doc, [{ op: "add", path: "/a/list/1", value: 9 }]).a.list, [1, 9, 2, 3]);
    assert.deepEqual(applyPatch(doc, [{ op: "add", path: "/a/list/-", value: 4 }]).a.list, [1, 2, 3, 4]);
    assert.deepEqual(applyPatch(doc, [{ op: "remove", path: "/a/list/0" }]).a.list, [2, 3]);
    assert.equal("b" in applyPatch(doc, [{ op: "remove", path: "/a/b" }]).a, false);
    assert.equal(applyPatch(doc, [{ op: "replace", path: "/x~1y/~0", value: 6 }])["x/y"]["~"], 6);
    const moved = applyPatch(doc, [{ op: "move", from: "/a/b", path: "/a/moved" }]);
    assert.deepEqual([moved.a.b, moved.a.moved], [undefined, 1]);
    assert.deepEqual(applyPatch(doc, [{ op: "move", from: "/a/list/0", path: "/a/list/2" }]).a.list, [2, 3, 1]);
    const copied = applyPatch(doc, [{ op: "copy", from: "/a/list", path: "/z" }]);
    copied.z.push(7);
    assert.deepEqual(copied.a.list, [1, 2, 3], "copy legt eine tiefe Kopie an");
    assert.deepEqual(applyPatch(doc, [{ op: "test", path: "/a", value: { list: [1, 2, 3], b: 1 } }]), doc);
    assert.deepEqual(applyPatch(doc, [{ op: "replace", path: "", value: 1 }]), 1);
    assert.deepEqual(doc, frozen, "das Original bleibt unverändert");
});

await test("applyPatch wirft bei ungültigen Pfaden und fehlgeschlagenem test", () => {
    const doc = { a: { b: 1, list: [1] } };
    assert.throws(() => applyPatch(doc, [{ op: "replace", path: "/a/c", value: 1 }]), /gibt es nicht/);
    assert.throws(() => applyPatch(doc, [{ op: "remove", path: "/a/c" }]), /gibt es nicht/);
    assert.throws(() => applyPatch(doc, [{ op: "add", path: "/q/r", value: 1 }]), /gibt es nicht/);
    assert.throws(() => applyPatch(doc, [{ op: "add", path: "/a/list/5", value: 1 }]), /außerhalb/);
    assert.throws(() => applyPatch(doc, [{ op: "add", path: "/a/list/01", value: 1 }]), /kein Index/);
    assert.throws(() => applyPatch(doc, [{ op: "remove", path: "/a/list/-" }]), /kein Index/);
    assert.throws(() => applyPatch(doc, [{ op: "test", path: "/a/b", value: 2 }]), /test/);
    assert.throws(() => applyPatch(doc, [{ op: "move", from: "/a", path: "/a/b/c" }]), /liegt unter/);
    assert.throws(() => applyPatch(doc, [{ op: "frob", path: "/a" }]), /gibt es nicht/);
    assert.throws(() => applyPatch(doc, [{ op: "add", path: "/a/x" }]), /value fehlt/);
    assert.throws(() => applyPatch(doc, { op: "add" }), /Liste/);
});

await test("applyPatches: nacheinander, Konflikte übersprungen statt die Spec zu beschädigen", () => {
    const doc = { t: [{ o: { a: 1, b: 2 } }, { o: { a: 1 } }], n: {} };
    let r = applyPatches(doc, [
        [{ op: "replace", path: "/t/0/o/a", value: 10 }],
        [{ op: "add", path: "/t/1/o/c", value: 3 }],
        [{ op: "remove", path: "/t/0/o/a" }],                        // gleicher Pfad wie Patch 0
        [{ op: "remove", path: "/t/0/o" }],                          // Elternknoten eines geänderten Pfads
        [{ op: "add", path: "/n/x", value: 1 }, { op: "test", path: "/n/y", value: 1 }],   // scheitert, gilt gar nicht
    ]);
    assert.deepEqual(r.applied, [0, 1]);
    assert.deepEqual(r.skipped.map(s => s.index), [2, 3, 4]);
    assert.match(r.skipped[0].reason, /früherer Patch/);
    assert.deepEqual(r.doc, { t: [{ o: { a: 10, b: 2 } }, { o: { a: 1, c: 3 } }], n: {} });
    assert.deepEqual(doc.t[0].o.a, 1, "Original unverändert");
    // Liste verschoben: nach dem Entfernen von Kachel 0 zeigt /t/1 auf etwas anderes
    r = applyPatches(doc, [[{ op: "remove", path: "/t/0" }], [{ op: "replace", path: "/t/1/o/a", value: 5 }]]);
    assert.deepEqual(r.applied, [0]);
    assert.match(r.skipped[0].reason, /verschoben/);
    assert.deepEqual(r.doc, { t: [{ o: { a: 1 } }], n: {} });
    r = applyPatches(doc, [null, []]);
    assert.deepEqual(r.skipped.map(s => s.index), [0, 1]);
});

// ---- Regeln laden

await test("loadRules: fehlender und leerer Ordner ergeben keine Regeln, Standardwerte werden ergänzt", async () => {
    assert.deepEqual(await loadRules(path.join(tmp, "gibts-nicht")), { rules: [], findings: [] });
    fs.mkdirSync(path.join(tmp, "leer"));
    assert.deepEqual(await loadRules(path.join(tmp, "leer")), { rules: [], findings: [] });
    const { rules, findings } = await loadRules(TEST_RULES);
    assert.deepEqual(findings, []);
    assert.deepEqual(rules.map(r => r.code), ["DEMO_APP", "DEMO_CTX", "DEMO_EDIT", "DEMO_FLAG", "DEMO_REPORT", "DEMO_THROW"]);
    const thr = rules.find(r => r.code === "DEMO_THROW");
    assert.deepEqual([thr.level, thr.scope], ["warn", "spec"]);
    assert.equal(rules.find(r => r.code === "DEMO_EDIT").scope, "spec");
    // der echte Regelordner lädt ohne Fehler (heute leer oder mit den Regeln aus 2.3)
    assert.deepEqual((await loadRules(RULES_DIR)).findings, []);
});

await test("loadRules: kaputte Regelmodule ergeben Fehlerbefunde mit dem Dateinamen als Code", async () => {
    const dir = path.join(tmp, "kaputt");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "BAD_SCOPE.mjs"), 'export default { code: "BAD_SCOPE", scope: "welt", check() { return []; } };\n');
    fs.writeFileSync(path.join(dir, "BAD_NAME.mjs"), 'export default { code: "ANDERS", check() { return []; } };\n');
    fs.writeFileSync(path.join(dir, "NO_CHECK.mjs"), 'export default { code: "NO_CHECK" };\n');
    fs.writeFileSync(path.join(dir, "SYNTAX.mjs"), "export default {\n");
    fs.writeFileSync(path.join(dir, "GOOD.mjs"), 'export default { code: "GOOD", check() { return [{ text: "gut" }]; } };\n');
    const { rules, findings } = await loadRules(dir);
    assert.deepEqual(rules.map(r => r.code), ["GOOD"]);
    assert.deepEqual(findings.map(f => [f.level, f.code]), [["error", "BAD_NAME"], ["error", "BAD_SCOPE"], ["error", "NO_CHECK"], ["error", "SYNTAX"]]);
    assert.match(findings[1].text, /scope „welt“ gibt es nicht/);
    // die übrigen Regeln laufen trotzdem
    const r = await check(notationSpec(), { rulesDir: dir });
    assert.ok(r.findings.some(f => f.code === "GOOD" && f.level === "warn"));
    assert.ok(r.findings.some(f => f.code === "SYNTAX"));
});

// ---- Engine

await test("Standardwerte: code, rule, level der Regel, page/tile/hint/patch null", async () => {
    const spec = notationSpec();
    spec.pages[0].tiles[1].objects.chart.demoFlag = true;
    spec.pages[0].tiles[2].objects.chart.demoNote = "x";
    const r = await check(spec);
    assert.deepEqual(demo(r.findings), [
        { level: "warn", code: "DEMO_FLAG", page: "dwg Spike", tile: "umsatz", text: "Kachel umsatz hat demoFlag.", hint: "demoFlag auf false setzen.",
            patch: [{ op: "replace", path: "/pages/0/tiles/1/objects/chart/demoFlag", value: false }], rule: "an IBCS XY angelehnt (nur Test)" },
        { level: "info", code: "DEMO_FLAG", page: "dwg Spike", tile: "laender", text: "Kachel laender hat demoNote Muster AG.", hint: null, patch: null,
            rule: "an IBCS XY angelehnt (nur Test)" },
    ]);
    assert.equal(r.counts.warn, demo(r.findings).filter(f => f.level === "warn").length + r.findings.filter(f => !f.code.startsWith("DEMO_") && f.level === "warn" && !f.waived).length);
    // ohne --notation laufen keine Regeln
    const plain = await runCheck({ spec, rulesDir: TEST_RULES });
    assert.deepEqual(demo(plain.findings), []);
});

await test("ctx: spec, applied, notation, model, catalog, ROLES, report, app, data, ptr", async () => {
    const spec = notationSpec();
    spec.demo = { ctxProbe: true };
    let f = demo((await check(spec, { data: "export.csv" })).findings).find(x => x.code === "DEMO_CTX");
    assert.equal(f.text, "spec:object applied:object notation:function model:null catalog:object ROLES:object report:null app:null data:string ptr:object " +
        "applied.spec:object applied.tiles:true data=export.csv ptr=/pages/0/tiles/1/a~1b/c~0d");
    f = demo((await check(spec, { model: readInputs({ modelDir: MODEL }).model })).findings).find(x => x.code === "DEMO_CTX");
    assert.match(f.text, /model:object/);
});

await test("scope spec: Spec ohne Notation wird übersprungen, mit specVersion 2 oder notation-Block geprüft", async () => {
    const spec = structuredClone(SPIKE);
    spec.pages[0].tiles[1].objects.chart.demoFlag = true;
    let r = await check(spec);
    assert.deepEqual(demo(r.findings), []);
    assert.match(r.notes.join("\n"), /Spec ohne Notation/);
    spec.notation = {};
    assert.equal(demo((await check(spec)).findings).length, 1, "notation-Block reicht");
    delete spec.notation; spec.specVersion = 2;
    assert.equal(demo((await check(spec)).findings).length, 1, "specVersion 2 reicht");
    // kaputte Spec: Regeln für die Spec laufen nicht, SPEC-Fehler stehen
    spec.pages[0].tiles[0].visual = "gibtsnicht";
    r = await check(spec);
    assert.deepEqual(demo(r.findings), []);
    assert.ok(r.findings.some(f => f.code === "SPEC"));
    assert.match(r.notes.join("\n"), /erst die SPEC-Fehler/);
});

await test("scope report und app: nur mit --report bzw. --app, Scans nur geladen, wenn gebraucht", async () => {
    let loads = 0;
    const scanners = {
        report: async () => { loads++; return dir => [{ kind: "pie", visualType: "pieChart", page: "Seite 1", pageId: "p1", visual: "v1", file: `${dir}/v1.json` }]; },
        app: async () => { loads++; return () => [{ kind: "radar", component: "RadarChart", library: "recharts", file: "src/A.tsx", line: 3, text: "<RadarChart>" }]; },
    };
    const spec = notationSpec();
    let r = await check(spec, { scanners });
    assert.equal(loads, 0);
    assert.deepEqual(demo(r.findings), []);
    r = await check(spec, { scanners, reportDir: "X.Report", appDir: APP });
    assert.equal(loads, 2);
    assert.deepEqual(demo(r.findings).map(f => [f.code, f.level, f.page, f.tile, f.text]), [
        ["DEMO_APP", "error", null, null, "App src/A.tsx:3: radar."],
        ["DEMO_REPORT", "error", "Seite 1", "v1", "Bericht: pie in v1."],
    ]);
    // nur --app, ohne Spec
    r = await runCheck({ appDir: APP, notation: true, rulesDir: TEST_RULES, scanners });
    assert.deepEqual(demo(r.findings).map(f => f.code), ["DEMO_APP"]);
    assert.equal(r.pages, null);
    // ohne passende Regel kein Scan, auch mit --report
    loads = 0;
    await check(spec, { scanners, reportDir: "X.Report", only: ["DEMO_FLAG"] });
    assert.equal(loads, 0);
    // Scan scheitert: Lesefehler
    await assert.rejects(check(spec, { scanners: { report: async () => () => { throw new Error("kaputt"); } }, reportDir: "X.Report" }), InputError);
});

await test("werfende Regel und ungültiger Befund: Fehlerbefund mit dem Code der Regel, kein Absturz", async () => {
    const spec = notationSpec();
    spec.demo = { boom: true };
    spec.pages[0].tiles[1].objects.chart.demoFlag = true;
    let r = await check(spec);
    const thr = r.findings.find(f => f.code === "DEMO_THROW");
    assert.deepEqual([thr.level, thr.page, thr.tile, thr.patch, thr.rule], ["error", null, null, null, "nur Test"]);
    assert.match(thr.text, /Regel DEMO_THROW ist abgebrochen: absichtlich/);
    assert.ok(r.findings.some(f => f.code === "DEMO_FLAG"), "die übrigen Regeln liefen weiter");
    spec.demo = { junk: true };
    r = await check(spec);
    assert.match(r.findings.find(f => f.code === "DEMO_THROW").text, /Befund 1: level „laut“ gibt es nicht/);
});

await test("--only filtert Befunde und Regeln, auch die Meldungen von check", async () => {
    const spec = notationSpec();
    spec.pages[0].tiles[1].objects.chart.demoFlag = true;
    spec.pages[0].tiles[0].objects.chart.demoBad = 1;
    let r = await check(spec);
    assert.ok(r.findings.some(f => f.code === "TIME_FILTER"));
    r = await check(spec, { only: ["DEMO_EDIT"] });
    assert.deepEqual(r.findings.map(f => f.code), ["DEMO_EDIT"]);
    assert.deepEqual(r.counts, { error: 1, warn: 0, info: 0, waived: 0 });
    r = await check(spec, { only: ["TIME_FILTER", "DEMO_FLAG"] });
    assert.deepEqual([...new Set(r.findings.map(f => f.code))].sort(), ["DEMO_FLAG", "TIME_FILTER"]);
});

await test("notation.waive: mit reason bleibt der Befund mit waived stehen und sperrt nicht", async () => {
    const spec = notationSpec();
    spec.pages[0].id = "spike";
    spec.pages[0].tiles[0].objects.chart.demoBad = 1;
    spec.pages[0].tiles[1].objects.chart.demoBad = 1;
    spec.notation.waive = [{ rule: "DEMO_EDIT", page: "dwg Spike", tile: "kpis", reason: "  Vorführung  " }];
    let r = await check(spec, { only: ["DEMO_EDIT", "SPEC"] });
    assert.deepEqual(r.findings.map(f => [f.tile, f.waived ?? null]), [["kpis", "Vorführung"], ["umsatz", null]]);
    assert.deepEqual(r.counts, { error: 1, warn: 0, info: 0, waived: 1 });
    // Seite über die id, ohne tile: beide Kacheln
    spec.notation.waive = [{ rule: "DEMO_EDIT", page: "spike", reason: "alle" }];
    r = await check(spec, { only: ["DEMO_EDIT", "SPEC"] });
    assert.deepEqual(r.counts, { error: 0, warn: 0, info: 0, waived: 2 });
    // andere Seite: kein Treffer
    spec.notation.waive = [{ rule: "DEMO_EDIT", page: "Andere", reason: "x" }];
    assert.equal((await check(spec, { only: ["DEMO_EDIT"] })).counts.waived, 0);
    // Ausnahme auf der Seite gilt nur dort
    delete spec.notation.waive;
    spec.pages[0].notation = { waive: [{ rule: "DEMO_EDIT", tile: "umsatz", reason: "Seite" }] };
    r = await check(spec, { only: ["DEMO_EDIT", "SPEC"] });
    assert.deepEqual(r.findings.map(f => [f.tile, f.waived ?? null]), [["kpis", null], ["umsatz", "Seite"]]);
    // waived gilt auch für die Warnungen von check
    delete spec.pages[0].notation;
    spec.notation.waive = [{ rule: "TIME_FILTER", reason: "Jahr fest gewollt" }];
    r = await check(spec, { only: ["TIME_FILTER"] });
    assert.deepEqual(r.counts, { error: 0, warn: 0, info: 0, waived: 1 });
});

await test("notation.waive: ohne reason, ohne rule oder für SPEC ist die Ausnahme ein SPEC-Fehler", async () => {
    const spec = notationSpec();
    spec.pages[0].tiles[0].objects.chart.demoBad = 1;
    spec.notation.waive = [{ rule: "DEMO_EDIT", tile: "kpis" }, { rule: "DEMO_EDIT", reason: " " }, { reason: "x" }, { rule: "SPEC", reason: "x" }, "nix"];
    // den Aufbau meldet specProblems (notationProblems aus 2.1), SPEC und FIELD als Regel die Engine
    let r = await check(spec, { only: ["SPEC"] });
    assert.ok(r.findings.length >= 5 && r.findings.every(f => f.level === "error"), r.findings.map(f => f.text).join("\n"));
    const texts = r.findings.map(f => f.text).join("\n");
    assert.equal((texts.match(/reason fehlt/g) ?? []).length, 2, texts);
    assert.match(texts, /rule fehlt/);
    assert.match(texts, /Ausnahme 4 \(SPEC\): SPEC lässt sich nicht ausnehmen/);
    assert.equal(r.counts.error, r.findings.length);
    // eine Ausnahme ohne reason greift nicht
    const edit = { level: "error", code: "DEMO_EDIT", page: "dwg Spike", tile: "kpis", text: "t" };
    assert.equal(applyWaivers(spec, [edit])[0].waived, undefined);
    spec.notation.waive = "alles";
    r = await check(spec, { only: ["SPEC"] });
    assert.match(r.findings.map(f => f.text).join("\n"), /waive muss eine Liste sein/);
    // SPEC-Fehler lassen sich nicht ausnehmen, auch nicht über applyWaivers direkt
    const out = applyWaivers({ notation: { waive: [{ rule: "FIELD", reason: "x" }] } }, [{ level: "error", code: "FIELD", page: null, tile: null, text: "t" }]);
    assert.equal(out[0].waived, undefined);
});

await test("fixSpec: add, replace, remove, move anwenden, zweiter Lauf ohne diese Befunde", async () => {
    const spec = notationSpec();
    const tiles = spec.pages[0].tiles;
    tiles[0].objects.chart.demoBad = 1;                                   // remove
    tiles[1].objects.chart.demoFlag = true;                               // replace
    tiles[2].objects.chart.demoCost = true;                               // add /measure
    tiles[1].objects.chart.demoCost = true; tiles[1].measure = { unit: "EUR" };   // add /measure/good, unit bleibt
    tiles[3].objects["title/x"] = { old: "Rekord!" };                     // move, Pfad mit ~1
    const r1 = await check(spec);
    const fx = fixSpec(spec, r1.findings);
    assert.deepEqual(fx.skipped, []);
    assert.equal(fx.applied.length, 5);
    const t = fx.spec.pages[0].tiles;
    assert.equal("demoBad" in t[0].objects.chart, false);
    assert.equal(t[1].objects.chart.demoFlag, false);
    assert.deepEqual(t[2].measure, { good: "down" });
    assert.deepEqual(t[1].measure, { unit: "EUR", good: "down" });
    assert.deepEqual(t[3].objects["title/x"], { message: "Rekord!" });
    assert.equal(spec.pages[0].tiles[0].objects.chart.demoBad, 1, "Original unverändert");
    const r2 = await check(fx.spec);
    assert.deepEqual(demo(r2.findings), []);
    // Befund mit Ausnahme: Patch wird nicht angewendet
    spec.notation.waive = [{ rule: "DEMO_FLAG", reason: "gewollt" }];
    const w = fixSpec(spec, (await check(spec)).findings);
    assert.equal(w.spec.pages[0].tiles[1].objects.chart.demoFlag, true);
    // Konflikt: zwei Befunde auf demselben Pfad, der zweite wird übersprungen und gemeldet
    const f = { level: "warn", code: "X", page: "P", tile: "a", text: "t", hint: null, rule: null };
    const c = fixSpec({ o: { a: 1 } }, [{ ...f, patch: [{ op: "replace", path: "/o/a", value: 2 }] }, { ...f, code: "Y", patch: [{ op: "remove", path: "/o" }] }]);
    assert.deepEqual(c.spec, { o: { a: 2 } });
    assert.deepEqual(c.applied, [{ code: "X", page: "P", tile: "a" }]);
    assert.deepEqual([c.skipped[0].code, c.skipped.length], ["Y", 1]);
});

await test("readInputs: fehlende Dateien und kaputtes JSON sind Lesefehler", () => {
    assert.throws(() => readInputs({ specFile: path.join(tmp, "nix.json") }), InputError);
    fs.writeFileSync(path.join(tmp, "kaputt.json"), "{ nein");
    assert.throws(() => readInputs({ specFile: path.join(tmp, "kaputt.json") }), e => e instanceof InputError && /kaputt\.json/.test(e.message));
    assert.throws(() => readInputs({ modelDir: tmp }), e => e instanceof InputError && /TMDL/.test(e.message));
    assert.throws(() => readInputs({ reportDir: path.join(tmp, "X.Report") }), InputError);
    assert.throws(() => readInputs({ data: path.join(tmp, "daten") }), InputError);
    assert.equal(readInputs({ modelDir: MODEL }).model.tables.size > 0, true);
});

// ---- Fixture-Läufer

await test("Fixture-Läufer: Testfälle grün, falsche Erwartung und neuer Befund nach Patch fallen auf", async () => {
    const lines = [];
    let r = await runFixtures({ fixturesDir: TEST_FIXTURES, rulesDir: TEST_RULES, log: l => lines.push(l) });
    assert.deepEqual(r, { cases: 3, failed: 0 }, lines.join("\n"));
    // ohne Fixtures: 0 Fälle, grün; Ordner, die kein Code sind (scan/ aus 2.4), zählen nicht
    assert.deepEqual(await runFixtures({ fixturesDir: path.join(tmp, "keine"), log: () => {} }), { cases: 0, failed: 0 });
    const fx = path.join(tmp, "fixtures");
    fs.mkdirSync(path.join(fx, "scan"), { recursive: true });
    fs.writeFileSync(path.join(fx, "scan", "x.spec.json"), "{}");
    assert.deepEqual(listCases(fx), []);
    // falsche Erwartung
    fs.mkdirSync(path.join(fx, "DEMO_FLAG"));
    const spec = notationSpec();
    spec.pages[0].tiles[1].objects.chart.demoFlag = true;
    fs.writeFileSync(path.join(fx, "DEMO_FLAG", "falsch.spec.json"), JSON.stringify(spec));
    fs.writeFileSync(path.join(fx, "DEMO_FLAG", "falsch.expected.json"), JSON.stringify([{ level: "error", code: "DEMO_FLAG", page: "dwg Spike", tile: "umsatz" }]));
    lines.length = 0;
    r = await runFixtures({ fixturesDir: fx, rulesDir: TEST_RULES, log: l => lines.push(l) });
    assert.deepEqual(r, { cases: 1, failed: 1 });
    assert.match(lines.join("\n"), /Befunde passen nicht/);
    // Patch, der den Befund nicht behebt: Regel, die nach dem Patch wieder meldet
    const rules = path.join(tmp, "flip-rules");
    fs.mkdirSync(rules);
    fs.writeFileSync(path.join(rules, "FLIP.mjs"), `export default { code: "FLIP", check(ctx) {
        const v = ctx.spec.flip;
        return [{ text: "flip " + v, patch: [{ op: "replace", path: "/flip", value: !v }] }];
    } };\n`);
    fs.mkdirSync(path.join(fx, "FLIP"));
    fs.writeFileSync(path.join(fx, "FLIP", "a.spec.json"), JSON.stringify({ ...notationSpec(), flip: true }));
    fs.writeFileSync(path.join(fx, "FLIP", "a.expected.json"), JSON.stringify([{ level: "warn", code: "FLIP", patch: [{ op: "replace", path: "/flip", value: false }] }]));
    lines.length = 0;
    r = await runFixtures({ fixturesDir: fx, rulesDir: rules, log: l => lines.push(l) });
    assert.match(lines.join("\n"), /FLIP\/a: Befund kommt nach dem Patch wieder/);
    // ungültige Fixture-Spec
    fs.writeFileSync(path.join(fx, "FLIP", "b.spec.json"), JSON.stringify({ specVersion: 2, pages: "nein" }));
    fs.writeFileSync(path.join(fx, "FLIP", "b.expected.json"), "[]");
    lines.length = 0;
    await runFixtures({ fixturesDir: fx, rulesDir: rules, log: l => lines.push(l) });
    assert.match(lines.join("\n"), /FLIP\/b: Fixture-Spec ist ungültig/);
    // Marke in einem Befundtext
    fs.writeFileSync(path.join(rules, "FLIP.mjs"), 'export default { code: "FLIP", check() { return [{ text: "nach IBCS falsch" }]; } };\n');
    const rules2 = path.join(tmp, "brand-rules");
    fs.mkdirSync(rules2);
    fs.copyFileSync(path.join(rules, "FLIP.mjs"), path.join(rules2, "FLIP.mjs"));
    lines.length = 0;
    await runFixtures({ fixturesDir: fx, rulesDir: rules2, log: l => lines.push(l) });
    assert.match(lines.join("\n"), /FLIP\/a: „IBCS“ in text oder hint/);
});

// ---- dwg check über die Kommandozeile

const DWG = path.join(ROOT, "dwg.mjs");
const dwg = (args, env = {}) => spawnSync(process.execPath, [DWG, "check", ...args], { encoding: "utf8", cwd: ROOT, env: { ...process.env, ...env } });
const withRules = { DWG_RULES_DIR: TEST_RULES };
const writeTmp = (name, spec) => { const f = path.join(tmp, name); fs.writeFileSync(f, JSON.stringify(spec)); return f; };

await test("dwg check: Exit 0, 1 und 2", () => {
    const spec = notationSpec();
    let file = writeTmp("ok.json", spec);
    assert.equal(dwg(["--spec", file, "--notation"], withRules).status, 0);
    // der feste Jahresfilter der Spike-Spec ist eine Warnung (TIME_FILTER): --strict ergibt Exit 1
    assert.equal(dwg(["--spec", file, "--notation", "--strict"], withRules).status, 1);
    assert.equal(dwg(["--spec", file, "--notation", "--strict", "--only", "DEMO_FLAG"], withRules).status, 0);
    // Warnung: Exit 0, mit --strict 1
    spec.pages[0].tiles[1].objects.chart.demoFlag = true;
    file = writeTmp("warn.json", spec);
    let r = dwg(["--spec", file, "--notation"], withRules);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^  Warnung DEMO_FLAG: Kachel umsatz hat demoFlag\.$/m);
    assert.match(r.stdout, /^      → demoFlag auf false setzen\.$/m);
    assert.equal(dwg(["--spec", file, "--notation", "--strict", "--only", "DEMO_FLAG"], withRules).status, 1);
    // Fehler: Exit 1, mit Ausnahme Exit 0
    spec.pages[0].tiles[0].objects.chart.demoBad = 1;
    file = writeTmp("err.json", spec);
    assert.equal(dwg(["--spec", file, "--notation"], withRules).status, 1);
    assert.equal(dwg(["--spec", file, "--notation", "--only", "DEMO_FLAG"], withRules).status, 0, "--only blendet den Fehler aus");
    spec.notation.waive = [{ rule: "DEMO_EDIT", reason: "Vorführung" }];
    file = writeTmp("waived.json", spec);
    r = dwg(["--spec", file, "--notation"], withRules);
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /^  Fehler DEMO_EDIT \(Ausnahme: Vorführung\): Kachel kpis: demoBad gesetzt\.$/m);
    assert.match(r.stdout, /1 mit Ausnahme$/m);
    // Ausnahme ohne reason: SPEC-Fehler, Exit 1
    spec.notation.waive = [{ rule: "DEMO_EDIT" }];
    assert.equal(dwg(["--spec", writeTmp("noreason.json", spec), "--notation"], withRules).status, 1);
    // Exit 2: Aufruf- und Lesefehler
    assert.equal(dwg([]).status, 2);
    assert.equal(dwg(["--spec"]).status, 2);
    assert.equal(dwg(["--spec", path.join(tmp, "nix.json")]).status, 2);
    assert.equal(dwg(["--spec", path.join(tmp, "kaputt.json")]).status, 2);
    r = dwg(["--spec", file, "--model", tmp]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /^Fehler: Kein TMDL-Modell/m);
    assert.equal(dwg(["--app", tmp, "--fix"]).status, 2);
    assert.equal(dwg(["--spec", file, "--only"]).status, 2);
    assert.equal(dwg(["--spec", file, "--report", path.join(tmp, "X.Report")]).status, 2);
    // Bericht ohne PBIR-Aufbau: der Scan scheitert nur, wenn eine Regel ihn braucht
    assert.equal(dwg(["--spec", file, "--report", tmp, "--only", "DEMO_FLAG"], withRules).status, 0);
    assert.equal(dwg(["--spec", file, "--report", tmp, "--notation"], withRules).status, 2);
    // echter Bericht mit dem Scan aus 2.4: keine Torten in den Beispielen
    r = dwg(["--spec", writeTmp("ok2.json", notationSpec()), "--report", REPORT, "--notation", "--only", "DEMO_REPORT", "--json"], withRules);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).findings, []);
});

await test("dwg check --json: { pages, tiles, findings, counts }", () => {
    const spec = notationSpec();
    spec.pages[0].tiles[1].objects.chart.demoFlag = true;
    const r = dwg(["--spec", writeTmp("json.json", spec), "--notation", "--json", "--only", "DEMO_FLAG,TIME_FILTER"], withRules);
    const j = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(j), ["pages", "tiles", "findings", "counts"]);
    assert.deepEqual([j.pages, j.tiles], [1, 4]);
    assert.deepEqual(j.counts, { error: 0, warn: 2, info: 0, waived: 0 }, "DEMO_FLAG und TIME_FILTER sind Warnungen");
    assert.deepEqual(Object.keys(j.findings[0]), ["level", "code", "page", "tile", "text", "hint", "patch", "rule"]);
});

await test("dwg check --fix schreibt die Spec (Kopie im Temp-Ordner) und prüft erneut", () => {
    const spec = notationSpec();
    spec.pages[0].tiles[1].objects.chart.demoFlag = true;
    spec.pages[0].tiles[0].objects.chart.demoBad = 1;
    spec.pages[0].tiles[2].objects.chart.demoNote = "bleibt";
    const file = path.join(tmp, "fix.json");
    fs.writeFileSync(file, JSON.stringify(spec, null, 2) + "\n");
    let r = dwg(["--spec", file, "--notation", "--fix"], withRules);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^--fix: 2 Patches angewendet, .*fix\.json geschrieben, 0 übersprungen$/m);
    assert.match(r.stdout, /Hinweis DEMO_FLAG: Kachel laender hat demoNote/, "Befunde ohne patch bleiben stehen");
    const text = fs.readFileSync(file, "utf8");
    const fixed = JSON.parse(text);
    assert.equal(text, JSON.stringify(fixed, null, 2) + "\n", "Schreibweise wie dwg tile add");
    assert.equal(fixed.pages[0].tiles[1].objects.chart.demoFlag, false);
    assert.equal("demoBad" in fixed.pages[0].tiles[0].objects.chart, false);
    // zweiter Lauf: nichts mehr zu tun, Datei unverändert
    r = dwg(["--spec", file, "--notation", "--fix", "--json"], withRules);
    const j = JSON.parse(r.stdout);
    assert.deepEqual(j.fix, { applied: [], skipped: [], written: null });
    assert.equal(fs.readFileSync(file, "utf8"), text);
    // ohne --notation und ohne Patches schreibt --fix nichts
    const plain = path.join(tmp, "plain.json");
    fs.writeFileSync(plain, JSON.stringify(SPIKE));
    const before = fs.readFileSync(plain, "utf8");
    assert.equal(dwg(["--spec", plain, "--fix"]).status, 0);
    assert.equal(fs.readFileSync(plain, "utf8"), before);
});

await test("dwg check ohne --notation: dieselben Meldungen wie bisher, Regeln aus", () => {
    const r = dwg(["--spec", path.join(ROOT, "specs", "spike.json"), "--json"], withRules);
    const j = JSON.parse(r.stdout);
    assert.deepEqual(j.findings.map(f => [f.level, f.code, f.page, f.tile]), [["warn", "TIME_FILTER", "dwg Spike", null]]);
});

// ---- Marke (docs/notation.md 3.3)

await test("Markenprüfung: kein „IBCS“ in Paketname, Binary, Befehlen, Hilfetext und Befundtexten", async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    assert.doesNotMatch(pkg.name, /ibcs/i);
    for (const [bin, file] of Object.entries(pkg.bin ?? {})) { assert.doesNotMatch(`${bin} ${file}`, /ibcs/i); }
    const src = fs.readFileSync(DWG, "utf8");
    const commands = [...src.matchAll(/(?:cmd|sub) === "([^"]+)"/g)].map(m => m[1]);
    assert.ok(commands.includes("check") && commands.includes("lint"), commands.join(","));
    for (const c of commands) { assert.doesNotMatch(c, /ibcs/i, c); }
    // Kopfkommentar und HELP
    assert.doesNotMatch(src.split("\nimport ")[0], /IBCS/);
    const help = spawnSync(process.execPath, [DWG, "help"], { encoding: "utf8", cwd: ROOT }).stdout;
    assert.match(help, /check --spec/);
    assert.doesNotMatch(help, BRAND_RX, "Objektnamen wie ibcsTitle sind erlaubt");
    // Befundtexte der echten Regeln und der Fixture-Läufe: nur rule darf die Marke nennen
    const { rules } = await loadRules(RULES_DIR);
    for (const r of rules) { assert.doesNotMatch(`${r.code} ${r.summary ?? ""}`, /IBCS/, r.code); }
    for (const dir of [TEST_FIXTURES, path.join(HERE, "fixtures")]) {
        for (const c of listCases(dir)) {
            const spec = JSON.parse(fs.readFileSync(`${c.base}.spec.json`, "utf8"));
            const res = await runCheck({ spec, notation: true, rulesDir: dir === TEST_FIXTURES ? TEST_RULES : RULES_DIR });
            for (const f of res.findings) { assert.ok(!BRAND_RX.test(f.text) && !BRAND_RX.test(f.hint ?? ""), `${c.code}/${c.name}: ${f.text}`); }
        }
    }
    // rule darf es: die Test-Regel nennt die Marke
    assert.match((await loadRules(TEST_RULES)).rules.find(r => r.code === "DEMO_FLAG").rule, /IBCS/);
});

console.log(`rules engine: ${n} Tests grün`);
