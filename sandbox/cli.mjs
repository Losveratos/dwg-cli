// dwg sandbox: synthetische Beispieldaten aus der Struktur eines Semantikmodells (TMDL) oder Gold-Lakehouse, damit
// Bericht und Modell mit KI entstehen, ohne echte Daten zu zeigen. Getauscht wird am Ende nur die Verbindung
// (dwg sandbox swap --to real), nie Daten. Vertrag: sandbox/DESIGN.md.
//
// Einstellungen kommen aus einem Objekt: Vorgaben, dann --config <datei> oder DWG_PROFILE (Ordner mit profile.json
// oder Datei; gelesen wird der Block "sandbox"), dann die Flags. So kann eine eigene CLI auf dwg (z. B. im Konzern)
// ihre Regeln mitbringen, ohne dass sie hier stehen.
import fs from "node:fs";
import path from "node:path";
import { args } from "../pbip/dwg-pbip.mjs";
import { readModelTree, allMeasures } from "../model/lib/read.mjs";
import { readSchemaFromTmdl, readSchemaFromLakehouse, readSchemaFromExport } from "./lib/schema.mjs";
import { scanMetadata, formatScan } from "./lib/scan.mjs";
import { proposeProfile } from "./lib/profile.mjs";
import { generate, writeOutput } from "./lib/generate.mjs";
import { checkData, formatCheck } from "./lib/check.mjs";
import { buildModel, writeModel } from "./lib/model.mjs";
import { swap, sandboxState, mask } from "./lib/swap.mjs";
import { planUp, formatUpPlan, runUp, formatUpResult } from "./lib/up.mjs";

export const HELP = `dwg sandbox · Bericht und Modell mit KI bauen, ohne echte Daten zu zeigen

  Ablauf: schema → scan → profile → generate → check → (model) → up → … arbeiten … → swap --to real → dwg deploy

  schema  (--model <X.SemanticModel> | --lakehouse <Workspace>/<Lakehouse> | --from-export <export.json>) --out <schema.json>
          Nur Struktur: Tabellen, Spalten, Typen, Schlüssel, Beziehungen, Measure-Namen und was die Measures
          brauchen (Summenspalten, Pflichtwerte in Filtern). Keine Ausdrücke, Server oder Beschreibungen.
          Lakehouse über fab table schema (angemeldete Fabric CLI); --from-export liest die Ausgabe von
          sandbox/notebook/schema_export.py (Notebook im Lakehouse, nur Metadaten)
  scan    --schema <schema.json> [--model <X.SemanticModel>] [--json] [--strict]
          Was Metadaten verraten könnten (Server, Pfade, E-Mails, Literale in DAX, RLS, PII-Spalten), bevor sie
          einer KI oder einem Repo gezeigt werden. Werte nur gekürzt. Exit 1 bei Rot (--strict: auch Gelb)
  profile --schema <schema.json> --out <profile.json> [--rows Tabelle=n …] [--from JJJJ-MM --to JJJJ-MM]
          [--actual-to JJJJ-MM] [--seed n] [--lang de|en]
          Vorschlag je Spalte (Rolle, Verteilung, Szenarien AC/PY/PL/FC). Prüfen, anpassen, ins Repo legen
  generate --schema <schema.json> --profile <profile.json> --out <ordner> [--model <X.SemanticModel>]
          CSV je Tabelle (tables/), dataset.mjs für Mini-DAX und dwg scale snapshot --data, control.json,
          _Sandbox.csv. Gleicher Seed, gleiche Daten. --model nimmt die Measures in dataset.mjs auf
  check   --schema <schema.json> --data <ordner> [--model <X.SemanticModel>] [--json]
          Schlüssel, Fremdschlüssel, Typen, Pflichtwerte, lückenloser Kalender, keine echt wirkenden Daten;
          mit --model jedes Measure einmal in Mini-DAX. Exit 1 bei Rot
  build   --model <X.SemanticModel> --out <ordner> [Optionen von profile] [--strict]
          schema, scan, profile, generate und check in einem Lauf; schreibt schema.json und profile.json in den
          Ordner (ein vorhandenes profile.json dort bleibt und wird genutzt). Abbruch bei rotem Scan
  model   --schema <schema.json> --out <X.SemanticModel> [--mode directlake|import] [--name <Name>] [--folder <ordner>]
          Semantikmodell (TMDL) aus dem Schema, wenn es noch keins gibt (Gold-Lakehouse): Tabellen, Beziehungen,
          Datumstabelle, Basis-Measures. Den Rest legt dwg model scaffold an
  up      --model <X.SemanticModel> --data <ordner> --workspace <ws> [--lakehouse <name>] [--allow-any-workspace]
          [--plan | --yes] [--json]
          Sandbox in Fabric: Lakehouse anlegen, CSV laden, Kopie des Modells auf das Sandbox-Lakehouse zeigen lassen
          und importieren. Ohne --yes nur der Plan. Nur in Workspaces mit „sandbox“ im Namen
  swap    --model <X.SemanticModel> --to sandbox|real [--endpoint <sql-endpunkt> --database <id>] [--folder <ordner>]
          [--workspace-id <id>]
          Am Ende: Verbindung tauschen. --to real hängt das Modell zurück auf die echte Quelle und entfernt die
          Kennzeichnung _Sandbox; danach wie gewohnt dwg deploy. Ändert nur das lokale TMDL
  status  --model <X.SemanticModel>   zeigt, ob das Modell gerade auf Sandbox oder echt steht

  Einstellungen: --config <datei.json> oder Umgebungsvariable DWG_PROFILE (Ordner mit profile.json oder Datei),
  Block "sandbox" (siehe sandbox/DESIGN.md, Abschnitt Einstellungen). Flags gehen vor.
`;

class UsageError extends Error {}

/** Vorgaben der Einstellungen (Block "sandbox") */
export const DEFAULTS = Object.freeze({
    data: { locale: "de", seed: 1882, from: null, to: null, actualTo: null, years: null, rows: {}, rowsPerFact: null, maxRows: 200000 },
    neverGenerateFrom: [],
    scan: { failOn: "red", allow: [] },
    model: { mode: "directlake" },
    up: { workspace: null, lakehouse: null, allowAnyWorkspace: false },
});

const isObj = v => v && typeof v === "object" && !Array.isArray(v);
function merge(a, b) {
    if (!isObj(b)) { return b === undefined ? a : b; }
    const out = { ...(isObj(a) ? a : {}) };
    for (const [k, v] of Object.entries(b)) { out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : v; }
    return out;
}

/** Einstellungsdatei finden: --config, sonst DWG_PROFILE; Ordner → profile.json; Block "sandbox" oder ganze Datei */
export function loadSettings(configArg, env = process.env) {
    const src = configArg ?? env.DWG_PROFILE;
    if (!src) { return { settings: merge(DEFAULTS, {}), source: null }; }
    let file = path.resolve(String(src));
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) { file = path.join(file, "profile.json"); }
    if (!fs.existsSync(file)) { throw new UsageError(`Einstellungen ${file} nicht gefunden (${configArg ? "--config" : "DWG_PROFILE"}).`); }
    let json;
    try { json = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new UsageError(`Einstellungen ${file}: kein gültiges JSON (${e.message}).`); }
    const block = isObj(json.sandbox) ? json.sandbox : json;
    return { settings: merge(DEFAULTS, normalize(block)), source: file };
}

/** Schreibweisen anderer Werkzeuge angleichen (locale de-DE → de) */
function normalize(s) {
    const out = merge({}, s);
    if (out.data?.locale) { out.data.locale = String(out.data.locale).slice(0, 2).toLowerCase(); }
    return out;
}

// ---------------------------------------------------------------- Flags

const one = (a, k) => {
    if (a[k] == null) { return undefined; }
    if (a[k] === true || Array.isArray(a[k])) { throw new UsageError(`--${k} braucht genau einen Wert.`); }
    return String(a[k]);
};
const flag = (a, k) => {
    if (a[k] == null) { return false; }
    if (a[k] !== true) { throw new UsageError(`--${k} hat keinen Wert („${a[k]}“).`); }
    return true;
};
const need = (a, k, what) => { const v = one(a, k); if (!v) { throw new UsageError(`--${k} fehlt${what ? ` (${what})` : ""}.`); } return v; };
function known(a, keys, cmd) {
    const all = [...keys, "config"];
    const bad = Object.keys(a).filter(k => k !== "_" && !all.includes(k));
    if (bad.length || a._.length) { throw new UsageError(`${[...bad.map(k => `--${k}`), ...a._].join(", ")} gibt es bei sandbox ${cmd} nicht (${all.map(k => `--${k}`).join(", ")}).`); }
}
const month = (v, k) => { if (v != null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) { throw new UsageError(`--${k} „${v}“: Format JJJJ-MM.`); } return v; };
const readJson = (file, what) => {
    if (!fs.existsSync(file)) { throw new UsageError(`${what} ${file} nicht gefunden.`); }
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new UsageError(`${what} ${file}: kein gültiges JSON (${e.message}).`); }
};
const writeJson = (file, obj) => { fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`); };
const modelDirOf = m => {
    if (!fs.existsSync(path.join(m, "definition", "tables"))) { throw new UsageError(`Kein TMDL-Modell unter ${m} (definition/tables fehlt).`); }
    return m;
};
const color = () => process.stdout.isTTY && !process.env.NO_COLOR;

/** Settings aus Datei und Flags für die Datenerzeugung */
function dataOptions(a, settings, schema) {
    const d = settings.data;
    const rows = { ...(d.rows ?? {}) };
    for (const r of [].concat(a.rows ?? []).filter(v => v !== true).flatMap(s => String(s).split(","))) {
        const m = /^(.+)=(\d+)$/.exec(r.trim());
        if (!m) { throw new UsageError(`--rows „${r}“: Form Tabelle=Zeilen.`); }
        rows[m[1]] = Number(m[2]);
    }
    if (d.rowsPerFact) { for (const t of schema.tables) { if (t.kind === "fact" && rows[t.name] == null) { rows[t.name] = d.rowsPerFact; } } }
    let from = month(one(a, "from"), "from") ?? d.from, to = month(one(a, "to"), "to") ?? d.to;
    if (!from && !to && d.years) { const y = new Date().getFullYear(); from = `${y - d.years + 1}-01`; to = `${y}-12`; }
    const seed = one(a, "seed") != null ? Number(one(a, "seed")) : d.seed;
    if (!Number.isInteger(seed)) { throw new UsageError(`--seed „${a.seed}“ ist keine ganze Zahl.`); }
    const lang = one(a, "lang") ?? d.locale;
    if (lang && !["de", "en"].includes(lang)) { throw new UsageError(`--lang ${lang}: de oder en.`); }
    return { rows, from: from ?? undefined, to: to ?? undefined, actualTo: month(one(a, "actual-to"), "actual-to") ?? d.actualTo ?? undefined, seed, lang, maxRows: d.maxRows };
}

/** 'T'[C] oder T[C] → [T, C] */
const refOf = s => { const m = /^'?(.*?)'?\[(.+)\]$/.exec(String(s).trim()); return m ? [m[1].replace(/''/g, "'"), m[2]] : null; };

/** neverGenerateFrom: Literale dieser Spalten fallen aus dem Schema (sie sollen weder einer KI noch dem Generator vorliegen) */
export function applyNeverToSchema(schema, never = []) {
    const refs = never.map(refOf).filter(Boolean);
    if (!refs.length || !schema.usage?.requiredValues) { return { schema, dropped: [] }; }
    const dropped = [];
    const keep = schema.usage.requiredValues.filter(r => {
        const hit = refs.some(([t, c]) => t === r.table && c === r.column);
        if (hit) { dropped.push(`'${r.table}'[${r.column}]`); }
        return !hit;
    });
    return { schema: { ...schema, usage: { ...schema.usage, requiredValues: keep } }, dropped };
}

/** neverGenerateFrom im Profil: Spalte bleibt leer (Schlüssel bleiben, mit Hinweis) */
export function applyNeverToProfile(profile, never = []) {
    const notes = [];
    for (const ref of never) {
        const r = refOf(ref);
        const col = r && profile.tables?.[r[0]]?.columns?.[r[1]];
        if (!col) { if (r) { notes.push(`neverGenerateFrom ${ref}: Spalte nicht im Profil.`); } continue; }
        if (col.role === "key" || col.role === "foreignKey") { notes.push(`neverGenerateFrom ${ref}: Schlüssel, bleibt synthetisch erzeugt.`); continue; }
        profile.tables[r[0]].columns[r[1]] = { role: "null", reason: "neverGenerateFrom" };
        notes.push(`neverGenerateFrom ${ref}: bleibt leer.`);
    }
    return notes;
}

/** Scan-Ergebnis mit Einstellungen: erlaubte Codes werden Hinweise */
function applyScanSettings(r, settings) {
    const allow = new Set(settings.scan?.allow ?? []);
    if (!allow.size) { return r; }
    const findings = r.findings.map(f => (allow.has(f.code) && f.level !== "info" ? { ...f, level: "info", text: `${f.text} (erlaubt per Einstellung)` } : f));
    const counts = { ...r.counts, red: 0, yellow: 0, info: 0 };
    for (const f of findings) { counts[f.level]++; }
    return { ...r, findings, counts };
}
const scanFails = (r, settings, strict) => r.counts.red > 0 || ((strict || settings.scan?.failOn === "yellow") && r.counts.yellow > 0);

const measuresOf = modelDir => Object.fromEntries(allMeasures(readModelTree(modelDir)).map(m => [m.name, m.expr]));

// ---------------------------------------------------------------- Befehle

async function cmdSchema(a, { settings }) {
    known(a, ["model", "lakehouse", "from-export", "out", "json"], "schema");
    const sources = ["model", "lakehouse", "from-export"].filter(k => a[k] != null);
    if (sources.length !== 1) { throw new UsageError("Genau eine Quelle: --model, --lakehouse oder --from-export."); }
    let schema;
    if (a.model) { schema = readSchemaFromTmdl(modelDirOf(one(a, "model"))); }
    else if (a.lakehouse) {
        const m = /^(.+?)(?:\.Workspace)?\/(.+?)(?:\.Lakehouse)?$/.exec(one(a, "lakehouse") ?? "");
        if (!m) { throw new UsageError("--lakehouse <Workspace>/<Lakehouse>."); }
        schema = await readSchemaFromLakehouse({ workspace: m[1], lakehouse: m[2] });
    } else { schema = readSchemaFromExport(readJson(one(a, "from-export"), "Export")); }
    const { schema: s, dropped } = applyNeverToSchema(schema, settings.neverGenerateFrom);
    const out = one(a, "out");
    if (out) { writeJson(out, s); }
    if (a.json || !out) { console.log(JSON.stringify(s, null, 2)); }
    if (out) {
        const rel = s.relationships.length, inf = s.relationships.filter(r => r.inferred).length;
        console.log(`schema.json: ${s.tables.length} Tabellen, ${rel} Beziehungen${inf ? ` (${inf} abgeleitet, bitte prüfen)` : ""}, ${s.measures.length} Measure-Namen → ${out}`);
        if (dropped.length) { console.log(`Ohne Pflichtwerte (neverGenerateFrom): ${dropped.join(", ")}`); }
    }
    return 0;
}

async function cmdScan(a, { settings }) {
    known(a, ["schema", "model", "json", "strict"], "scan");
    if (!a.schema && !a.model) { throw new UsageError("--schema oder --model fehlt."); }
    const schema = a.schema ? readJson(one(a, "schema"), "Schema") : null;
    const r = applyScanSettings(scanMetadata({ schema, modelDir: a.model ? modelDirOf(one(a, "model")) : null }), settings);
    console.log(a.json ? JSON.stringify(r, null, 2) : formatScan(r, { color: color() }));
    return scanFails(r, settings, flag(a, "strict")) ? 1 : 0;
}

async function cmdProfile(a, { settings }) {
    known(a, ["schema", "out", "rows", "from", "to", "actual-to", "seed", "lang", "json"], "profile");
    const schema = readJson(need(a, "schema"), "Schema");
    const { profile, notes } = proposeProfile(schema, dataOptions(a, settings, schema));
    notes.push(...applyNeverToProfile(profile, settings.neverGenerateFrom));
    const out = one(a, "out");
    if (out) { writeJson(out, profile); }
    if (a.json || !out) { console.log(JSON.stringify({ profile, notes }, null, 2)); return 0; }
    const tabs = Object.entries(profile.tables);
    console.log(`profile.json: ${tabs.length} Tabellen, Zeitraum ${profile.period?.from} bis ${profile.period?.to} (Ist bis ${profile.period?.actualTo}), Seed ${profile.seed} → ${out}`);
    for (const [n, t] of tabs) { console.log(`  ${n}: ${t.rows ?? "aus Kalender"} Zeilen`); }
    if (notes.length) { console.log("\nBitte prüfen:"); for (const n of notes) { console.log(`  · ${n}`); } }
    return 0;
}

async function cmdGenerate(a) {
    known(a, ["schema", "profile", "out", "model", "json"], "generate");
    const schema = readJson(need(a, "schema"), "Schema"), profile = readJson(need(a, "profile"), "Profil");
    const out = need(a, "out", "Ausgabeordner");
    const result = generate(schema, profile);
    const measures = a.model ? measuresOf(modelDirOf(one(a, "model"))) : {};
    const written = writeOutput(out, result, schema, { measures, profile });
    if (a.json) { console.log(JSON.stringify({ written, control: result.control }, null, 2)); return 0; }
    const rows = Object.values(result.tables).reduce((s, t) => s + t.rows.length, 0);
    console.log(`Synthetische Daten: ${Object.keys(result.tables).length} Tabellen, ${rows.toLocaleString("de-DE")} Zeilen → ${out}`);
    for (const n of result.control?.notes ?? []) { console.log(`  · ${n}`); }
    console.log(`Weiter: dwg sandbox check --schema ${one(a, "schema")} --data ${out}${a.model ? ` --model ${one(a, "model")}` : ""}`);
    return 0;
}

async function cmdCheck(a) {
    known(a, ["schema", "data", "model", "json"], "check");
    const schema = readJson(need(a, "schema"), "Schema");
    const r = await checkData({ schema, dataDir: need(a, "data"), modelDir: a.model ? modelDirOf(one(a, "model")) : null });
    console.log(a.json ? JSON.stringify(r, null, 2) : formatCheck(r, { color: color() }));
    return r.counts.red ? 1 : 0;
}

async function cmdBuild(a, ctx) {
    known(a, ["model", "out", "rows", "from", "to", "actual-to", "seed", "lang", "strict"], "build");
    const { settings } = ctx;
    const modelDir = modelDirOf(need(a, "model")), out = need(a, "out", "Ausgabeordner");
    fs.mkdirSync(out, { recursive: true });
    const { schema } = applyNeverToSchema(readSchemaFromTmdl(modelDir), settings.neverGenerateFrom);
    const schemaFile = path.join(out, "schema.json"), profileFile = path.join(out, "profile.json");
    writeJson(schemaFile, schema);
    console.log(`1 schema   ${schema.tables.length} Tabellen, ${schema.relationships.length} Beziehungen → ${schemaFile}`);
    const scan = applyScanSettings(scanMetadata({ schema, modelDir }), settings);
    console.log(`2 scan     ${scan.counts.red} rot, ${scan.counts.yellow} gelb, ${scan.counts.info} Hinweise`);
    if (scanFails(scan, settings, flag(a, "strict"))) {
        console.log(`\n${formatScan(scan, { color: color() })}`);
        console.log("Abbruch: erst die Befunde lösen oder per Einstellung scan.allow erlauben.");
        return 1;
    }
    let profile;
    if (fs.existsSync(profileFile)) {
        profile = readJson(profileFile, "Profil");
        console.log(`3 profile  vorhanden, genutzt: ${profileFile}`);
    } else {
        const p = proposeProfile(schema, dataOptions(a, settings, schema));
        p.notes.push(...applyNeverToProfile(p.profile, settings.neverGenerateFrom));
        profile = p.profile;
        writeJson(profileFile, profile);
        console.log(`3 profile  Vorschlag → ${profileFile}${p.notes.length ? ` (${p.notes.length} Punkte zum Prüfen, dwg sandbox profile zeigt sie)` : ""}`);
    }
    const result = generate(schema, profile);
    writeOutput(out, result, schema, { measures: measuresOf(modelDir), profile });
    const rows = Object.values(result.tables).reduce((s, t) => s + t.rows.length, 0);
    console.log(`4 generate ${Object.keys(result.tables).length} Tabellen, ${rows.toLocaleString("de-DE")} Zeilen → ${out}`);
    const r = await checkData({ schema, dataDir: out, modelDir });
    console.log(`5 check    ${r.counts.red} rot, ${r.counts.yellow} gelb, Measures mit Wert ${r.counts.measuresWithValue} von ${r.counts.measures}`);
    if (r.counts.red || r.counts.yellow) { console.log(`\n${formatCheck(r, { color: color() })}`); }
    return r.counts.red ? 1 : 0;
}

async function cmdModel(a, { settings }) {
    known(a, ["schema", "out", "mode", "name", "folder", "force"], "model");
    const schema = readJson(need(a, "schema"), "Schema");
    const out = need(a, "out", "<Name>.SemanticModel");
    const mode = one(a, "mode") ?? settings.model?.mode ?? "directlake";
    if (!["directlake", "import"].includes(mode)) { throw new UsageError(`--mode ${mode}: directlake oder import.`); }
    const name = one(a, "name") ?? path.basename(out).replace(/\.SemanticModel$/i, "");
    const { files, notes } = buildModel(schema, { name, mode, folder: one(a, "folder") });
    writeModel(out, files, { force: flag(a, "force") });
    console.log(`Semantikmodell (${mode === "import" ? "Import aus CSV" : "Direct Lake"}): ${Object.keys(files).length} Dateien → ${out}`);
    for (const n of notes) { console.log(`  · ${n}`); }
    return 0;
}

async function cmdUp(a, { settings }) {
    known(a, ["model", "data", "workspace", "lakehouse", "name", "allow-any-workspace", "plan", "yes", "json"], "up");
    if (a.plan && a.yes) { throw new UsageError("--plan und --yes schließen sich aus."); }
    const plan = planUp({
        modelDir: modelDirOf(need(a, "model")), dataDir: need(a, "data"),
        workspace: one(a, "workspace") ?? settings.up?.workspace, lakehouse: one(a, "lakehouse") ?? settings.up?.lakehouse ?? undefined,
        name: one(a, "name"), allowAnyWorkspace: flag(a, "allow-any-workspace") || Boolean(settings.up?.allowAnyWorkspace),
    });
    if (!a.yes) {
        console.log(a.json ? JSON.stringify(plan, null, 2) : formatUpPlan(plan));
        return plan.problems.length ? 1 : 0;
    }
    if (plan.problems.length) { console.log(formatUpPlan(plan, { yes: true })); return 1; }
    const r = await runUp(plan, { log: a.json ? () => {} : console.log });
    console.log(a.json ? JSON.stringify(r, null, 2) : formatUpResult(r));
    return r.ok ? 0 : 1;
}

async function cmdSwap(a) {
    known(a, ["model", "to", "endpoint", "database", "workspace-id", "folder", "json"], "swap");
    const r = swap({ modelDir: modelDirOf(need(a, "model")), to: need(a, "to", "sandbox oder real"),
        endpoint: one(a, "endpoint"), database: one(a, "database"), workspaceId: one(a, "workspace-id"), folder: one(a, "folder") });
    if (a.json) { console.log(JSON.stringify(r, null, 2)); return 0; }
    const to = one(a, "to");
    console.log(r.changed.length ? `Verbindung auf ${to === "real" ? "die echte Quelle" : "die Sandbox"} getauscht (${r.mode}): ${r.changed.join(", ")}` : `Steht schon auf ${to}, nichts geändert.`);
    for (const n of r.notes) { console.log(`  · ${n}`); }
    if (to === "real" && r.changed.length) { console.log("Weiter: dwg model check, dann dwg deploy."); }
    return 0;
}

async function cmdStatus(a) {
    known(a, ["model", "json"], "status");
    const s = sandboxState(modelDirOf(need(a, "model")));
    if (a.json) { console.log(JSON.stringify(s, null, 2)); return 0; }
    console.log(s.target === "sandbox" || s.marked ? `Sandbox (${s.mode ?? "?"}): synthetische Daten, Kennzeichnung _Sandbox ${s.marked ? "vorhanden" : "fehlt"}. Zurück mit dwg sandbox swap --to real.` : "Echte Verbindung, keine Kennzeichnung _Sandbox.");
    return 0;
}

const COMMANDS = { schema: cmdSchema, scan: cmdScan, profile: cmdProfile, generate: cmdGenerate, check: cmdCheck, build: cmdBuild, model: cmdModel, up: cmdUp, swap: cmdSwap, status: cmdStatus };

/** dwg sandbox <befehl> …; settings: Objekt statt Datei (für eigene CLIs auf dwg) */
export async function main(argv, { settings: given } = {}) {
    const [sub, ...rest] = argv;
    try {
        const fn = COMMANDS[sub];
        if (!fn) { console.log(HELP); return sub && sub !== "help" ? 2 : 0; }
        const a = args(rest);
        const { settings, source } = given ? { settings: merge(DEFAULTS, normalize(given)), source: "Objekt" } : loadSettings(one(a, "config"));
        if (source && !a.json) { console.error(`Einstellungen: ${source === "Objekt" ? "vom Aufrufer" : source}`); }
        return await fn(a, { settings });
    } catch (e) {
        console.error(`Fehler: ${e.message}`);
        return e instanceof UsageError ? 2 : 1;
    }
}

export { mask };
