// Rundlauf-Test für `dwg mockup export`: App-Spec → MockupKitchen-Stand (Arbeitsdatei und Export-Spec specVersion 4)
// → Konverter des Skills → `dwg mockup import`. Specs: specs/*.json, app/test/rahmen-spec.json und die App-Specs aus
// den Vertrags-Goldens (mockup/test/contract) und den Exporten von MockupKitchen 0.13.2 (mockup/test/mk0132).
//   mit --base:  die Spec kommt unverändert zurück (deepStrictEqual)
//   ohne --base: gleiche Seiten, Kacheln, Visuals, Lage und Bindungen, bis auf die gemeldeten Verluste
// Dazu: Änderungen aus MockupKitchen kommen mit --base durch, ZIP-Ausgabe, überdeckte Kacheln, Handy-Format.
//   node mockup/test/export.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportMockup, stateOf, specOf, nodeIds, mockupKindOf, outputKind, workFileName, SPEC_VERSION, MK_VERSION } from "../lib/export.mjs";
import { importMockup, buildSpec, runSkill, prepareBase, mergeBase, readMockupInput, readZip } from "../lib/import.mjs";
import { checkSpec } from "../../app/lib/app.mjs";
import { surfacePreset, hasSurface } from "../../app/lib/design.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const clone = o => JSON.parse(JSON.stringify(o));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mockup-export-"));

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };

if (!["python", "python3", "py"].some(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0)) {
    console.log("  --  Rundlauf mockup export übersprungen: Python 3 fehlt (Import nutzt den Konverter des Skills)");
    process.exit(0);
}

// ---------------------------------------------------------------- Test-Specs
const SPECS = [...fs.readdirSync(path.join(ROOT, "specs")).filter(f => f.endsWith(".json")).map(f => path.join(ROOT, "specs", f)),
    path.join(ROOT, "app", "test", "rahmen-spec.json"), path.join(ROOT, "app", "test", "kacheln-spec.json")];
// App-Specs aus echten MockupKitchen-Exporten (Handy, Tab-Leiste, Burger, Ansichten, Visual-Wechsel, pixelFree, Englisch)
const GOLDEN = [...fs.readdirSync(path.join(HERE, "contract")).filter(f => f.endsWith(".mockup-spec.json")).map(f => path.join(HERE, "contract", f)),
    ...fs.readdirSync(path.join(HERE, "mk0132")).filter(f => /\.(json|zip)$/.test(f)).map(f => path.join(HERE, "mk0132", f))];
for (const g of GOLDEN) {
    const out = path.join(TMP, `${path.basename(g).replace(/\.(json|zip)$/, "")}.app.json`);
    importMockup({ input: g, output: out });
    SPECS.push(out);
}
// Oberflächen-Stile (MockupKitchen ab 0.15): Ruhig grau und Dunkler Kopf an der Budapest-Spec, dazu eine Teil-Gestaltung
for (const [id, design] of [["calm", surfacePreset("calm")], ["dark", surfacePreset("dark")], ["teil", { tileStyle: "flat", cornerRadius: 4, colors: { panel: "#0F1E2E" } }]]) {
    const app = readJson(path.join(ROOT, "specs", "budapest-demo.json"));
    app.design = design;
    const out = path.join(TMP, `budapest-${id}.app.json`);
    fs.writeFileSync(out, JSON.stringify(app));
    SPECS.push(out);
}
const label = f => path.relative(ROOT, f).startsWith("..") ? `${path.basename(f)} (aus Golden)` : path.relative(ROOT, f).replace(/\\/g, "/");

/** Rundlauf wie `export` → MockupKitchen → `import [--base]`, ohne Änderung in MockupKitchen */
function roundTrip(app, { base = false, mutate } = {}) {
    const { state } = stateOf(app);
    const mockup = specOf(state);
    if (mutate) { mutate(mockup); }
    const prep = base ? prepareBase(app) : null;
    const built = buildSpec(mockup, runSkill(mockup), { pageSize: prep?.pageSize });
    return { mockup, state, ...(prep ? mergeBase(built.spec, mockup, prep) : built) };
}

// ---------------------------------------------------------------- mit --base: unverändert
// Konverter einmal je Spec (er braucht bei der Showcase mit 47 Seiten einige Sekunden), Import mit und ohne --base
const RUNS = SPECS.map(f => {
    const app = readJson(f);
    const { state } = stateOf(app);
    const mockup = specOf(state);
    const prep = prepareBase(app);
    const slots = runSkill(mockup);
    return { f, app, plain: buildSpec(mockup, slots, {}), merged: mergeBase(buildSpec(mockup, slots, { pageSize: prep.pageSize }).spec, mockup, prep) };
});
test(`mit --base: ${SPECS.length} Specs kommen unverändert zurück`, () => {
    for (const { f, app, merged } of RUNS) { assert.deepStrictEqual(merged.spec, clone(app), label(f)); }
});

// ---------------------------------------------------------------- ohne --base: Struktur bleibt, Verluste gemeldet
test("ohne --base: Seiten, Kacheln, Visual, Lage und Bindungen bleiben, bis auf gemeldete Verluste", () => {
    const list = x => [].concat(x ?? []);
    for (const { f, app, plain: r } of RUNS) {
        const { state, placed } = stateOf(app);
        assert.equal(r.spec.pages.length, app.pages.length, label(f));
        const back = new Map(r.spec.pages.flatMap(p => p.tiles.map(t => [t.id, t])));
        for (const [id, pl] of placed) {
            const t = pl.tile, b = back.get(id), where = `${label(f)}, ${app.pages[pl.page].name}, ${t.id}`;
            assert.ok(b, `${where}: Kachel fehlt`);
            assert.equal(b.visual, t.visual, where);
            if (!pl.frac.clamped) { assert.deepEqual(b.rect, t.rect, `${where}: Lage`); }
            assert.equal(b.title, t.title, `${where}: Titel`);
            const lost = new Set(mockupKindOf(t).lost.filter(x => x.startsWith("Rolle ")).map(x => x.slice(6)));
            for (const [role, refs] of Object.entries(t.bindings ?? {})) {
                if (lost.has(role) || role === "forecast" && t.visual === "chartkitchen" && b.bindings.forecast === undefined) { continue; }
                assert.deepEqual(list(b.bindings[role]), list(refs), `${where}: Rolle ${role}`);
            }
            for (const role of Object.keys(b.bindings ?? {})) { assert.ok(role in (t.bindings ?? {}), `${where}: neue Rolle ${role}`); }
            assert.equal((b.alternatives ?? []).length, (t.alternatives ?? []).length, `${where}: Fassungen`);
        }
        assert.equal(r.spec.slicers?.length ?? 0, app.slicers?.length ?? 0, `${label(f)}: Slicer`);
        assert.equal(r.spec.savedFilters?.length ?? 0, app.savedFilters?.length ?? 0, `${label(f)}: gespeicherte Filter`);
        assert.equal(r.spec.resolution === "phone", app.resolution === "phone", `${label(f)}: Format`);
        assert.equal(r.spec.navigation ?? "x", app.navigation ?? (app.resolution === "phone" ? r.spec.navigation ?? "x" : "x"), `${label(f)}: Navigation`);
        assert.equal(state.version, 2);
    }
});

// ---------------------------------------------------------------- Export-Spec und Arbeitsdatei
test("Export-Spec: specVersion 4, MockupKitchen-Version, Hash, Raster, Zonen, Gestaltung", () => {
    const app = readJson(path.join(ROOT, "specs", "showcase.json"));
    const { mockup, state } = roundTrip(app);
    assert.equal(mockup.meta.specVersion, SPEC_VERSION);
    assert.equal(mockup.meta.version, MK_VERSION);
    assert.match(mockup.meta.specHash, /^[0-9a-f]{8}$/);
    assert.equal(mockup.meta.skill, "dwg mockup import");
    assert.equal(mockup.canvas.pixel.mode, "lattice");
    assert.equal(mockup.pages.length, app.pages.length);
    assert.equal(mockup.pages.reduce((s, p) => s + p.visuals.length, 0), app.pages.reduce((s, p) => s + p.tiles.length, 0));
    for (const v of mockup.pages.flatMap(p => p.visuals)) { assert.ok(v.cell?.x && v.cell?.y, `${v.id}: cell`); assert.match(v.stableId, /^[A-Za-z0-9_.-]+$/); }
    for (const z of ["header", "footer", "filter", "content"]) { assert.ok(mockup.zones[z], `Zone ${z}`); }
    assert.equal(mockup.zones.filter.slicers.length, app.slicers.length);
    assert.equal(state.design.pageBg, "custom");
    assert.match(mockup.design.colors.pageBackground, /^#[0-9A-F]{6}$/);
    // Arbeitsdatei: Form, die MockupKitchen 0.14 über „Öffnen“ liest (MK.state)
    for (const k of ["canvas", "spacing", "chrome", "design", "pages", "pixel", "model", "fieldMeta"]) { assert.ok(state[k], `state.${k}`); }
    assert.equal(state.target, "app");
});

test("Handy-Spec: Format 1080 × 1920 @ 400, Burger, Tab-Leiste", () => {
    const f = SPECS.find(x => /handy-chips\.app\.json$/.test(x));
    const app = readJson(f);
    const { mockup, state } = roundTrip(app);
    assert.equal(state.canvas.base, 400);
    assert.equal(mockup.canvas.form, "phone");
    assert.equal(mockup.app.shell.resolution, "phone");
    assert.equal(state.chrome.filter.side, "burger");
    assert.equal(mockup.zones.footer.navPosition, app.navigation === "menu" ? "burger" : "tabs");
});

test("Ausgabe nach Dateiname: Arbeitsdatei, mockup-spec.json, ZIP (liest dwg mockup import)", () => {
    assert.equal(outputKind("a/showcase.mockup.json"), "work");
    assert.equal(outputKind("a/mockup-spec.json"), "spec");
    assert.equal(outputKind("a/x.ZIP"), "zip");
    assert.equal(workFileName("Zlatý Lev – Showcase"), "Zlaty_Lev_Showcase.mockup.json");
    const input = path.join(ROOT, "specs", "budapest-demo.json");
    const zip = path.join(TMP, "budapest.zip");
    const r = exportMockup({ input, output: zip });
    const files = readZip(fs.readFileSync(zip));
    assert.deepEqual([...files.keys()].sort(), ["mockup-spec.json", workFileName(r.state.name)].sort());
    assert.deepEqual(readMockupInput(zip), r.spec);
    const back = path.join(TMP, "budapest.back.json");
    importMockup({ input: zip, output: back, base: input });
    assert.deepStrictEqual(readJson(back), readJson(input));
    const spec = path.join(TMP, "mockup-spec.json");
    exportMockup({ input, output: spec });
    assert.equal(readJson(spec).meta.specVersion, 4);
});

// ---------------------------------------------------------------- Änderungen in MockupKitchen mit --base
test("mit --base: Änderungen aus MockupKitchen kommen durch, der Rest bleibt", () => {
    const app = readJson(path.join(ROOT, "specs", "notation.json"));
    const pi = app.pages.findIndex(p => p.tiles.length >= 3);
    const page = app.pages[pi];
    const [t0, t1, t2] = page.tiles;
    const r = roundTrip(app, { base: true, mutate: m => {
        const mp = m.pages[pi];
        mp.name = "Neuer Name";
        const ids = nodeIds(app), sid = t => ids.get(`${pi}:${page.tiles.indexOf(t)}`);
        const v = t => mp.visuals.find(x => x.stableId === sid(t));
        Object.assign(v(t0), { title: "Neuer Titel", titleShown: true, displayName: "Neuer Titel" });
        [v(t0).cell, v(t1).cell] = [v(t1).cell, v(t0).cell];   // Kacheln getauscht
        mp.visuals = mp.visuals.filter(x => x !== v(t2));      // Kachel gelöscht
        m.zones.footer.text = "Neuer Fußtext";
    } });
    const out = r.spec.pages[pi];
    assert.equal(out.name, "Neuer Name");
    const a = out.tiles.find(t => t.id === t0.id), b = out.tiles.find(t => t.id === t1.id);
    assert.equal(a.title, "Neuer Titel");
    assert.deepEqual(a.rect, t1.rect);
    assert.deepEqual(b.rect, t0.rect);
    assert.ok(!out.tiles.some(t => t.id === t2.id), "gelöschte Kachel");
    assert.deepEqual(clone({ ...a, title: t0.title, rect: t0.rect }), t0, "Formatbereich und Bindungen aus --base");
    assert.equal(r.spec.footer, "Neuer Fußtext");
    // alle anderen Seiten unverändert
    app.pages.forEach((p, i) => { if (i !== pi) { assert.deepStrictEqual(r.spec.pages[i], p); } });
    checkSpec(r.spec);
});

test("mit --base: geänderte Rollen → Kachel aus MockupKitchen, Formatbereich und Anzeigenamen bleiben für gleiche Felder", () => {
    const app = readJson(path.join(ROOT, "specs", "showcase.json"));
    let pi = -1, ti = -1;
    app.pages.some((p, i) => p.tiles.some((t, j) => {
        if (t.visual === "chartkitchen" && t.objects?.chart?.orientation === "columns" && t.bindings.previousYear && (t.bindings.plan || t.bindings.forecast)) { pi = i; ti = j; return true; }
        return false;
    }));
    assert.ok(pi >= 0, "Säulenkachel mit PY und einem zweiten Bezug");
    const old = app.pages[pi].tiles[ti];
    const { state } = stateOf(app);
    const id = nodeIds(app).get(`${pi}:${ti}`);
    const r = roundTrip(app, { base: true, mutate: m => {
        const v = m.pages[pi].visuals.find(x => x.stableId === id);
        v.roles.ref = v.roles.ref.filter(f => !/PY|VJ|Vorjahr|prior|previous/i.test(f.name));   // Vorjahr entfernt
    } });
    const t = r.spec.pages[pi].tiles.find(x => x.id === old.id);
    assert.equal(t.bindings.previousYear, undefined);
    assert.deepEqual(t.bindings.plan, old.bindings.plan);
    assert.deepEqual(t.bindings.forecast, old.bindings.forecast);
    // Formatbereich: alle Einstellungen der Ausgangs-Spec bleiben, was der Konverter neu setzt (Vergleichsmodus), gilt
    for (const [k, v] of Object.entries(old.objects ?? {})) { for (const p of Object.keys(v)) { assert.ok(t.objects?.[k]?.[p] !== undefined, `objects.${k}.${p}`); } }
    assert.equal(t.objects.chart.template, old.objects.chart.template);
    assert.deepEqual(t.objects.ibcsTitle, old.objects.ibcsTitle);
    for (const [ref, name] of Object.entries(old.displayNames ?? {})) {
        const role = /^\[(\w+)\]$/.exec(ref)?.[1];
        if (role ? t.bindings[role] : Object.values(t.bindings).flat().includes(ref)) { assert.equal(t.displayNames?.[ref], name, ref); }
        else { assert.equal(t.displayNames?.[ref], undefined, ref); }
    }
    assert.ok(state.pages.length);
});

test("überdeckte Kachel: Hinweis beim Export, mit --base zurück", () => {
    const app = readJson(path.join(ROOT, "specs", "guv.json"));
    const p = app.pages[0];
    p.tiles.push({ ...clone(p.tiles[0]), id: "doppelt" });
    const { hints } = stateOf(app);
    assert.ok(hints.some(h => /doppelt: überdeckt/.test(h)), hints.join("\n"));
    const r = roundTrip(app, { base: true });
    assert.deepStrictEqual(r.spec, clone(app));
    assert.ok(r.hints.some(h => /doppelt: war in MockupKitchen nicht darstellbar/.test(h)));
});

test("Nicht-Abbildbares als Hinweis: crossFilter, Seitengrößen, Feld ohne Tabelle", () => {
    const app = readJson(path.join(ROOT, "specs", "guv.json"));
    app.crossFilter = false;
    app.pages[1].width = 1280; app.pages[1].height = 720;
    const { hints } = stateOf(app);
    assert.ok(hints.some(h => /crossFilter/.test(h)));
    assert.ok(hints.some(h => /Seiten unterschiedlich groß/.test(h)));
    assert.deepStrictEqual(roundTrip(app, { base: true }).spec, clone(app));
});

test("Oberflächen-Stil: Zonenfarben in der Export-Spec, design kommt auch ohne --base genau zurück", () => {
    const styled = RUNS.filter(r => hasSurface(r.app.design));
    assert.ok(styled.length >= 5, `gestaltete Specs: ${styled.length}`);   // calm, dark, teil und die Goldens von MockupKitchen 0.15
    for (const { f, app, plain } of styled) {
        const { state } = stateOf(app);
        const m = specOf(state);
        assert.ok(m.design.surface, `${label(f)}: design.surface`);
        for (const k of ["panel", "panelInk", "rule", "tileBorder", "navBackground", "navInk", "footerBackground", "footerInk", "slicerBackground", "slicerBorder", "slicerInk", "footerNavInk", "muted"]) {
            assert.match(m.design.colors[k] ?? "", /^#[0-9A-F]{6}$/i, `${label(f)}: design.colors.${k}`);
        }
        assert.ok(["line", "shadow", "none"].includes(m.design.headerRule), `${label(f)}: headerRule`);
        assert.ok(["auto", "manual"].includes(m.design.typography.mode), `${label(f)}: typography.mode`);
        // vollständige Gestaltung (Vorlage oder aus MockupKitchen): ohne --base dieselbe; Teil-Gestaltung: aufgelöst, gleiche Werte
        if (/budapest-teil/.test(f)) {
            assert.equal(plain.spec.design.tileStyle, "flat"); assert.equal(plain.spec.design.cornerRadius, 4); assert.equal(plain.spec.design.colors.panel, "#0F1E2E");
            assert.equal(plain.spec.design.surface, "custom");
        } else { assert.deepStrictEqual(plain.spec.design, app.design, label(f)); }
    }
    const calm = specOf(stateOf(styled.find(r => /budapest-calm/.test(r.f)).app).state);
    assert.equal(calm.design.surface, "calm"); assert.equal(calm.design.headerRule, "shadow"); assert.equal(calm.design.tileStyle, "shadow");
    assert.equal(calm.design.colors.panel, "#E6E8EC"); assert.equal(calm.design.colors.panelInk, "#3F4753");
    assert.equal(calm.design.colors.slicerBorder, "#C7CBD1");
    const dark = specOf(stateOf(styled.find(r => /budapest-dark/.test(r.f)).app).state);
    assert.equal(dark.design.surface, "dark"); assert.equal(dark.design.headerRule, "none"); assert.equal(dark.design.colors.headerBackground, "#0F1E2E");
    // Kachel-Schrift automatisch: Faktor aus der Größe, auto: true
    assert.ok(dark.pages.flatMap(p => p.visuals).some(v => v.typography?.auto === true));
    // ohne Stil: keine Zonenfelder (MockupKitchen zeichnet seine Vorgaben wie bisher)
    const plain = specOf(stateOf(readJson(path.join(ROOT, "specs", "budapest-demo.json"))).state);
    assert.equal(plain.design.surface, undefined); assert.equal(plain.design.colors.panel, undefined);
});

test("Oberflächen-Stil mit --base: in MockupKitchen geändert → übernommen, Seitengrund je Seite weicht", () => {
    const app = readJson(path.join(ROOT, "specs", "budapest-demo.json"));
    app.pages[0].background = "#FAFAFA";
    // ohne Stil gewählt: Stil „Dunkler Kopf“ in MockupKitchen gewählt
    const r = roundTrip(app, { base: true, mutate: m => { const d = surfacePreset("dark"); Object.assign(m.design, { surface: "dark", headerRule: "none", cornerRadius: Math.round(6 * m.canvas.uiScale), tileStyle: "border" }); Object.assign(m.design.colors, d.colors); } });
    assert.deepStrictEqual(r.spec.design, surfacePreset("dark"));
    assert.equal(r.spec.pages[0].background, undefined);
    assert.ok(r.hints.some(h => /Gestaltung aus MockupKitchen übernommen \(Stil dark\)/.test(h)), r.hints.join(" | "));
    // mit Stil, nur der Fuß geändert
    app.design = surfacePreset("calm"); delete app.pages[0].background;
    const r2 = roundTrip(app, { base: true, mutate: m => { m.design.colors.footerBackground = "#FFFFFF"; m.design.surface = "custom"; } });
    assert.deepStrictEqual(r2.spec.design, { ...surfacePreset("calm"), surface: "custom", colors: { ...surfacePreset("calm").colors, footerBackground: "#FFFFFF" } });
    // Akzent, Paletten und Schrift der Kacheln geändert: übernommen (design.accent, variancePalette, nativePalette, colors.tileInk)
    const r3 = roundTrip(app, { base: true, mutate: m => { m.design.accent = "#123456"; m.design.variancePalette = "ibcs"; m.design.nativePalette = "kitchen"; m.design.colors.ink = "#222222"; } });
    assert.deepStrictEqual(r3.spec.design, { ...app.design, accent: "#123456", variancePalette: "ibcs", nativePalette: "kitchen", colors: { ...app.design.colors, tileInk: "#222222" } });
    assert.ok(!r3.hints.some(h => /nicht übernommen/.test(h)), r3.hints.join(" | "));
    // zurück nach MockupKitchen und wieder her: dieselben Farben
    const r4 = roundTrip(r3.spec, { base: true });
    assert.deepStrictEqual(r4.spec.design, r3.spec.design);
    checkSpec(r.spec); checkSpec(r2.spec);
});

// ---------------------------------------------------------------- Kacheln ohne Custom Visual (Text, Bild, Tabelle, Platzhalter)
test("Text, Bild, Tabelle, Platzhalter und Farben: Rundweg ohne --base ohne Verlust (außer der Bilddatei)", () => {
    const app = readJson(path.join(ROOT, "app", "test", "kacheln-spec.json"));
    const { mockup, spec, hints } = roundTrip(app);
    const vis = Object.fromEntries(mockup.pages.flatMap(p => p.visuals.map(v => [v.stableId, v])));
    assert.deepEqual([vis.notiz.kind, vis.notiz.engine, vis.notiz.content], ["text", "native", app.pages[0].tiles[0].text]);
    assert.deepEqual([vis.logo.kind, vis.logo.content], ["image", "Logo der Demo"]);
    assert.deepEqual([vis.tabelle.kind, vis.tabelle.engine, vis.tabelle.native.type, Object.keys(vis.tabelle.roles)], ["table", "native", "tableEx", ["rows", "ac", "ref"]]);
    assert.deepEqual([vis.plan.kind, vis.plan.engine, vis.plan.customVisual.name, Object.keys(vis.plan.roles)], ["gantt", "custom", "dataKitchenGantt", ["category", "start"]]);
    assert.deepEqual([mockup.design.accent, mockup.design.variancePalette, mockup.design.nativePalette, mockup.design.colors.ink], ["#2F6F85", "ibcs", "kitchen", "#243447"]);
    const back = Object.fromEntries(spec.pages.flatMap(p => p.tiles.map(t => [t.id, t])));
    const orig = Object.fromEntries(app.pages.flatMap(p => p.tiles.map(t => [t.id, t])));
    assert.deepEqual(back.notiz, orig.notiz);
    assert.deepEqual(back.plan, orig.plan);
    const { src, fit, ...img } = orig.logo;
    assert.deepEqual(back.logo, img);
    // Tabelle: Felder und Titel; Anzeigenamen und Sortierung kommen nur mit --base
    assert.deepEqual([back.tabelle.visual, back.tabelle.title, back.tabelle.bindings], ["table", orig.tabelle.title, orig.tabelle.bindings]);
    // Spaltenformate: in MockupKitchen analysis.columnFormats (Tabelle[Feld]) und zurück als columnFormats der Tabelle
    assert.deepEqual(vis.tabelle.analysis.columnFormats.map(f => f.field), ["Sales Demo[AC]", "Sales Demo[PY]", "Sales Demo[Country]"]);
    assert.deepEqual(back.tabelle.columnFormats, orig.tabelle.columnFormats);
    assert.deepEqual(back.land.alternatives.map(a => [a.label, a.visual, a.bindings]), orig.land.alternatives.map(a => [a.label, a.visual, a.bindings]));
    assert.deepEqual(spec.design, app.design);
    assert.ok(hints.some(h => /Bild, MockupKitchen kennt nur die Beschreibung/.test(h)), hints.join(" | "));
    checkSpec(spec);
});

test("Text und Platzhalter mit --base: geänderter Inhalt aus MockupKitchen, Bilddatei bleibt, neue Art wird Kachel", () => {
    const app = readJson(path.join(ROOT, "app", "test", "kacheln-spec.json"));
    const NEU = ["## Neu", "Text aus MockupKitchen"].join("\n");
    const r = roundTrip(app, { base: true, mutate: m => {
        const v = Object.fromEntries(m.pages.flatMap(p => p.visuals.map(x => [x.stableId, x])));
        v.notiz.content = NEU;
        v.logo.content = "Neues Logo";
        v.plan.content = "Notiz geändert";
        // Platzhalter → native Tabelle: die Kachel wird gebaut
        Object.assign(v.plan, { kind: "table", engine: "native", roles: { rows: [{ table: "Sales Demo", name: "Country", kind: "column", ref: "Sales Demo.Country" }], ac: [{ table: "Sales Demo", name: "AC", kind: "measure", ref: "Sales Demo.AC" }] } });
    } });
    const t = Object.fromEntries(r.spec.pages.flatMap(p => p.tiles.map(x => [x.id, x])));
    assert.equal(t.notiz.text, NEU);
    assert.deepEqual([t.logo.alt, t.logo.src, t.logo.fit], ["Neues Logo", "kacheln/logo.png", "contain"]);
    assert.deepEqual([t.plan.visual, t.plan.bindings], ["table", { rows: ["'Sales Demo'[Country]"], values: ["'Sales Demo'[AC]"] }]);
    assert.deepEqual(t.tabelle, app.pages[0].tiles[2], "unveränderte Tabelle mit Anzeigenamen und Sortierung aus --base");
    checkSpec(r.spec);
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`mockup export: ${n} Tests grün`);
