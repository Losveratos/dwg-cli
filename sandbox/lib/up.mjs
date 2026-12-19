// dwg sandbox up: synthetische Daten in ein Sandbox-Lakehouse laden und das Modell (Direct Lake) darauf zeigen lassen.
//
//   planUp(o)            liest nur: Modell, CSV-Ordner, Namen. Probleme sperren den Lauf.
//   formatUpPlan(plan)   Plan als Text
//   runUp(plan, o)       führt aus; jeder fab-Aufruf geht über o.runner (Tests: Attrappe)
//
// Ablauf: Workspace-ID, Lakehouse (anlegen mit Kennzeichnung Files/sandbox/_Sandbox.csv; ein vorhandenes nur mit
// dieser Kennzeichnung), CSV nach Files/sandbox, fab table load je Tabelle, Typen prüfen, SQL-Endpunkt lesen, swap
// auf einer Kopie im Temp-Ordner (ohne Rollen), Kopie positiv prüfen (liest nur aus der Sandbox), fab import.
// Das lokale Modell bleibt, wie es ist, außer mit swapLocal.
// Sicherung: nur in Workspaces mit „sandbox“ als Wort im Namen (Muster änderbar), außer allowAnyWorkspace. Pfade für
// fab immer absolut. Ausgaben von fab gehen gekürzt (maskText) in Meldungen.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultRunner, toolCmd, jsonOf, shell, isSandboxWorkspace, workspacePatternOf, PROD_WS } from "../../deploy/lib/deploy.mjs";
import { parseTmdl } from "../../model/lib/read.mjs";
import { parseTableSchema } from "./schema.mjs";
import { swap, mask, maskText, modelNameOf, verifySandboxCopy, connectionOf, STATE_FILE } from "./swap.mjs";
import { BAD_DELTA, SANDBOX_TABLE } from "./model.mjs";
import { UsageError } from "./errors.mjs";

const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const HOST = /[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:datawarehouse\.fabric\.microsoft\.com|datawarehouse\.pbidedicated\.windows\.net)/;
const strip = (s, suffix) => (s && s.toLowerCase().endsWith(suffix.toLowerCase()) ? s.slice(0, -suffix.length) : s);
const NL = "\n     ";
/** Kennzeichnung im Lakehouse (aus generate) */
export const LAKE_MARKER = "_Sandbox.csv";
/** Namenszusatz des Modells in der Sandbox (fab import -f überschreibt sonst das gleichnamige) */
export const NAME_SUFFIX = " (Sandbox)";
const NOTEBOOK = "Weg: CSV per Notebook laden (spark.read.option(\"header\", True).schema(…).csv(\"Files/sandbox/<t>.csv\").write.saveAsTable(\"<schema>.<t>\")).";

/** Vorgabe für den Lakehouse-Namen: Modellname in Buchstaben, Ziffern, Unterstrich, mit _Sandbox */
export function defaultLakehouse(modelName) {
    let s = String(modelName).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    if (!/^[A-Za-z]/.test(s)) { s = `LH_${s}`; }
    return `${s}_Sandbox`.replace(/_{2,}/g, "_");
}

/** Kopfzeile einer CSV (Komma, Anführungszeichen) */
function csvHeader(file) {
    const fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(65536);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const line = buf.subarray(0, n).toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/)[0];
    const out = [];
    let cur = "", inQ = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (inQ) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') { inQ = false; } else { cur += c; } }
        else if (c === '"') { inQ = true; } else if (c === ",") { out.push(cur); cur = ""; } else { cur += c; }
    }
    out.push(cur);
    return out;
}

const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** Tabellen des Modells mit Direct-Lake-Partition: [{ table, entity, schema, kinds, columns: [sourceColumn], types: {sourceColumn: dataType}, calculated }] */
function lakeTables(modelDir) {
    const dir = path.join(modelDir, "definition", "tables");
    const out = [];
    const uq = v => String(v ?? "").trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith(".tmdl")).sort()) {
        for (const t of parseTmdl(fs.readFileSync(path.join(dir, f), "utf8")).children.filter(c => c.type === "table")) {
            const parts = t.children.filter(c => c.type === "partition");
            const ent = parts.find(p => p.props.entityName);
            const cols = t.children.filter(c => c.type === "column");
            const data = cols.filter(c => c.value == null && c.props.sourceColumn);
            out.push({ table: t.name, entity: ent ? uq(ent.props.entityName) : null, schema: ent?.props.schemaName ? uq(ent.props.schemaName) : null,
                kinds: parts.map(p => String(p.value ?? "").split(/\s/)[0]),
                columns: data.map(c => uq(c.props.sourceColumn)),
                types: Object.fromEntries(data.map(c => [uq(c.props.sourceColumn), c.props.dataType ?? "string"])),
                calculated: cols.filter(c => c.value != null).map(c => c.name) });
        }
    }
    return out;
}

/** Typ im Lakehouse (Spark/Delta) passt zum Datentyp im Modell? */
const TYPE_OK = {
    int64: /^(long|bigint|int|integer)$/, double: /^double$/, decimal: /^decimal(\(\s*\d+\s*,\s*\d+\s*\))?$/,
    dateTime: /^(timestamp|timestamp_?ntz|date)$/, boolean: /^(boolean|bool)$/, string: /^(string|varchar(\(\d+\))?)$/,
};
const normType = t => String(t ?? "").trim().toLowerCase().replace(/type(?=\(|$)/, "").replace(/\(\)$/, "");
export const typeMatches = (modelType, lakeType) => (TYPE_OK[modelType] ?? TYPE_OK.string).test(normType(lakeType));

/**
 * Plan: liest nur.
 * @param {object} o
 * @param {string} o.modelDir   X.SemanticModel (Direct Lake)
 * @param {string} o.dataDir    Ausgabe von dwg sandbox generate (tables/*.csv, control.json, _Sandbox.csv)
 * @param {string} o.workspace  Workspace (Anzeigename, mit oder ohne .Workspace)
 * @param {string} [o.lakehouse] Lakehouse (Vorgabe: <Modell>_Sandbox)
 * @param {string} [o.name]     Name des Modells im Workspace (Vorgabe: Modellname + „ (Sandbox)“)
 * @param {boolean} [o.allowAnyWorkspace]  auch Workspaces ohne „sandbox“ im Namen
 * @param {RegExp|string} [o.workspacePattern]  Muster für Sandbox-Workspaces
 * @param {boolean} [o.swapLocal] lokales Modell nach dem Import auch auf die Sandbox umstellen (echte Werte im Zustand)
 */
export function planUp(o = {}) {
    if (!o.modelDir) { throw new UsageError("--model fehlt."); }
    if (!o.dataDir) { throw new UsageError("--data fehlt (Ausgabe von dwg sandbox generate)."); }
    if (!o.workspace) { throw new UsageError("--workspace fehlt (Anzeigename des Fabric-Workspace)."); }
    let pattern;
    try { pattern = workspacePatternOf(o.workspacePattern); } catch (e) { throw new UsageError(e.message); }
    const problems = [], notes = [];
    const modelDir = path.resolve(o.modelDir), dataDir = path.resolve(o.dataDir);
    const workspace = strip(String(o.workspace), ".Workspace");
    const baseName = modelNameOf(modelDir);
    const modelName = o.name ?? `${baseName}${NAME_SUFFIX}`;
    const lakehouse = strip(String(o.lakehouse ?? defaultLakehouse(baseName)), ".Lakehouse");
    const ws = `${workspace}.Workspace`, lh = `${ws}/${lakehouse}.Lakehouse`;
    const plan = { modelDir, dataDir, workspace, lakehouse, modelName, connection: null, tables: [], swapLocal: !!o.swapLocal, workspacePattern: pattern.source,
        marker: path.join(dataDir, LAKE_MARKER),
        fab: { workspace: ws, lakehouse: lh, folder: `${lh}/Files/sandbox`, marker: `${lh}/Files/sandbox/${LAKE_MARKER}`, model: `${ws}/${modelName}.SemanticModel` }, problems, notes };

    if (!isSandboxWorkspace(workspace, pattern)) {
        const why = PROD_WS.test(workspace) && pattern.test(workspace) ? `„${workspace}“ klingt nach Produktion` : `Workspace „${workspace}“ trägt nicht „sandbox“ als Wort im Namen`;
        if (o.allowAnyWorkspace) { notes.push(`${why}; erlaubt mit --allow-any-workspace. Synthetische Daten dort klar kennzeichnen.`); }
        else { problems.push(`${why}: Abbruch, damit keine synthetischen Daten neben echten landen. Anderer Workspace oder --allow-any-workspace.`); }
    }
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(lakehouse)) { problems.push(`Lakehouse-Name „${lakehouse}“: nur Buchstaben, Ziffern und Unterstrich, zuerst ein Buchstabe.`); }
    if (/[<>:"/\\|?*]/.test(modelName)) { problems.push(`Modellname „${modelName}“ enthält Zeichen, die als Item-Name scheitern.`); }
    if (o.name && o.name === baseName) { notes.push(`Modellname wie das lokale Modell („${baseName}“): fab import -f überschreibt ein gleichnamiges im Workspace.`); }

    if (!fs.existsSync(path.join(modelDir, "definition", "tables"))) { problems.push(`Kein TMDL-Modell unter ${modelDir} (definition/tables fehlt).`); return { ...plan, steps: steps(plan) }; }
    const expr = path.join(modelDir, "definition", "expressions.tmdl");
    const exprText = fs.existsSync(expr) ? fs.readFileSync(expr, "utf8") : "";
    const conn = connectionOf(exprText);
    plan.connection = conn.swappable.length === 1 ? (conn.swappable[0].fn === "Sql.Database" ? "sql" : "onelake") : null;
    const tables = lakeTables(modelDir);
    const lake = tables.filter(t => t.entity);
    if (!lake.length || !conn.swappable.length) {
        problems.push(tables.some(t => t.kinds.includes("m")) && !lake.length
            ? "Import-Modell: up lädt nach Fabric und braucht ein Direct-Lake-Modell. Für Power BI ohne Fabric: dwg sandbox swap --to sandbox --folder <ordner>."
            : "Kein Direct-Lake-Modell (keine Partition entity mit Sql.Database oder AzureStorage.DataLake in expressions.tmdl).");
    } else {
        // Positiv: liest die Kopie nach dem Tausch nur aus der Sandbox? Sonst kein Lauf.
        const v = verifySandboxCopy(modelDir);
        for (const p of v.problems) { problems.push(`Quelle: ${p}`); }
        if (v.roles) { notes.push(`${v.roles} Rollen${v.members ? ` (${v.members} Mitglieder)` : ""}: in der Kopie für die Sandbox entfernt.`); }
        if (o.swapLocal && v.placeholder) { notes.push("Lokale Verbindung ist ein Platzhalter: nach swapLocal braucht swap --to real --endpoint und --database."); }
    }

    // Daten: Ausgabe von generate mit Prüfsummen
    const tablesDir = path.join(dataDir, "tables");
    const controlFile = path.join(dataDir, "control.json");
    let files = null;
    if (!fs.existsSync(controlFile)) { problems.push(`${dataDir} ist keine Ausgabe von dwg sandbox generate (control.json fehlt).`); }
    else {
        try {
            const control = JSON.parse(fs.readFileSync(controlFile, "utf8"));
            files = control?.files && typeof control.files === "object" ? control.files : null;
            if (!files) { problems.push("control.json ohne Prüfsummen (files): dwg sandbox generate neu laufen lassen."); }
        } catch (e) { problems.push(`control.json ist kein gültiges JSON (${e.message}).`); }
    }
    const checkHash = (rel, abs, what) => {
        if (!files) { return; }
        const want = files[rel];
        if (!want) { problems.push(`${what}: ${rel} steht nicht in control.json (nicht aus generate).`); return; }
        if (String(want).toLowerCase().replace(/^sha256:/, "") !== sha256(abs)) { problems.push(`${what}: ${rel} weicht von control.json ab (nach generate geändert?). generate neu laufen lassen.`); }
    };
    if (!fs.existsSync(plan.marker)) { problems.push(`${LAKE_MARKER} fehlt in ${dataDir} (Kennzeichnung aus generate).`); }
    else if (files && files[LAKE_MARKER]) { checkHash(LAKE_MARKER, plan.marker, "Kennzeichnung"); }
    if (!fs.existsSync(tablesDir)) { problems.push(`${tablesDir} fehlt (erst dwg sandbox generate).`); }
    for (const t of lake) {
        const csv = path.join(tablesDir, `${t.entity}.csv`);
        const row = { table: t.table, entity: t.entity, schema: t.schema, csv, columns: t.columns, types: t.types };
        plan.tables.push(row);
        if (BAD_DELTA.test(t.entity) || !/^[A-Za-z0-9_]+$/.test(t.entity)) { problems.push(`'${t.table}': Lakehouse-Tabelle „${t.entity}“ braucht einen Namen aus Buchstaben, Ziffern und Unterstrich.`); }
        if (t.schema && t.schema.toLowerCase() !== "dbo") { problems.push(`'${t.table}': Tabelle im Schema „${t.schema}“ braucht ein Lakehouse mit Schemas; fab table load kann das nicht. ${NOTEBOOK}`); }
        const bad = t.columns.filter(c => BAD_DELTA.test(c));
        if (bad.length) { problems.push(`'${t.table}': Quellspalten mit Leerzeichen oder Sonderzeichen (${bad.join(", ")}); Delta (Direct Lake) braucht Namen ohne.`); }
        if (t.calculated.length) { notes.push(`'${t.table}': berechnete Spalten (${t.calculated.join(", ")}) gehen in Direct Lake nicht; in die Daten aufnehmen.`); }
        if (!fs.existsSync(csv)) { if (fs.existsSync(tablesDir)) { problems.push(`'${t.table}': ${path.relative(dataDir, csv)} fehlt.`); } continue; }
        checkHash(`tables/${t.entity}.csv`, csv, `'${t.table}'`);
        const head = csvHeader(csv);
        const missing = t.columns.filter(c => !head.includes(c));
        if (missing.length) { problems.push(`'${t.table}': in ${path.basename(csv)} fehlen die Spalten ${missing.join(", ")}.`); }
    }
    const other = tables.filter(t => !t.entity && t.table !== SANDBOX_TABLE && !t.kinds.every(k => k === "calculated" || k === "calculationGroup"));
    if (other.length && lake.length) { notes.push(`Ohne Lakehouse-Tabelle (nicht geladen): ${other.map(t => `'${t.table}'`).join(", ")}.`); }
    if (fs.existsSync(tablesDir)) {
        const used = new Set(lake.map(t => `${t.entity}.csv`));
        const extra = fs.readdirSync(tablesDir).filter(f => f.endsWith(".csv") && !used.has(f));
        if (extra.length) { notes.push(`Nicht im Modell, nicht geladen: ${extra.join(", ")}.`); }
    }
    notes.push(`Ein vorhandenes Lakehouse „${lakehouse}“ nutzt up nur mit der Kennzeichnung Files/sandbox/${LAKE_MARKER}; Lakehouses mit Schemas kann fab table load nicht laden.`);
    notes.push("Tabellen gleichen Namens im Sandbox-Lakehouse werden überschrieben (--mode overwrite), CSV unter Files/sandbox ebenso (fab cp -f).");
    notes.push(plan.swapLocal ? "Lokales Modell wird nach dem Import auch auf die Sandbox umgestellt (echte Verbindung im Zustand außerhalb des Repos); zurück: dwg sandbox swap --to real."
        : "Das lokale Modell bleibt unverändert; die Verbindung setzt swap auf einer Kopie. Lokal umstellen: dwg sandbox swap --to sandbox (oder up mit swapLocal).");
    return { ...plan, steps: steps(plan) };
}

const loadArgs = (plan, t) => ["table", "load", `${plan.fab.lakehouse}/Tables/${t.entity}`, "--file", `${plan.fab.folder}/${t.entity}.csv`, "--format", "format=csv,header=true", "--mode", "overwrite"];
const cpArgs = (plan, t) => ["cp", t.csv, `${plan.fab.folder}/${t.entity}.csv`, "-f"];
const markerArgs = plan => ["cp", plan.marker, plan.fab.marker, "-f"];
const schemaArgs = (plan, t) => ["table", "schema", `${plan.fab.lakehouse}/Tables/${t.entity}`];

function steps(plan) {
    const s = [];
    s.push({ id: "ids", title: "Workspace-ID", show: shell("fab", ["get", plan.fab.workspace, "-q", "id"]) });
    s.push({ id: "lakehouse", title: "Lakehouse", show: `${shell("fab", ["exists", plan.fab.lakehouse])}${NL}falls nicht da: ${shell("fab", ["mkdir", plan.fab.lakehouse])}, ${shell("fab", ["mkdir", plan.fab.folder])}, ${shell("fab", markerArgs(plan))}`
        + `${NL}falls da: ${shell("fab", ["exists", plan.fab.marker])} (sonst Abbruch), ${shell("fab", ["get", plan.fab.lakehouse, "-q", "properties"])} (Schemas: Abbruch)` });
    s.push({ id: "upload", title: `CSV hochladen (${plan.tables.length})`, show: plan.tables.map(t => shell("fab", cpArgs(plan, t))).join(NL) || "keine" });
    s.push({ id: "load", title: `Tabellen laden (${plan.tables.length})`, show: plan.tables.map(t => shell("fab", loadArgs(plan, t))).join(NL) || "keine" });
    s.push({ id: "types", title: "Typen prüfen", show: plan.tables.map(t => shell("fab", schemaArgs(plan, t))).join(NL) || "keine" });
    s.push({ id: "endpoint", title: "Endpunkt lesen", show: plan.connection === "onelake" ? shell("fab", ["get", plan.fab.lakehouse, "-q", "id"])
        : [shell("fab", ["get", plan.fab.lakehouse, "-q", "properties.sqlEndpointProperties"]), shell("fab", ["get", plan.fab.lakehouse, "-q", "id"])].join(NL) });
    s.push({ id: "swap", title: "Modell auf Sandbox (Kopie)", show: `Kopie im Temp-Ordner ohne .pbi, ${STATE_FILE} und Rollen, dann dwg sandbox swap --to sandbox ${plan.connection === "onelake" ? "--endpoint <OneLake-URL>" : "--endpoint <SQL-Endpunkt> --database <ID>"}, Prüfung: liest nur aus der Sandbox` });
    s.push({ id: "import", title: "Modell importieren", show: shell("fab", ["import", plan.fab.model, "-i", "<Kopie>", "-f"]) });
    if (plan.swapLocal) { s.push({ id: "local", title: "Lokales Modell auf Sandbox", show: `dwg sandbox swap --model ${plan.modelDir} --to sandbox (echte Verbindung in den Zustand außerhalb des Repos)` }); }
    return s;
}

/** Plan als Text */
export function formatUpPlan(plan, { yes = false } = {}) {
    const rel = p => { const r = path.relative(process.cwd(), p); return r && !r.startsWith("..") && !path.isAbsolute(r) ? r : p; };
    const L = [yes ? "dwg sandbox up" : "dwg sandbox up · Plan (ändert nichts; ausführen mit --yes)"];
    L.push(`Modell: ${rel(plan.modelDir)} (${plan.connection === "onelake" ? "Direct Lake auf OneLake" : plan.connection === "sql" ? "Direct Lake über SQL-Endpunkt" : "keine Direct-Lake-Verbindung"})`);
    L.push(`Daten: ${rel(plan.dataDir)} (${plan.tables.length} Tabellen: ${plan.tables.map(t => t.entity).join(", ") || "keine"})`);
    L.push(`Ziel: Workspace „${plan.workspace}“, Lakehouse „${plan.lakehouse}“, Modell ${plan.fab.model} (fab import -f überschreibt ein vorhandenes)`);
    L.push("", "Schritte:");
    plan.steps.forEach((st, i) => L.push(`  ${i + 1}. ${st.title}: ${st.show}`));
    if (plan.notes.length) { L.push("", "Hinweise:", ...plan.notes.map(n => `  ${n}`)); }
    if (plan.problems.length) { L.push("", `Probleme (${plan.problems.length}, so läuft nichts):`, ...plan.problems.map(n => `  ${n}`)); }
    else if (!yes) { L.push("", "Bereit. Ausführen: derselbe Befehl mit --yes."); }
    return L.join("\n");
}

class StepError extends Error {}
const full = r => maskText([r.stdout?.trim(), r.stderr?.trim()].filter(Boolean).join("\n") || "(keine Ausgabe)");

/** Ausgabe von fab exists: true/false, sonst null */
export function existsOf(text) {
    const t = String(text ?? "").toLowerCase();
    if (/\btrue\b/.test(t)) { return true; }
    if (/\bfalse\b/.test(t)) { return false; }
    return null;
}

/** SQL-Endpunkt aus fab get … -q properties.sqlEndpointProperties: { host, id, status } (robust: JSON oder Text) */
export function endpointOf(text) {
    const s = String(text ?? "");
    const j = jsonOf(s);
    const props = j?.sqlEndpointProperties ?? j?.properties?.sqlEndpointProperties ?? j;
    const host = (typeof props?.connectionString === "string" ? props.connectionString : null)?.match(HOST)?.[0] ?? s.match(HOST)?.[0] ?? null;
    const id = (typeof props?.id === "string" && GUID.test(props.id) ? props.id : null) ?? (host ? s.replace(host, "").match(GUID)?.[0] : null) ?? null;
    const status = props?.provisioningStatus ?? (/\b(InProgress|Failed|Success)\b/.exec(s)?.[1] ?? null);
    return { host, id: id ? id.toLowerCase() : null, status };
}

/** Rollen aus einer Modellkopie entfernen (Ordner definition/roles und ref role in model.tmdl); Anzahl */
export function stripRoles(modelDir) {
    const dir = path.join(modelDir, "definition", "roles");
    let n = 0;
    if (fs.existsSync(dir)) { n = fs.readdirSync(dir).filter(f => f.endsWith(".tmdl")).length; fs.rmSync(dir, { recursive: true, force: true }); }
    const mf = path.join(modelDir, "definition", "model.tmdl");
    if (fs.existsSync(mf)) {
        const text = fs.readFileSync(mf, "utf8");
        const next = text.replace(/^ref role .*(?:\r?\n|$)/gm, "");
        if (next !== text) { fs.writeFileSync(mf, next); }
    }
    return n;
}

/** Anzeigename in .platform der Kopie setzen (fab import nimmt den Namen aus dem Ziel) */
function setDisplayName(modelDir, name) {
    const f = path.join(modelDir, ".platform");
    if (!fs.existsSync(f)) { return; }
    try {
        const j = JSON.parse(fs.readFileSync(f, "utf8"));
        if (j?.metadata) { j.metadata.displayName = name; fs.writeFileSync(f, `${JSON.stringify(j, null, 2)}\n`); }
    } catch { /* unverändert */ }
}

/**
 * Führt den Plan aus. Bricht beim ersten Fehler ab, mit der ganzen (gekürzten) Ausgabe des Befehls.
 * @param {object} plan  aus planUp
 * @param {object} [o]
 * @param {Function} [o.runner]  ({tool, cmd, args, cwd}) => Promise<{code, stdout, stderr}>
 * @param {Function} [o.log]
 * @param {Function} [o.sleep]   ms => Promise (Warten auf den SQL-Endpunkt)
 * @param {number} [o.tries]     Versuche für den SQL-Endpunkt (Vorgabe 30, alle 10 s)
 * @returns {Promise<{ok, failed, error, ids, endpoint, done, notes, refresh}>}
 */
export async function runUp(plan, { runner = defaultRunner, log = console.log, sleep = ms => new Promise(r => setTimeout(r, ms)), tries = 30 } = {}) {
    if (plan.problems.length) { return { ok: false, failed: "plan", error: `Plan mit ${plan.problems.length} Problemen:\n  ${plan.problems.join("\n  ")}`, ids: {}, endpoint: null, done: [], notes: [] }; }
    const ids = {}, done = [], notes = [], tmp = [];
    let n = 0, endpoint = null;
    const step = t => log(`\n[${++n}/${plan.steps.length}] ${t}`);
    const run = async args => { log(`  > ${shell("fab", args)}`); return runner({ tool: "fab", cmd: toolCmd("fab"), args, cwd: process.cwd() }); };
    const must = async (args, what) => {
        const r = await run(args);
        if (r.code !== 0) { throw new StepError(`${what} gescheitert (Exit ${r.code}):\n${full(r)}`); }
        return r;
    };
    const idOf = async (fabPath, what) => {
        const r = await must(["get", fabPath, "-q", "id"], `${what} lesen`);
        const m = (r.stdout ?? "").match(GUID);
        if (!m) { throw new StepError(`${what}: keine ID in der Ausgabe von fab get "${fabPath}" -q id:\n${full(r)}`); }
        return m[0].toLowerCase();
    };
    const exists = async (fabPath, what) => {
        const r = await must(["exists", fabPath], `${what} prüfen`);
        const there = existsOf(r.stdout);
        if (there == null) { throw new StepError(`${what}: fab exists "${fabPath}" liefert weder true noch false:\n${full(r)}`); }
        return there;
    };
    try {
        step("Workspace-ID");
        ids.workspace = await idOf(plan.fab.workspace, `Workspace „${plan.workspace}“`);
        done.push("ids");

        step(`Lakehouse „${plan.lakehouse}“`);
        if (!(await exists(plan.fab.lakehouse, "Lakehouse"))) {
            await must(["mkdir", plan.fab.lakehouse], "Lakehouse anlegen");
            await must(["mkdir", plan.fab.folder], "Ordner Files/sandbox anlegen");
            if (!fs.existsSync(plan.marker)) { throw new StepError(`${plan.marker} fehlt.`); }
            await must(markerArgs(plan), `Kennzeichnung ${LAKE_MARKER} hochladen`);
            notes.push(`Lakehouse „${plan.lakehouse}“ angelegt, gekennzeichnet mit Files/sandbox/${LAKE_MARKER}.`);
        } else {
            if (!(await exists(plan.fab.marker, "Kennzeichnung"))) {
                throw new StepError(`Lakehouse „${plan.lakehouse}“ gibt es schon, ohne Kennzeichnung Files/sandbox/${LAKE_MARKER}: nicht von dwg sandbox angelegt. Abbruch, damit keine Tabellen überschrieben werden. Anderen Namen mit --lakehouse.`);
            }
            const pr = await must(["get", plan.fab.lakehouse, "-q", "properties"], "Eigenschaften des Lakehouse lesen");
            const j = jsonOf(pr.stdout ?? "");
            const ds = j?.defaultSchema ?? j?.properties?.defaultSchema ?? (/"?defaultSchema"?\s*[:=]\s*"?([A-Za-z_][\w]*)/.exec(pr.stdout ?? "")?.[1] ?? null);
            if (ds && !/^(null|none)$/i.test(String(ds))) {
                throw new StepError(`Lakehouse „${plan.lakehouse}“ hat Schemas (defaultSchema ${ds}): fab table load kann es nicht laden. ${NOTEBOOK}`);
            }
            log("  schon da, gekennzeichnet");
        }
        done.push("lakehouse");

        step(`CSV hochladen (${plan.tables.length})`);
        for (const t of plan.tables) {
            if (!path.isAbsolute(t.csv) || !fs.existsSync(t.csv)) { throw new StepError(`${t.csv} fehlt.`); }
            await must(cpArgs(plan, t), `Upload ${t.entity}.csv`);
        }
        done.push("upload");

        step(`Tabellen laden (${plan.tables.length})`);
        for (const t of plan.tables) { await must(loadArgs(plan, t), `fab table load ${t.entity}`); }
        done.push("load");

        step("Typen prüfen");
        const bad = [];
        for (const t of plan.tables) {
            const r = await must(schemaArgs(plan, t), `fab table schema ${t.entity}`);
            const cols = parseTableSchema(r.stdout ?? "");
            if (!cols.length) { throw new StepError(`fab table schema ${t.entity}: keine Spalten in der Ausgabe:\n${full(r)}`); }
            const got = new Map(cols.map(c => [String(c.name).toLowerCase(), c.type]));
            for (const c of t.columns) {
                const want = t.types?.[c] ?? "string";
                const have = got.get(c.toLowerCase());
                if (have == null) { bad.push(`'${t.table}'[${c}]: fehlt im Lakehouse`); }
                else if (!typeMatches(want, have)) { bad.push(`'${t.table}'[${c}]: Modell ${want}, Lakehouse ${normType(have)}`); }
            }
        }
        if (bad.length) { throw new StepError(`Typen im Lakehouse passen nicht zum Modell (${bad.length}); Direct Lake liest so falsch oder gar nicht:\n  ${bad.join("\n  ")}\n${NOTEBOOK}`); }
        done.push("types");

        step("Endpunkt lesen");
        let swapArgs, expect;
        if (plan.connection === "onelake") {
            ids.lakehouse = await idOf(plan.fab.lakehouse, `Lakehouse „${plan.lakehouse}“`);
            endpoint = `https://onelake.dfs.fabric.microsoft.com/${ids.workspace}/${ids.lakehouse}`;
            swapArgs = { endpoint };
            expect = { url: endpoint };
        } else {
            let ep = null;
            for (let i = 1; i <= tries; i++) {
                const r = await must(["get", plan.fab.lakehouse, "-q", "properties.sqlEndpointProperties"], "SQL-Endpunkt lesen");
                ep = endpointOf(r.stdout);
                if (ep.host && (!ep.status || /^success$/i.test(ep.status))) { break; }
                if (ep.status && /^failed$/i.test(ep.status)) { throw new StepError(`SQL-Endpunkt des Lakehouse meldet Failed:\n${full(r)}`); }
                if (i === tries) { throw new StepError(`SQL-Endpunkt nach ${tries} Versuchen nicht bereit (${ep.status ?? "ohne Host"}):\n${full(r)}`); }
                log(`  SQL-Endpunkt noch nicht bereit (${ep.status ?? "ohne Host"}), warte …`);
                await sleep(10000);
            }
            ids.lakehouse = await idOf(plan.fab.lakehouse, `Lakehouse „${plan.lakehouse}“`);
            ids.sqlEndpoint = ep.id;
            endpoint = ep.host;
            // Sql.Database erwartet die ID des SQL-Endpunkts; fehlt sie in der Ausgabe, die des Lakehouse
            swapArgs = { endpoint: ep.host, database: ep.id ?? ids.lakehouse };
            expect = { host: swapArgs.endpoint, id: swapArgs.database };
            if (!ep.id) { notes.push("Keine ID des SQL-Endpunkts in der Ausgabe: Sql.Database bekommt die Lakehouse-ID. Bei Fehlern im Refresh prüfen."); }
        }
        log(`  ${mask(endpoint)}`);
        done.push("endpoint");

        step("Modell auf Sandbox (Kopie)");
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-")); tmp.push(dir);
        const copy = path.join(dir, `${plan.modelName.replace(/[<>:"/\\|?*]/g, "_")}.SemanticModel`);
        fs.cpSync(plan.modelDir, copy, { recursive: true, filter: src => { const r = path.relative(plan.modelDir, src).split(path.sep); return !r.includes(".pbi") && r[0] !== STATE_FILE; } });
        let sw;
        try { sw = swap({ modelDir: copy, to: "sandbox", ...swapArgs, workspaceId: ids.workspace, noState: true }); }
        catch (e) { throw new StepError(`swap auf der Kopie gescheitert: ${maskText(e.message)}`); }
        for (const x of sw.notes.filter(x => /^(Sql\.Database|AzureStorage)/.test(x))) { log(`  ${x}`); }
        const roles = stripRoles(copy);
        if (roles) { notes.push(`${roles} Rollen in der Kopie entfernt (Mitglieder sind echte Identitäten); RLS in der Sandbox bei Bedarf neu anlegen.`); }
        setDisplayName(copy, plan.modelName);
        const v = verifySandboxCopy(copy, { expect });
        if (!v.ok || !v.marked) {
            throw new StepError(`Kopie liest nicht nur aus der Sandbox, nichts importiert:\n  ${[...v.problems, ...(v.marked ? [] : ["Kennzeichnung _Sandbox fehlt."])].join("\n  ")}`);
        }
        done.push("swap");

        step("Modell importieren (fab import)");
        await must(["import", plan.fab.model, "-i", copy, "-f"], "fab import");
        ids.model = await idOf(plan.fab.model, `Modell „${plan.modelName}“ nach dem Import`);
        done.push("import");

        if (plan.swapLocal) {
            step("Lokales Modell auf Sandbox");
            let loc;
            try { loc = swap({ modelDir: plan.modelDir, to: "sandbox", ...swapArgs, workspaceId: ids.workspace }); }
            catch (e) { throw new StepError(`swap des lokalen Modells gescheitert: ${maskText(e.message)}`); }
            notes.push(`Lokales Modell zeigt auf die Sandbox${loc.changed.length ? "" : " (war schon so)"}; zurück: dwg sandbox swap --model "${plan.modelDir}" --to real.`);
            done.push("local");
        }
        const refresh = `fab api -A powerbi "groups/${ids.workspace}/datasets/${ids.model}/refreshes" -X post -i <Datei: {"notifyOption": "NoNotification"}>`;
        notes.push(`Jetzt neu laden (Direct Lake: Framing), im Dienst „Aktualisieren“ oder: ${refresh}`);
        return { ok: true, failed: null, error: null, ids, endpoint: mask(endpoint), done, notes, refresh };
    } catch (e) {
        if (!(e instanceof StepError)) { throw e; }
        return { ok: false, failed: plan.steps[done.length]?.id ?? null, error: e.message, ids, endpoint: endpoint ? mask(endpoint) : null, done, notes };
    } finally {
        for (const d of tmp) { fs.rmSync(d, { recursive: true, force: true }); }
    }
}

/** Ergebnis als Text */
export function formatUpResult(r) {
    if (!r.ok) { return `Abbruch bei ${r.failed ?? "?"}:\n${r.error}${r.done.length ? `\nErledigt: ${r.done.join(", ")}` : ""}`; }
    return [`Fertig: ${r.done.length} Schritte.`, `  Workspace ${r.ids.workspace}, Lakehouse ${r.ids.lakehouse}, Modell ${r.ids.model}`, `  Endpunkt ${r.endpoint}`,
        ...r.notes.map(x => `  ${x}`)].join("\n");
}
