// Drill-through ohne Browser: Spec-Aufbau (specProblems), dwg check (DRILL_FIELD, DRILL_SELECTION, DRILL_NO_SOURCE),
// dwg app page (link und drillthrough in den Seiten), MockupKitchen-Rundweg (export → import, mit und ohne --base,
// Änderung des Ziels in MockupKitchen) und Power BI (pageBinding Drillthrough, Drill-Filter, ausgeblendet, Zurück-Knopf,
// PBIR-Schemas). Spec wie im Browser-Test app/test/drill-e2e.mjs.
//   node app/test/drill.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { specProblems } from "../lib/app.mjs";
import { checkSpecFile } from "../lib/check.mjs";
import { linkTarget, selectionColumns, normRef } from "../lib/drill.mjs";
import { minimalApp } from "./minimal-app.mjs";
import { DRILL_SPEC } from "./drill-e2e.mjs";
import { stateOf, specOf } from "../../mockup/lib/export.mjs";
import { buildSpec, runSkill, prepareBase, mergeBase } from "../../mockup/lib/import.mjs";
import { addPages } from "../../pbip/lib/report.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const MODEL = path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-drill-"));
const clone = o => JSON.parse(JSON.stringify(o));
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };

// ---------------------------------------------------------------- Spec
await test("Spec mit link und drillthrough ist gültig", () => assert.deepEqual(specProblems(DRILL_SPEC), []));
await test("link findet die Zielseite über Name, id und Kennung", () => {
    for (const page of ["Landdetail", "landdetail", "LANDDETAIL"]) { assert.equal(linkTarget(DRILL_SPEC, { page })?.name, "Landdetail"); }
    assert.equal(linkTarget(DRILL_SPEC, { page: "Gibt es nicht" }), undefined);
});
await test("Aufbaufehler werden gemeldet", () => {
    const bad = clone(DRILL_SPEC);
    bad.pages[0].tiles[0].link = { page: "Fehlt" };
    bad.pages[0].tiles[1].link = { page: "Übersicht" };
    bad.pages[1].drillthrough = { fields: ["Country"], extra: 1 };
    const p = specProblems(bad).join("\n");
    assert.match(p, /link\.page „Fehlt“: diese Seite gibt es nicht/);
    assert.match(p, /Kachel pnl: link zeigt auf die eigene Seite/);
    assert.match(p, /drillthrough\.fields: "Country" ist keine Spalte/);
    assert.match(p, /drillthrough kennt „extra“ nicht/);
    const noDrill = clone(DRILL_SPEC);
    delete noDrill.pages[1].drillthrough;
    assert.match(specProblems(noDrill).join("\n"), /Zielseite „Landdetail“ hat kein drillthrough/);
    const alt = clone(DRILL_SPEC);
    alt.pages[0].tiles[0].alternatives = [{ label: "B", visual: "chartkitchen", bindings: alt.pages[0].tiles[0].bindings, link: { page: "Landdetail" } }];
    assert.match(specProblems(alt).join("\n"), /link gilt für die ganze Kachel/);
});
await test("Auswahlspalten der Visuals: ChartKitchen category und multiples, P&L account sonst erste Ebene", () => {
    assert.deepEqual(selectionColumns({ visual: "chartkitchen", bindings: { category: ["'A'[x]", "'A'[y]"], series: "'A'[s]", multiples: "'A'[m]" } }), ["'A'[x]", "'A'[y]", "'A'[m]"]);
    assert.deepEqual(selectionColumns({ visual: "pnl", bindings: { levels: ["'K'[L1]", "'K'[L2]"] } }), ["'K'[L1]"]);
    assert.deepEqual(selectionColumns({ visual: "pnl", bindings: { levels: ["'K'[L1]"], account: "'K'[Id]" } }), ["'K'[Id]"]);
    assert.equal(normRef("Sales Demo[Country]"), "'Sales Demo'[Country]");
});

// ---------------------------------------------------------------- dwg check
const codes = r => r.findings.map(f => `${f.level} ${f.code} ${f.tile ?? f.page}`);
await test("check: Drill-Spec ohne Befund (mit Modell)", async () => {
    const r = await checkSpecFile(DRILL_SPEC, { modelDir: MODEL });
    assert.deepEqual(r.findings.filter(f => f.code.startsWith("DRILL") || f.level === "error"), []);
});
await test("check: DRILL_FIELD, DRILL_SELECTION, DRILL_NO_SOURCE und FIELD", async () => {
    const spec = clone(DRILL_SPEC);
    spec.pages[1].drillthrough.fields = ["'Sales Demo'[Country]", "'Calender'[Month Name Short]"];
    spec.pages[0].tiles[0].bindings = { category: "'Calender'[Month Name Short]", series: "'Sales Demo'[Country]", actual: "'Sales Demo'[AC]" };
    spec.pages.push({ name: "Waise", drillthrough: { fields: ["'Sales Demo'[Gibt es nicht]"] }, tiles: [] });
    const c = codes(await checkSpecFile(spec, { modelDir: MODEL }));
    assert.ok(c.includes("warn DRILL_SELECTION land"), c.join("\n"));        // Country nur als series
    assert.ok(c.includes("error DRILL_FIELD pnl"), c.join("\n"));            // P&L bindet keinen Monat
    assert.ok(c.includes("info DRILL_NO_SOURCE Waise"), c.join("\n"));
    assert.ok(c.includes("error FIELD Waise"), c.join("\n"));
});

// ---------------------------------------------------------------- dwg app page
await test("app page: link als Kennung der Zielseite, drillthrough und tab: false", async () => {
    const { src } = await minimalApp(path.join(TMP, "app"), DRILL_SPEC, { model: MODEL });
    const read = f => { const t = fs.readFileSync(path.join(src, "dwg", "pages", f), "utf8"); return JSON.parse(t.slice(t.indexOf("= {") + 2).replace(/;\s*$/, "")); };
    const over = read("ubersicht.ts"), detail = read("landdetail.ts");
    assert.deepEqual(over.tiles.map(t => t.link?.page ?? null), ["landdetail", "landdetail"]);
    assert.deepEqual(detail.drillthrough, { fields: ["'Sales Demo'[Country]"] });
    assert.equal(detail.tab, false);
    assert.equal(over.drillthrough, undefined);
});

// ---------------------------------------------------------------- MockupKitchen
const python = ["python", "python3", "py"].some(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0);
if (!python) {
    console.log("  --  Rundweg MockupKitchen übersprungen: Python 3 fehlt");
} else {
    const exported = () => { const { state, hints } = stateOf(DRILL_SPEC); return { state, mockup: specOf(state), hints }; };
    await test("export: Zielseite mit Rolle drill, Kachel mit link, links[] mit Drill-Feld", () => {
        const { state, mockup } = exported();
        const target = state.pages.find(p => p.name === "Landdetail");
        assert.equal(target.role, "drill");
        const leaves = [];
        const walk = n => { if (n.type === "leaf") { leaves.push(n); } (n.children ?? []).forEach(c => walk(c.node ?? c)); };
        walk(state.pages[0].layout);
        assert.deepEqual(leaves.map(l => l.visual.link).sort(), [target.id, target.id]);
        assert.deepEqual(mockup.links.map(l => [l.fromPage, l.toPage, l.kind, l.drillField]),
            [["Übersicht", "Landdetail", "drillthrough", "Sales Demo.Country"], ["Übersicht", "Landdetail", "drillthrough", "Sales Demo.Country"]]);
        const v = mockup.pages[0].visuals[0];
        assert.deepEqual(v.link, { pageId: target.id, pageName: "Landdetail" });
        assert.equal(v.interaction.drillThrough.field, "Sales Demo.Country");
        assert.equal(mockup.pages[1].role, "drill");
        assert.equal(mockup.pages[1].hidden, true);
    });
    await test("import ohne --base: link und drillthrough aus den Verknüpfungen", () => {
        const { mockup } = exported();
        const { spec, hints } = buildSpec(mockup, runSkill(mockup), {});
        assert.deepEqual(spec.pages[0].tiles.map(t => t.link), [{ page: "Landdetail" }, { page: "Landdetail" }]);
        assert.deepEqual(spec.pages[1].drillthrough, { fields: ["'Sales Demo'[Country]"] });
        assert.equal(spec.pages[1].tab, false);
        assert.ok(!hints.some(h => /Sprungziel|kennt dwg noch nicht/.test(h)), hints.join("\n"));
        assert.deepEqual(specProblems(spec), []);
    });
    await test("import --base ohne Änderung: Spec unverändert zurück", () => {
        const { mockup } = exported();
        const prep = prepareBase(DRILL_SPEC);
        const { spec } = mergeBase(buildSpec(mockup, runSkill(mockup), { pageSize: prep.pageSize }).spec, mockup, prep);
        assert.deepEqual(spec, JSON.parse(JSON.stringify(DRILL_SPEC)));
    });
    await test("import --base: Sprungziel in MockupKitchen entfernt bzw. Zielseite umbenannt", () => {
        const prep = prepareBase(DRILL_SPEC);
        // Ziel der P&L-Kachel entfernt: link weg, Seite bleibt Drill-Ziel der anderen Kachel
        const a = exported().mockup;
        a.pages[0].visuals[1].link = null;
        a.links = a.links.filter(l => l.fromVisual !== a.pages[0].visuals[1].id);
        let r = mergeBase(buildSpec(a, runSkill(a), { pageSize: prep.pageSize }).spec, a, prep).spec;
        assert.equal(r.pages[0].tiles[1].link, undefined);
        assert.deepEqual(r.pages[0].tiles[0].link, DRILL_SPEC.pages[0].tiles[0].link);
        assert.deepEqual(r.pages[1].drillthrough, { fields: ["'Sales Demo'[Country]"] });
        // Zielseite umbenannt: link folgt dem neuen Namen
        const b = exported().mockup;
        b.pages[1].name = "Land im Detail";
        for (const v of b.pages[0].visuals) { v.link.pageName = "Land im Detail"; }
        for (const l of b.links) { l.toPage = "Land im Detail"; }
        r = mergeBase(buildSpec(b, runSkill(b), { pageSize: prep.pageSize }).spec, b, prep).spec;
        assert.equal(r.pages[1].name, "Land im Detail");
        assert.deepEqual(r.pages[0].tiles.map(t => t.link), [{ page: "Land im Detail" }, { page: "Land im Detail" }]);
        assert.deepEqual(specProblems(r), []);
    });
    await test("import: Seitenwechsel per Knopf und Drill ohne Feld als Hinweis", () => {
        const m = exported().mockup;
        m.links[0].drillField = null;
        m.links[1].kind = "navigation";
        const { spec, hints } = buildSpec(m, runSkill(m), {});
        assert.ok(hints.some(h => /ohne Drill-Feld/.test(h)), hints.join("\n"));
        assert.ok(hints.some(h => /Seitenwechsel per Knopf/.test(h)), hints.join("\n"));
        assert.equal(spec.pages[0].tiles.filter(t => t.link).length, 0);
    });
}

// ---------------------------------------------------------------- Power BI
await test("pbip pages: Drill-through-Seite, Drill-Filter, ausgeblendet, Zurück-Knopf, Schemas", () => {
    const dir = path.join(TMP, "Drill.Report");
    fs.cpSync(path.join(ROOT, "examples", "DWG GuV.Report"), dir, { recursive: true });
    const pbir = readJson(path.join(dir, "definition.pbir"));
    pbir.datasetReference.byPath.path = path.relative(dir, MODEL).split(path.sep).join("/");
    fs.writeFileSync(path.join(dir, "definition.pbir"), JSON.stringify(pbir, null, 2));
    const { created, warnings } = addPages(dir, DRILL_SPEC);
    assert.ok(warnings.some(w => /Drill-through: „Landdetail“ als ausgeblendete Drill-through-Seite/.test(w)), warnings.join("\n"));
    const pageDir = id => path.join(dir, "definition", "pages", id);
    const detail = readJson(path.join(pageDir(created[1].id), "page.json"));
    assert.equal(detail.visibility, "HiddenInViewMode");
    assert.equal(detail.pageBinding.type, "Drillthrough");
    const f = detail.filterConfig.filters.find(x => x.howCreated === "Drillthrough");
    assert.deepEqual(f.field, { Column: { Expression: { SourceRef: { Entity: "Sales Demo" } }, Property: "Country" } });
    assert.equal(f.filter, undefined);
    assert.deepEqual(detail.pageBinding.parameters.map(p => [p.boundFilter, p.fieldExpr]), [[f.name, f.field]]);
    const over = readJson(path.join(pageDir(created[0].id), "page.json"));
    assert.equal(over.pageBinding, undefined);
    assert.equal(over.visibility, undefined);
    const visuals = id => fs.readdirSync(path.join(pageDir(id), "visuals")).map(v => readJson(path.join(pageDir(id), "visuals", v, "visual.json")));
    const back = visuals(created[1].id).filter(v => v.visual.visualType === "actionButton");
    assert.equal(back.length, 1);
    assert.deepEqual(back[0].visual.visualContainerObjects.visualLink[0].properties.type, { expr: { Literal: { Value: "'Back'" } } });
    const [x, y, w] = [back[0].position.x, back[0].position.y, back[0].position.width];
    assert.ok(x + w <= 1920 && y < 123, `Knopf im Kopf: ${x}, ${y}`);
    assert.equal(visuals(created[0].id).filter(v => v.visual.visualType === "actionButton").length, 0);
    const v = spawnSync(process.execPath, [path.join(ROOT, "pbip", "test", "validate.mjs"), dir], { encoding: "utf8" });
    assert.equal(v.status, 0, v.stdout + v.stderr);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\ndrill: alle ${n} Tests grün`);
