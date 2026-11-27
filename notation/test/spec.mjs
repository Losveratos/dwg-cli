// Abnahme der Beispielspec specs/notation.json (docs/notation.md, Entscheidung 10 und 4.6): sie führt die Notation vor und
// ist die Abnahmespec für die seitenweite Skala (2.5).
//   1. Aufbau: specVersion 2, Notationsblock, Ausnahmen mit Begründung, Texte ohne Gedankenstriche und ohne die Marke.
//   2. dwg check --notation --strict endet mit Exit 0; jede Ausnahme trifft einen Befund; ohne Ausnahme sperrt er.
//   3. applyNotation: idempotent, jede Kachel mit scale, die erwarteten Gruppen, Kosten invertiert, Begriff je Seite.
//   4. App und Bericht gleich: generateAppPages und addPages ergeben dieselben objects je Kachel.
//   5. Rendern: pbip/test/parity.mjs --app --spec specs/notation.json ohne Befunde.
// Braucht visuals/dist (Skalengruppen, Katalog) und das Showcase-Modell. Die Messung der Skala selbst (Pixel je Einheit)
// gehört zu app/test/scale-e2e.mjs (2.5).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyNotation } from "../lib/apply.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";
import { readModel } from "../../pbip/lib/tmdl.mjs";
import { specProblems, generateAppPages, slug } from "../../app/lib/app.mjs";
import { addPages } from "../../pbip/lib/report.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SPEC_FILE = path.join(ROOT, "specs", "notation.json");
const SHOWCASE_SPEC = path.join(ROOT, "specs", "showcase.json");
const MODEL = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const clone = o => JSON.parse(JSON.stringify(o));
const spec = readJson(SPEC_FILE);
const catalog = loadCatalog();
const model = readModel(MODEL);

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };
const dwg = (...args) => spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const check = (file, ...more) => {
    const r = dwg("check", "--spec", file, "--model", MODEL, "--notation", "--json", ...more);
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { /* Fehlermeldung im assert unten */ }
    return { status: r.status, json, out: `${r.stdout}${r.stderr}` };
};

/** Gruppen, die die Spec zeigen soll: Seite → Kachel → Gruppenschlüssel (null: außerhalb jeder Gruppe) */
const GROUPS = {
    "Skala je Einheit": { umsatz: "EUR|v|page", deckungsbeitrag: "EUR|v|page", bruecke: "EUR|v|page", lupe: null, anteile: "share%|v|page" },
    "Waagrecht": { "guv-12g": "EUR|h|page", "guv-12h": "EUR|h|page", produkte: "EUR|h|page", kanaele: "EUR|h|page" },
    "Kosten und Quote": { kosten: "EUR|v|page", marge: "%|h|page", wareneinsatz: "EUR|h|page" },
    "Negative Werte": { ebit: "EUR|v|page", umsatz: "EUR|v|page" },
    "Plan statt Budget": { regionen: "EUR|h|page", sorten: "EUR|h|page" },
};

// ---------------------------------------------------------------- 1. Aufbau

await test("Aufbau: specVersion 2, Notationsblock, fünf Seiten, Ausnahmen mit Begründung", () => {
    assert.equal(spec.specVersion, 2);
    assert.deepEqual(specProblems(spec), []);
    const nt = spec.notation;
    assert.equal(nt.entity, "Muster Holding · Konzern");
    assert.equal(nt.currency, "EUR");
    assert.deepEqual(nt.terms, { AC: "Ist", PY: "VJ", PL: "Budget", FC: "Prognose" });
    assert.equal(nt.colors.preset, "blueOrange");
    assert.equal(nt.scaling, "m");
    assert.equal(nt.scale, "page");
    assert.ok(nt.waive.length >= 1);
    for (const w of nt.waive) { assert.ok(w.rule && typeof w.reason === "string" && w.reason.length > 20, JSON.stringify(w)); }
    assert.deepEqual(spec.pages.map(p => p.name), Object.keys(GROUPS));
    assert.deepEqual(spec.pages.map(p => p.tiles.map(t => t.id)), Object.values(GROUPS).map(g => Object.keys(g)));
    // eine Seite überschreibt einen Begriff der Spec
    assert.deepEqual(spec.pages[4].notation, { terms: { PL: "Plan" } });
    assert.ok(spec.pages.slice(0, 4).every(p => p.notation === undefined));
    // Kacheln steuern nur über measure und objects: weder Szenarienbegriffe noch Skalenwerte stehen dort
    for (const t of spec.pages.flatMap(p => p.tiles)) {
        assert.ok(t.measure, t.id);
        for (const k of ["labelAc", "labelPy", "labelPl", "labelFc"]) { assert.equal(t.objects.labels?.[k], undefined, `${t.id}: ${k}`); }
        for (const k of ["fixedMax", "fixedVarMax"]) { assert.equal(t.objects.scale?.[k] ?? t.objects.numbers?.[k], undefined, `${t.id}: ${k}`); }
    }
    const tile = (page, id) => spec.pages.find(p => p.name === page).tiles.find(t => t.id === id);
    assert.equal(tile("Skala je Einheit", "lupe").measure.scaleGroup, false);
    assert.equal(tile("Skala je Einheit", "anteile").objects.chart.stackNormalize, "pct100");
    assert.equal(tile("Kosten und Quote", "kosten").measure.good, "down");
    assert.equal(tile("Kosten und Quote", "marge").measure.kind, "ratio");
});

await test("Texte: keine Gedankenstriche, keine Marke in sichtbaren Texten, kein Firmenname der Showcase", () => {
    const texts = [spec.name, spec.about, spec.footer, ...spec.pages.flatMap(p => [p.name, p.group, p.description,
        ...p.tiles.flatMap(t => [t.objects?.ibcsTitle?.kpi, t.objects?.ibcsTitle?.period, t.objects?.titleBlock?.measureLine, t.objects?.titleBlock?.periodLine])]),
        ...spec.notation.waive.map(w => w.reason)].filter(t => typeof t === "string");
    assert.ok(texts.length > 30);
    for (const t of texts) {
        assert.ok(!/ [–—] /.test(t), `Gedankenstrich: ${t}`);
        assert.ok(!/IBCS/i.test(t), `Marke: ${t}`);
    }
    assert.ok(!JSON.stringify(spec).includes("ZLATÝ LEV"), "kein Firmenname der Showcase im Titelblock");
});

await test("lint: Pixelraster ohne Fehler", () => {
    const r = dwg("lint", "--spec", SPEC_FILE, "--json");
    assert.equal(r.status, 0, r.stdout + r.stderr);
});

// ---------------------------------------------------------------- 2. check

const strict = check(SPEC_FILE, "--strict");

await test("check --notation --strict: Exit 0, nur waived oder info", () => {
    assert.equal(strict.status, 0, strict.out);
    const { json } = strict;
    assert.ok(json && Array.isArray(json.findings), strict.out);
    assert.equal(json.counts.error, 0);
    assert.equal(json.counts.warn, 0);
    for (const f of json.findings) {
        assert.ok(f.waived !== undefined || f.level === "info", `${f.code} ${f.page}: ${f.level}`);
    }
    // Befunde festgehalten: genau die Ausnahme, sonst höchstens Hinweise
    const open = json.findings.filter(f => f.waived === undefined);
    assert.ok(open.every(f => f.level === "info"));
    assert.deepEqual(json.findings.filter(f => f.waived !== undefined).map(f => [f.code, f.page]), [["SCALE_MIXED", "Kosten und Quote"]]);
});

await test("check: jede Ausnahme trifft einen Befund, mit ihrer Begründung", () => {
    const hits = strict.json.findings.filter(f => f.waived !== undefined);
    for (const w of spec.notation.waive) {
        const hit = hits.filter(f => f.code === w.rule && (w.page === undefined || f.page === w.page) && (w.tile === undefined || f.tile === w.tile));
        assert.ok(hit.length >= 1, `Ausnahme ohne Treffer: ${JSON.stringify(w)}`);
        for (const f of hit) { assert.equal(f.waived, w.reason); }
    }
    // und keine Ausnahme ist überzählig: jeder Befund mit waived gehört zu einer Ausnahme
    for (const f of hits) { assert.ok(spec.notation.waive.some(w => w.rule === f.code), f.code); }
});

await test("check: ohne die Ausnahme sperrt --strict (die Ausnahme trifft wirklich)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-notation-spec-"));
    const bare = clone(spec);
    delete bare.notation.waive;
    const file = path.join(dir, "notation-ohne-ausnahme.json");
    fs.writeFileSync(file, JSON.stringify(bare, null, 2));
    const r = check(file, "--strict");
    assert.equal(r.status, 1, r.out);
    const f = r.json.findings.filter(x => x.level === "warn" && x.waived === undefined);
    assert.deepEqual(f.map(x => [x.code, x.page]), [["SCALE_MIXED", "Kosten und Quote"]]);
    // ohne --strict bleibt es bei der Warnung
    assert.equal(check(file).status, 0);
});

await test("Showcase-Spec: bleibt ohne Notation, applyNotation gibt sie unverändert zurück", () => {
    const show = readJson(SHOWCASE_SPEC);
    assert.equal(show.specVersion, undefined);
    assert.equal(show.notation, undefined);
    assert.ok(show.pages.every(p => p.notation === undefined && p.tiles.every(t => t.measure === undefined && t.scale === undefined)));
    assert.equal(applyNotation(show, catalog, model).spec, show);
});

// ---------------------------------------------------------------- 3. applyNotation

const applied = applyNotation(clone(spec), catalog, model);

await test("applyNotation: idempotent, ohne measure, jede Kachel mit scale, keine eigenen Befunde", () => {
    const input = clone(spec);
    const r = applyNotation(input, catalog, model);
    assert.deepEqual(input, spec, "Eingabe unverändert");
    assert.deepEqual(r.findings, []);
    const again = applyNotation(r.spec, catalog, model);
    assert.deepEqual(again.spec, r.spec);
    assert.deepEqual(applyNotation(again.spec, catalog, model).spec, r.spec);
    assert.equal(r.tiles.length, 16);
    for (const t of r.spec.pages.flatMap(p => p.tiles)) {
        assert.equal(t.measure, undefined, t.id);
        assert.ok(t.scale && "group" in t.scale && "unit" in t.scale && "dir" in t.scale, t.id);
    }
});

await test("applyNotation: die erwarteten Skalengruppen", () => {
    for (const [pageName, tiles] of Object.entries(GROUPS)) {
        const page = applied.spec.pages.find(p => p.name === pageName);
        assert.deepEqual(Object.fromEntries(page.tiles.map(t => [t.id, t.scale.group])), tiles, pageName);
    }
    const scale = (page, id) => applied.spec.pages.find(p => p.name === page).tiles.find(t => t.id === id).scale;
    // zwei EUR-Säulen und der Wasserfall in einer v-Gruppe, die Lupe ohne Gruppe, aber mit Einheit und Richtung
    assert.deepEqual(scale("Skala je Einheit", "lupe"), { group: null, unit: "EUR", dir: "v" });
    // pct100 ist die Einheit Anteil: keine gemeinsame Gruppe mit EUR
    assert.equal(scale("Skala je Einheit", "anteile").unit, "share%");
    assert.notEqual(scale("Skala je Einheit", "anteile").group, scale("Skala je Einheit", "umsatz").group);
    // P&L 12G und 12H waagrecht, in derselben Gruppe wie die Balken
    assert.equal(scale("Waagrecht", "guv-12g").dir, "h");
    assert.equal(scale("Waagrecht", "guv-12h").group, scale("Waagrecht", "produkte").group);
    // die Quote hat ihre Einheit aus dem Formatstring des Modells, nicht aus der Spec
    assert.equal(scale("Kosten und Quote", "marge").unit, "%");
    const rows = Object.fromEntries(applied.tiles.map(t => [`${t.pageName}/${t.id}`, t]));
    assert.equal(rows["Kosten und Quote/marge"].measure.source.unit, "format");
    // gleiche Schlüssel gelten je Seite: dieselbe Gruppe auf zwei Seiten ist zwei Mal ein Maßstab
    assert.equal(scale("Skala je Einheit", "umsatz").group, scale("Negative Werte", "ebit").group);
});

await test("applyNotation: Kosten invertiert, Quote ohne invert, Begriffe je Seite, Hausbegriffe statt Kürzel", () => {
    const tile = (page, id) => applied.spec.pages.find(p => p.name === page).tiles.find(t => t.id === id);
    assert.equal(tile("Kosten und Quote", "kosten").objects.chart.invert, true);
    assert.equal(tile("Kosten und Quote", "wareneinsatz").objects.chart.invert, true);
    assert.equal(tile("Kosten und Quote", "marge").objects.chart.invert, undefined);
    assert.equal(tile("Skala je Einheit", "umsatz").objects.chart.invert, undefined);
    for (const p of applied.spec.pages) {
        const want = p.name === "Plan statt Budget" ? "Plan" : "Budget";
        for (const t of p.tiles.filter(x => x.visual === "chartkitchen")) {
            assert.deepEqual([t.objects.labels.labelAc, t.objects.labels.labelPy, t.objects.labels.labelPl, t.objects.labels.labelFc], ["Ist", "VJ", want, "Prognose"], `${p.name}/${t.id}`);
            assert.equal(t.objects.colors.variancePreset, "blueOrange", t.id);
            // Berichtseinheit nur für Größen: Quote (%) und 100-%-Anteile behalten den Standard des Visuals
            const sizeless = t.scale.unit === "%" || t.objects.chart?.stackNormalize === "pct100";
            assert.equal(t.objects.labels.displayUnits, sizeless ? undefined : "m", t.id);
        }
    }
    // Titel „wer“ des P&L kommt aus notation.entity
    assert.equal(tile("Waagrecht", "guv-12g").objects.titleBlock.unitLine, "Muster Holding · Konzern");
    // die Kacheln haben nichts ausdrücklich gesetzt, das der Notation widerspricht (Titel sind Inhalt)
    for (const r of applied.tiles) { assert.deepEqual(r.overrides.filter(o => !/^(ibcsTitle|titleBlock)$/.test(o.object)), [], `${r.pageName}/${r.id}`); }
});

// ---------------------------------------------------------------- 4. App und Bericht

function fakeApp() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-notation-spec-app-"));
    fs.mkdirSync(path.join(dir, "rayfin"), { recursive: true });
    fs.mkdirSync(path.join(dir, "packages/frontend/src/hooks"), { recursive: true });
    fs.writeFileSync(path.join(dir, "packages/frontend/src/hooks/use-semantic-model-query.ts"), "");
    fs.writeFileSync(path.join(dir, "rayfin/rayfin.yml"), "connectors:\n  - name: demo\n    type: fabric-semanticmodel\n");
    return dir;
}

/** Kopie eines Berichts, an das Showcase-Modell gehängt */
function reportCopy() {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dwg-notation-spec-pbip-")), "Test.Report");
    fs.cpSync(path.join(ROOT, "examples", "DWG GuV.Report"), dir, { recursive: true });
    const pbir = readJson(path.join(dir, "definition.pbir"));
    pbir.datasetReference.byPath.path = path.relative(dir, MODEL).split(path.sep).join("/");
    fs.writeFileSync(path.join(dir, "definition.pbir"), JSON.stringify(pbir, null, 2));
    return dir;
}

/** PBIR-Literal → JS-Wert, Objekte eines visual.json → { objekt: { eigenschaft: wert } } (wie notation/test/unit.mjs) */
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

await test("App und Bericht: generateAppPages und addPages ergeben dieselben objects je Kachel", async () => {
    const app = fakeApp();
    await generateAppPages({ appDir: app, spec: clone(spec), connector: "demo", model: MODEL });
    const appPage = name => {
        const ts = fs.readFileSync(path.join(app, "packages/frontend/src/dwg/pages", `${slug(name)}.ts`), "utf8");
        return JSON.parse(ts.slice(ts.indexOf("= ") + 2, ts.lastIndexOf(";")));
    };

    const dir = reportCopy();
    const { created } = addPages(dir, clone(spec));
    assert.deepEqual(created.map(c => c.name), spec.pages.map(p => p.name));

    let tiles = 0;
    for (const [pi, p] of spec.pages.entries()) {
        const page = appPage(p.name);
        assert.deepEqual(page.tiles.map(t => t.id), p.tiles.map(t => t.id), p.name);
        // App: scale steht in der Seiten-Spec, measure nicht
        assert.ok(page.tiles.every(t => t.measure === undefined), p.name);
        assert.deepEqual(Object.fromEntries(page.tiles.map(t => [t.id, t.scale.group])), GROUPS[p.name], p.name);
        const vdir = path.join(dir, "definition", "pages", created[pi].id, "visuals");
        const visuals = fs.readdirSync(vdir).map(v => readJson(path.join(vdir, v, "visual.json")))
            .filter(v => /^(chartKitchen|pnl)/i.test(v.visual?.visualType ?? "")).sort((a, b) => a.position.z - b.position.z);
        assert.equal(visuals.length, p.tiles.length, p.name);
        p.tiles.forEach((t, i) => {
            const direct = applied.spec.pages[pi].tiles[i];
            const appObjects = page.tiles[i].objects;
            assert.deepEqual(appObjects, direct.objects, `${p.name}/${t.id}: App gegen applyNotation`);
            assert.deepEqual(plainObjects(visuals[i].visual.objects), appObjects, `${p.name}/${t.id}: Bericht gegen App`);
            assert.ok(!JSON.stringify(visuals[i]).includes('"scale"'), `${p.name}/${t.id}: kein scale im Bericht`);
            tiles++;
        });
    }
    assert.equal(tiles, 16);
});

// ---------------------------------------------------------------- 5. Rendern

await test("Rendern: pbip/test/parity.mjs --app --spec specs/notation.json ohne Befunde", () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, "pbip", "test", "parity.mjs"), "--app", "--spec", SPEC_FILE], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /16 Kacheln aus notation\.json/);
    assert.match(r.stdout, /keine Befunde/);
});

console.log(`${n} Tests ok`);
