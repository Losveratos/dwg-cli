// Lauf der gemeinsamen Skala in Power BI für specs/notation.json (Paket 2.5b): Snapshot im Paritäts-Harness,
// `pbip pages` mit Begleitdatei in einen Wegwerf-Bericht (pbip/test/out/scale), dwg validate, dann den Bericht so
// rendern, wie Power BI ihn übergibt (Bericht-Measures für scaleMax/scaleVarMax, nachgerechnet als f · R) und
// nachmessen: wo der Snapshot konvergiert, gleiche px je Einheit in der Gruppe (≤ 1 px über die Achse); überall
// dieselben Abweichungen wie im Snapshot (die Bindung über Bericht-Measures zeichnet wie die Injektion). Gruppen mit
// Fall 5/6 sind erwartete Befunde und werden ausgegeben. Zum Schluss pbip/test/parity.mjs auf den Bericht.
//
//   node pbip/test/scale-run.mjs [--spec specs/notation.json]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { snapshot, DEFAULTS } from "../lib/snapshot.mjs";
import { addPages, newReport, registerVisual } from "../lib/report.mjs";
import { readModel } from "../lib/tmdl.mjs";
import { readScaleFile } from "../lib/scale.mjs";
import { reportJobs } from "../lib/jobs.mjs";
import { openHarness, markElement } from "../lib/harness.mjs";
import { createEngine } from "../../app/test/minidax.mjs";
import { readSpec } from "../../templates/lib/readspec.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const SPEC = path.resolve(arg("spec", path.join(ROOT, "specs", "notation.json")));
const OUT = path.join(HERE, "out", "scale");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const { daxQuery, readScale, tileAxes } = await import(pathToFileURL(path.join(ROOT, "visuals", "dist", "dwg-visuals.js")).href);
const { model: data } = await import(pathToFileURL(DEFAULTS.data).href);
const engine = createEngine(data);

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };
const rel = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

// 1. Snapshot (Wegwerf-Bericht aus der Spec)
const scaleFile = path.join(OUT, `${path.basename(SPEC, ".json")}.scale.json`);
const snap = await snapshot({ specFile: SPEC, out: scaleFile });
const spec = readSpec(SPEC);

await test("Snapshot: jede Seite der Spec, Gruppen ab zwei Kacheln, Faktoren und Befunde je Gruppe", () => {
    assert.equal(snap.version, 1);
    assert.match(snap.stand, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(snap.pages.length, spec.pages.length);
    assert.deepEqual(readScaleFile(scaleFile).pages.map(p => p.page), snap.pages.map(p => p.page));
    let groups = 0;
    for (const p of snap.pages) {
        for (const g of p.groups) {
            groups++;
            assert.ok(Object.keys(g.tiles).length >= 2, `${p.page} ${g.group}`);
            assert.ok(g.r > 0 && g.s > 0 && g.measures >= 1 && g.measures <= snap.harness.maxMeasures);
            for (const [id, t] of Object.entries(g.tiles)) {
                assert.match(t.fingerprint, /^[0-9a-f]{16}$/);
                if (!t.fixed) { assert.ok(t.factor > 0, `${p.page}/${id}: Faktor`); assert.ok(rel(t.factor * g.r, t.max)); }
            }
            assert.equal(g.converged, g.problems.length === 0);
            for (const x of g.problems) { assert.ok([5, 6].includes(x.case), x.text); }
        }
    }
    assert.ok(groups >= 1);
    assert.ok(snap.pages.some(p => p.groups.some(g => g.converged)), "mindestens eine Gruppe konvergiert");
    // feste Erwartung je Seite (Stand ChartKitchen 1.60, P&L 1.10): „Negative Werte“ konvergiert; überall sonst ist die
    // Basis gleich und es bleiben nur Befunde an der Δ-Achse, an Lupe oder Pfad, außer dem bekannten Lupensprung der
    // Umsatzkachel auf „Skala je Einheit“. Ein neuer Basis-Befund ist ein Fehler, ein verschwundener auch (dann Liste anpassen).
    const byPage = Object.fromEntries(snap.pages.map(p => [p.page, p.groups]));
    assert.ok(byPage["Negative Werte"]?.every(g => g.converged), "Negative Werte konvergiert");
    const baseProblems = snap.pages.flatMap(p => p.groups.flatMap(g => g.problems.filter(x => x.axis === "base").map(x => `${p.page}/${x.tile}`)));
    assert.deepEqual(baseProblems.sort(), ["Skala je Einheit/umsatz"], `Basis-Befunde: ${baseProblems.join(", ")}`);
    assert.equal(snap.findings.length, snap.pages.flatMap(p => p.groups.flatMap(g => g.problems)).length);
});

// 2. Wegwerf-Bericht mit Bindung
const REPORT = path.join(OUT, "Notation.Report");
newReport({ out: REPORT, name: "Notation", modelDir: DEFAULTS.model, template: DEFAULTS.template });
for (const f of fs.readdirSync(DEFAULTS.pbiviz).filter(f => f.endsWith(".pbiviz"))) { registerVisual(REPORT, path.join(DEFAULTS.pbiviz, f)); }
const pages = addPages(REPORT, spec, { scale: readScaleFile(scaleFile) });
const bound = snap.pages.flatMap(p => p.groups.flatMap(g => Object.values(g.tiles))).reduce((s, t) => s + (t.factor > 0 ? 1 : 0) + (t.varFactor > 0 ? 1 : 0), 0);

await test("pbip pages bindet je Kachel ein Bericht-Measure je Rolle, dwg validate ist grün", () => {
    assert.equal(pages.scaleMeasures, bound);
    assert.deepEqual(pages.warnings.filter(w => w.startsWith("Skala")), []);
    const r = spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "validate", REPORT], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
});

// 3. Bericht wie Power BI rendern und nachmessen
const model = readModel(DEFAULTS.model);
const jobs = reportJobs(REPORT, { model, engine, daxQuery });
const harness = await openHarness();
const seen = new Map((await harness.render(jobs)).map(s => [s.key, s]));
await harness.close();

await test("Bericht-Measures im Harness: R wie im Snapshot, gleiche px je Einheit wo konvergiert, sonst dieselben Abweichungen", () => {
    const expected = [];
    for (const p of snap.pages) {
        for (const g of p.groups) {
            const members = jobs.filter(j => j.scale?.scaleMax?.note?.page === p.page && j.scale.scaleMax.note.group === g.group);
            assert.equal(members.length, Object.values(g.tiles).filter(t => t.factor > 0).length, `${p.page} ${g.group}`);
            for (const j of members) {
                const note = j.scale.scaleMax.note;
                const t = g.tiles[note.tile];
                assert.ok(rel(j.scale.scaleMax.r, g.r), `${p.page}/${note.tile}: R ${j.scale.scaleMax.r} statt ${g.r}`);
                const axes = tileAxes(readScale({ querySelectorAll: () => (seen.get(`${j.page}/${j.tile}`)?.marks ?? []).map(markElement) }));
                assert.ok(axes.base, `${p.page}/${note.tile}: keine Skalenmarke`);
                const dev = Math.abs(axes.base.len - (axes.base.max - (axes.base.min ?? 0)) * g.s);
                assert.ok(Math.abs(dev - t.devPx) <= 0.5, `${p.page}/${note.tile}: ${dev.toFixed(2)} px statt ${t.devPx} px wie im Snapshot`);
                if (g.converged) { assert.ok(dev <= 1, `${p.page}/${note.tile}: ${dev.toFixed(2)} px über die Achse`); }
            }
            for (const x of g.problems) { expected.push(`${p.page} · ${g.group} · ${x.tile}: Fall ${x.case}, ${x.text}`); }
        }
    }
    console.log(`       erwartete Befunde (${expected.length}):`);
    for (const e of expected) { console.log(`         ${e}`); }
});

await test("Snapshot über den gebundenen Bericht (--report) ergibt dieselben Faktoren", async () => {
    const again = await snapshot({ specFile: SPEC, reportDir: REPORT, out: null });
    for (const p of snap.pages) {
        const q = again.pages.find(x => x.page === p.page);
        for (const g of p.groups) {
            const h = q.groups.find(x => x.group === g.group);
            assert.ok(rel(h.r, g.r));
            for (const [id, t] of Object.entries(g.tiles)) {
                assert.ok(t.factor == null ? h.tiles[id].factor == null : Math.abs(h.tiles[id].factor / t.factor - 1) < 1e-6, `${p.page}/${id}`);
            }
        }
    }
});

await test("parity.mjs auf den gebundenen Bericht ist grün (Befund 5: Skala je Einheit)", () => {
    const r = spawnSync(process.execPath, [path.join(HERE, "parity.mjs"), "--report", REPORT], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
});

console.log(`pbip scale-run: ${n} Tests grün (Begleitdatei ${path.relative(ROOT, scaleFile)})`);
