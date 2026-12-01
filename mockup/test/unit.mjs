// Tests für die MockupKitchen-Bausteine in dwg: geholte Dateien unverändert (Manifest), `dwg lint` und
// `dwg mockup import` mit dem Beispiel-Mockup test/beispiel/mockup-spec.json (in MockupKitchen auf dem Modell
// „ZlatyLev Showcase“ gebaut, zwei Seiten, Pixelraster an). Der Import läuft bis in einen Power-BI-Bericht
// (Kopie von „DWG GuV.Report“ auf dem Showcase-TMDL) und wird gegen die PBIR-Schemas geprüft.
//   node mockup/test/unit.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyVendor, FILES } from "../build.mjs";
import { lintSpec, shellPalette, formatFindings } from "../lib/lint.mjs";
import { importMockup, daxRef, skillInput, langOf, skillArgs } from "../lib/import.mjs";
import { PG } from "../lib/shared.mjs";
import { hasScalingComma, scalingCommas, scalingCommaWarning } from "../../templates/lib/formats.mjs";
import { modelFormatWarnings } from "../../app/lib/check.mjs";
import { addPages } from "../../pbip/lib/report.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DWG = path.resolve(HERE, "../..");
const ROOT = DWG;
const MODEL = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const MOCKUP = path.join(HERE, "beispiel", "mockup-spec.json");
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const clone = o => JSON.parse(JSON.stringify(o));

let n = 0, skipped = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };
const codes = r => r.findings.map(f => f.code);

// ---------------------------------------------------------------- geholte Dateien
test("mockup build: geholte Dateien unverändert (manifest.json), ES-Modul mit allen Exporten", () => {
    const { bad, manifest } = verifyVendor();
    assert.deepEqual(bad, []);
    assert.equal(Object.keys(manifest.files).length, FILES.length);
    const api = Object.keys(PG).filter(k => k !== "default").sort();
    assert.deepEqual(api, ["BASE", "DWG_CHROME", "MOCKUP_CHROME", "R", "SPACING", "cellOf", "clamp", "frac", "inside", "kOf", "lattice", "layout", "line",
        "lines", "pixelBlock", "place", "placeFrac", "slicerStack", "solveMargins", "spans", "transfer", "zones"]);
});

// ---------------------------------------------------------------- dwg lint
const SHOWCASE = readJson(path.join(DWG, "specs", "showcase.json"));
const LIGHT_OK = { bg: "#f4f4f1", surface: "#ffffff", panel: "#fbfaf7", text: "#1f2328", muted: "#5f6368", accent: "#a84a22",
    accentSoft: "rgba(168, 74, 34, 0.10)", accentStrong: "#a14720", onAccent: "#ffffff" };
const palette = { light: LIGHT_OK, dark: { ...LIGHT_OK } };

test("lint: Farben kommen aus DwgShell.tsx (hell und dunkel, alle Schlüssel)", () => {
    const p = shellPalette();
    for (const mode of ["light", "dark"]) {
        for (const k of ["bg", "surface", "panel", "text", "muted", "accent", "accentStrong", "onAccent"]) { assert.match(p[mode][k], /^#[0-9a-f]{6}$/i, `${mode}.${k}`); }
        assert.match(p[mode].accentSoft, /^rgba\(/, `${mode}.accentSoft`);
    }
    assert.equal(p.light.accent, "#a84a22", "Akzent wie auf main");
});

test("lint: Showcase mit den Farben aus DwgShell.tsx ganz ohne Befund (Kontrast, Kartenzeile)", () => {
    const r = lintSpec(SHOWCASE);
    assert.deepEqual(r.counts, { error: 0, warn: 0, info: 0 }, formatFindings(r));
    assert.ok(SHOWCASE.pages.every(p => p.tiles.every(t => t.rect[3] >= 135)), "keine Kachel unter 135 px Höhe");
    // Gegenprobe: weiß auf dem alten Akzent #C25A2D als Fläche (4,4:1) und Text darin auf der getönten Fläche fallen auf
    const old = { ...shellPalette().light, accentStrong: "#c25a2d" };
    const texts = lintSpec(SHOWCASE, { palette: { light: old } }).findings.filter(f => f.code === "A11Y_CONTRAST_SHELL").map(f => f.text);
    assert.ok(texts.some(t => /gefüllten Akzentflächen.*4,4:1/.test(t)), texts.join("\n"));
    assert.ok(texts.some(t => /Aktive Seite und gewählte Werte/.test(t)), texts.join("\n"));
    // auch #A84A22 selbst reicht als Text auf der getönten Fläche über dem Seitengrund #EDECE7 nicht (4,2:1)
    const plain = { ...shellPalette().light, accentStrong: shellPalette().light.accent };
    assert.ok(lintSpec(SHOWCASE, { palette: { light: plain } }).findings.some(f => /accentSoft über bg\) hat 4,2:1/.test(f.text)));
});

test("lint: Showcase (47 Seiten im Raster) ohne Fehler und ohne Rasterbefunde", () => {
    const r = lintSpec(SHOWCASE, { palette });
    assert.equal(r.counts.error, 0, formatFindings(r));
    for (const c of ["OFF_LATTICE", "NOT_FLUSH", "OUTSIDE_CONTENT", "EDGE_NEAR_X", "EDGE_NEAR_Y", "GUTTER_MISMATCH", "OVERLAP"]) { assert.ok(!codes(r).includes(c), c); }
});

test("lint: 2 px daneben, überlappend, zu klein, ohne Titel, außerhalb, Kontrast", () => {
    const spec = clone(SHOWCASE);
    spec.pages = [clone(SHOWCASE.pages[0])];
    const page = spec.pages[0], [a, b] = page.tiles;
    const want = [...a.rect];
    a.rect = [a.rect[0] + 2, a.rect[1], a.rect[2], a.rect[3]];
    page.tiles.push({ id: "winzig", visual: "chartkitchen", rect: [b.rect[0], b.rect[1], 90, 50], bindings: {} });
    page.tiles.push({ id: "draussen", visual: "pnl", rect: [10, 500, 200, 200], bindings: {}, title: "GuV" });
    const r = lintSpec(spec, { palette: { light: { ...LIGHT_OK, muted: "#b0b0b0" }, dark: LIGHT_OK } });
    const off = r.findings.find(f => f.code === "OFF_LATTICE" && f.tile === a.id);
    assert.ok(off, formatFindings(r));
    assert.deepEqual(off.fix, want, "Vorschlag = Rechteck auf der Rasterlinie");
    assert.match(off.text, /linke Kante bei x = \d+, Rasterlinie bei \d+/);
    assert.ok(r.findings.some(f => f.code === "OVERLAP" && f.level === "error"));
    assert.ok(r.findings.some(f => f.code === "A11Y_TILE_SMALL" && f.tile === "winzig" && f.level === "error"));
    assert.ok(r.findings.some(f => f.code === "A11Y_TITLE_MISSING" && f.tile === "winzig"));
    assert.ok(r.findings.some(f => f.code === "OUTSIDE_CONTENT" && f.tile === "draussen"));
    assert.ok(r.findings.some(f => f.code === "A11Y_CONTRAST_SHELL" && /Grauschrift/.test(f.text)));
    assert.match(formatFindings(r), /\d+ Fehler, \d+ Warnungen, \d+ Hinweise\./);
});

test("lint: skalierende Kommas in formats (FORMAT_SCALING_COMMA), Showcase ohne Befund", () => {
    for (const f of ["#,##0.0,", "#,##0,,", "0.0,", "#,##0,.0", "#,##0.0,;(#,##0.0,)", '#,##0.0," Tsd."', "#,##0;-#,##0,"]) { assert.ok(hasScalingComma(f), f); }
    for (const f of ["#,##0.0", '"a,b"#,##0', "#,##0", "0.0 %", "+0.0 %;-0.0 %;0.0 %", "+#,##0;-#,##0;0", "#,##0 \\,", "[$€-407] #,##0", "General Date", "dd.MM.yyyy", "", undefined]) {
        assert.ok(!hasScalingComma(f), String(f));
    }
    assert.deepEqual(scalingCommas("#,##0,;(#,##0.0,,)"), [1, 2]);
    assert.ok(!codes(lintSpec(SHOWCASE, { palette })).includes("FORMAT_SCALING_COMMA"));
    const spec = clone(SHOWCASE);
    const page = spec.pages.find(p => p.template === "C24");
    spec.pages = [page];
    const tile = page.tiles.find(t => t.id === "vorlage");
    tile.formats = { ...tile.formats, "[bubbleSize]": "#,##0.0,", "[bubbleShare]": "#,##0.0" };
    // ChartKitchen ab 1.60 zeigt skalierende Kommas richtig: kein Befund mit dem eingebundenen Stand
    assert.equal(lintSpec(spec, { palette }).findings.filter(f => f.code === "FORMAT_SCALING_COMMA").length, 0);
    // mit einem älteren Stand bleibt die Warnung aus Welle 2
    const old = scalingCommaWarning("#,##0.0,", "chartkitchen", "formats", { versions: { chartkitchen: "1.58.0.0" } });
    assert.match(old, /ChartKitchen 1\.58 zeigt sie falsch \(81 statt 81,5\).*displayUnits.*formats gilt nur in der App/);
    assert.equal(scalingCommaWarning("#,##0.0,", "chartkitchen", "formats", { versions: { chartkitchen: "1.60.0.0" } }), null);
    assert.match(scalingCommaWarning("#,##0.0,", "pnl", "model", { versions: { pnl: "1.10.0.0" } }), /P&L Statement 1\.10 wertet Formatstrings nicht aus/);
});

test("check --model: skalierende Kommas im Formatstring gebundener Measures als Hinweis", () => {
    const model = { tables: new Map([["Markt", { columns: new Map(), measures: new Set(["Volumen", "Anteil"]),
        formats: new Map([["Volumen", "#,##0.0,"], ["Anteil", "0.0 %"]]), dynamicFormats: new Set() }]]), measureHome: new Map(), relationships: [] };
    const roles = { kind: { category: "Grouping", actual: "Measure", bubbleSize: "Measure" } };
    const ck = { id: "k", visual: "chartkitchen", bindings: { category: "'Markt'[Land]", actual: "'Markt'[Anteil]", bubbleSize: "'Markt'[Volumen]" } };
    // ChartKitchen ab 1.60 teilt selbst: kein Hinweis
    assert.deepEqual(modelFormatWarnings(ck, model, roles), []);
    const tile = { id: "p", visual: "pnl", bindings: { ac: "'Markt'[Volumen]", pl: "'Markt'[Anteil]" } };
    const w = modelFormatWarnings(tile, model, { kind: { ac: "Measure", pl: "Measure" } });
    assert.equal(w.length, 1, w.join("\n"));
    assert.match(w[0], /^Rolle ac, 'Markt'\[Volumen\]: Formatstring „#,##0\.0,“ hat skalierende Kommas\./);
    assert.doesNotMatch(w[0], /formats gilt nur in der App/);
});

test("lint: Spec ohne App-Rahmen (GuV) ohne Rasterfehler", () => {
    const r = lintSpec(readJson(path.join(DWG, "specs", "guv.json")), { palette });
    assert.equal(r.counts.error, 0, formatFindings(r));
    assert.ok(!codes(r).includes("OFF_LATTICE"));
});

// ---------------------------------------------------------------- dwg mockup import
test("import: Feldreferenzen Tabelle.Feld → 'Tabelle'[Feld]", () => {
    assert.equal(daxRef("Fakten.Umsatz AC"), "'Fakten'[Umsatz AC]");
    assert.equal(daxRef("Kunde's.Name.lang"), "'Kunde''s'[Name.lang]");
});

// Englisches Mockup: Export aus MockupKitchen 0.12.1 auf dem Modell der Budapest-Demo (zwei Seiten, C04, C03, T03A,
// Slicer auf 'dim-datum'[Jahr] und 'dim-region'[Region]); gekürzt um model.usedFields und leere Steckbrief-Felder.
// Das Modell liegt nicht im Repo, der Import läuft hier ohne --model.
const MOCKUP_EN = path.join(HERE, "beispiel", "mockup-spec-en.json");

test("import: Sprache aus meta.lang (en, en-US), Deutsch als Vorgabe; der Konverter bekommt dieselbe Sprache", () => {
    assert.equal(langOf({ meta: { lang: "en" } }), "en");
    assert.equal(langOf({ meta: { lang: "en-US" } }), "en");
    assert.equal(langOf({ meta: { lang: "de" } }), "de");
    assert.equal(langOf({ meta: {} }), "de");
    assert.equal(langOf({ meta: { lang: "fr" } }), "de");
    assert.equal(readJson(MOCKUP_EN).meta.lang, "en");
    assert.deepEqual(skillArgs("m.json", "plan", langOf(readJson(MOCKUP_EN))).slice(-2), ["--lang", "en"]);
    assert.deepEqual(skillArgs("m.json", "plan", langOf(readJson(MOCKUP))).slice(-2), ["--lang", "de"]);
});

const python = ["python", "python3", "py"].some(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0);
if (!python) {
    console.log("  --  import mit dem Skill-Konverter übersprungen: Python 3 fehlt");
    skipped++;
} else {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-import-")), "app-spec.json");
    const { spec, hints } = importMockup({ input: MOCKUP, output: out, modelDir: MODEL });
    const page = name => spec.pages.find(p => p.name === name);
    const tile = (p, id) => page(p).tiles.find(t => t.id === id);

    test("import: Seiten, Slicer, Erklärtext aus dem Mockup", () => {
        assert.deepEqual(readJson(out), spec);
        assert.equal(spec.name, "ZLATÝ LEV Vertrieb");
        assert.deepEqual(spec.pages.map(p => p.name), ["Umsatz und Absatz", "GuV"]);
        assert.match(page("GuV").description, /Vorjahr und Plan/);
        assert.deepEqual(spec.slicers, [
            { column: "'Kalender'[Jahr]", label: "Jahr", multi: false, default: [2026] },
            { column: "'Produkt'[Sorte]", label: "Sorte", multi: true, sortBy: "'Produkt'[Sorte Sort]" },
        ]);
    });

    test("import: ChartKitchen-Rollen und Formatbereich vom Skill-Konverter", () => {
        const mon = tile("Umsatz und Absatz", "mon");
        assert.equal(mon.visual, "chartkitchen");
        assert.deepEqual(mon.bindings, { category: "'Kalender'[Monatsname]", actual: "'Fakten'[Umsatz AC]", previousYear: "'Fakten'[Umsatz PY]" });
        assert.equal(mon.objects.chart.orientation, "columns");
        assert.equal(mon.objects.chart.comparisonMode, "py");
        assert.equal(mon.objects.colors?.appearance, undefined, "Hell/Dunkel bestimmt die App");
        assert.deepEqual(mon.sortBy, { "'Kalender'[Monatsname]": "'Kalender'[Monat]" });
        const reg = tile("Umsatz und Absatz", "reg");
        assert.deepEqual(reg.bindings.plan, "'Fakten'[Umsatz PL bis Ist]");
        assert.equal(reg.objects.chart.orientation, "bars");
        assert.equal(reg.objects.chart.topN, 5);
    });

    test("import: KPI-Kacheln als ChartKitchen-Karten, GuV als P&L", () => {
        const kpi = tile("Umsatz und Absatz", "kpiU");
        assert.deepEqual(kpi.bindings, { actual: "'Fakten'[Umsatz AC]", plan: "'Fakten'[Umsatz PL bis Ist]" });
        assert.equal(kpi.objects.chart.orientation, "cards");
        const guv = tile("GuV", "guv");
        assert.equal(guv.visual, "pnl");
        assert.deepEqual(guv.bindings, { levels: ["'Konto'[L1]", "'Konto'[L2]"], ac: "'Fakten'[GuV AC]", py: "'Fakten'[GuV PY bis Ist]",
            pl: "'Fakten'[GuV PL bis Ist]", rowType: "'Konto'[RowType]" });
        assert.equal(guv.showItemsWithNoData, true);
    });

    test("import: Lage über die Brüche des Mockups exakt ins dwg-Raster (Full HD, Filter links)", () => {
        const z = PG.zones({ w: 1920, h: 1080 }, { ...PG.DWG_CHROME });
        // Mockup: KPI-Zeile 1/4 hoch, drei Drittel; Hauptzeile 2/3 + 1/3
        assert.deepEqual(tile("Umsatz und Absatz", "kpiU").rect, PG.place(z, 0, 4, 0, 3));
        assert.deepEqual(tile("Umsatz und Absatz", "kpiD").rect, PG.place(z, 8, 12, 0, 3));
        assert.deepEqual(tile("Umsatz und Absatz", "mon").rect, PG.place(z, 0, 8, 3, 12));
        assert.deepEqual(tile("GuV", "guv").rect, PG.place(z, 0, 8, 0, 12));
        assert.deepEqual(tile("Umsatz und Absatz", "kpiU").rect, [327, 123, 510, 210]);
    });

    test("import: Nicht Abbildbares als Hinweis (natives Visual, Text, KPI-Karte, Mockup-Warnung)", () => {
        assert.equal(page("GuV").tiles.length, 1);
        assert.ok(hints.some(h => /EBIT: natives Power-BI-Visual \(card\) gibt es in dwg nicht/.test(h)), hints.join("\n"));
        assert.ok(hints.some(h => /Kernaussage: Text-Kachel .*Kosten über Plan/.test(h)));
        assert.ok(!hints.some(h => /ibcsKpiCard/.test(h)), "KPI kommt vom Konverter als ChartKitchen-Karte");
        assert.ok(hints.some(h => /Mockup „GuV“/.test(h)), "Warnung aus dem Mockup-Export");
        assert.ok(!hints.some(h => /fehlt im Modell|kein Measure/.test(h)), "alle Felder im Modell");
    });

    test("import → lint: ohne Fehler und ohne Rasterbefunde", () => {
        const r = lintSpec(spec, { palette });
        assert.equal(r.counts.error, 0, formatFindings(r));
        assert.ok(!codes(r).some(c => ["OFF_LATTICE", "NOT_FLUSH", "EDGE_NEAR_X", "EDGE_NEAR_Y", "GUTTER_MISMATCH"].includes(c)), formatFindings(r));
    });

    test("import → dwg pbip pages: Bericht schemagültig", () => {
        const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mockup-pbip-")), "Test.Report");
        fs.cpSync(path.join(ROOT, "examples", "DWG GuV.Report"), dir, { recursive: true });
        const pbir = readJson(path.join(dir, "definition.pbir"));
        pbir.datasetReference.byPath.path = path.relative(dir, MODEL).split(path.sep).join("/");
        fs.writeFileSync(path.join(dir, "definition.pbir"), JSON.stringify(pbir, null, 2));
        // nur die Custom Visuals der Vorlage behalten, ihre GuV-Seiten hängen am Kitchen-Modell
        const pagesDir = path.join(dir, "definition", "pages"), pj = readJson(path.join(pagesDir, "pages.json"));
        for (const id of pj.pageOrder) { fs.rmSync(path.join(pagesDir, id), { recursive: true, force: true }); }
        fs.writeFileSync(path.join(pagesDir, "pages.json"), JSON.stringify({ ...pj, pageOrder: [], activePageName: undefined }, null, 2));
        const { created } = addPages(dir, spec);
        assert.deepEqual(created.map(c => c.name), ["Umsatz und Absatz", "GuV"]);
        const v = spawnSync(process.execPath, [path.join(DWG, "pbip", "test", "validate.mjs"), dir], { encoding: "utf8" });
        assert.equal(v.status, 0, v.stdout + v.stderr);
    });
    // ---------------------------------------------------------------- MockupKitchen 0.7 bis 0.9 (Handy, Shell, Ansichten)
    const HANDY = path.join(HERE, "beispiel", "mockup-spec-handy.json");
    const handy = importMockup({ input: HANDY, modelDir: MODEL });
    const hpage = name => handy.spec.pages.find(p => p.name === name);

    test("import Handy (MockupKitchen 0.9, Vorlage Handy · Übersicht): resolution phone, Seite 1080 × 1920", () => {
        const m = readJson(HANDY);
        assert.equal(m.meta.version, "0.9.0");
        assert.equal(m.canvas.base, 400);
        assert.equal(handy.spec.resolution, "phone");
        assert.equal(handy.spec.navigation, undefined, "tabs ist im Handy-Format Vorgabe");
        assert.ok(handy.spec.pages.every(p => p.width === 1080 && p.height === 1920));
        assert.deepEqual(handy.spec.slicers.map(s => s.label), ["Jahr", "Sorte"]);
        assert.ok(!handy.hints.some(h => /Filterbereich im Mockup/.test(h)), "Burger ist im Handy-Format richtig");
    });

    test("import Handy: Rechtecke 1:1 wie im Mockup (Raster mit Basisbreite 400, Chip-Zeile)", () => {
        const m = readJson(HANDY);
        for (const mp of m.pages) {
            for (const v of mp.visuals) {
                const t = hpage(mp.name).tiles.find(x => x.id === v.stableId);
                assert.deepEqual(t.rect, [v.rect.x, v.rect.y, v.rect.w, v.rect.h], `${mp.name} ${v.title}`);
            }
        }
        assert.deepEqual(hpage("Übersicht").tiles[0].rect, [52, 284, 472, 245]);
    });

    test("import Handy: gespeicherte Filter, Ansichten, Tab-Leiste, Visual-Wechsel", () => {
        assert.deepEqual(handy.spec.savedFilters, [
            { name: "Helles Lager", filters: [{ column: "'Produkt'[Sorte]", values: ["Helles Lager"] }] },
            { name: "Lager", filters: [{ column: "'Produkt'[Sorte]", values: ["Helles Lager", "Dunkles Lager"] }] },
        ]);
        const views = handy.spec.pages.filter(p => p.viewGroup);
        assert.deepEqual(views.map(p => [p.name, p.viewLabel]), [["Verlauf", "Diagramm"], ["Verlauf · Tabelle", "Tabelle"]]);
        assert.equal(views[0].viewGroup, views[1].viewGroup);
        assert.ok(handy.spec.pages.every(p => p.tab === undefined), "alle Seiten stehen in zones.footer.nav");
        const top = hpage("Übersicht").tiles.find(t => t.alternatives);
        assert.equal(top.switchLabel, "Balken");
        assert.equal(top.objects.chart.orientation, "bars");
        assert.equal(top.alternatives.length, 1);
        assert.equal(top.alternatives[0].label, "Tabelle");
        assert.equal(top.alternatives[0].visual, "chartkitchen");
        assert.equal(top.alternatives[0].objects.chart.orientation, "table");
        assert.deepEqual(top.alternatives[0].bindings, { category: "'Produkt'[Sorte]", actual: "'Fakten'[Umsatz AC]", plan: "'Fakten'[Umsatz PL bis Ist]" });
        assert.deepEqual(top.alternatives[0].sortBy, { "'Produkt'[Sorte]": "'Produkt'[Sorte Sort]" });
    });

    test("import: Eingang des Konverters ohne tabs/burger, Fassungen als eigene Kacheln", () => {
        const m = readJson(HANDY);
        const s = skillInput(m);
        assert.equal(s.zones.footer.navPosition, "footer");
        assert.equal(s.zones.header.navPosition, "off");
        const ov = s.pages[0].visuals;
        assert.equal(ov.length, m.pages[0].visuals.length + 1);
        const alt = ov.find(v => /__alt1$/.test(v.id));
        assert.equal(alt.kind, "table");
        assert.equal(alt.roles.rows[0].ref, "Produkt.Sorte");
        assert.equal(alt.roles.rows[0].kind, "column");
        assert.ok(ov.every(v => v.alternatives === undefined));
        assert.equal(m.zones.footer.navPosition, "tabs", "Original bleibt");
    });

    test("import: Querformat mit gespeicherten Filtern und Tab-Leiste, customVisualProps der P&L", () => {
        const m = readJson(MOCKUP);
        m.zones.chips = { x: 0, y: 84, w: 1920, h: 45, views: [{ id: "a", name: "Helles Lager", filters: "Produkt.Sorte = Helles Lager", parsed: [{ field: "Produkt.Sorte", values: ["Helles Lager"] }] },
            { id: "b", name: "", filters: "Kunde.Kanal = Handel", parsed: [{ field: "Kunde.Kanal", values: ["Handel"] }] }] };
        m.zones.footer.navPosition = "tabs";
        m.zones.footer.nav = ["Umsatz und Absatz"];
        m.app = { shell: { navigation: "tabs", filterPanel: "left", savedFilters: m.zones.chips.views, crossFilter: false, resolution: "fullhd" }, notBuildable: [] };
        const guv = m.pages[1].visuals.find(v => v.stableId === "guv");
        guv.customVisualProps = { "columns.template": "T02A", "columns.templateApplied": "T02A" };
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mk09-")), "m.json");
        fs.writeFileSync(file, JSON.stringify(m));
        const { spec, hints } = importMockup({ input: file, modelDir: MODEL });
        assert.equal(spec.resolution, "fullhd");
        assert.equal(spec.navigation, "tabs");
        assert.equal(spec.crossFilter, false);
        assert.deepEqual(spec.savedFilters, [{ name: "Helles Lager", filters: [{ column: "'Produkt'[Sorte]", values: ["Helles Lager"] }] }]);
        assert.ok(hints.some(h => /ohne Namen/.test(h)));
        assert.equal(spec.pages.find(p => p.name === "GuV").tab, false, "nicht in zones.footer.nav");
        assert.equal(spec.pages.find(p => p.name === "GuV").tiles[0].objects.columns.template, "T02A");
        // Raster mit Chip-Zeile (Kopf +30 Basis) und Tab-Leiste (Fuß 56 Basis): Kacheln weiter exakt
        const z = PG.zones({ w: 1920, h: 1080 }, { ...PG.DWG_CHROME, header: { on: true, h: 94 }, footer: { on: true, h: 56 } });
        assert.deepEqual(spec.pages[0].tiles.find(t => t.id === "kpiU").rect, PG.place(z, 0, 4, 0, 3));
        const r = lintSpec(spec, { palette });
        assert.equal(r.counts.error, 0, formatFindings(r));
    });

    // ---------------------------------------------------------------- englisches Mockup: Sprache, Farben, Slicer-Etikett
    const en = importMockup({ input: MOCKUP_EN });
    const ckTiles = s => s.pages.flatMap(p => p.tiles).flatMap(t => [t, ...(t.alternatives ?? [])]).filter(t => t.visual === "chartkitchen");
    const variant = change => {
        const m = readJson(MOCKUP_EN);
        change(m);
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mk-en-")), "m.json");
        fs.writeFileSync(file, JSON.stringify(m));
        return importMockup({ input: file });
    };

    test("import Englisch (MockupKitchen 0.12.1): spec.lang en, deutsche Mockups bleiben ohne lang", () => {
        assert.equal(en.spec.lang, "en");
        assert.deepEqual(Object.keys(en.spec).slice(0, 2), ["name", "lang"], "lang steht vorn wie in specs/budapest-demo.json");
        assert.deepEqual(en.spec.pages.map(p => [p.name, p.tiles.map(t => t.visual)]), [["Revenue", ["chartkitchen", "chartkitchen"]], ["Group P&L", ["pnl"]]]);
        assert.equal(en.spec.pages[0].tiles[0].objects.chart.template, "C04", "Template-Einstellungen kommen auch mit --lang en an");
        assert.equal(spec.lang, undefined, "Deutsch ist Vorgabe und steht nicht in der Spec");
        assert.equal(handy.spec.lang, undefined);
        // andere Sprachen lehnt der Konverter ab (Schema der Mockup-Spec), bevor dwg eine Spec baut. Der Wortlaut hängt
        // davon ab, ob das Python-Paket jsonschema installiert ist ("is not one of" bzw. "ist nicht erlaubt"): nur das Feld prüfen
        assert.throws(() => variant(m => { m.meta.lang = "fr"; }), /meta\.lang: 'fr'/);
        const r = lintSpec(en.spec, { palette });
        assert.equal(r.counts.error, 0, formatFindings(r));
    });

    test("import: Abweichungsfarben des Mockups stehen nicht in der Spec (Hex-Text zeichnet die App schwarz)", () => {
        assert.deepEqual(readJson(MOCKUP_EN).design.varianceColors, { good: "#1E8F9E", bad: "#D64541" }, "Vorgabe von MockupKitchen = Vorgabe des Visuals");
        for (const s of [en.spec, spec, handy.spec]) {
            assert.ok(ckTiles(s).length > 0);
            for (const t of ckTiles(s)) {
                assert.equal(t.objects.colors, undefined, `${s.name}, ${t.title ?? t.label}`);
                // kein Farbwert als Text und keine Füllform: beides vertragen App und dwg pbip pages nicht zugleich
                assert.ok(!/"(goodColor|badColor)"|"solid"/.test(JSON.stringify(t.objects)), JSON.stringify(t.objects));
            }
        }
        assert.ok(![...en.hints, ...hints, ...handy.hints].some(h => /Abweichungsfarben/.test(h)), "Vorgabefarben: kein Hinweis");
        // andere Palette (MockupKitchen „ibcs“): weggelassen, ein Hinweis für das ganze Mockup
        const other = variant(m => { m.design.variancePalette = "ibcs"; m.design.varianceColors = { good: "#3A9A5B", bad: "#C8412F" }; });
        assert.ok(ckTiles(other.spec).every(t => t.objects.colors === undefined));
        const colorHints = other.hints.filter(h => /Abweichungsfarben/.test(h));
        assert.equal(colorHints.length, 1, other.hints.join("\n"));
        assert.match(colorHints[0], /gut #3A9A5B, schlecht #C8412F\) nicht übernommen.*Vorgabe des Visuals \(#1E8F9E, #D64541\)/);
    });

    test("import: Slicer-Etikett aus dem Feld-Alias (fields[].alias), sonst Spaltenname mit Hinweis bei englischem Mockup", () => {
        assert.deepEqual(en.spec.slicers, [
            { column: "'dim-datum'[Jahr]", label: "Jahr", multi: false, default: [2026] },
            { column: "'dim-region'[Region]", label: "Region", multi: true },
        ]);
        const plain = en.hints.filter(h => /Etikett ist der Spaltenname/.test(h));
        assert.equal(plain.length, 1, en.hints.join("\n"));
        assert.match(plain[0], /^Slicer „Jahr“, „Region“: .*Alias.*slicers\[\]\.label/);
        // Alias im Feld-Steckbrief der MockupKitchen: das einzige Etikett, das der Export mitbringt
        const aliased = variant(m => { m.fields.find(f => f.ref === "dim-datum.Jahr").alias = "Year"; });
        assert.deepEqual(aliased.spec.slicers.map(s => s.label), ["Year", "Region"]);
        assert.match(aliased.hints.find(h => /Etikett ist der Spaltenname/.test(h)), /^Slicer „Region“: /);
        const all = variant(m => { m.fields.find(f => f.ref === "dim-datum.Jahr").alias = "Year"; m.fields.find(f => f.ref === "dim-region.Region").alias = "Region"; });
        assert.ok(!all.hints.some(h => /Etikett ist der Spaltenname/.test(h)), all.hints.join("\n"));
        assert.ok(![...hints, ...handy.hints].some(h => /Etikett ist der Spaltenname/.test(h)), "deutsche Mockups: Spaltenname ohne Hinweis");
    });

    test("lint Handy: Mindestgrößen mit Faktor 2,7 (432 × 243 Warnung, 270 × 162 Fehler)", () => {
        const pageOf = rects => ({ resolution: "phone", pages: [{ name: "H", width: 1080, height: 1920,
            tiles: rects.map((rect, i) => ({ id: `t${i}`, visual: "chartkitchen", title: "T", rect, bindings: {} })) }] });
        const small = lintSpec(pageOf([[52, 202, 472, 230]]), { palette }).findings.filter(f => f.code === "A11Y_TILE_SMALL");
        assert.deepEqual(small.map(f => f.level), ["warn"], "472 × 230 liegt unter 432 × 243");
        const tiny = lintSpec(pageOf([[52, 202, 260, 160]]), { palette }).findings.filter(f => f.code === "A11Y_TILE_SMALL");
        assert.deepEqual(tiny.map(f => f.level), ["error"], "260 × 160 liegt unter 270 × 162");
        // ohne Handy-Format rechnet dieselbe Seite mit Basis 1280 (Faktor 0,84): kein Befund
        assert.ok(!codes(lintSpec({ ...pageOf([[327, 123, 472, 230]]), resolution: "fullhd" }, { palette })).includes("A11Y_TILE_SMALL"));
        const ok = lintSpec(handy.spec, { palette });
        assert.equal(ok.counts.error, 0, formatFindings(ok));
        assert.ok(!codes(ok).some(c => /^A11Y_TILE_SMALL|A11Y_FONT/.test(c)), formatFindings(ok));
    });
}

console.log(`mockup: ${n} Tests grün${skipped ? `, ${skipped} übersprungen` : ""}`);
