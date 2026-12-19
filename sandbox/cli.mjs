// dwg sandbox: synthetische Beispieldaten aus der Struktur eines Semantikmodells (TMDL) oder Gold-Lakehouse, damit
// Bericht und Modell mit KI entstehen, ohne echte Daten zu zeigen. Getauscht wird am Ende nur die Verbindung
// (dwg sandbox swap --to real), nie Daten. Vertrag: sandbox/DESIGN.md.
//
// Einstellungen in Schichten: Vorgaben, dann DWG_PROFILE (Ordner mit dwg-profile.json, Rückfall profile.json nur mit
// Block "sandbox") oder das Objekt von main(argv, { settings }), dann --config <datei>, dann die Flags. Gelesen wird
// der Block "sandbox" (unbekannte Schlüssel → Exit 2); "locked" neben "sandbox" sperrt Pfade, die --config und Flags
// nicht lockern dürfen. So kann eine eigene CLI auf dwg (z. B. im Konzern) ihre Regeln mitbringen.
import fs from "node:fs";
import path from "node:path";
import { args } from "../pbip/dwg-pbip.mjs";
import { readModelTree, allMeasures } from "../model/lib/read.mjs";
import { runnerFromEnv } from "../deploy/lib/deploy.mjs";
import { UsageError } from "./lib/errors.mjs";
import { readSchemaFromTmdl, readSchemaFromLakehouse, readSchemaFromExport, resolveNeverGenerate, applyNeverToSchema, requiredSummary } from "./lib/schema.mjs";
import { scanMetadata, formatScan, applyScanSettings, readApproved, approvalFile } from "./lib/scan.mjs";
import { proposeProfile, applyNeverToProfile as neverToProfile, neverConflicts } from "./lib/profile.mjs";
import { generate, writeOutput } from "./lib/generate.mjs";
import { checkData, formatCheck } from "./lib/check.mjs";
import { buildModel, writeModel } from "./lib/model.mjs";
import { swap, sandboxState, mask } from "./lib/swap.mjs";
import { planUp, formatUpPlan, runUp, formatUpResult } from "./lib/up.mjs";
import { planPromote, formatPromotePlan, runPromote, formatPromoteResult } from "./lib/promote.mjs";
import { doctor, formatDoctor } from "./lib/doctor.mjs";

export const HELP = `dwg sandbox · Bericht und Modell mit KI bauen, ohne echte Daten zu zeigen
  Synthetische Daten; Pflichtwerte aus DAX (Filterwerte der Measures) sind Metadaten des Modells und kommen vor.

  Ablauf: doctor → build (schema, scan, profile, generate, check) → (model) → up → … mit KI arbeiten …
          → swap --to real → promote (Modell) → dwg deploy (Bericht)

  schema  (--model <X.SemanticModel> | --lakehouse <Workspace>/<Lakehouse> | --from-export <export.json>) --out <schema.json> [--json]
          Nur Struktur: Tabellen, Spalten, Typen, Schlüssel, Beziehungen, Measure-Namen und was die Measures
          brauchen (Summenspalten, Pflichtwerte in Filtern). Keine Ausdrücke, Server oder Beschreibungen, aber die
          Pflichtwerte sind Literale aus DAX: vor dem Teilen dwg sandbox scan. --json gibt das Schema aus.
          Lakehouse über fab table schema (angemeldete Fabric CLI); --from-export liest die Ausgabe von
          sandbox/notebook/schema_export.py (Notebook im Lakehouse, nur Metadaten)
  scan    --schema <schema.json> [--model <X.SemanticModel>] [--report <X.Report>] [--json] [--strict]
          [--write-approval <datei>]
          Was Metadaten verraten könnten (Server, Datenbanken, Pfade, E-Mails, Literale, RLS, PII-Spalten,
          Datenkopien), bevor sie einer KI oder einem Repo gezeigt werden. Werte nur gekürzt. Jedes Literal aus DAX,
          M, Berichtsfiltern und Pflichtwerten ist gelb, bis es freigegeben ist: --write-approval schreibt die offenen
          Werte in eine Datei; der Mensch kürzt sie und trägt sie als scan.approved ein. Exit 1 bei Rot (--strict: auch Gelb)
  profile --schema <schema.json> --out <profile.json> [--rows Tabelle=n …] [--from JJJJ-MM --to JJJJ-MM]
          [--actual-to JJJJ-MM] [--seed n] [--lang de|en] [--json]
          Vorschlag je Spalte (Rolle, Verteilung, Szenarien AC/PY/PL/FC). Prüfen, anpassen, ins Repo legen.
          Ohne --from/--to kommt der Zeitraum aus dem heutigen Datum: für gleiche Daten profile.json speichern
  generate --schema <schema.json> --profile <profile.json> --out <ordner> [--model <X.SemanticModel>] [--json]
          CSV je Tabelle (tables/), dataset.mjs für Mini-DAX und dwg scale snapshot --data, control.json (mit
          Prüfsummen der CSV), _Sandbox.csv. Gleicher Seed, gleiche Daten. --model nimmt die Measures in dataset.mjs
          auf (ohne Kommentare, Literale gesperrter Spalten ersetzt)
  check   --schema <schema.json> --data <ordner> [--model <X.SemanticModel>] [--json]
          Schlüssel, Fremdschlüssel, Typen, Pflichtwerte, lückenloser Kalender, keine echt wirkenden Daten,
          gesperrte Spalten (neverGenerateFrom); mit --model jedes Measure einmal in Mini-DAX. Exit 1 bei Rot
  build   --model <X.SemanticModel> --out <ordner> [Optionen von profile] [--strict] [--json]
          scan, schema, profile, generate und check in einem Lauf; schreibt schema.json erst nach dem Scan und
          profile.json in den Ordner (ein vorhandenes profile.json bleibt, wird gegen neverGenerateFrom geprüft und
          genutzt). Abbruch bei rotem Scan, dann ohne Dateien. --json: Zusammenfassung als JSON
  model   --schema <schema.json> --out <X.SemanticModel> [--mode directlake|import] [--name <Name>] [--folder <ordner>]
          [--force]
          Semantikmodell (TMDL) aus dem Schema, wenn es noch keins gibt (Gold-Lakehouse): Tabellen, Beziehungen,
          Datumstabelle, Basis-Measures. Den Rest legt dwg model scaffold an. --force überschreibt einen Ordner
  up      --model <X.SemanticModel> --data <ordner> --workspace <ws> [--lakehouse <name>] [--name <Modellname>]
          [--allow-any-workspace] [--swap-local] [--workspace-pattern <regex>] [--plan | --yes] [--json]
          Sandbox in Fabric: Lakehouse anlegen, CSV laden, Kopie des Modells auf das Sandbox-Lakehouse zeigen lassen
          und importieren (--name: Name des Modells im Workspace). Ohne --yes nur der Plan. Nur in Workspaces mit
          „sandbox“ im Namen
  swap    --model <X.SemanticModel> --to sandbox|real [--endpoint <sql-endpunkt> --database <id>] [--folder <ordner>]
          [--workspace-id <id>]
          Am Ende: Verbindung tauschen. --to real hängt das Modell zurück auf die echte Quelle und entfernt die
          Kennzeichnung _Sandbox; danach wie gewohnt dwg deploy. Ändert nur das lokale TMDL
  status  --model <X.SemanticModel>   zeigt, ob das Modell gerade auf Sandbox oder echt steht
  promote --model <X.SemanticModel> --workspace <ws> [--name <Name>] [--plan | --yes] [--json]
          Nach swap --to real: das lokale Modell (mit den in der Sandbox gebauten Measures) per fab import in den
          echten Workspace. Gesperrt, solange irgendetwas am Modell nach Sandbox aussieht oder das Ziel eine Sandbox
          ist. Danach dwg deploy für den Bericht
  doctor  [--workspace <ws>] [--model <X.SemanticModel>] [--json]
          Vor der Arbeit mit einem Agenten: sieht die angemeldete fab-Identität mehr als Sandbox-Workspaces? Liegen
          echte Daten (cache.abf, .pbix) neben dem Modell? Exit 1 bei Rot. Agenten mit eigener Identität anmelden,
          die nur Sandbox-Workspaces sieht

  Einstellungen: Umgebungsvariable DWG_PROFILE (Ordner mit dwg-profile.json oder Datei), dann --config <datei.json>,
  Block "sandbox" (siehe sandbox/DESIGN.md, Abschnitt Einstellungen). Flags gehen vor, außer bei gesperrten
  Werten ("locked"). Unbekannte Schlüssel: Exit 2.
`;

/** Vorgaben der Einstellungen (Block "sandbox") */
export const DEFAULTS = Object.freeze({
    data: { locale: "de", seed: 1882, from: null, to: null, actualTo: null, years: null, rows: {}, rowsPerFact: null, maxRows: 200000 },
    neverGenerateFrom: [],
    scan: { failOn: "red", allow: [], allowRed: false, allowValues: [], approved: null },
    model: { mode: "directlake" },
    up: { workspace: null, lakehouse: null, allowAnyWorkspace: false, swapLocal: false, workspacePattern: null },
});

const isObj = v => v != null && typeof v === "object" && !Array.isArray(v);
function merge(a, b) {
    if (!isObj(b)) { return b === undefined ? a : b; }
    const out = { ...(isObj(a) ? a : {}) };
    for (const [k, v] of Object.entries(b)) { out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : v; }
    return out;
}
const clone = v => JSON.parse(JSON.stringify(v));
const getPath = (o, p) => p.split(".").reduce((x, k) => (isObj(x) ? x[k] : undefined), o);

// ---------------------------------------------------------------- Einstellungen: Schema

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const T = {
    str: v => typeof v === "string",
    strOrNull: v => v == null || typeof v === "string",
    int: v => Number.isInteger(v),
    intOrNull: v => v == null || Number.isInteger(v),
    monthOrNull: v => v == null || (typeof v === "string" && MONTH.test(v)),
    bool: v => typeof v === "boolean",
    strList: v => Array.isArray(v) && v.every(x => typeof x === "string"),
    rows: v => isObj(v) && Object.values(v).every(x => Number.isInteger(x) && x >= 0),
    any: () => true,
};
/** bekannte Schlüssel im Block "sandbox": Prüfung, Beschreibung des erwarteten Werts; notRead: noch nicht gelesen */
const SPEC = {
    data: {
        locale: [T.str, "Text (de, en, de-DE)"], seed: [T.int, "ganze Zahl"], from: [T.monthOrNull, "JJJJ-MM oder null"],
        to: [T.monthOrNull, "JJJJ-MM oder null"], actualTo: [T.monthOrNull, "JJJJ-MM oder null"], years: [T.intOrNull, "ganze Zahl oder null"],
        rows: [T.rows, "Objekt Tabelle → Zeilen"], rowsPerFact: [T.intOrNull, "ganze Zahl oder null"], maxRows: [T.int, "ganze Zahl"],
        scenarios: [T.any, "", "notRead"],
    },
    neverGenerateFrom: [T.strList, "Liste von 'Tabelle'[Spalte]"],
    scan: {
        failOn: [v => v === "red" || v === "yellow", "red oder yellow"], allow: [T.strList, "Liste von Befundcodes"], allowRed: [T.bool, "true oder false"],
        allowValues: [T.strList, "Liste von Werten"], approved: [v => v == null || typeof v === "string" || Array.isArray(v) || isObj(v), "Pfad, Liste oder Objekt"],
    },
    model: { mode: [v => v === "directlake" || v === "import", "directlake oder import"] },
    up: { workspace: [T.strOrNull, "Text oder null"], lakehouse: [T.strOrNull, "Text oder null"], allowAnyWorkspace: [T.bool, "true oder false"], swapLocal: [T.bool, "true oder false"], workspacePattern: [T.strOrNull, "Text (RegExp) oder null"] },
    sanitize: [T.any, "", "notRead"],
    host: [T.any, "", "notRead"],
};

/** Block "sandbox" prüfen: unbekannte Schlüssel und falsche Werte → UsageError; Hinweise für noch nicht Gelesenes */
export function validateSettings(block, where = "Einstellungen") {
    const notes = [];
    if (!isObj(block)) { throw new UsageError(`${where}: Block "sandbox" muss ein Objekt sein.`); }
    const walk = (obj, spec, prefix) => {
        for (const [k, v] of Object.entries(obj)) {
            const p = prefix ? `${prefix}.${k}` : k;
            const s = spec[k];
            if (!s) { throw new UsageError(`${where}: Schlüssel sandbox.${p} unbekannt (bekannt: ${Object.keys(spec).map(x => (prefix ? `${prefix}.${x}` : x)).join(", ")}).`); }
            if (Array.isArray(s)) {
                if (s[2] === "notRead") { notes.push(`sandbox.${p} wird noch nicht gelesen.`); continue; }
                if (p === "neverGenerateFrom" && typeof v === "string") { throw new UsageError(`${where}: sandbox.neverGenerateFrom ist ein Text, erwartet ist eine Liste (["'Tabelle'[Spalte]"]).`); }
                if (!s[0](v)) { throw new UsageError(`${where}: sandbox.${p} = ${JSON.stringify(v)}: erwartet ${s[1]}.`); }
                continue;
            }
            if (!isObj(v)) { throw new UsageError(`${where}: sandbox.${p} muss ein Objekt sein.`); }
            walk(v, s, p);
        }
    };
    walk(block, SPEC, "");
    return notes;
}

/** gesperrte Pfade prüfen: bekannte Pfade (Block oder Wert), Liste von Texten */
function validateLocked(locked, where) {
    if (locked == null) { return []; }
    if (!T.strList(locked)) { throw new UsageError(`${where}: "locked" muss eine Liste von Pfaden sein (z. B. ["scan.allow", "neverGenerateFrom"]).`); }
    for (const p of locked) {
        const s = p.split(".").reduce((x, k) => (x && !Array.isArray(x) ? x[k] : undefined), SPEC);
        if (!s) { throw new UsageError(`${where}: "locked" nennt ${p}, das gibt es im Block "sandbox" nicht.`); }
    }
    return locked;
}

/** Inhalt einer Einstellungsdatei bzw. des Objekts → { block, locked, notes }; fromProfile: ohne Block "sandbox" nichts lesen */
function parseSettings(json, where, { fromProfile = false } = {}) {
    if (!isObj(json)) { throw new UsageError(`${where}: Objekt erwartet.`); }
    if (json.profileVersion != null && json.tables != null) {
        throw new UsageError(`${where} ist ein Datenprofil (dwg sandbox profile), keine Einstellungsdatei. Einstellungen gehören in dwg-profile.json (Block "sandbox").`);
    }
    let block, locked;
    if ("sandbox" in json) { block = json.sandbox; locked = json.locked; }
    else if (fromProfile) { block = {}; locked = json.locked; }
    else { const { locked: l, ...rest } = json; block = rest; locked = l; }
    const notes = validateSettings(block, where);
    return { block, locked: validateLocked(locked, where), notes };
}

/** relative Pfade (scan.approved) gegen den Ordner der Datei auflösen */
function anchor(block, dir) {
    if (typeof block.scan?.approved === "string" && !path.isAbsolute(block.scan.approved)) {
        return merge(block, { scan: { approved: path.resolve(dir, block.scan.approved) } });
    }
    return block;
}

const readSettingsFile = (file, how) => {
    if (!fs.existsSync(file)) { throw new UsageError(`Einstellungen ${file} nicht gefunden (${how}).`); }
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new UsageError(`Einstellungen ${file}: kein gültiges JSON (${e.message}).`); }
};

/** DWG_PROFILE → Datei: Ordner mit dwg-profile.json, Rückfall profile.json nur mit Block "sandbox"; sonst die Datei */
function profileFile(src) {
    const p = path.resolve(String(src));
    if (!fs.existsSync(p)) { throw new UsageError(`DWG_PROFILE ${p} nicht gefunden.`); }
    if (!fs.statSync(p).isDirectory()) { return p; }
    const own = path.join(p, "dwg-profile.json");
    if (fs.existsSync(own)) { return own; }
    const old = path.join(p, "profile.json");
    if (fs.existsSync(old)) {
        const j = readSettingsFile(old, "DWG_PROFILE");
        if (isObj(j) && isObj(j.sandbox)) { return old; }
        throw new UsageError(`DWG_PROFILE ${p}: dwg-profile.json fehlt, profile.json hat keinen Block "sandbox" (ein Datenprofil ist keine Einstellungsdatei).`);
    }
    throw new UsageError(`DWG_PROFILE ${p}: dwg-profile.json fehlt.`);
}

/** Werte, die eine Sperre lockern würden: Listen zum Erlauben wachsen, Sperrlisten schrumpfen, Schalter gehen auf true */
function loosens(p, before, after) {
    if (JSON.stringify(before) === JSON.stringify(after)) { return false; }
    const list = v => (Array.isArray(v) ? v.map(String) : []);
    if (p === "scan.allow" || p === "scan.allowValues") { const b = new Set(list(before)); return list(after).some(x => !b.has(x)); }
    if (p === "neverGenerateFrom") { const a = new Set(list(after).map(x => x.toLowerCase())); return list(before).some(x => !a.has(x.toLowerCase())); }
    if (p === "scan.allowRed" || p === "up.allowAnyWorkspace") { return after === true && before !== true; }
    if (p === "scan.failOn") { return before === "yellow" && after !== "yellow"; }
    return true;
}
/** alle Blattpfade unter p (für Sperren auf einem ganzen Block) */
const leaves = p => {
    const s = p.split(".").reduce((x, k) => (x && !Array.isArray(x) ? x[k] : undefined), SPEC);
    return Array.isArray(s) ? [p] : Object.keys(s).flatMap(k => leaves(`${p}.${k}`));
};
/** Sperren prüfen: before → after darf gesperrte Pfade nicht lockern */
function checkLocks(locked, before, after, origin) {
    for (const lp of locked) {
        for (const p of leaves(lp)) {
            if (loosens(p, getPath(before, p), getPath(after, p))) { throw new UsageError(`${origin} lockert sandbox.${p}, das gesperrt ist (locked).`); }
        }
    }
}

/** Schreibweisen anderer Werkzeuge angleichen (locale de-DE → de) */
function normalize(s) {
    const out = merge({}, s);
    if (out.data?.locale) { out.data.locale = String(out.data.locale).slice(0, 2).toLowerCase(); }
    return out;
}

/**
 * Einstellungen laden: Vorgaben, dann DWG_PROFILE bzw. das Objekt, dann --config. Sperren ("locked") aus allen
 * Schichten gelten für die späteren.
 * @returns {{ settings, source: string|null, sources: string[], locked: string[], notes: string[] }}
 */
export function loadSettings(configArg, env = process.env, { given = undefined } = {}) {
    let settings = clone(DEFAULTS);
    const locked = [], notes = [], sources = [];
    const layer = (json, where, dir, how) => {
        const { block, locked: l, notes: n } = parseSettings(json, where, how);
        const next = merge(settings, normalize(anchor(block, dir)));
        checkLocks(locked, settings, next, where);
        settings = next;
        locked.push(...l.filter(x => !locked.includes(x)));
        notes.push(...n);
    };
    if (given !== undefined) {
        layer(given, "Einstellungen vom Aufrufer", process.cwd(), {});
        sources.push("vom Aufrufer");
    } else if (env.DWG_PROFILE) {
        const file = profileFile(env.DWG_PROFILE);
        layer(readSettingsFile(file, "DWG_PROFILE"), `Einstellungen ${file}`, path.dirname(file), { fromProfile: true });
        sources.push(file);
    }
    if (configArg) {
        const file = path.resolve(String(configArg));
        layer(readSettingsFile(file, "--config"), `--config ${file}`, path.dirname(file), {});
        sources.push(file);
    }
    return { settings, source: sources.length ? sources.join(" + ") : null, sources, locked, notes };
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
/** Pfad für eine Befehlszeile: mit Leerzeichen in Anführungszeichen */
const argq = p => (/[\s"']/.test(p) ? `"${p.replace(/"/g, '\\"')}"` : p);
const need = (a, k, what) => { const v = one(a, k); if (!v) { throw new UsageError(`--${k} fehlt${what ? ` (${what})` : ""}.`); } return v; };
function known(a, keys, cmd) {
    const all = [...keys, "config"];
    const bad = Object.keys(a).filter(k => k !== "_" && !all.includes(k));
    if (bad.length || a._.length) { throw new UsageError(`${[...bad.map(k => `--${k}`), ...a._].join(", ")} gibt es bei sandbox ${cmd} nicht (${all.map(k => `--${k}`).join(", ")}).`); }
}
const month = (v, k) => { if (v != null && !MONTH.test(v)) { throw new UsageError(`--${k} „${v}“: Format JJJJ-MM.`); } return v; };
const readJson = (file, what) => {
    if (!fs.existsSync(file)) { throw new UsageError(`${what} ${file} nicht gefunden.`); }
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new UsageError(`${what} ${file}: kein gültiges JSON (${e.message}).`); }
};
/** Export aus dem Notebook: reines JSON oder die ganze Zellausgabe (Zeile „dwg sandbox: …“ davor) */
const readExport = file => {
    if (!fs.existsSync(file)) { throw new UsageError(`Export ${file} nicht gefunden.`); }
    const text = fs.readFileSync(file, "utf8");
    const start = text.indexOf("{");
    try { return JSON.parse(start > 0 && /^dwg sandbox:/m.test(text.slice(0, start)) ? text.slice(start) : text); } catch (e) { throw new UsageError(`Export ${file}: kein gültiges JSON (${e.message}).`); }
};
const writeJson = (file, obj) => { fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`); };
const modelDirOf = m => {
    if (!fs.existsSync(path.join(m, "definition", "tables"))) { throw new UsageError(`Kein TMDL-Modell unter ${m} (definition/tables fehlt).`); }
    return m;
};
const color = () => process.stdout.isTTY && !process.env.NO_COLOR;

/** Flag über einer Einstellung: gesperrte Werte dürfen nicht gelockert werden */
function override(ctx, p, value, flagName) {
    const before = getPath(ctx.settings, p);
    if (value === undefined) { return before; }
    if (ctx.locked.some(l => p === l || p.startsWith(`${l}.`)) && loosens(p, before, value)) {
        throw new UsageError(`--${flagName} lockert sandbox.${p}, das gesperrt ist (locked).`);
    }
    return value;
}

/** Einstellungen und Flags für die Datenerzeugung; fixedPeriod: Zeitraum nicht aus dem heutigen Datum */
function dataOptions(a, ctx, schema) {
    const d = ctx.settings.data;
    let rows = { ...(d.rows ?? {}) };
    const given = [].concat(a.rows ?? []).filter(v => v !== true).flatMap(s => String(s).split(","));
    if (given.length) {
        const add = {};
        for (const r of given) {
            const m = /^(.+)=(\d+)$/.exec(r.trim());
            if (!m) { throw new UsageError(`--rows „${r}“: Form Tabelle=Zeilen.`); }
            add[m[1]] = Number(m[2]);
        }
        rows = override(ctx, "data.rows", { ...rows, ...add }, "rows");
    }
    if (d.rowsPerFact) { for (const t of schema.tables) { if (t.kind === "fact" && rows[t.name] == null) { rows[t.name] = d.rowsPerFact; } } }
    let from = override(ctx, "data.from", month(one(a, "from"), "from"), "from"), to = override(ctx, "data.to", month(one(a, "to"), "to"), "to");
    let fromYears = false;
    if (!from && !to && d.years) { const y = new Date().getFullYear(); from = `${y - d.years + 1}-01`; to = `${y}-12`; fromYears = true; }
    const seedArg = one(a, "seed");
    if (seedArg != null && !/^-?\d+$/.test(seedArg)) { throw new UsageError(`--seed „${seedArg}“ ist keine ganze Zahl.`); }
    const seed = override(ctx, "data.seed", seedArg != null ? Number(seedArg) : undefined, "seed");
    const lang = override(ctx, "data.locale", one(a, "lang"), "lang");
    if (lang && !["de", "en"].includes(lang)) { throw new UsageError(`--lang ${lang}: de oder en.`); }
    const actualTo = override(ctx, "data.actualTo", month(one(a, "actual-to"), "actual-to"), "actual-to");
    return {
        opts: { rows, from: from ?? undefined, to: to ?? undefined, actualTo: actualTo ?? undefined, seed, lang, maxRows: d.maxRows },
        fixedPeriod: Boolean(from && to && !fromYears),
    };
}
const PERIOD_WARNING = "Warnung: Zeitraum aus heutigem Datum; für gleiche Daten profile.json speichern oder --from/--to angeben.";

/** neverGenerateFrom gegen das Schema auflösen (unbekannt → Exit 2) */
const neverOf = (ctx, schema) => resolveNeverGenerate(schema, ctx.settings.neverGenerateFrom);

/** neverGenerateFrom im Profil (Kompatibilität: Liste von 'T'[C] oder aufgelöst; Schema optional) */
export function applyNeverToProfile(profile, never = [], schema = null) {
    const refs = never.every(x => x && typeof x === "object") ? never
        : resolveNeverGenerate(schema ?? { tables: Object.entries(profile.tables ?? {}).map(([name, t]) => ({ name, columns: Object.keys(t.columns ?? {}).map(c => ({ name: c, isKey: ["key", "foreignKey"].includes(t.columns[c]?.role) })) })) }, never);
    return neverToProfile(profile, refs);
}
export { applyNeverToSchema };

/** Freigabe aus scan.approved: Pfad (Datei lesen), Liste oder Objekt */
function approvedOf(settings) {
    const ap = settings.scan?.approved;
    if (ap == null) { return null; }
    return typeof ap === "string" ? readApproved(ap) : ap;
}

/** Scan mit Einstellungen: Freigabe, erlaubte Werte, Sperren, scan.allow und allowRed */
function runScan(ctx, { schema, modelDir = null, reportDir = null }) {
    const s = ctx.settings.scan ?? {};
    const r = scanMetadata({ schema, modelDir, reportDir, approved: approvedOf(ctx.settings), allowValues: s.allowValues, never: neverOf(ctx, schema) });
    return applyScanSettings(r, { allow: s.allow, allowRed: s.allowRed });
}
const scanFails = (r, settings, strict) => r.counts.red > 0 || ((strict || settings.scan?.failOn === "yellow") && r.counts.yellow > 0);

const measuresOf = modelDir => Object.fromEntries(allMeasures(readModelTree(modelDir)).map(m => [m.name, m.expr]));

// ---------------------------------------------------------------- Befehle

async function cmdSchema(a, ctx) {
    known(a, ["model", "lakehouse", "from-export", "out", "json"], "schema");
    const sources = ["model", "lakehouse", "from-export"].filter(k => a[k] != null);
    if (sources.length !== 1) { throw new UsageError("Genau eine Quelle: --model, --lakehouse oder --from-export."); }
    let schema;
    if (a.model) { schema = readSchemaFromTmdl(modelDirOf(one(a, "model"))); }
    else if (a.lakehouse) {
        const m = /^(.+?)(?:\.Workspace)?\/(.+?)(?:\.Lakehouse)?$/.exec(one(a, "lakehouse") ?? "");
        if (!m) { throw new UsageError("--lakehouse <Workspace>/<Lakehouse>."); }
        schema = await readSchemaFromLakehouse({ workspace: m[1], lakehouse: m[2], runner: await runnerFromEnv() });
    } else { schema = readSchemaFromExport(readExport(one(a, "from-export"))); }
    const { schema: s, dropped } = applyNeverToSchema(schema, neverOf(ctx, schema));
    const out = one(a, "out");
    if (out) { writeJson(out, s); }
    if (a.json || !out) { console.log(JSON.stringify(s, null, 2)); }
    if (out) {
        const log = a.json ? console.error : console.log;
        const rel = s.relationships.length, inf = s.relationships.filter(r => r.inferred).length;
        log(`schema.json: ${s.tables.length} Tabellen, ${rel} Beziehungen${inf ? ` (${inf} abgeleitet, bitte prüfen)` : ""}, ${s.measures.length} Measure-Namen → ${out}`);
        const req = requiredSummary(s);
        if (req.values) { log(`${req.values} Pflichtwerte aus DAX in ${req.columns} Spalten; vor dem Teilen dwg sandbox scan.`); }
        if (dropped.length) { log(`Ohne Pflichtwerte (neverGenerateFrom): ${dropped.join(", ")}`); }
        for (const n of s.notes ?? []) { log(`  · ${n}`); }
    }
    return 0;
}

async function cmdScan(a, ctx) {
    known(a, ["schema", "model", "report", "json", "strict", "write-approval"], "scan");
    if (!a.schema && !a.model) { throw new UsageError("--schema oder --model fehlt."); }
    const modelDir = a.model ? modelDirOf(one(a, "model")) : null;
    const schema = a.schema ? readJson(one(a, "schema"), "Schema") : readSchemaFromTmdl(modelDir);
    const reportDir = a.report ? one(a, "report") : null;
    if (reportDir && !fs.existsSync(reportDir)) { throw new UsageError(`Bericht ${reportDir} nicht gefunden.`); }
    const r = runScan(ctx, { schema, modelDir, reportDir });
    console.log(a.json ? JSON.stringify(r, null, 2) : formatScan(r, { color: color() }));
    const target = one(a, "write-approval");
    if (target) {
        const existing = fs.existsSync(target) ? readJson(target, "Freigabe") : null;
        writeJson(target, approvalFile(r, existing));
        const n = r.unapproved.reduce((s, u) => s + u.values.length, 0);
        console.error(`Freigabe: ${n} offene Werte → ${target}. Lesen, kürzen, dann als scan.approved eintragen.`);
    }
    return scanFails(r, ctx.settings, flag(a, "strict")) ? 1 : 0;
}

async function cmdProfile(a, ctx) {
    known(a, ["schema", "out", "rows", "from", "to", "actual-to", "seed", "lang", "json"], "profile");
    const raw = readJson(need(a, "schema"), "Schema");
    const refs = neverOf(ctx, raw);
    const { schema, dropped } = applyNeverToSchema(raw, refs);
    const { opts, fixedPeriod } = dataOptions(a, ctx, schema);
    const { profile, notes } = proposeProfile(schema, opts);
    if (dropped.length) { notes.push(`Pflichtwerte nicht genutzt (neverGenerateFrom): ${dropped.join(", ")}.`); }
    notes.push(...neverToProfile(profile, refs));
    if (!fixedPeriod) { console.error(PERIOD_WARNING); }
    const out = one(a, "out");
    if (out) { writeJson(out, profile); }
    if (a.json || !out) { console.log(JSON.stringify({ profile, notes }, null, 2)); return 0; }
    const tabs = Object.entries(profile.tables);
    console.log(`profile.json: ${tabs.length} Tabellen, Zeitraum ${profile.period?.from} bis ${profile.period?.to} (Ist bis ${profile.period?.actualTo}), Seed ${profile.seed} → ${out}`);
    for (const [n, t] of tabs) { console.log(`  ${n}: ${t.rows ?? "aus Kalender"} Zeilen`); }
    if (notes.length) { console.log("\nBitte prüfen:"); for (const n of notes) { console.log(`  · ${n}`); } }
    return 0;
}

async function cmdGenerate(a, ctx) {
    known(a, ["schema", "profile", "out", "model", "json"], "generate");
    const schema = readJson(need(a, "schema"), "Schema"), profile = readJson(need(a, "profile"), "Profil");
    const out = need(a, "out", "Ausgabeordner");
    const never = neverOf(ctx, schema);
    const result = generate(schema, profile, { never });
    const measures = a.model ? measuresOf(modelDirOf(one(a, "model"))) : {};
    const written = writeOutput(out, result, schema, { measures, profile, never });
    if (a.json) { console.log(JSON.stringify({ written, control: result.control }, null, 2)); return 0; }
    const rows = Object.values(result.tables).reduce((s, t) => s + t.rows.length, 0);
    console.log(`Synthetische Daten: ${Object.keys(result.tables).length} Tabellen, ${rows.toLocaleString("de-DE")} Zeilen → ${out}`);
    for (const n of result.control?.notes ?? []) { console.log(`  · ${n}`); }
    console.log(`Weiter: dwg sandbox check --schema ${one(a, "schema")} --data ${out}${a.model ? ` --model ${one(a, "model")}` : ""}`);
    return 0;
}

async function cmdCheck(a, ctx) {
    known(a, ["schema", "data", "model", "json"], "check");
    const schema = readJson(need(a, "schema"), "Schema");
    const dataDir = need(a, "data");
    if (!fs.existsSync(dataDir)) { throw new UsageError(`Datenordner ${dataDir} nicht gefunden.`); }
    const r = await checkData({ schema, dataDir, modelDir: a.model ? modelDirOf(one(a, "model")) : null, never: neverOf(ctx, schema) });
    console.log(a.json ? JSON.stringify(r, null, 2) : formatCheck(r, { color: color() }));
    return r.counts.red ? 1 : 0;
}

async function cmdBuild(a, ctx) {
    known(a, ["model", "out", "rows", "from", "to", "actual-to", "seed", "lang", "strict", "json"], "build");
    const { settings } = ctx;
    const json = flag(a, "json");
    const log = json ? () => {} : console.log;
    const summary = { ok: false, steps: {} };
    const modelDir = modelDirOf(need(a, "model")), out = need(a, "out", "Ausgabeordner");
    const raw = readSchemaFromTmdl(modelDir);
    const never = neverOf(ctx, raw);
    const { schema } = applyNeverToSchema(raw, never);
    const schemaFile = path.join(out, "schema.json"), profileFile = path.join(out, "profile.json");
    // erst prüfen, dann schreiben: bei Abbruch liegt keine schema.json mit Literalen auf Platte
    const scan = runScan(ctx, { schema, modelDir });
    summary.steps.scan = { red: scan.counts.red, yellow: scan.counts.yellow, info: scan.counts.info, literals: scan.literals };
    log(`1 scan     ${scan.counts.red} rot, ${scan.counts.yellow} gelb, ${scan.counts.info} Hinweise`);
    if (scanFails(scan, settings, flag(a, "strict"))) {
        if (json) { console.log(JSON.stringify({ ...summary, scan }, null, 2)); }
        else { console.log(`\n${formatScan(scan, { color: color() })}`); console.log("Abbruch: erst die Befunde lösen, Literale freigeben (scan.approved) oder per Einstellung scan.allow erlauben. Nichts geschrieben."); }
        return 1;
    }
    fs.mkdirSync(out, { recursive: true });
    writeJson(schemaFile, schema);
    const req = requiredSummary(schema);
    summary.steps.schema = { tables: schema.tables.length, relationships: schema.relationships.length, requiredValues: req.values, file: schemaFile };
    log(`2 schema   ${schema.tables.length} Tabellen, ${schema.relationships.length} Beziehungen, ${req.values} Pflichtwerte aus DAX in ${req.columns} Spalten → ${schemaFile}`);
    let profile;
    if (fs.existsSync(profileFile)) {
        profile = readJson(profileFile, "Profil");
        const conflicts = neverConflicts(profile, never);
        summary.steps.profile = { existing: true, conflicts, file: profileFile };
        log(`3 profile  vorhanden, genutzt: ${profileFile}`);
        if (conflicts.length) { log(`           widerspricht neverGenerateFrom, beim Erzeugen erzwungen: ${conflicts.join("; ")}`); }
    } else {
        const { opts, fixedPeriod } = dataOptions(a, ctx, schema);
        const p = proposeProfile(schema, opts);
        p.notes.push(...neverToProfile(p.profile, never));
        profile = p.profile;
        writeJson(profileFile, profile);
        summary.steps.profile = { existing: false, notes: p.notes.length, file: profileFile };
        if (!fixedPeriod) { (json ? console.error : console.log)(`           ${PERIOD_WARNING}`); }
        log(`3 profile  Vorschlag → ${profileFile}${p.notes.length ? ` (${p.notes.length} Punkte zum Prüfen, dwg sandbox profile zeigt sie)` : ""}`);
    }
    const result = generate(schema, profile, { never });
    writeOutput(out, result, schema, { measures: measuresOf(modelDir), profile, never });
    const rows = Object.values(result.tables).reduce((s, t) => s + t.rows.length, 0);
    summary.steps.generate = { tables: Object.keys(result.tables).length, rows, out };
    log(`4 generate ${Object.keys(result.tables).length} Tabellen, ${rows.toLocaleString("de-DE")} Zeilen → ${out}`);
    const r = await checkData({ schema, dataDir: out, modelDir, never });
    summary.steps.check = { ...r.counts };
    log(`5 check    ${r.counts.red} rot, ${r.counts.yellow} gelb, Measures mit Wert ${r.counts.measuresWithValue} von ${r.counts.measures}`);
    if (!json && (r.counts.red || r.counts.yellow)) { console.log(`\n${formatCheck(r, { color: color() })}`); }
    if (!json && scan.counts.yellow) { console.log(`\nScan: ${scan.counts.yellow} gelbe Befunde, vor dem Teilen ansehen (dwg sandbox scan --model ${argq(one(a, "model"))}; freigeben mit --write-approval).`); }
    summary.ok = !r.counts.red;
    if (json) { console.log(JSON.stringify({ ...summary, checkFindings: r.findings, scanFindings: scan.findings }, null, 2)); }
    return r.counts.red ? 1 : 0;
}

async function cmdModel(a, ctx) {
    known(a, ["schema", "out", "mode", "name", "folder", "force"], "model");
    const schema = readJson(need(a, "schema"), "Schema");
    const out = need(a, "out", "<Name>.SemanticModel");
    const mode = override(ctx, "model.mode", one(a, "mode"), "mode") ?? "directlake";
    if (!["directlake", "import"].includes(mode)) { throw new UsageError(`--mode ${mode}: directlake oder import.`); }
    const name = one(a, "name") ?? path.basename(out).replace(/\.SemanticModel$/i, "");
    const { files, notes } = buildModel(schema, { name, mode, folder: one(a, "folder") });
    writeModel(out, files, { force: flag(a, "force") });
    console.log(`Semantikmodell (${mode === "import" ? "Import aus CSV" : "Direct Lake"}): ${Object.keys(files).length} Dateien → ${out}`);
    for (const n of notes) { console.log(`  · ${n}`); }
    return 0;
}

async function cmdUp(a, ctx) {
    known(a, ["model", "data", "workspace", "lakehouse", "name", "allow-any-workspace", "swap-local", "workspace-pattern", "plan", "yes", "json"], "up");
    if (a.plan && a.yes) { throw new UsageError("--plan und --yes schließen sich aus."); }
    const allowAny = override(ctx, "up.allowAnyWorkspace", flag(a, "allow-any-workspace") ? true : undefined, "allow-any-workspace");
    const plan = planUp({
        modelDir: modelDirOf(need(a, "model")), dataDir: need(a, "data"),
        workspace: override(ctx, "up.workspace", one(a, "workspace"), "workspace"),
        lakehouse: override(ctx, "up.lakehouse", one(a, "lakehouse"), "lakehouse") ?? undefined,
        name: one(a, "name"), allowAnyWorkspace: Boolean(allowAny),
        swapLocal: Boolean(override(ctx, "up.swapLocal", flag(a, "swap-local") ? true : undefined, "swap-local")),
        workspacePattern: override(ctx, "up.workspacePattern", one(a, "workspace-pattern"), "workspace-pattern") ?? undefined,
    });
    if (!a.yes) {
        console.log(a.json ? JSON.stringify(plan, null, 2) : formatUpPlan(plan));
        return plan.problems.length ? 1 : 0;
    }
    if (plan.problems.length) { console.log(formatUpPlan(plan, { yes: true })); return 1; }
    const r = await runUp(plan, { log: a.json ? () => {} : console.log, runner: await runnerFromEnv() });
    console.log(a.json ? JSON.stringify(r, null, 2) : formatUpResult(r));
    return r.ok ? 0 : 1;
}

async function cmdSwap(a) {
    known(a, ["model", "to", "endpoint", "database", "workspace-id", "folder", "json"], "swap");
    const r = swap({ modelDir: modelDirOf(need(a, "model")), to: need(a, "to", "sandbox oder real"),
        endpoint: one(a, "endpoint"), database: one(a, "database"), workspaceId: one(a, "workspace-id"), folder: one(a, "folder") });
    const bad = r.verify && r.verify.ok === false;
    if (a.json) { console.log(JSON.stringify(r, null, 2)); return bad ? 1 : 0; }
    const to = one(a, "to");
    if (r.already) { console.log("Steht schon auf real, nichts geändert."); }
    else { console.log(r.changed.length ? `Verbindung auf ${to === "real" ? "die echte Quelle" : "die Sandbox"} getauscht (${r.mode}): ${r.changed.join(", ")}` : `Steht schon auf ${to}, nichts geändert.`); }
    for (const n of r.notes) { console.log(`  · ${n}`); }
    if (bad) { for (const p of r.verify.problems) { console.log(`  rot  ${p}`); } console.log("Das Modell liest noch aus weiteren Quellen: so nicht mit einer KI teilen."); return 1; }
    if (to === "real" && r.changed.length) { console.log(`Weiter: dwg model check, dann dwg sandbox promote (Modell) und dwg deploy (Bericht).`); }
    return 0;
}

async function cmdStatus(a) {
    known(a, ["model", "json"], "status");
    const s = sandboxState(modelDirOf(need(a, "model")));
    if (a.json) { console.log(JSON.stringify(s, null, 2)); return 0; }
    if (s.target === "sandbox" || s.marked || s.marker) {
        console.log(`Sandbox (${s.mode ?? "?"}): synthetische Daten, Kennzeichnung _Sandbox ${s.marked ? "vorhanden" : "fehlt"}. Zurück mit dwg sandbox swap --to real${s.state === "fehlt" ? " --endpoint … --database … (Sicherung der echten Verbindung fehlt)" : ""}.`);
    } else { console.log("Echte Verbindung, keine Kennzeichnung _Sandbox."); }
    return 0;
}

async function cmdPromote(a, ctx) {
    known(a, ["model", "workspace", "name", "workspace-pattern", "plan", "yes", "json"], "promote");
    if (a.plan && a.yes) { throw new UsageError("--plan und --yes schließen sich aus."); }
    const plan = planPromote({ modelDir: modelDirOf(need(a, "model")), workspace: need(a, "workspace", "Ziel-Workspace"), name: one(a, "name"),
        workspacePattern: override(ctx, "up.workspacePattern", one(a, "workspace-pattern"), "workspace-pattern") ?? undefined });
    if (!a.yes) { console.log(a.json ? JSON.stringify(plan, null, 2) : formatPromotePlan(plan)); return plan.problems.length ? 1 : 0; }
    if (plan.problems.length) { console.log(formatPromotePlan(plan, { yes: true })); return 1; }
    const r = await runPromote(plan, { log: a.json ? () => {} : console.log, runner: await runnerFromEnv() });
    console.log(a.json ? JSON.stringify(r, null, 2) : formatPromoteResult(r));
    return r.ok ? 0 : 1;
}

async function cmdDoctor(a, ctx) {
    known(a, ["workspace", "model", "workspace-pattern", "json"], "doctor");
    const r = await doctor({ runner: await runnerFromEnv(), workspace: one(a, "workspace") ?? ctx.settings?.up?.workspace ?? undefined,
        modelDir: a.model ? modelDirOf(one(a, "model")) : undefined,
        workspacePattern: override(ctx, "up.workspacePattern", one(a, "workspace-pattern"), "workspace-pattern") ?? undefined });
    console.log(a.json ? JSON.stringify(r, null, 2) : formatDoctor(r));
    return r.counts.red ? 1 : 0;
}

const COMMANDS = { schema: cmdSchema, scan: cmdScan, profile: cmdProfile, generate: cmdGenerate, check: cmdCheck, build: cmdBuild, model: cmdModel, up: cmdUp, swap: cmdSwap, status: cmdStatus, promote: cmdPromote, doctor: cmdDoctor };

/** Lesefehler von Dateien (fehlt, keine Rechte, kein JSON) zählen wie Aufruffehler */
const isReadError = e => e instanceof UsageError || e instanceof SyntaxError || ["ENOENT", "EACCES", "EISDIR", "ENOTDIR", "EPERM"].includes(e?.code);

/**
 * dwg sandbox <befehl> …
 * @param {string[]} argv
 * @param {object} [o.settings]  Einstellungen als Objekt statt DWG_PROFILE (für eigene CLIs auf dwg): Block "sandbox"
 *                               mit optional "locked" daneben, oder der Block selbst. Zusammen mit --config: Fehler
 */
export async function main(argv, { settings: given } = {}) {
    const [sub, ...rest] = argv;
    try {
        const fn = COMMANDS[sub];
        if (!fn) { console.log(HELP); return sub && sub !== "help" ? 2 : 0; }
        const a = args(rest);
        const config = one(a, "config");
        if (given !== undefined && config) { throw new UsageError("--config geht nicht zusammen mit Einstellungen vom Aufrufer (main(argv, { settings }))."); }
        const loaded = loadSettings(config, process.env, { given });
        const quiet = a.json || flag(a, "json");
        if (loaded.source && !quiet) { console.error(`Einstellungen: ${loaded.source}`); }
        for (const n of loaded.notes) { console.error(`Hinweis: ${n}`); }
        return await fn(a, loaded);
    } catch (e) {
        console.error(`Fehler: ${e.message}`);
        return isReadError(e) ? 2 : 1;
    }
}

export { mask, UsageError };
