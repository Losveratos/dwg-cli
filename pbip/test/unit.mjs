// Unit-Tests für `dwg pbip pages` mit App-Rahmen: Seitennamen mit Template-Kennung, Textfeld mit Erklärtext,
// native Slicer mit Sync-Gruppe und Startauswahl, Layout-Vertrag. Arbeitet auf einer Kopie von „DWG GuV.Report“
// im Temp-Ordner (Custom Visuals sind dort eingetragen) und prüft das Ergebnis mit validate.mjs gegen die
// offiziellen PBIR-Schemas.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addPages, pageLabel, pageConflicts } from "../lib/report.mjs";
import { queryState, TILE_FRAME, filterLit } from "../lib/pbir.mjs";
import { surfacePreset, resolveDesign, resolveColors } from "../../app/lib/design.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const MODEL = path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel");
const SPEC = JSON.parse(fs.readFileSync(path.join(ROOT, "app", "test", "rahmen-spec.json"), "utf8"));
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));

function reportCopy() {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-pbip-")), "Test.Report");
    fs.cpSync(path.join(ROOT, "examples", "DWG GuV.Report"), dir, { recursive: true });
    const pbir = readJson(path.join(dir, "definition.pbir"));
    pbir.datasetReference.byPath.path = path.relative(dir, MODEL).split(path.sep).join("/");
    fs.writeFileSync(path.join(dir, "definition.pbir"), JSON.stringify(pbir, null, 2));
    return dir;
}

function pageVisuals(dir, pageId) {
    const vdir = path.join(dir, "definition", "pages", pageId, "visuals");
    return fs.readdirSync(vdir).map(v => readJson(path.join(vdir, v, "visual.json")));
}

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };

const dir = reportCopy();
const { created } = addPages(dir, SPEC);

test("Seitennamen mit Template-Kennung", () => {
    assert.deepEqual(created.map(c => c.name), ["C03 Säulen im Zeitverlauf", "C05 Brücke über die Monate", "C07 Abweichung nach Land"]);
    assert.equal(pageLabel({ name: "C13 Tabelle", template: "C13" }), "C13 Tabelle");
    for (const c of created) {
        assert.equal(readJson(path.join(dir, "definition", "pages", c.id, "page.json")).displayName, c.name);
    }
});

test("Kopf mit Titel, Gruppe und Erklärtext, Fußleiste mit Fußtext (Zonen des Pixelrasters)", () => {
    const tb = pageVisuals(dir, created[0].id).filter(v => v.visual.visualType === "textbox").sort((a, b) => a.position.y - b.position.y);
    assert.equal(tb.length, 2);
    const [head, foot] = tb;
    const paras = head.visual.objects.general[0].properties.paragraphs;
    assert.deepEqual(paras[0].textRuns.map(r => r.value.trim()), ["C03 Säulen im Zeitverlauf", "ChartKitchen · Zeitverlauf"]);
    assert.match(paras[1].textRuns[0].value, /^Wie entwickelt sich der Umsatz/);
    assert.deepEqual([head.position.x, head.position.y, head.position.width, head.position.height], [27, 0, 1866, 96]);
    assert.deepEqual([foot.position.x, foot.position.y, foot.position.width, foot.position.height], [27, 1044, 1866, 36]);
    assert.match(foot.visual.objects.general[0].properties.paragraphs[0].textRuns[0].value, /^Demodaten/);
});

test("Slicer je Seite, synchronisiert über eine Sync-Gruppe je Spalte", () => {
    const groups = created.map(c => pageVisuals(dir, c.id).filter(v => v.visual.visualType === "slicer")
        .sort((a, b) => a.position.y - b.position.y).map(v => v.visual.syncGroup.groupName));
    assert.deepEqual(groups[0], ["dwg-calender-year", "dwg-sales-demo-country"]);
    assert.deepEqual(groups[1], groups[0]);
    assert.deepEqual(groups[2], groups[0]);
    const slicers = pageVisuals(dir, created[1].id).filter(v => v.visual.visualType === "slicer");
    for (const s of slicers) {
        assert.equal(s.visual.syncGroup.fieldChanges, true);
        assert.equal(s.visual.syncGroup.filterChanges, true);
    }
    // Slicer-Stapel im Filter-Panel: Einzug gleich Rand, Abstand g, Oberkante auf content.y
    const pos = slicers.sort((a, b) => a.position.y - b.position.y).map(s => [s.position.x, s.position.y, s.position.width, s.position.height]);
    assert.deepEqual(pos, [[27, 123, 246, 78], [27, 219, 246, 78]]);
});

test("Einfachauswahl mit Startwert, Mehrfachauswahl ohne", () => {
    const slicers = pageVisuals(dir, created[0].id).filter(v => v.visual.visualType === "slicer");
    const year = slicers.find(s => s.visual.query.queryState.Values.projections[0].displayName === "Jahr");
    const land = slicers.find(s => s.visual.query.queryState.Values.projections[0].displayName === "Land");
    assert.equal(year.visual.objects.selection[0].properties.singleSelect.expr.Literal.Value, "true");
    const where = year.visual.objects.general[0].properties.filter.filter.Where[0].Condition.In;
    assert.deepEqual(where.Values, [[{ Literal: { Value: "2026L" } }]]);
    assert.equal(year.filterConfig.filters[0].field.Column.Property, "Year");
    assert.equal(land.visual.objects.selection[0].properties.singleSelect.expr.Literal.Value, "false");
    assert.equal(land.visual.objects.general, undefined);
    // leere Werte: Visual-Filter „ist nicht leer“ auf dem Slicer
    for (const s of [year, land]) {
        const not = s.filterConfig.filters[0].filter.Where[0].Condition.Not.Expression.In;
        assert.deepEqual(not.Values, [[{ Literal: { Value: "null" } }]]);
    }
    const shown = structuredClone(SPEC);
    shown.slicers[1].showEmpty = true;
    const d2 = reportCopy();
    const { created: c2 } = addPages(d2, shown);
    const land2 = pageVisuals(d2, c2[0].id).find(v => v.visual.query?.queryState?.Values?.projections[0].displayName === "Land");
    assert.equal(land2.filterConfig.filters[0].filter, undefined);
});

test("Kacheln mit denselben Rechtecken wie in der App, Lauf ist wiederholbar", () => {
    const tiles = pageVisuals(dir, created[0].id).filter(v => !["slicer", "textbox"].includes(v.visual.visualType));
    assert.equal(tiles.length, 3);
    assert.deepEqual(tiles.map(t => [t.position.x, t.position.y, t.position.width, t.position.height]).sort((a, b) => a[1] - b[1] || a[0] - b[0]),
        SPEC.pages[0].tiles.map(t => t.rect).sort((a, b) => a[1] - b[1] || a[0] - b[0]));
    const before = readJson(path.join(dir, "definition", "pages", "pages.json")).pageOrder.length;
    addPages(dir, SPEC);
    assert.equal(readJson(path.join(dir, "definition", "pages", "pages.json")).pageOrder.length, before);
});

test("sortBy nach Measure: ChartKitchen mit gebundener Rolle schreibt query.sortDefinition, sonst Hinweis", () => {
    const spec = structuredClone(SPEC);
    spec.pages[0].tiles[0].sortBy = { "'Calender'[Month Name Short]": { measure: "actual", desc: true } };
    const d = reportCopy();
    const { created: c, warnings } = addPages(d, spec);
    const vis = pageVisuals(d, c[0].id).filter(v => v.visual.query?.sortDefinition);
    assert.equal(vis.length, 1, "nur die Kachel mit Measure-Sortierung");
    const sd = vis[0].visual.query.sortDefinition;
    assert.equal(sd.sort.length, 1);
    assert.equal(sd.sort[0].direction, "Descending");
    const bound = vis[0].visual.query.queryState.Y?.projections?.[0]?.field ?? Object.values(vis[0].visual.query.queryState).flatMap(r => r.projections).map(p => p.field).find(f => f.Measure);
    assert.deepEqual(sd.sort[0].field, bound, "sortiert nach dem Measure der Rolle");
    assert.ok(!warnings.some(w => /sortBy nach Measure/.test(w)), warnings.join(" | "));
    const r = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), d], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // aufsteigend
    const asc = structuredClone(spec);
    asc.pages[0].tiles[0].sortBy = { "'Calender'[Month Name Short]": { measure: "actual" } };
    const da = reportCopy();
    const ca = addPages(da, asc).created;
    assert.equal(pageVisuals(da, ca[0].id).find(v => v.visual.query?.sortDefinition).visual.query.sortDefinition.sort[0].direction, "Ascending");
    // nicht gebundenes Measure: Hinweis auf chart.sortMode, keine sortDefinition
    const free = structuredClone(spec);
    free.pages[0].tiles[0].sortBy = { "'Calender'[Month Name Short]": { measure: "'Sales Demo'[PL]", desc: true } };
    const df = reportCopy();
    const rf = addPages(df, free);
    assert.ok(rf.warnings.some(w => /Kachel monat: sortBy nach Measure .*gilt nur in der App.*chart\.sortMode \(Brücken und Balken ohne Stapel\)/.test(w)), rf.warnings.join(" | "));
    assert.ok(!rf.warnings.some(w => /sortByImpact/.test(w)));
    assert.ok(!pageVisuals(df, rf.created[0].id).some(v => v.visual.query?.sortDefinition));
});

test("Layout-Vertrag wird auch für Power BI geprüft", () => {
    const bad = structuredClone(SPEC);
    bad.pages[0].tiles[0].rect = [100, 20, 1600, 500];
    assert.throws(() => addPages(reportCopy(), bad), /liegt nicht im Inhaltsbereich/);
    const bad2 = structuredClone(SPEC);
    bad2.slicers[0].column = "'Calender'[Jahr]";
    assert.throws(() => addPages(reportCopy(), bad2), /'Calender'\[Jahr\] fehlt/);
});

test("active nur für Drill-Rollen: P&L levels liefert in Power BI sonst nur L1 (Befund 21.10.2026)", () => {
    const col = name => ({ node: "Column", table: "Konto", name, ref: `'Konto'[${name}]` });
    const roles = {
        levels: { kind: "Grouping", fields: [col("L1"), col("L2")] },
        account: { kind: "Grouping", fields: [col("KontoID")] },
        ac: { kind: "Measure", fields: [{ node: "Measure", table: "Fakten", name: "GuV AC", ref: "'Fakten'[GuV AC]" }] },
    };
    const pnl = queryState(roles, { drillRoles: [] });
    assert.ok(Object.values(pnl).every(r => r.projections.every(p => !("active" in p))), "P&L ohne active");
    const ck = queryState({ category: { kind: "Grouping", fields: [col("L1")] } }, { drillRoles: ["category"] });
    assert.equal(ck.category.projections[0].active, true, "ChartKitchen category (drilldown) bleibt aktiv");
    const tiles = pageVisuals(dir, created[0].id).filter(v => !["slicer", "textbox"].includes(v.visual.visualType));
    for (const t of tiles) {
        for (const [role, st] of Object.entries(t.visual.query.queryState)) {
            assert.equal(st.projections.some(p => p.active), role === "category", `${role}: active nur auf category`);
        }
    }
});

test("Anzeigenamen je Rolle ([actual]) wie in der App, je Feld vorrangig", () => {
    const m = name => ({ node: "Measure", table: "Fakten", name, ref: `'Fakten'[${name}]` });
    const st = queryState({ actual: { kind: "Measure", fields: [m("DB-Marge % AC")] }, xValue: { kind: "Measure", fields: [m("Absatz hl AC")] } },
        { displayNames: { "[actual]": "DB-Marge %", "'Fakten'[Absatz hl AC]": "Absatz hl", "[xValue]": "nicht dieser" } });
    assert.equal(st.actual.projections[0].displayName, "DB-Marge %");
    assert.equal(st.xValue.projections[0].displayName, "Absatz hl");
    // normalisierter Schlüssel (Fakten[Absatz hl AC], wie die App ihn liest) gilt ebenso
    const st2 = queryState({ xValue: { kind: "Measure", fields: [m("Absatz hl AC")] } }, { displayNames: { "Fakten[Absatz hl AC]": "Absatz" } });
    assert.equal(st2.xValue.projections[0].displayName, "Absatz");
});

test("Kachelrahmen wie in der App: 8 px Innenabstand, 1 px Rand (statt Fluent2 16/14/16/16)", () => {
    const tiles = pageVisuals(dir, created[0].id).filter(v => !["slicer", "textbox"].includes(v.visual.visualType));
    for (const t of tiles) {
        const vco = t.visual.visualContainerObjects;
        const pad = Object.fromEntries(Object.entries(vco.padding[0].properties).map(([k, v]) => [k, v.expr.Literal.Value]));
        assert.deepEqual(pad, { top: `${TILE_FRAME.padding}D`, bottom: `${TILE_FRAME.padding}D`, left: `${TILE_FRAME.padding}D`, right: `${TILE_FRAME.padding}D` });
        assert.equal(vco.border[0].properties.show.expr.Literal.Value, "true");
        assert.equal(vco.border[0].properties.width.expr.Literal.Value, "1D");
    }
});

test("Datum in Slicer-Startwert und Kachelfilter: datetime'…' wie Desktop, Werte gegen den Datentyp geprüft", () => {
    const spec = structuredClone(SPEC);
    spec.slicers.push({ column: "'fact-guv'[Datum]", label: "Datum", default: ["2026-03-01"], multi: true });
    spec.pages[0].tiles[0].filters = [{ column: "'fact-guv'[Datum]", values: ["2026-03-01T00:00:00", "2026-04-01"] }];
    const d3 = reportCopy();
    const { created: c3 } = addPages(d3, spec);
    const vis = pageVisuals(d3, c3[0].id);
    const lit = v => [{ Literal: { Value: v } }];
    const slicer = vis.find(v => v.visual.query?.queryState?.Values?.projections[0].displayName === "Datum");
    assert.deepEqual(slicer.visual.objects.general[0].properties.filter.filter.Where[0].Condition.In.Values, [lit("datetime'2026-03-01T00:00:00'")]);
    const tile = vis.find(v => v.visual.visualType !== "slicer" && v.filterConfig?.filters?.some(f => f.field.Column?.Property === "Datum"));
    assert.deepEqual(tile.filterConfig.filters[0].filter.Where[0].Condition.In.Values,
        [lit("datetime'2026-03-01T00:00:00'"), lit("datetime'2026-04-01T00:00:00'")]);
    const r = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), d3], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // Werte vom falschen Typ träfen in Power BI still nichts: Fehler mit allen Fundstellen, nichts geschrieben
    const bad = structuredClone(SPEC);
    bad.slicers[1].default = [2026];
    bad.pages[0].tiles[0].filters = [{ column: "'fact-guv'[Datum]", values: ["März"] }];
    assert.throws(() => addPages(reportCopy(), bad), e => e.message.includes("Slicer „Land“, default, 'Sales Demo'[Country]: 2026 ist kein Text")
        && e.message.includes(`Kachel monat, Filter, 'fact-guv'[Datum]: "März" ist kein Datum`));
    assert.equal(filterLit("2026-03-01T10:30:00.000", "dateTime").Literal.Value, "datetime'2026-03-01T10:30:00'");
    assert.equal(filterLit(2026, undefined).Literal.Value, "2026L");
    assert.throws(() => filterLit(2.5, "int64"), /keine ganze Zahl/);
});

test("Filter-label wird Anzeigename der Filterkarte, Kacheln mit Schatten wie in der App", () => {
    const spec = structuredClone(SPEC);
    spec.pages[0].tiles[0].filters = [{ column: "'fact-guv'[Datum]", label: "Date", values: ["2026-03-01"] }];
    spec.pages[0].tiles[1].filters = [{ column: "'fact-guv'[Datum]", values: ["2026-03-01"] }];
    const d4 = reportCopy();
    const { created: c4 } = addPages(d4, spec);
    const tiles = pageVisuals(d4, c4[0].id).filter(v => v.filterConfig?.filters?.some(f => f.field.Column?.Property === "Datum"));
    assert.deepEqual(tiles.map(v => v.filterConfig.filters[0].displayName).sort(), ["Date", undefined]);
    const shadow = tiles[0].visual.visualContainerObjects.dropShadow[0].properties;
    assert.equal(shadow.show.expr.Literal.Value, "true");
    assert.equal(shadow.transparency.expr.Literal.Value, `${TILE_FRAME.shadow.transparency}D`);
    const r = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), d4], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("Ergebnis gilt gegen die offiziellen PBIR-Schemas", () => {
    const r = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), dir], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
});

/** Dateien unter definition/ mit Inhalt, zum Vergleich vor und nach einem Lauf */
function snapshotDefinition(d) {
    const out = {};
    const walk = rel => {
        for (const e of fs.readdirSync(path.join(d, rel), { withFileTypes: true })) {
            const r = path.join(rel, e.name);
            if (e.isDirectory()) { walk(r); } else { out[r.split(path.sep).join("/")] = fs.readFileSync(path.join(d, r), "utf8"); }
        }
    };
    walk("definition");
    return out;
}

test("Abbruch von pbip pages lässt den Bericht unverändert, validate danach grün (DW-2)", () => {
    const d = reportCopy();
    const ids = addPages(d, SPEC).created.map(c => c.id);
    const before = snapshotDefinition(d);
    // zweite Seite mit DAX-Kennzahl: bricht beim Aufbau ab, nachdem die erste Seite schon gebaut ist
    const bad = structuredClone(SPEC);
    bad.pages[1].tiles[0].bindings.actual = "SUM('Sales Demo'[Value])";
    assert.throws(() => addPages(d, bad), /ist keine Feldreferenz/);
    assert.deepEqual(snapshotDefinition(d), before, "kein Ordner gelöscht, pages.json und Seiten unverändert");
    // der nächste gute Lauf behält die Seiten-IDs, keine zweite Seite
    const again = addPages(d, SPEC);
    assert.deepEqual(again.created.map(c => c.id), ids);
    const order = readJson(path.join(d, "definition", "pages", "pages.json")).pageOrder;
    assert.equal(order.length, new Set(order).size);
    assert.equal(order.length, Object.keys(before).filter(f => /^definition\/pages\/[^/]+\/page\.json$/.test(f)).length);
    const r = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), d], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("--register trägt fehlende Visuals ein, plan schreibt nichts", () => {
    const d = reportCopy();
    const rj = path.join(d, "definition", "report.json");
    fs.rmSync(path.join(d, "CustomVisuals"), { recursive: true, force: true });
    const j = readJson(rj); j.resourcePackages = (j.resourcePackages ?? []).filter(p => p.type !== "CustomVisual"); fs.writeFileSync(rj, JSON.stringify(j, null, 2));
    const files = () => fs.readdirSync(d, { recursive: true }).filter(f => fs.statSync(path.join(d, f)).isFile()).sort().map(f => `${f}:${fs.readFileSync(path.join(d, f), "utf8")}`).join("\n");
    const before = files();
    const specFile = path.join(path.dirname(d), "spec.json"); fs.writeFileSync(specFile, JSON.stringify(SPEC));
    const cli = (...a) => spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "pbip", ...a], { encoding: "utf8" });
    // ohne --register: Grund statt Abbruch mitten im Schreiben
    const no = cli("plan", "--report", d, "--spec", specFile, "--json");
    assert.equal(no.status, 1); assert.match(JSON.parse(no.stdout).problems[0], /nicht eingetragen/);
    const yes = cli("plan", "--report", d, "--spec", specFile, "--register", "--add-only", "--json"), p = JSON.parse(yes.stdout);
    assert.equal(yes.status, 0, yes.stderr);
    assert.deepEqual(p.pages.map(x => x.state), ["new", "new", "new"]);
    assert.deepEqual(p.registers.map(x => x.displayName.split(" ")[0]), ["ChartKitchen"]);
    assert.equal(files(), before);
    const w = cli("pages", "--report", d, "--spec", specFile, "--register", "--add-only");
    assert.equal(w.status, 0, w.stderr); assert.match(w.stdout, /Visual eingetragen: ChartKitchen/);
    assert.ok(readJson(rj).resourcePackages.some(x => x.type === "CustomVisual" && x.name.startsWith("chartKitchenByDatenWG")));
    // zweiter Plan: eigene Seiten werden ersetzt, nichts mehr einzutragen
    const again = JSON.parse(cli("plan", "--report", d, "--spec", specFile, "--register", "--add-only", "--json").stdout);
    assert.deepEqual(again.pages.map(x => x.state), ["replace", "replace", "replace"]); assert.deepEqual(again.registers, []);
});

test("--add-only: nur neue Seiten; eigene Seiten aus derselben Spec ersetzt der zweite Lauf, fremde nie (MockupKitchen, Bestehendes Projekt)", () => {
    const d = reportCopy();
    const pagesDir = path.join(d, "definition", "pages");
    const snap = () => fs.readdirSync(pagesDir, { recursive: true }).sort().map(f => { const p = path.join(pagesDir, f); return fs.statSync(p).isFile() ? f + ":" + fs.readFileSync(p, "utf8") : f; }).join("\n");
    const before = snap();
    const hand = readJson(path.join(pagesDir, "pages.json")).pageOrder;
    const handFiles = () => hand.map(id => fs.readdirSync(path.join(pagesDir, id), { recursive: true }).sort().map(f => { const p = path.join(pagesDir, id, f); return fs.statSync(p).isFile() ? f + ":" + fs.readFileSync(p, "utf8") : f; }).join("\n")).join("\n");
    const handBefore = handFiles();
    const first = addPages(d, SPEC, { addOnly: true });
    assert.equal(first.created.length, SPEC.pages.length);
    assert.equal(first.addOnly, "--add-only");
    for (const id of hand) { assert.ok(readJson(path.join(pagesDir, "pages.json")).pageOrder.includes(id), `Seite ${id} bleibt`); }
    assert.notEqual(snap(), before);
    // zweiter Deploy derselben Spec (H3): die Seiten stammen von dwg aus dieser Spec, sie werden ersetzt, IDs bleiben
    const second = addPages(d, SPEC, { addOnly: true });
    assert.deepEqual(second.created.map(c => c.id), first.created.map(c => c.id));
    assert.deepEqual(second.replaced.sort(), first.created.map(c => c.id).sort());
    const order = readJson(path.join(pagesDir, "pages.json")).pageOrder;
    assert.equal(order.length, hand.length + SPEC.pages.length, "keine doppelten Seiten");
    assert.equal(handFiles(), handBefore, "Seiten des Berichts unverändert");
    const after = snap();
    // gleichnamige Seite von Hand (ohne dwg-Kennung) wird nie ersetzt, Meldung ohne Rat zum Ersetzen
    const handName = readJson(path.join(pagesDir, hand[0], "page.json")).displayName;
    const clash = structuredClone(SPEC); clash.pages = [structuredClone(SPEC.pages[0])]; clash.pages[0].name = handName; delete clash.pages[0].template;
    assert.throws(() => addPages(d, clash, { addOnly: true }), e => e.message.includes(`Seite „${handName}“ gibt es im Bericht schon und stammt nicht von dwg. Andere Seitennamen wählen.`)
        && !/ohne --add-only|ersetzen/.test(e.message));
    assert.equal(snap(), after);
    assert.deepEqual(pageConflicts(d, clash), [{ name: handName, spec: null }]);
    // Seite von dwg aus einer anderen Spec: auch fremd
    const other = structuredClone(SPEC); other.name = "Andere Spec";
    assert.throws(() => addPages(d, other, { addOnly: true }), /aus einer anderen Spec angelegt \(„.+“\)\. Andere Seitennamen wählen/);
    assert.equal(pageConflicts(d, other).length, SPEC.pages.length);
    assert.equal(snap(), after, "Abbruch lässt den Bericht unverändert");
    assert.throws(() => addPages(d, SPEC, { addOnly: true, prune: true }), /schließen sich aus/);
    const r = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), d], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("--add-only lässt report.json und Theme byte-gleich, Farben stehen in den neuen Visuals (H2)", () => {
    const d = reportCopy();
    const rj = path.join(d, "definition", "report.json");
    const reg = path.join(d, "StaticResources", "RegisteredResources");
    const list = () => (fs.existsSync(reg) ? fs.readdirSync(reg).sort() : []);
    const repBefore = fs.readFileSync(rj, "utf8"), regBefore = list();
    const spec = structuredClone(SPEC);
    spec.design = { accent: "#C25A2D", variancePalette: "ibcs", nativePalette: "kitchen" };
    const r = addPages(d, spec, { addOnly: true });
    assert.equal(fs.readFileSync(rj, "utf8"), repBefore, "report.json unverändert");
    assert.deepEqual(list(), regBefore, "kein dwg-theme.json");
    assert.equal(r.theme, null);
    assert.ok(r.warnings.some(w => /Theme des Berichts bleibt \(--add-only\).*Datenfarben \(nativePalette\)/.test(w)), r.warnings.join("\n"));
    // Abweichungsfarben der Spec in den Objekten der ChartKitchen-Kacheln
    const colors = resolveColors(spec.design);
    const ck = r.created.flatMap(c => pageVisuals(d, c.id)).filter(v => /^chartKitchen/.test(v.visual.visualType));
    assert.ok(ck.length);
    for (const v of ck) { assert.equal(v.visual.objects.colors[0].properties.goodColor.solid.color.expr.Literal.Value, `'${colors.variance.good}'`); }
    // deploy.addOnly in der Spec gilt auch ohne Flag; zweiter Lauf ersetzt die eigenen Seiten, report.json bleibt
    const again = addPages(d, { ...spec, deploy: { addOnly: true } });
    assert.equal(again.addOnly, "Spec (deploy.addOnly)");
    assert.equal(again.replaced.length, spec.pages.length);
    assert.equal(fs.readFileSync(rj, "utf8"), repBefore);
    assert.throws(() => addPages(d, { ...spec, deploy: { addOnly: true } }, { prune: true }), /--prune geht nicht: die Spec verlangt nur neue Seiten/);
    // ohne --add-only wie bisher: Theme-Fragment des Berichts
    const plain = addPages(reportCopy(), spec);
    assert.equal(plain.theme, "dwg-theme.json");
});

test("Seiten, die nicht in der Spec stehen: gemeldet, --prune entfernt nur Seiten von dwg (DW-3)", () => {
    const d = reportCopy();
    const pagesDir = path.join(d, "definition", "pages");
    const hand = readJson(path.join(pagesDir, "pages.json")).pageOrder;           // Seiten der Vorlage, ohne dwg-Kennung
    assert.ok(hand.length >= 1);
    const first = addPages(d, SPEC);
    // eigene Seiten tragen die Kennung in page.json
    for (const c of first.created) {
        assert.deepEqual(readJson(path.join(pagesDir, c.id, "page.json")).annotations, [{ name: "dwg.spec", value: SPEC.name }]);
    }
    for (const id of hand) { assert.equal(readJson(path.join(pagesDir, id, "page.json")).annotations, undefined); }
    assert.deepEqual(first.stale.map(s => [s.id, s.dwg]), hand.map(id => [id, false]));
    // Seite umbenennen: die Altseite bleibt und wird gemeldet
    const renamed = structuredClone(SPEC);
    renamed.pages[2].name = "Abweichung je Land";
    const old = first.created[2];
    const second = addPages(d, renamed);
    assert.deepEqual(second.stale.filter(s => s.dwg).map(s => [s.id, s.name]), [[old.id, old.name]]);
    assert.ok(fs.existsSync(path.join(pagesDir, old.id, "page.json")), "ohne --prune bleibt die Altseite");
    assert.deepEqual(second.pruned, []);
    // --prune: nur die Altseite von dwg fällt weg, die Seiten der Vorlage bleiben
    const third = addPages(d, renamed, { prune: true });
    assert.deepEqual(third.pruned.map(p => p.id), [old.id]);
    assert.ok(!fs.existsSync(path.join(pagesDir, old.id)));
    for (const id of hand) { assert.ok(fs.existsSync(path.join(pagesDir, id, "page.json")), `Seite ${id} von Hand bleibt`); }
    const pj = readJson(path.join(pagesDir, "pages.json"));
    assert.ok(!pj.pageOrder.includes(old.id) && pj.pageOrder.includes(pj.activePageName));
    assert.deepEqual(third.stale.map(s => [s.id, s.dwg]), hand.map(id => [id, false]));
    // Seiten einer anderen Spec (andere Kennung) bleiben ebenfalls
    const other = structuredClone(SPEC);
    other.name = "Andere Spec";
    other.pages = [other.pages[0]];
    other.pages[0].name = "Nur hier";
    const fourth = addPages(d, other, { prune: true });
    assert.deepEqual(fourth.pruned, []);
    assert.ok(fourth.stale.some(s => s.dwg && s.spec === SPEC.name));
    const r = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), d], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // Kommandozeile: Meldung „nicht in der Spec“ und --prune
    const specFile = path.join(path.dirname(d), "spec.json");
    fs.writeFileSync(specFile, JSON.stringify(SPEC));
    const cli = spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "pbip", "pages", "--report", d, "--spec", specFile], { encoding: "utf8" });
    assert.equal(cli.status, 0, cli.stdout + cli.stderr);
    assert.match(cli.stdout, /^Nicht in der Spec: /m);
    assert.match(cli.stdout, /„C07 Abweichung je Land“ \(von dwg, --prune entfernt sie\)/);
    assert.match(cli.stdout, /„C03 Nur hier“ \(aus der Spec „Andere Spec“, bleibt\)/);
    assert.match(cli.stdout, /\(ohne dwg-Kennung, bleibt\)/);
    const pr = spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "pbip", "pages", "--report", d, "--spec", specFile, "--prune"], { encoding: "utf8" });
    assert.equal(pr.status, 0, pr.stdout + pr.stderr);
    assert.match(pr.stdout, /^Entfernt \(--prune\): „C07 Abweichung je Land“$/m);
    assert.ok(!/„C07 Abweichung je Land“ \(von dwg/.test(pr.stdout));
});

test("Zonentöne (design): Bänder hinter den Kacheln, Kante bzw. Schatten, Farben für Text, Slicer und Kacheln, Schema", () => {
    const col = v => v?.solid?.color?.expr?.Literal?.Value?.replace(/'/g, "");
    // ohne design: keine Formen (die übrigen Tests prüfen die festen Farben)
    assert.equal(pageVisuals(dir, created[0].id).filter(v => v.visual.visualType === "shape").length, 0);
    for (const id of ["calm", "dark"]) {
        const d = resolveDesign(surfacePreset(id));
        const rd = reportCopy();
        const { created: cd } = addPages(rd, { ...SPEC, design: surfacePreset(id) });
        const vs = pageVisuals(rd, cd[0].id);
        const shapes = vs.filter(v => v.visual.visualType === "shape").sort((a, b) => a.position.z - b.position.z);
        const fills = shapes.map(v => col(v.visual.objects.fill[0].properties.fillColor));
        const rects = shapes.map(v => [v.position.x, v.position.y, v.position.width, v.position.height].join(","));
        // Kopfband (+ Linie bei line), Filterbereich mit Kante rechts, Fuß mit Kante oben; Zonen wie im Pixelraster
        const want = [[d.header.bg, "0,0,1920,96"], ...(d.header.rule === "line" ? [[d.line, "0,95,1920,1"]] : []), [d.filter.bg, "0,96,300,948"], [d.line, "299,96,1,948"],
            [d.footer.bg, "0,1044,1920,36"], [d.line, "0,1044,1920,1"]];
        assert.deepEqual(fills.map((f, i) => [f, rects[i]]), want, id);
        const tiles = vs.filter(v => !["shape", "textbox", "slicer"].includes(v.visual.visualType));
        assert.ok(shapes.every(sh => tiles.every(t => sh.position.z < t.position.z)), `${id}: Bänder hinter den Kacheln`);
        const shadow = shapes[0].visual.visualContainerObjects.dropShadow[0].properties.show.expr.Literal.Value;
        assert.equal(shadow, String(d.header.rule === "shadow"), `${id}: Schatten am Kopfband`);
        const head = vs.filter(v => v.visual.visualType === "textbox").sort((a, b) => a.position.y - b.position.y)[0];
        const runs = head.visual.objects.general[0].properties.paragraphs;
        assert.equal(runs[0].textRuns[0].textStyle.color, d.header.ink);
        assert.equal(runs[1].textRuns[0].textStyle.color, d.header.muted);
        const sl = vs.find(v => v.visual.visualType === "slicer");
        assert.equal(col(sl.visual.objects.header[0].properties.fontColor), d.filter.ink);
        assert.equal(col(sl.visual.visualContainerObjects.border[0].properties.color), d.filter.slicerLine);
        const tc = tiles[0].visual.visualContainerObjects;
        assert.equal(col(tc.background[0].properties.color), d.tile.bg);
        assert.equal(tc.border[0].properties.show.expr.Literal.Value, String(d.tile.style === "border"));
        assert.equal(tc.border[0].properties.radius.expr.Literal.Value, `${Math.round(d.tile.radius * 1.5)}D`);
        assert.equal(tc.dropShadow[0].properties.show.expr.Literal.Value, String(d.tile.style === "shadow"));
        const pj = readJson(path.join(rd, "definition", "pages", cd[0].id, "page.json"));
        assert.equal(col(pj.objects.background[0].properties.color), d.page);
        const r = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), rd], { encoding: "utf8" });
        assert.equal(r.status, 0, r.stdout + r.stderr);
    }
});

test("Kacheln ohne Custom Visual: tableEx mit Sortierung, Textfeld, Bild als Ressource, Platzhalter, Theme aus design, Schema", () => {
    const KACHELN = JSON.parse(fs.readFileSync(path.join(ROOT, "app", "test", "kacheln-spec.json"), "utf8"));
    const rd = reportCopy();
    const r = addPages(rd, KACHELN, { specDir: path.join(ROOT, "app", "test") });
    const lit = v => v?.expr?.Literal?.Value;
    const vs = pageVisuals(rd, r.created[0].id);
    const at = (x, y) => vs.find(v => v.position.x === x && v.position.y === y);
    // Tabelle: Werte in der Reihenfolge der Spec, Anzeigenamen, Sortierung nach Ist absteigend
    const tab = at(327, 579).visual;
    assert.equal(tab.visualType, "tableEx");
    assert.deepEqual(tab.query.queryState.Values.projections.map(p => [p.queryRef, p.displayName ?? null]), [["Sales Demo.Country", null], ["Sales Demo.AC", "Ist"], ["Sales Demo.PY", "Vorjahr"]]);
    assert.deepEqual(tab.query.sortDefinition.sort.map(s => [s.field.Measure?.Property, s.direction]), [["AC", "Descending"]]);
    // Spaltenformate: Datenbalken an Ist in columnFormatting, Symbol und Fett bleiben Warnung
    assert.deepEqual(tab.objects.columnFormatting.map(c => [c.selector.metadata, Object.keys(c.properties)]), [["Sales Demo.AC", ["dataBars"]]]);
    assert.ok(r.warnings.some(w => /Kachel tabelle: Spaltenformate .*Country\] bold; .*PY\] icons setzt dwg nicht/.test(w)), r.warnings.join(" | "));
    // Text: Markdown light als Absätze mit fett und kursiv, Schrift der Kacheln
    const text = at(327, 123).visual;
    const paras = text.objects.general[0].properties.paragraphs;
    assert.equal(text.visualType, "textbox");
    assert.deepEqual(paras[0].textRuns.map(x => [x.value, x.textStyle.fontWeight ?? null]), [["Umsatz 2026", "bold"]]);
    assert.ok(paras[1].textRuns.some(x => x.value === "über Plan" && x.textStyle.fontWeight === "bold"));
    assert.ok(paras[1].textRuns.some(x => x.value === "zwei" && x.textStyle.fontStyle === "italic"));
    assert.ok(paras.flatMap(p => p.textRuns).every(x => x.textStyle.color === "#243447"));
    // Bild: Ressource im Bericht, eingetragen in RegisteredResources
    const img = at(1119, 123).visual;
    const item = img.objects.general[0].properties.imageUrl.expr.ResourcePackageItem;
    assert.equal(img.visualType, "image");
    assert.equal(lit(img.objects.imageScaling[0].properties.imageScalingType), "'Fit'");
    assert.ok(fs.existsSync(path.join(rd, "StaticResources", "RegisteredResources", item.ItemName)), item.ItemName);
    const rj = readJson(path.join(rd, "definition", "report.json"));
    const reg = rj.resourcePackages.find(p => p.type === "RegisteredResources").items;
    assert.ok(reg.some(i => i.name === item.ItemName && i.type === "Image"));
    // Platzhalter: Textfeld mit Art, Titel und Feldern
    const ph = JSON.stringify(at(1119, 579).visual.objects.general[0].properties.paragraphs);
    assert.ok(/Gantt · Custom Visual/.test(ph) && /Projektplan/.test(ph) && /'Sales Demo'\[Country\]/.test(ph), ph);
    // Theme: dwg-theme.json auf dem bisherigen Theme, Datenfarben, gut und schlecht der Palette, Akzent
    assert.equal(rj.themeCollection.customTheme.name, "dwg-theme.json");
    const theme = readJson(path.join(rd, "StaticResources", "RegisteredResources", "dwg-theme.json"));
    const colors = resolveColors(KACHELN.design);
    assert.deepEqual([theme.dataColors.slice(0, 2), theme.good, theme.bad, theme.tableAccent], [colors.dataColors.slice(0, 2), colors.variance.good, colors.variance.bad, colors.accent.base]);
    assert.match(theme.name, / · dwg$/);
    // ChartKitchen auf der zweiten Seite: Abweichungsfarben der Palette als Hex (pbip pages formt sie um)
    const ck = pageVisuals(rd, r.created[1].id).find(v => v.visual.visualType.startsWith("chartKitchen")).visual;
    assert.deepEqual([ck.objects.colors[0].properties.goodColor, ck.objects.colors[0].properties.badColor].map(c => c.solid.color.expr.Literal.Value), ["'#3A9A5B'", "'#C8412F'"]);
    const v = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), rd], { encoding: "utf8" });
    assert.equal(v.status, 0, v.stdout + v.stderr);
    // alle Datenregeln an Ist und Vorjahr: Farbskala, Vorzeichen, Schwellwert, Hintergrund; gegen das Schema
    const rules = structuredClone(KACHELN);
    const t2 = rules.pages[0].tiles.find(t => t.id === "tabelle");
    t2.columnFormats = [{ field: "'Sales Demo'[AC]", rule: "colorScale" }, { field: "'Sales Demo'[PY]", rule: "threshold", note: "unter -5 %" }, { field: "'Sales Demo'[Country]", rule: "background" }];
    const r2 = addPages(rd, rules, { specDir: path.join(ROOT, "app", "test") });
    const tab2 = pageVisuals(rd, r2.created[0].id).find(v => v.visual.visualType === "tableEx").visual;
    const vals = tab2.objects.values.slice(1);
    assert.deepEqual(vals.map(x => [x.selector.metadata, Object.keys(x.properties)[0], Boolean(x.selector.data)]), [["Sales Demo.Country", "backColor", false], ["Sales Demo.AC", "backColor", true], ["Sales Demo.PY", "backColor", true]]);
    assert.ok(vals[1].properties.backColor.solid.color.expr.FillRule.FillRule.linearGradient2);
    const c3 = vals[2].properties.backColor.solid.color.expr.Conditional.Cases[0];
    assert.deepEqual([c3.Condition.Comparison.ComparisonKind, c3.Condition.Comparison.Right.Literal.Value], [4, "-0.05D"]);
    t2.columnFormats = [{ field: "'Sales Demo'[AC]", rule: "signColor" }];
    const r3 = addPages(rd, rules, { specDir: path.join(ROOT, "app", "test") });
    const tab3 = pageVisuals(rd, r3.created[0].id).find(v => v.visual.visualType === "tableEx").visual;
    assert.deepEqual(tab3.objects.values[1].properties.fontColor.solid.color.expr.Conditional.Cases.map(c => c.Condition.Comparison.ComparisonKind), [4, 1]);
    const v2 = spawnSync(process.execPath, [path.join(HERE, "validate.mjs"), rd], { encoding: "utf8" });
    assert.equal(v2.status, 0, v2.stdout + v2.stderr);
    // ohne Farben in der Spec: wieder das bisherige Theme, dwg-theme.json fort
    const plain = { ...KACHELN, design: undefined };
    addPages(rd, plain, { specDir: path.join(ROOT, "app", "test") });
    const rj2 = readJson(path.join(rd, "definition", "report.json"));
    assert.notEqual(rj2.themeCollection.customTheme.name, "dwg-theme.json");
    assert.ok(!rj2.resourcePackages.find(p => p.type === "RegisteredResources").items.some(i => i.name === "dwg-theme.json"));
});

console.log(`pbip unit: ${n} Tests grün`);
