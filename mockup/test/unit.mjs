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
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { verifyVendor, FILES, CONTRACT } from "../build.mjs";
import { lintSpec, shellPalette, formatFindings } from "../lib/lint.mjs";
import { importMockup, daxRef, skillInput, skillKnows, buildSpec, runSkill, readMockupInput, checkSpecVersion, langOf, skillArgs } from "../lib/import.mjs";
import { layoutOf } from "../../app/lib/app.mjs";
import { PG } from "../lib/shared.mjs";
import { hasScalingComma, scalingCommas, scalingCommaWarning } from "../../templates/lib/formats.mjs";
import { modelFormatWarnings } from "../../app/lib/check.mjs";
import { addPages } from "../../pbip/lib/report.mjs";
import { ensureSessionDir, sessionDirProblem, isLocalApi } from "../lib/open.mjs";
import { listSessions } from "../lib/session.mjs";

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

test("Sitzungsordner: 0700, nur eigener Ordner (POSIX), Sitzungen nur mit Adresse auf diesem Rechner (A16)", () => {
    assert.ok(isLocalApi("http://127.0.0.1:4711/__dwg/") && isLocalApi("http://localhost:1/x") && isLocalApi("http://[::1]:2/"));
    for (const bad of ["https://127.0.0.1:1/", "http://evil.example/__dwg/", "http://u:p@127.0.0.1:1/", "http://127.0.0.1.evil.example/", "file:///etc/passwd", null]) { assert.ok(!isLocalApi(bad), String(bad)); }
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sess-"));
    const dir = ensureSessionDir(path.join(base, "s"));
    const posix = process.platform !== "win32" && typeof process.getuid === "function";
    if (posix) {
        assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
        fs.chmodSync(dir, 0o777);
        assert.equal(sessionDirProblem(dir), null);
        assert.equal(fs.statSync(dir).mode & 0o777, 0o700, "zu offene Rechte auf 0700");
        assert.match(sessionDirProblem(dir, { uid: process.getuid() + 1 }), /gehört einem anderen Benutzer/);
        fs.symlinkSync(dir, path.join(base, "link"));
        assert.match(sessionDirProblem(path.join(base, "link")), /kein Ordner/);
    }
    // Sitzung mit fremder Adresse zählt nicht, lokale schon
    const write = (port, api) => fs.writeFileSync(path.join(dir, `${port}.json`), JSON.stringify({ api, token: "t".repeat(20), port, pid: process.pid, started: new Date().toISOString() }));
    write(1111, "http://evil.example:80/__dwg/");
    write(2222, "http://127.0.0.1:2222/__dwg/");
    assert.deepEqual(listSessions(dir).map(x => x.port), [2222]);
    if (posix && process.getuid() === 0) {
        fs.chownSync(dir, 65534, 65534);
        assert.throws(() => listSessions(dir), /Sitzungsordner unsicher: .*gehört einem anderen Benutzer/);
        assert.throws(() => ensureSessionDir(dir), /Sitzungsordner unsicher/);
    }
    fs.rmSync(base, { recursive: true, force: true });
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

    test("import: Herkunft aus einem bestehenden Projekt (meta.addOnly → deploy.addOnly, pages[].framedFrom), bleibt mit --base", () => {
        const m = readJson(MOCKUP);
        m.meta.addOnly = true;
        m.pages[0].framedFrom = { name: "Umsatz alt", page: "a1b2c3" };
        m.pages[1].framedFrom = { name: "GuV alt" };
        m.pages[1].visuals[0].framedFrom = { kind: "columns", page: "a1b2c3", visual: "v1" };
        // das mitgebrachte Schema (Kitchen 0.16.0) kennt meta.addOnly und pages[].framedFrom: beides geht an den
        // Konverter; framedFrom an einer Kachel kennt es nicht, das fällt weg
        assert.deepEqual(skillKnows(), { addOnly: true, pageFramedFrom: true, visualFramedFrom: false });
        const inp = skillInput(m);
        assert.equal(inp.meta.addOnly, true);
        assert.deepEqual(inp.pages.map(p => p.framedFrom), [m.pages[0].framedFrom, m.pages[1].framedFrom]);
        assert.ok(inp.pages.flatMap(p => p.visuals).every(v => v.framedFrom === undefined));
        // ältere Schema-Kopie (ohne die Felder, additionalProperties false): herausgenommen, wie vor dem Vendoring
        const old = skillInput(m, skillKnows(path.join(os.tmpdir(), "gibt-es-nicht.schema.json")));
        assert.equal(old.meta.addOnly, undefined);
        assert.ok(old.pages.every(p => p.framedFrom === undefined));
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-import-ff-"));
        fs.writeFileSync(path.join(dir, "m.json"), JSON.stringify(m));
        const r = importMockup({ input: path.join(dir, "m.json"), output: path.join(dir, "app-spec.json"), modelDir: MODEL });
        assert.deepEqual(r.spec.deploy, { addOnly: true });
        assert.deepEqual(r.spec.pages.map(p => p.framedFrom), [{ name: "Umsatz alt", page: "a1b2c3" }, { name: "GuV alt" }]);
        // der Konverter baut mit der Herkunft dieselben Kacheln
        assert.deepEqual(r.spec.pages.map(p => p.tiles), spec.pages.map(p => p.tiles));
        assert.deepEqual(spec.deploy, undefined, "ohne meta.addOnly kein deploy-Block");
        // --base mit addOnly, Mockup ohne: nur neue Seiten bleibt gesetzt
        const merged = importMockup({ input: MOCKUP, output: path.join(dir, "b.json"), modelDir: MODEL, base: r.spec });
        assert.equal(merged.spec.deploy?.addOnly, true);
        fs.rmSync(dir, { recursive: true, force: true });
    });

    test("import: Altbestand unter meta.addOnly (pbir ohne framedFrom) bleibt im Bericht, dwg legt ihn nicht an, auch mit --base", () => {
        const m = readJson(MOCKUP);
        m.meta.addOnly = true;
        m.pages[0].pbir = { page: "a1b2c3" };                      // aus dem Bericht eingelesen, nicht gerahmt
        m.pages[1].framedFrom = { name: "GuV alt", page: "d4e5f6" };  // gerahmt: neue Seite
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-import-kept-"));
        fs.writeFileSync(path.join(dir, "m.json"), JSON.stringify(m));
        const r = importMockup({ input: path.join(dir, "m.json"), output: path.join(dir, "app-spec.json"), modelDir: MODEL });
        assert.deepEqual(r.spec.pages.map(p => p.name), ["GuV"], "nur die gerahmte Seite");
        assert.deepEqual(r.spec.pages[0].tiles, page("GuV").tiles, "gleiche Kacheln wie ohne Altbestand");
        assert.ok(r.hints.some(h => /Nur neue Seiten \(meta\.addOnly\): „Umsatz und Absatz“ stammt aus dem Bericht/.test(h)), r.hints.join("\n"));
        // --base: Seiten über den Namen zuordnen, nicht über die Stelle im Mockup (die gerahmte Seite steht an Stelle 2)
        const merged = importMockup({ input: path.join(dir, "m.json"), output: path.join(dir, "b.json"), modelDir: MODEL, base: r.spec });
        assert.deepEqual(merged.spec.pages.map(p => p.name), ["GuV"]);
        assert.deepEqual(merged.spec.pages[0].tiles, r.spec.pages[0].tiles);
        // ohne meta.addOnly bleibt die eingelesene Seite eine Seite der Spec (bisheriges Verhalten)
        delete m.meta.addOnly;
        fs.writeFileSync(path.join(dir, "m2.json"), JSON.stringify(m));
        const r2 = importMockup({ input: path.join(dir, "m2.json"), output: path.join(dir, "c.json"), modelDir: MODEL });
        assert.deepEqual(r2.spec.pages.map(p => p.name), ["Umsatz und Absatz", "GuV"]);
        fs.rmSync(dir, { recursive: true, force: true });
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

    test("import: natives Visual als Platzhalter, Text als Text-Kachel, KPI-Karte, Mockup-Warnung", () => {
        assert.equal(page("GuV").tiles.length, 3);
        const ebit = tile("GuV", "ebit"), msg = tile("GuV", "msg");
        assert.deepEqual({ ...ebit, rect: null, roles: null }, { id: "ebit", rect: null, visual: "placeholder", title: "EBIT", kind: "card", engine: "native", roles: null });
        assert.match(ebit.roles.indicator[0], /^'[^']+'\[[^\]]+\]$/);
        assert.ok(hints.some(h => /EBIT: card \(native\) baut dwg nicht, als Platzhalter/.test(h)), hints.join("\n"));
        assert.deepEqual({ visual: msg.visual, title: msg.title, text: msg.text }, { visual: "text", title: "Kernaussage", text: "Kosten über Plan, Umsatz knapp darunter." });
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

    test("import: Eingang des Konverters mit tabs/burger wie exportiert (Skill ab Kitchen 0.13), Fassungen zusätzlich als Kacheln", () => {
        const m = readJson(HANDY);
        const s = skillInput(m);
        assert.equal(s.zones.footer.navPosition, "tabs", "keine Umgehung mehr");
        assert.deepEqual(s.app, m.app);
        const ov = s.pages[0].visuals;
        assert.equal(ov.length, m.pages[0].visuals.length + 1);
        const alt = ov.find(v => /__alt1$/.test(v.id));
        assert.equal(alt.kind, "table");
        assert.equal(alt.roles.rows[0].ref, "Produkt.Sorte");
        assert.equal(alt.roles.rows[0].kind, "column");
        assert.equal(ov.find(v => v.alternatives?.length)?.alternatives.length, 1, "Fassungen bleiben an der Kachel");
        assert.equal(alt.alternatives, undefined);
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
        // andere Palette (MockupKitchen „ibcs“): steht als design.variancePalette in der Spec (App: Füllform je Kachel beim
        // Zeichnen, PBIP: Hex in objects), nicht in den objects der Kacheln; kein Hinweis
        const other = variant(m => { m.design.variancePalette = "ibcs"; m.design.varianceColors = { good: "#3A9A5B", bad: "#C8412F" }; });
        assert.ok(ckTiles(other.spec).every(t => t.objects.colors === undefined));
        assert.equal(other.spec.design?.variancePalette, "ibcs");
        assert.ok(!other.hints.some(h => /Abweichungsfarben/.test(h)), other.hints.join("\n"));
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

    // ---------------------------------------------------------------- MockupKitchen 0.10 bis 0.13.2 (echte Exporte)
    const MK13 = path.join(HERE, "mk0132");
    const mk = f => readJson(path.join(MK13, f));
    const imp = {};
    for (const f of ["app-quer-burger", "app-quer-ohne-chips", "handy-chips", "handy-ohne-chips", "frei"]) { imp[f] = importMockup({ input: path.join(MK13, `${f}.json`), modelDir: MODEL }); }
    const zipped = importMockup({ input: path.join(MK13, "handy-ohne-chips-fabric-app-export.zip"), modelDir: MODEL });
    const tileId = v => v.stableId || v.id.replace(/^mk_/, "");

    test("import 0.13.2: alle Exporte ohne Befund in dwg lint (0/0/0), Version und meta.skill wie exportiert", () => {
        for (const [f, r] of Object.entries(imp)) {
            const m = mk(`${f}.json`);
            assert.equal(m.meta.version, "0.13.2", f);
            assert.equal(m.meta.skill, "dwg mockup import", f);
            const l = lintSpec(r.spec);
            assert.deepEqual(l.counts, { error: 0, warn: 0, info: 0 }, `${f}\n${formatFindings(l)}`);
            assert.ok(!r.hints.some(h => /meta\.skill/.test(h)), f);
            assert.ok(!r.hints.some(h => /erst ab ChartKitchen/.test(h)), `${f}: Hinweise für ältere ChartKitchen-Versionen entfallen`);
        }
    });

    test("import 0.13.2: Export-ZIP aus MockupKitchen gibt dieselbe App-Spec wie die Spec darin", () => {
        assert.deepEqual(zipped.spec, imp["handy-ohne-chips"].spec);
        assert.deepEqual(zipped.hints, imp["handy-ohne-chips"].hints);
    });

    test("import 0.13.2: Handy-Rechtecke pixelgleich zum Mockup, mit und ohne Chip-Zeile", () => {
        for (const f of ["handy-chips", "handy-ohne-chips"]) {
            for (const mp of mk(`${f}.json`).pages) {
                const ap = imp[f].spec.pages.find(p => p.name === mp.name);
                for (const v of mp.visuals) { assert.deepEqual(ap.tiles.find(t => t.id === tileId(v)).rect, [v.rect.x, v.rect.y, v.rect.w, v.rect.h], `${f} ${mp.name} ${v.title}`); }
            }
        }
        // ohne Chip-Zeile liegen die Karten 82 px höher und sind 16 px höher als mit
        const first = f => imp[f].spec.pages[0].tiles[0].rect;
        assert.deepEqual(first("handy-chips"), [52, 284, 472, 245]);
        assert.deepEqual(first("handy-ohne-chips"), [52, 202, 472, 261]);
    });

    test("import 0.13.2: Chip-Zeile aus (app.shell.chipRow, zones.chips.on) → chipRow false, gespeicherte Filter bleiben", () => {
        assert.equal(imp["handy-chips"].spec.chipRow, undefined);
        assert.equal(imp["handy-ohne-chips"].spec.chipRow, false);
        assert.equal(imp["app-quer-burger"].spec.chipRow, undefined);
        assert.equal(imp["app-quer-ohne-chips"].spec.chipRow, false);
        assert.deepEqual(imp["handy-ohne-chips"].spec.savedFilters.map(v => v.name), ["Helles Lager", "Lager"]);
        assert.deepEqual(imp["app-quer-ohne-chips"].spec.savedFilters.map(v => v.name), ["Prag", "2025"]);
        // nur über zones.chips.on (Ziel Power BI schreibt kein app.shell)
        const m = mk("handy-ohne-chips.json");
        delete m.app.shell.chipRow;
        assert.equal(m.zones.chips.on, false);
        assert.equal(buildSpec(m, new Map(), {}).spec.chipRow, false);
        // Querformat: Kacheln im Raster ohne Chip-Zeile, gleicher Inhalt wie ohne gespeicherte Filter
        const quer = imp["app-quer-ohne-chips"].spec, noSaved = { ...quer, savedFilters: undefined, chipRow: undefined };
        assert.deepEqual(layoutOf(quer, quer.pages[0]).content, layoutOf(noSaved, quer.pages[0]).content);
        assert.notDeepEqual(layoutOf(imp["app-quer-burger"].spec, quer.pages[0]).content, layoutOf(noSaved, quer.pages[0]).content);
    });

    test("import 0.13.2: Visual-Wechsel mit switchIndex (Tabelle | Balken | Linie, Balken gezeigt)", () => {
        const v = mk("handy-chips.json").pages[0].visuals.find(x => x.alternatives);
        assert.equal(v.switchIndex, 1);
        const t = imp["handy-chips"].spec.pages[0].tiles.find(x => x.id === tileId(v));
        assert.equal(t.switchLabel, "Balken");
        assert.equal(t.switchIndex, 1);
        assert.deepEqual(t.alternatives.map(a => a.label), ["Tabelle", "Linie"]);
        assert.equal(t.objects.chart.orientation, "bars");
        assert.deepEqual(t.alternatives.map(a => a.objects.chart.orientation), ["table", "line"]);
        // gezeigte Fassung nicht baubar: die erste baubare wird die Kachel, mit Hinweis
        const m = mk("handy-chips.json");
        const bars = m.pages[0].visuals.find(x => x.alternatives);
        const slots = new Map([...runSkill(m)].filter(([id]) => id !== bars.id));
        const r = buildSpec(m, slots, {});
        const t2 = r.spec.pages[0].tiles.find(x => x.id === tileId(bars));
        assert.equal(t2.switchLabel, "Tabelle");
        assert.equal(t2.switchIndex, undefined);
        assert.deepEqual(t2.alternatives.map(a => a.label), ["Linie"]);
        assert.ok(r.hints.some(h => /startet mit der Fassung „Tabelle“/.test(h)), r.hints.join("\n"));
    });

    test("import 0.13.2: pixelFree je Seite und Kachel in die App-Spec, Lage aus cell bündig mit den Nachbarn", () => {
        const s = imp.frei.spec, m = mk("frei.json");
        const guv = s.pages.find(p => p.name === "GuV"), monat = s.pages.find(p => p.name === "Monat");
        assert.equal(guv.pixelFree, undefined);
        assert.equal(monat.pixelFree, true);
        const bridge = m.pages[0].visuals.find(v => v.pixelFree);
        const free = guv.tiles.find(t => t.pixelFree);
        assert.equal(free.id, tileId(bridge));
        assert.equal(guv.tiles.filter(t => t.pixelFree).length, 1);
        assert.ok(monat.tiles.every(t => t.pixelFree));
        // Brücke unten bündig mit der Karte darunter (Zwischenraum genau g)
        const below = guv.tiles.find(t => t.rect[1] > free.rect[1] && t.rect[0] === free.rect[0]);
        assert.equal(below.rect[1] - (free.rect[1] + free.rect[3]), layoutOf(s, guv).g);
        assert.ok(!imp.frei.hints.some(h => /nicht im Raster/.test(h)), "kein Hinweis zur Rundung auf 1/24");
    });

    test("lint: frei liegende Kachel bzw. Seite (pixelFree) ohne Rasterbefund, Überlappung und Lage gelten weiter", () => {
        const base = clone(imp["handy-ohne-chips"].spec);
        const p = base.pages[0];
        p.tiles[0].rect = [p.tiles[0].rect[0] + 2, p.tiles[0].rect[1], p.tiles[0].rect[2] - 2, p.tiles[0].rect[3]];
        const grid = c => c === "OFF_LATTICE" || c === "EDGE_NEAR_X" || c === "EDGE_NEAR_Y" || c === "GUTTER_MISMATCH" || c === "NOT_FLUSH";
        assert.ok(codes(lintSpec(base, { palette })).some(grid), "2 px daneben ohne pixelFree: Rasterbefund");
        const tileFree = clone(base);
        tileFree.pages[0].tiles[0].pixelFree = true;
        assert.ok(!codes(lintSpec(tileFree, { palette })).some(grid), formatFindings(lintSpec(tileFree, { palette })));
        const pageFree = clone(base);
        pageFree.pages[0].pixelFree = true;
        assert.ok(!codes(lintSpec(pageFree, { palette })).some(grid));
        const out = clone(pageFree);
        out.pages[0].tiles[0].rect = [10, 202, 472, 261];
        assert.ok(codes(lintSpec(out, { palette })).includes("OUTSIDE_CONTENT"), "auch frei im Inhaltsbereich");
        out.pages[0].tiles[0].rect = [52, 202, 600, 261];
        assert.ok(codes(lintSpec(out, { palette })).includes("OVERLAP"));
    });

    test("import 0.13.2: meta.skill und SAVED_FILTER_* (dwg meldet selbst, was es weglässt)", () => {
        const m = mk("app-quer-burger.json");
        m.meta.skill = "mockup-to-powerbi";
        m.app.shell.savedFilters.push({ id: "x", name: "", filters: "", parsed: [] });
        m.issues.push({ level: "warn", code: "SAVED_FILTER_EMPTY", text: "Gespeicherter Filter 3 ist leer", page: null, visual: null },
            { level: "warn", code: "BOOKMARKS_SAVED_FILTERS", text: "Lesezeichen von Hand", page: null, visual: null });
        const r = buildSpec(m, new Map(), {});
        assert.ok(r.hints.some(h => /meta\.skill nennt mockup-to-powerbi/.test(h)));
        assert.ok(r.hints.some(h => /Gespeicherter Filter ohne Namen/.test(h)), "eigener Hinweis von dwg");
        assert.ok(!r.hints.some(h => /ist leer|Lesezeichen von Hand/.test(h)), "Mockup-Warnung nicht doppelt");
        m.meta.skill = "etwas-anderes";
        assert.ok(buildSpec(m, new Map(), {}).hints.some(h => /meta\.skill „etwas-anderes“ kennt dwg nicht/.test(h)));
    });

    test("import: ZIP mit Deflate und Unterordner, ZIP ohne Spec mit klarer Meldung", () => {
        const spec = Buffer.from(fs.readFileSync(path.join(MK13, "handy-ohne-chips.json"), "utf8"), "utf8");
        const zip = entries => {
            const parts = [], dir = [];
            let off = 0;
            for (const [name, data, deflate] of entries) {
                const body = deflate ? zlib.deflateRawSync(data) : data, n = Buffer.from(name, "utf8");
                const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(deflate ? 8 : 0, 8);
                head.writeUInt32LE(body.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
                const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(deflate ? 8 : 0, 10);
                cd.writeUInt32LE(body.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(off, 42);
                parts.push(head, n, body); dir.push(cd, n); off += 30 + n.length + body.length;
            }
            const cdBuf = Buffer.concat(dir), end = Buffer.alloc(22);
            end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
            end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16);
            return Buffer.concat([...parts, cdBuf, end]);
        };
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-zip-"));
        fs.writeFileSync(path.join(dir, "a.zip"), zip([["export/AGENT-BRIEF.md", Buffer.from("x"), true], ["export/mockup-spec.json", spec, true]]));
        assert.deepEqual(readMockupInput(path.join(dir, "a.zip")), JSON.parse(spec.toString("utf8")));
        fs.writeFileSync(path.join(dir, "b.zip"), zip([["AGENT-BRIEF.md", Buffer.from("x"), false]]));
        assert.throws(() => readMockupInput(path.join(dir, "b.zip")), /im ZIP fehlt mockup-spec\.json/);
    });

    // ---------------------------------------------------------------- Vertrag specVersion 4 (Golden-Specs aus dem Kitchen-Repo)
    const CON = path.join(HERE, "contract");
    const HASH = { "pbi-quer-ansichten-wechsel": "95942c58", "pbi-handy": "69a97e87", "app-quer-burger": "9d8ff0ca", "app-handy-chips-aus": "107bd04c", "pbi-raster-frei-en": "5fd168da", "pbi-deneb": "68c32e70" };
    const con = n => readJson(path.join(CON, `${n}.mockup-spec.json`));
    const cimp = Object.fromEntries(CONTRACT.map(n => [n, importMockup({ input: path.join(CON, `${n}.mockup-spec.json`) })]));

    test("Vertrag v4: Golden-Specs 1:1 aus dem Kitchen-Repo (Manifest), specVersion 4, Hash wie vereinbart", () => {
        assert.deepEqual(CONTRACT.slice().sort(), Object.keys(HASH).sort());
        const { manifest } = verifyVendor();
        for (const n of CONTRACT) {
            assert.equal(manifest.files[`mockup/test/contract/${n}.mockup-spec.json`]?.from, `tests/mockup/contract.fixtures/${n}.mockup-spec.json`, n);
            const m = con(n);
            assert.equal(m.meta.specVersion, 4, n);
            assert.equal(m.meta.specHash, HASH[n], n);
        }
    });

    test("Vertrag v4: specHash im vendorten Skill (Python) gleich dem Export (JS)", () => {
        const py = ["python", "python3", "py"].find(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0);
        const code = "import json,sys\nsys.path.insert(0, sys.argv[1])\nimport mockup_spec as m\nfor f in sys.argv[2:]:\n    print(m.spec_hash(json.load(open(f, encoding='utf-8'))))";
        const r = spawnSync(py, ["-B", "-c", code, path.join(DWG, "mockup", "vendor", "skill", "scripts"), ...CONTRACT.map(n => path.join(CON, `${n}.mockup-spec.json`))], { encoding: "utf8" });
        assert.equal(r.status, 0, r.stderr);
        assert.deepEqual(r.stdout.trim().split(/\r?\n/), CONTRACT.map(n => HASH[n]));
    });

    test("Vertrag v4: jede Golden-Spec durch mockup import und dwg lint ohne Fehler", () => {
        for (const n of CONTRACT) {
            const l = lintSpec(cimp[n].spec);
            // pbi-deneb: eine Kachel trägt ihren Titel im Deneb-Chart, der Platzhalter hat also keinen
            assert.deepEqual(l.counts, { error: 0, warn: n === "pbi-deneb" ? 1 : 0, info: 0 }, `${n}\n${formatFindings(l)}`);
            assert.ok(!cimp[n].hints.some(h => /specVersion/.test(h)), n);
        }
    });

    test("Vertrag v4: Deneb-Kacheln kommen als Platzhalter mit Art, Engine und Rollen, der Hinweis nennt Weg und verlorene Einstellungen", () => {
        const { spec, hints } = cimp["pbi-deneb"];
        const tiles = spec.pages[0].tiles;
        assert.equal(tiles.length, 6);
        assert.ok(tiles.every(t => t.visual === "placeholder" && t.engine === "deneb"));
        assert.deepEqual(tiles.find(t => t.kind === "bars").roles.ac, ["'_Measures'[AC]"]);
        const h = hints.filter(x => /als Deneb-Chart baut dwg nicht.*mockup-to-powerbi/.test(x));
        assert.equal(h.length, 6);
        assert.equal(h.filter(x => /Deneb-Einstellungen nicht übernommen: titleMode, palette\.$/.test(x)).length, 1);
    });

    test("Vertrag v4: App-Handy pixelgleich (Tab-Leiste, Chip-Zeile aus), Burger, Ansichten, Wechsel, freie Seite und Kachel", () => {
        for (const mp of con("app-handy-chips-aus").pages) {
            const ap = cimp["app-handy-chips-aus"].spec.pages.find(p => p.name === mp.name);
            for (const v of mp.visuals) { assert.deepEqual(ap.tiles.find(t => t.id === tileId(v)).rect, [v.rect.x, v.rect.y, v.rect.w, v.rect.h], `${mp.name} ${v.title}`); }
        }
        // Power BI Handy hat rechts ein festes Filter-Panel (540 px), die App-Shell im Handy nur den Burger: gleiche Brüche
        // im Raster, also gleiche Anordnung auf dem breiteren Inhalt (KPI 2 × 2, darunter volle Breite)
        const ph = cimp["pbi-handy"].spec;
        assert.equal(ph.resolution, "phone");
        assert.deepEqual(ph.pages[0].tiles.map(t => t.rect), [[52, 202, 472, 261], [556, 202, 472, 261], [52, 495, 472, 261], [556, 495, 472, 261], [52, 788, 976, 470], [52, 1290, 976, 428]]);
        const hc = cimp["app-handy-chips-aus"].spec;
        assert.equal(hc.chipRow, false);
        assert.equal(hc.savedFilters.length, 2);
        assert.equal(cimp["app-quer-burger"].spec.chipRow, undefined);
        // Ansichten und Visual-Wechsel (Tabelle nativ ist jetzt eine Fassung visual "table", Balken bleibt)
        const q = cimp["pbi-quer-ansichten-wechsel"].spec;
        assert.ok(q.pages.filter(p => p.viewGroup).length >= 2);
        const sw = q.pages[0].tiles.find(t => t.alternatives);
        assert.equal(sw.switchLabel, "Säulen");
        assert.deepEqual(sw.alternatives.map(a => [a.label, a.visual]), [["Tabelle", "table"], ["Balken", "chartkitchen"]]);
        assert.ok(sw.alternatives[0].bindings.rows.length && sw.alternatives[0].bindings.values.length, JSON.stringify(sw.alternatives[0]));
        // frei
        const fm = con("pbi-raster-frei-en"), fs4 = cimp["pbi-raster-frei-en"].spec;
        for (const mp of fm.pages.filter(p => p.pixelFree)) { assert.equal(fs4.pages.find(p => p.name === mp.name).pixelFree, true); }
        const freeV = fm.pages.flatMap(p => p.visuals.filter(v => v.pixelFree && !p.pixelFree).map(tileId));
        assert.ok(freeV.length > 0);
        for (const id of freeV) { assert.equal(fs4.pages.flatMap(p => p.tiles).find(t => t.id === id)?.pixelFree, true, id); }
    });

    test("Vertrag v4: dwg prüft die Version selbst (3 und 4 lesen, ab 5 abbrechen, ohne Version abbrechen)", () => {
        assert.equal(checkSpecVersion(con("app-quer-burger")), null);
        assert.equal(checkSpecVersion(mk("handy-chips.json")), null, "v3 aus 0.13.2");
        const v5 = con("app-quer-burger"); v5.meta.specVersion = 5;
        assert.throws(() => checkSpecVersion(v5), /specVersion 5 kennt dwg noch nicht \(bis 4\)/);
        assert.throws(() => buildSpec(v5, new Map(), {}), /specVersion 5/);
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-v5-")), "v5.json");
        fs.writeFileSync(file, JSON.stringify(v5));
        assert.throws(() => importMockup({ input: file }), /specVersion 5 kennt dwg noch nicht/, "vor dem Konverter");
        const none = con("app-quer-burger"); delete none.meta.specVersion;
        assert.throws(() => checkSpecVersion(none), /meta\.specVersion fehlt/);
        const v2 = con("app-quer-burger"); v2.meta.specVersion = 2;
        assert.match(checkSpecVersion(v2), /specVersion 2 ist alt/);
        // x-*-Felder stören nicht
        const x = con("app-handy-chips-aus"); x["x-test"] = { a: 1 }; x.pages[0]["x-note"] = "frei";
        assert.deepEqual(buildSpec(x, runSkill(x), {}).spec, cimp["app-handy-chips-aus"].spec);
    });
}

console.log(`mockup: ${n} Tests grün${skipped ? `, ${skipped} übersprungen` : ""}`);
