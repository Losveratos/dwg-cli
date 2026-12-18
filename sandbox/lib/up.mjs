// dwg sandbox up: synthetische Daten in ein Sandbox-Lakehouse laden und das Modell (Direct Lake) darauf zeigen lassen.
//
//   planUp(o)            liest nur: Modell, CSV-Ordner, Namen. Probleme sperren den Lauf.
//   formatUpPlan(plan)   Plan als Text
//   runUp(plan, o)       führt aus; jeder fab-Aufruf geht über o.runner (Tests: Attrappe)
//
// Ablauf: Workspace-ID, Lakehouse (anlegen, falls es fehlt), CSV nach Files/sandbox, fab table load je Tabelle,
// SQL-Endpunkt lesen, swap auf einer Kopie des Modells im Temp-Ordner, fab import. Das lokale Modell bleibt, wie es ist.
// Sicherung: nur in Workspaces mit „sandbox“ im Namen, außer allowAnyWorkspace. Pfade für fab immer absolut.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultRunner, toolCmd, jsonOf, shell } from "../../deploy/lib/deploy.mjs";
import { parseTmdl } from "../../model/lib/read.mjs";
import { swap, mask, STATE_FILE } from "./swap.mjs";
import { BAD_DELTA, SANDBOX_TABLE } from "./model.mjs";

const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const HOST = /[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:datawarehouse\.fabric\.microsoft\.com|datawarehouse\.pbidedicated\.windows\.net)/;
const strip = (s, suffix) => (s && s.toLowerCase().endsWith(suffix.toLowerCase()) ? s.slice(0, -suffix.length) : s);
const NL = "\n     ";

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

/** Tabellen des Modells mit Direct-Lake-Partition: [{ table, entity, columns: [sourceColumn], calculated: [Name] }] */
function lakeTables(modelDir) {
    const dir = path.join(modelDir, "definition", "tables");
    const out = [];
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith(".tmdl")).sort()) {
        for (const t of parseTmdl(fs.readFileSync(path.join(dir, f), "utf8")).children.filter(c => c.type === "table")) {
            const parts = t.children.filter(c => c.type === "partition");
            const ent = parts.find(p => p.props.entityName);
            const cols = t.children.filter(c => c.type === "column");
            out.push({ table: t.name, entity: ent ? ent.props.entityName.replace(/^"(.*)"$/, "$1") : null, kinds: parts.map(p => String(p.value ?? "").split(/\s/)[0]),
                columns: cols.filter(c => c.value == null && c.props.sourceColumn).map(c => c.props.sourceColumn.replace(/^"(.*)"$/, "$1")),
                calculated: cols.filter(c => c.value != null).map(c => c.name) });
        }
    }
    return out;
}

/** Anzeigename des Modells (.platform, sonst Ordner) */
function modelNameOf(modelDir) {
    try { const n = JSON.parse(fs.readFileSync(path.join(modelDir, ".platform"), "utf8")).metadata?.displayName; if (n) { return n; } } catch { /* Ordnername */ }
    return path.basename(modelDir).replace(/\.SemanticModel$/i, "");
}

/**
 * Plan: liest nur.
 * @param {object} o
 * @param {string} o.modelDir   X.SemanticModel (Direct Lake)
 * @param {string} o.dataDir    Ausgabe von dwg sandbox generate (tables/*.csv)
 * @param {string} o.workspace  Workspace (Anzeigename, mit oder ohne .Workspace)
 * @param {string} [o.lakehouse] Lakehouse (Vorgabe: <Modell>_Sandbox)
 * @param {string} [o.name]     Name des Modells im Workspace (Vorgabe: .platform bzw. Ordner)
 * @param {boolean} [o.allowAnyWorkspace]  auch Workspaces ohne „sandbox“ im Namen
 */
export function planUp(o = {}) {
    if (!o.modelDir) { throw new Error("--model fehlt."); }
    if (!o.dataDir) { throw new Error("--data fehlt (Ausgabe von dwg sandbox generate)."); }
    if (!o.workspace) { throw new Error("--workspace fehlt (Anzeigename des Fabric-Workspace)."); }
    const problems = [], notes = [];
    const modelDir = path.resolve(o.modelDir), dataDir = path.resolve(o.dataDir);
    const workspace = strip(String(o.workspace), ".Workspace");
    const modelName = o.name ?? modelNameOf(modelDir);
    const lakehouse = strip(String(o.lakehouse ?? defaultLakehouse(modelName)), ".Lakehouse");
    const ws = `${workspace}.Workspace`, lh = `${ws}/${lakehouse}.Lakehouse`;
    const plan = { modelDir, dataDir, workspace, lakehouse, modelName, connection: null, tables: [],
        fab: { workspace: ws, lakehouse: lh, folder: `${lh}/Files/sandbox`, model: `${ws}/${modelName}.SemanticModel` }, problems, notes };

    if (!/sandbox/i.test(workspace)) {
        if (o.allowAnyWorkspace) { notes.push(`Workspace „${workspace}“ trägt nicht „sandbox“ im Namen; erlaubt mit --allow-any-workspace. Synthetische Daten dort klar kennzeichnen.`); }
        else { problems.push(`Workspace „${workspace}“ trägt nicht „sandbox“ im Namen: Abbruch, damit keine synthetischen Daten neben echten landen. Anderer Workspace oder --allow-any-workspace.`); }
    }
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(lakehouse)) { problems.push(`Lakehouse-Name „${lakehouse}“: nur Buchstaben, Ziffern und Unterstrich, zuerst ein Buchstabe.`); }

    if (!fs.existsSync(path.join(modelDir, "definition", "tables"))) { problems.push(`Kein TMDL-Modell unter ${modelDir} (definition/tables fehlt).`); return { ...plan, steps: steps(plan) }; }
    const expr = path.join(modelDir, "definition", "expressions.tmdl");
    const exprText = fs.existsSync(expr) ? fs.readFileSync(expr, "utf8") : "";
    plan.connection = /Sql\.Database\(/.test(exprText) ? "sql" : /AzureStorage\.DataLake\(/.test(exprText) ? "onelake" : null;
    const tables = lakeTables(modelDir);
    const lake = tables.filter(t => t.entity);
    if (!lake.length || !plan.connection) {
        problems.push(tables.some(t => t.kinds.includes("m"))
            ? "Import-Modell: up lädt nach Fabric und braucht ein Direct-Lake-Modell. Für Power BI ohne Fabric: dwg sandbox swap --to sandbox --folder <ordner>."
            : "Kein Direct-Lake-Modell (keine Partition entity mit DatabaseQuery in expressions.tmdl).");
    }
    const tablesDir = path.join(dataDir, "tables");
    if (!fs.existsSync(tablesDir)) { problems.push(`${path.join(dataDir, "tables")} fehlt (erst dwg sandbox generate).`); }
    for (const t of lake) {
        const csv = path.join(tablesDir, `${t.entity}.csv`);
        const row = { table: t.table, entity: t.entity, csv, columns: t.columns };
        plan.tables.push(row);
        if (BAD_DELTA.test(t.entity) || !/^[A-Za-z0-9_]+$/.test(t.entity)) { problems.push(`'${t.table}': Lakehouse-Tabelle „${t.entity}“ braucht einen Namen aus Buchstaben, Ziffern und Unterstrich.`); }
        const bad = t.columns.filter(c => BAD_DELTA.test(c));
        if (bad.length) { problems.push(`'${t.table}': Quellspalten mit Leerzeichen oder Sonderzeichen (${bad.join(", ")}); Delta (Direct Lake) braucht Namen ohne.`); }
        if (t.calculated.length) { notes.push(`'${t.table}': berechnete Spalten (${t.calculated.join(", ")}) gehen in Direct Lake nicht; in die Daten aufnehmen.`); }
        if (!fs.existsSync(csv)) { if (fs.existsSync(tablesDir)) { problems.push(`'${t.table}': ${path.relative(dataDir, csv)} fehlt.`); } continue; }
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
    notes.push("Schema-fähige Lakehouses (mit dbo-Schemas) unterstützen fab table load laut Doku nicht: dann die CSV per Notebook laden (spark.read.csv, saveAsTable). dwg legt ein neues Lakehouse ohne Schemas an.");
    notes.push("Tabellen gleichen Namens im Lakehouse werden überschrieben (--mode overwrite), CSV unter Files/sandbox ebenso (fab cp -f).");
    notes.push(`Das lokale Modell bleibt unverändert; die Verbindung setzt swap auf einer Kopie. Lokal umstellen: dwg sandbox swap --to sandbox.`);
    return { ...plan, steps: steps(plan) };
}

const loadArgs = (plan, t) => ["table", "load", `${plan.fab.lakehouse}/Tables/${t.entity}`, "--file", `${plan.fab.folder}/${t.entity}.csv`, "--format", "format=csv,header=true", "--mode", "overwrite"];
const cpArgs = (plan, t) => ["cp", t.csv, `${plan.fab.folder}/${t.entity}.csv`, "-f"];

function steps(plan) {
    const s = [];
    s.push({ id: "ids", title: "Workspace-ID", show: shell("fab", ["get", plan.fab.workspace, "-q", "id"]) });
    s.push({ id: "lakehouse", title: "Lakehouse", show: `${shell("fab", ["exists", plan.fab.lakehouse])}, falls nicht da:${NL}${shell("fab", ["mkdir", plan.fab.lakehouse])}` });
    s.push({ id: "folder", title: "Ordner Files/sandbox", show: `${shell("fab", ["exists", plan.fab.folder])}, falls nicht da:${NL}${shell("fab", ["mkdir", plan.fab.folder])}` });
    s.push({ id: "upload", title: `CSV hochladen (${plan.tables.length})`, show: plan.tables.map(t => shell("fab", cpArgs(plan, t))).join(NL) || "keine" });
    s.push({ id: "load", title: `Tabellen laden (${plan.tables.length})`, show: plan.tables.map(t => shell("fab", loadArgs(plan, t))).join(NL) || "keine" });
    s.push({ id: "endpoint", title: "Endpunkt lesen", show: plan.connection === "onelake" ? shell("fab", ["get", plan.fab.lakehouse, "-q", "id"])
        : [shell("fab", ["get", plan.fab.lakehouse, "-q", "properties.sqlEndpointProperties"]), shell("fab", ["get", plan.fab.lakehouse, "-q", "id"])].join(NL) });
    s.push({ id: "swap", title: "Modell auf Sandbox", show: `Kopie im Temp-Ordner, dann dwg sandbox swap --to sandbox ${plan.connection === "onelake" ? "--endpoint <OneLake-URL>" : "--endpoint <SQL-Endpunkt> --database <ID>"}` });
    s.push({ id: "import", title: "Modell importieren", show: shell("fab", ["import", plan.fab.model, "-i", "<Kopie>", "-f"]) });
    return s;
}

/** Plan als Text */
export function formatUpPlan(plan, { yes = false } = {}) {
    const rel = p => { const r = path.relative(process.cwd(), p); return r && !r.startsWith("..") && !path.isAbsolute(r) ? r : p; };
    const L = [yes ? "dwg sandbox up" : "dwg sandbox up · Plan (ändert nichts; ausführen mit --yes)"];
    L.push(`Modell: ${rel(plan.modelDir)} („${plan.modelName}“, ${plan.connection === "onelake" ? "Direct Lake auf OneLake" : plan.connection === "sql" ? "Direct Lake über SQL-Endpunkt" : "keine Direct-Lake-Verbindung"})`);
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
const full = r => [r.stdout?.trim(), r.stderr?.trim()].filter(Boolean).join("\n") || "(keine Ausgabe)";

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

/**
 * Führt den Plan aus. Bricht beim ersten Fehler ab, mit der ganzen Ausgabe des Befehls.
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
    const ensure = async (fabPath, what) => {
        const r = await must(["exists", fabPath], `${what} prüfen`);
        const there = existsOf(r.stdout);
        if (there == null) { throw new StepError(`${what}: fab exists "${fabPath}" liefert weder true noch false:\n${full(r)}`); }
        if (there) { log("  schon da"); return false; }
        await must(["mkdir", fabPath], `${what} anlegen`);
        return true;
    };
    try {
        step("Workspace-ID");
        ids.workspace = await idOf(plan.fab.workspace, `Workspace „${plan.workspace}“`);
        done.push("ids");

        step(`Lakehouse „${plan.lakehouse}“`);
        if (await ensure(plan.fab.lakehouse, "Lakehouse")) { notes.push(`Lakehouse „${plan.lakehouse}“ angelegt.`); }
        done.push("lakehouse");

        step("Ordner Files/sandbox");
        await ensure(plan.fab.folder, "Ordner Files/sandbox");
        done.push("folder");

        step(`CSV hochladen (${plan.tables.length})`);
        for (const t of plan.tables) {
            if (!path.isAbsolute(t.csv) || !fs.existsSync(t.csv)) { throw new StepError(`${t.csv} fehlt.`); }
            await must(cpArgs(plan, t), `Upload ${t.entity}.csv`);
        }
        done.push("upload");

        step(`Tabellen laden (${plan.tables.length})`);
        for (const t of plan.tables) { await must(loadArgs(plan, t), `fab table load ${t.entity}`); }
        done.push("load");

        step("Endpunkt lesen");
        let swapArgs;
        if (plan.connection === "onelake") {
            ids.lakehouse = await idOf(plan.fab.lakehouse, `Lakehouse „${plan.lakehouse}“`);
            endpoint = `https://onelake.dfs.fabric.microsoft.com/${ids.workspace}/${ids.lakehouse}`;
            swapArgs = { endpoint };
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
            if (!ep.id) { notes.push("Keine ID des SQL-Endpunkts in der Ausgabe: Sql.Database bekommt die Lakehouse-ID. Bei Fehlern im Refresh prüfen."); }
        }
        log(`  ${mask(endpoint)}`);
        done.push("endpoint");

        step("Modell auf Sandbox (Kopie)");
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-")); tmp.push(dir);
        const copy = path.join(dir, `${plan.modelName.replace(/[<>:"/\\|?*]/g, "_")}.SemanticModel`);
        fs.cpSync(plan.modelDir, copy, { recursive: true, filter: src => { const r = path.relative(plan.modelDir, src).split(path.sep); return !r.includes(".pbi") && r[0] !== STATE_FILE; } });
        const sw = swap({ modelDir: copy, to: "sandbox", ...swapArgs, workspaceId: ids.workspace });
        for (const x of sw.notes.filter(x => /^(Sql\.Database|AzureStorage)/.test(x))) { log(`  ${x}`); }
        fs.rmSync(path.join(copy, STATE_FILE), { force: true });
        done.push("swap");

        step("Modell importieren (fab import)");
        await must(["import", plan.fab.model, "-i", copy, "-f"], "fab import");
        ids.model = await idOf(plan.fab.model, `Modell „${plan.modelName}“ nach dem Import`);
        done.push("import");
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
