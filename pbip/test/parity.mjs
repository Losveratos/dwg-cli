// Paritätstest Power BI gegen App: rendert jede ChartKitchen- und P&L-Kachel eines erzeugten Berichts so, wie
// Power BI sie dem Visual übergibt, und prüft die Fehlerbilder, die es im Dienst gab (21.10.2026), in der App aber nicht.
// Was Power BI anders macht als die App und hier nachgestellt wird:
//   1. Projektionen mit `active` (Drill-Zustand): Hat eine Rolle mit mehreren Feldern aktive Projektionen, fragt Power BI
//      nur diese ab, auch bei Visuals ohne drilldown-Capability (P&L `levels`: sonst kommt nur L1 an).
//   2. Anzeigename: `displayName` der Projektion, sonst der Name im Modell. Die App nimmt `displayNames` der Spec.
//   3. Format: Power BI gibt den Formatstring des Measures aus dem TMDL mit. Die App bekommt ihn seit 24.11.2026 auch
//      (`dwg app page --model` schreibt ihn in die Seiten-Spec, tileFormats); `formats` der Kachel geht dort vor.
//   4. Viewport: Kachel minus Innenabstand und Rahmen des Visual-Containers (visualContainerObjects, sonst Theme;
//      Fluent2: 16/14/16/16 px). Die App zieht 8 px Innenabstand und 1 px Rand ab.
// Daten: Mini-DAX auf dem Showcase-Datensatz (wie showcase-spec.mjs), Filter aus Slicer-Startauswahl, Seiten- und
// Visual-Filtern des Berichts.
//
//   node pbip/test/parity.mjs [--report <*.Report>] [--only T03A,C12] [--app]
//   --app: dieselben Prüfungen unter App-Bedingungen (Spec statt PBIP), muss immer grün sein.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createEngine } from "../../app/test/minidax.mjs";
import { readModel } from "../lib/tmdl.mjs";
import { modelDirOf } from "../lib/report.mjs";
import { reportJobs } from "../lib/jobs.mjs";
import { openHarness, markElement } from "../lib/harness.mjs";
import { tileFormats } from "../../app/lib/app.mjs";
import { applyNotation } from "../../notation/lib/apply.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DWG = path.resolve(HERE, "../..");
const ROOT = DWG;
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const REPORT = path.resolve(arg("report", path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.Report")));
const SPEC = path.resolve(arg("spec", path.join(DWG, "specs", "showcase.json")));
const ONLY = arg("only") ? new Set(arg("only").split(",")) : null;
const APP_MODE = process.argv.includes("--app");
const OUT = path.join(HERE, "out", APP_MODE ? "parity-app" : "parity");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const { daxQuery, ROLES, readScale, tileAxes } = await import(pathToFileURL(path.join(DWG, "visuals", "dist", "dwg-visuals.js")).href);
const { model: data } = await import(pathToFileURL(path.join(DWG, "app", "test", "datasets", "showcase.mjs")).href);
const engine = createEngine(data);
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const model = readModel(modelDirOf(REPORT));

// ---------------------------------------------------------------- Kacheln einsammeln
const jobs = [];
if (APP_MODE) {
    // Objekte nach applyNotation, wie generateAppPages sie in die Seiten-Spec schreibt (ohne Notation dieselbe Spec)
    const spec = applyNotation(readJson(SPEC), loadCatalog(), model).spec;
    const slicerDefaults = (spec.slicers ?? []).filter(s => s.default?.length).map(s => ({ column: s.column, values: s.default }));
    for (const page of spec.pages) {
        if (ONLY && !ONLY.has(page.template)) { continue; }
        for (const tile of page.tiles) {
            const q = daxQuery(tile.visual, tile.bindings, {
                filters: [...slicerDefaults, ...(page.filters ?? []), ...(tile.filters ?? [])], sortBy: tile.sortBy, showItemsWithNoData: tile.showItemsWithNoData,
            });
            // App-Kachel: 8 px Innenabstand (p-200) und 1 px Rand
            jobs.push({ page: page.template, tile: tile.id, visual: tile.visual, table: engine.query(q.query), bindings: q.bindings,
                objects: tile.objects ?? {}, displayNames: { ...q.displayNames, ...tile.displayNames }, formats: tileFormats(tile, model, ROLES[tile.visual]) ?? {},
                levels: [].concat(tile.bindings.levels ?? []), roles: Object.keys(tile.bindings),
                width: tile.rect[2] - 18, height: tile.rect[3] - 18 });
        }
    }
} else {
    // Bericht-Measures der Skala (reportExtensions.json) rechnet reportJobs nach: f · R im Startkontext
    jobs.push(...reportJobs(REPORT, { model, engine, daxQuery, only: ONLY }));
}

// ---------------------------------------------------------------- im Browser rendern
fs.writeFileSync(path.join(OUT, "jobs.json"), JSON.stringify(jobs));
const harness = await openHarness();
const seen = await harness.render(jobs);
await harness.screenshot(path.join(OUT, "alle.png"));
const errors = harness.errors;
await harness.close();

// ---------------------------------------------------------------- Prüfungen je Befund
const byKey = new Map(seen.map(s => [s.key, s]));
const failures = [];
const fail = (job, msg) => failures.push(`${job.page}/${job.tile}: ${msg}`);
const distinct = r => {
    const m = /^'(.+)'\[(.+)\]$/.exec(r), t = data.tables[m[1]];
    return [...new Set(t.rows.map(x => x[t.columns.indexOf(m[2])]).filter(v => v != null && v !== ""))];
};
const L1 = distinct("'Konto'[L1]");
// oberste Ebene der Kachel (GuV: Konto, Bilanz und Cashflow: ihre eigenen Kontentabellen)
const topLevel = job => (job.levels.length ? distinct(job.levels[0]) : L1);
for (const job of jobs) {
    const s = byKey.get(`${job.page}/${job.tile}`);
    if (!s) { fail(job, "nicht gerendert"); continue; }
    if (s.error) { fail(job, `Fehler ${s.error}`); }
    const all = s.texts.join(" | ");
    if (job.visual === "pnl") {
        // Befund 1: Formelzeilen finden ihre Bezugszeilen, L1-Gruppen sind da
        const bad = s.texts.filter(t => /unbekannte Referenz|unknown reference/.test(t));
        if (bad.length) { fail(job, `Formelfehler: ${bad[0]}`); }
        // Ansicht Baum (11A, state.uiState): keine Tabellenzeilen, sondern eine Karte je Konto mit einer Säule je Periode;
        // geprüft wird, dass jede Karte ankommt (Periodenbeschriftung der ersten Periode einmal je Konto)
        const tree = /"view"\s*:\s*"tree"/.test(job.objects.state?.uiState ?? "");
        if (tree) {
            const col = n => job.table.columns.findIndex(c => (c.name ?? c) === n);
            const acc = col(job.bindings.account), per = col(job.bindings.period);
            const accounts = new Set(job.table.rows.map(r => r[acc])).size;
            const first = [...new Set(job.table.rows.map(r => r[per]).filter(v => v != null))].map(String).sort()[0];
            const cards = s.texts.filter(t => t === first).length;
            if (cards < accounts) { fail(job, `Baum: ${cards} Karten mit Periode ${first}, ${accounts} Konten`); }
        } else if (job.roles.includes("account") && !topLevel(job).filter(n => s.texts.includes(n)).length) { fail(job, "keine L1-Gruppenzeile"); }
        // Befund 2: die unterste Ebene kommt an (Werte, die es auf der obersten nicht gibt: Region, Kunde)
        if (job.levels.length >= 2 && !job.roles.includes("account")) {
            const top = new Set(distinct(job.levels[0]));
            const lower = distinct(job.levels.at(-1)).filter(n => !top.has(n));
            if (!lower.some(n => s.texts.includes(n))) { fail(job, `nur die oberste Ebene ${job.levels[0]}, nichts aus ${job.levels.at(-1)}`); }
        }
        // Befund 3 (12G): Δ-Spalte nicht still vergrößert, wenn die Spec feste Maxima setzt
        const mag = s.texts.find(t => /^Δ\S+ ×\d/.test(t));
        if (job.objects.numbers?.fixedVarMax && (s.scaleMag || mag)) { fail(job, `Δ-Spalte mit Lupe trotz fixedVarMax („${mag}“)`); }
    } else {
        // Befund 3: kein doppeltes Vorzeichen, keine Achsentitel „AC (AC)“, Karten mit ΔPL und ΔPY
        const dbl = s.texts.find(t => /^\+\+|\+\+\d/.test(t));
        if (dbl) { fail(job, `doppeltes Vorzeichen „${dbl}“`); }
        if (/\bAC \(AC\)/.test(all)) { fail(job, "Achsentitel „AC (AC)“"); }
        if (job.objects.chart?.orientation === "cards" && job.roles.includes("plan") && job.roles.includes("previousYear")) {
            const py = s.texts.filter(t => t === "ΔPY").length, pl = s.texts.filter(t => t === "ΔPL").length;
            if (!py || !pl) { fail(job, `Karten nur mit ${py ? "ΔPY" : "ΔPL"} (ΔPY ${py}×, ΔPL ${pl}×)`); }
        }
    }
    // Befund 4 (24.11.2026, C14): Zahlen ohne Tausendertrennzeichen (8978 statt 8.978). Power BI formatiert mit dem
    // Formatstring des Measures (#,##0 → 8.978 unter de-DE); fehlt er, gruppiert das Visual nicht. Ausgenommen sind
    // Werte der gruppierenden Spalten (Kategorien) und Jahreszahlen.
    const groupVals = new Set();
    job.table.columns.forEach((c, i) => {
        if (!/^\[.*\]$/.test(c.name ?? c)) { job.table.rows.forEach(r => groupVals.add(String(r[i]))); }
    });
    const flat = s.texts.find(t => /^[+−-]?\d{4,}([.,]\d+)?\s?%?$/.test(t) && !/^(19|20)\d\d$/.test(t) && !groupVals.has(t));
    if (flat) { fail(job, `Zahl ohne Tausendertrennzeichen „${flat}“ (Formatstring des Measures fehlt?)`); }
}
// Befund 5 (Paket 2.5b): Kacheln mit Bericht-Measure der Skala (scaleMax) zeichnen je Gruppe gleiche px je Einheit,
// höchstens 1 px über die Basis-Achse, wo der Snapshot konvergiert ist (sonst stehen Fall 5/6 in der Begleitdatei)
const scaleGroups = new Map();
for (const job of jobs) {
    const sm = job.scale?.scaleMax;
    if (!sm?.note?.converged) { continue; }
    const axis = tileAxes(readScale({ querySelectorAll: () => (byKey.get(`${job.page}/${job.tile}`)?.marks ?? []).map(markElement) })).base;
    const key = `${sm.note.page}|${sm.note.group}`;
    if (!scaleGroups.has(key)) { scaleGroups.set(key, []); }
    scaleGroups.get(key).push({ job, axis, note: sm.note });
}
for (const list of scaleGroups.values()) {
    const ok = list.filter(m => m.axis?.len > 0 && m.axis.max - (m.axis.min ?? 0) > 0);
    for (const m of list.filter(x => !ok.includes(x))) { fail(m.job, `Skala ${m.note.group}: keine Skalenmarke (K3) zum Nachmessen`); }
    if (ok.length < 2) { continue; }
    const sOf = m => m.axis.len / (m.axis.max - (m.axis.min ?? 0));
    const s = Math.min(...ok.map(sOf));
    for (const m of ok) {
        const dev = (sOf(m) - s) * (m.axis.max - (m.axis.min ?? 0));
        if (dev > 1) { fail(m.job, `Skala ${m.note.group} (${m.note.tile}): ${dev.toFixed(1)} px über die Achse neben der Gruppe (Bericht-Measure scaleMax)`); }
    }
}
fs.writeFileSync(path.join(OUT, "texts.json"), JSON.stringify(seen, null, 1));
for (const e of errors) { failures.push(`Seitenfehler: ${e}`); }
console.log(`${APP_MODE ? "App" : "Power BI"} · ${jobs.length} Kacheln aus ${APP_MODE ? path.basename(SPEC) : path.basename(REPORT)}`);
for (const f of failures) { console.log(`  FAIL ${f}`); }
console.log(failures.length ? `${failures.length} Befund(e)` : "  ok  keine Befunde");
process.exitCode = failures.length ? 1 : 0;
