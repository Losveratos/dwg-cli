// dwg deploy: der letzte Schritt des Kreislaufs in einem Befehl. Aus der App-Spec entstehen Fabric App (Rayfin) und
// Power-BI-Bericht und gehen in einen Workspace, auf ein Semantikmodell, das dort schon liegt.
//
//   planDeploy(opts)        liest nur: Spec, App, Bericht, lokales Modell, dwg check. Ändert nichts, auch lokal nichts.
//   formatPlan(plan)        Plan als Text (Seiten, Konnektor, Ziel-Items, Rebind, Refresh, Befehle)
//   runDeploy(plan, o)      führt die Schritte aus; jeder externe Aufruf geht über o.runner (Tests: Attrappe)
//
// Reihenfolge: erst alles lokal erzeugen und prüfen (check, app page, pbip pages, validate), dann veröffentlichen
// (rayfin up, fab import, Rebind, Refresh). Scheitert eine Prüfung, ist online nichts verändert. Jeder Lauf hat eine
// Release-ID und schreibt ein Protokoll (.dwg/deploys/<Release-ID>.json neben der Spec), auch bei Abbruch; bei
// Teilerfolg nennt es, was live ist und wie der Wiederanlauf geht.
//
// Externe Werkzeuge: fab (Fabric CLI), te (Tabular Editor CLI), rayfin (aus node_modules der App) und nur mit --pbir
// die pbir CLI (Lizenz nur für nicht-kommerzielle Nutzung, siehe LIZENZEN.md). Pfade für
// fab immer absolut (Windows: fab liest relative Pfade als Fabric-Pfade). Fehler zeigen die ganze Ausgabe, nicht nur
// die letzte Zeile („Request Id“).
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readSpec } from "../../templates/lib/readspec.mjs";
import { connectorsOf, addOnlyOf } from "../../app/lib/app.mjs";
import { readModel } from "../../pbip/lib/tmdl.mjs";
import { pageConflicts, missingVisuals, conflictText } from "../../pbip/lib/report.mjs";
import { runCheck } from "../../rules/lib/engine.mjs";
import { PULL_MARKER, readPullMarker, writePullMarker, reportHash } from "../../fabric/pull.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "../..");
const DWG = path.join(ROOT, "dwg.mjs");
/**
 * `dwg validate` (PBIR-Schemas) möglich? Braucht die npm-Pakete ajv und ajv-formats und das Prüfskript; beides fehlt
 * im Plugin ohne npm ci bzw. in der Verzeichnis-Variante. Dann prüft nur pbir validate (mit --pbir) den Bericht.
 */
export const schemaPackages = (root = ROOT) => ["ajv", "ajv-formats"].every(p => fs.existsSync(path.join(root, "node_modules", p, "package.json")))
    && fs.existsSync(path.join(root, "pbip", "test", "validate.mjs"));
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Sandbox-Workspace: „sandbox“ als eigenes Wort (davor Anfang, Leerzeichen, _ . -; danach Ende, Leerzeichen, _ .).
 * „Sandbox-freie Zone“ zählt nicht. Namen mit PROD/Produktion/Live zählen nie als Sandbox.
 */
export const SANDBOX_WS = /(^|[\s_.-])sandbox($|[\s_.])/i;
export const PROD_WS = /(^|[\s_.-])(prod|production|produktion|produktiv|live)($|[\s_.-])/i;
/** Muster aus Option (RegExp oder Text) oder Vorgabe */
export function workspacePatternOf(p) {
    if (p == null || p === "") { return SANDBOX_WS; }
    if (p instanceof RegExp) { return p; }
    try { return new RegExp(String(p), "i"); } catch (e) { throw new Error(`Workspace-Muster „${p}“ ist kein gültiger regulärer Ausdruck (${e.message}).`); }
}
/** Trägt der Workspace „sandbox“ im Namen (und kein PROD)? */
export const isSandboxWorkspace = (name, pattern) => workspacePatternOf(pattern).test(String(name ?? "")) && !PROD_WS.test(String(name ?? ""));
/** Markierung von dwg sandbox im Modellordner */
export const SANDBOX_MARKER = ".dwg-sandbox.json";

/** Zeichen, die im Namen eines Fabric-App-Items scheitern (`&` bricht rayfin up ab) */
const BAD_ITEM_CHARS = /[&<>"\\/:*?|]/;

/** Anzeige eines Befehls, Argumente mit Leerzeichen in Anführungszeichen */
export const shell = (cmd, args) => [cmd, ...args.map(a => (/[\s"&]/.test(a) || a === "" ? `"${a.replace(/"/g, '\\"')}"` : a))].join(" ");

const strip = (s, suffix) => (s && s.toLowerCase().endsWith(suffix.toLowerCase()) ? s.slice(0, -suffix.length) : s);
const rel = p => { const r = path.relative(process.cwd(), p); return r && !r.startsWith("..") && !path.isAbsolute(r) ? r : p; };

/** Name eines Workspace für rayfin/.deployments.json (wie rayfin: sanitizeWorkspaceName) */
export function workspaceKey(name) {
    return name.slice(0, 200).toLowerCase().replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
}

/** Konnektor-Block aus rayfin.yml mit Ziel (workspaceId, itemId), ohne YAML-Bibliothek */
export function connectorTarget(appDir, name) {
    const yml = fs.readFileSync(path.join(appDir, "rayfin", "rayfin.yml"), "utf8");
    const block = yml.split(/^connectors:\s*$/m)[1] ?? "";
    const parts = block.split(/^(?=\s*-\s*name:)/m);
    const part = parts.find(p => new RegExp(`^\\s*-\\s*name:\\s*["']?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']?\\s*$`, "m").test(p));
    if (!part) { return null; }
    const val = k => part.match(new RegExp(`^\\s*${k}:\\s*["']?([^"'\\s]+)`, "m"))?.[1] ?? null;
    return { workspaceId: val("workspaceId"), itemId: val("itemId") };
}

/** rayfin/.project-Daten: Projekt-ID aus rayfin.yml und Eintrag aus .deployments.json für den Workspace */
function rayfinTarget(appDir, workspace) {
    const yml = fs.readFileSync(path.join(appDir, "rayfin", "rayfin.yml"), "utf8");
    const id = yml.match(/^id:[ \t]*(.*?)[ \t]*(?:#.*)?$/m)?.[1].replace(/^(["'])(.*)\1$/, "$2") || null;
    let recorded = null;
    const f = path.join(appDir, "rayfin", ".deployments.json");
    if (fs.existsSync(f)) {
        try {
            const reg = JSON.parse(fs.readFileSync(f, "utf8"));
            recorded = reg.deployments?.[workspaceKey(workspace)] ?? null;
        } catch { /* rayfin liest kaputte Dateien als leer */ }
    }
    return { id, recorded };
}

/** CLI von Rayfin im App-Ordner (npm install dort legt sie an) */
export const rayfinMain = appDir => path.join(appDir, "node_modules", "@microsoft", "rayfin-cli", "scripts", "main");

/** Bericht im PBIP-Ordner: X.Report direkt, sonst der einzige bzw. der mit --report genannte */
function findReport(pbip, report) {
    if (/\.Report$/i.test(path.basename(pbip))) { return path.resolve(pbip); }
    if (!fs.existsSync(pbip)) { throw new Error(`PBIP-Ordner ${pbip} nicht gefunden.`); }
    const all = fs.readdirSync(pbip, { withFileTypes: true }).filter(e => e.isDirectory() && /\.Report$/i.test(e.name)).map(e => e.name);
    if (report) {
        const want = /\.Report$/i.test(report) ? report : `${report}.Report`;
        const hit = all.find(n => n.toLowerCase() === want.toLowerCase());
        if (!hit) { throw new Error(`Bericht ${want} gibt es in ${pbip} nicht. Da: ${all.join(", ") || "keiner"}.`); }
        return path.resolve(pbip, hit);
    }
    if (all.length === 1) { return path.resolve(pbip, all[0]); }
    throw new Error(all.length ? `${pbip} hat ${all.length} Berichte (${all.join(", ")}): --report <Name> angeben.`
        : `${pbip} hat keinen Bericht (*.Report). Erst node dwg.mjs pbip new --out "<Name>.Report" --name "<Name>" --model <X>.SemanticModel --template <Y>.Report.`);
}

/** Anzeigename des Berichts: .platform, sonst Ordnername */
function reportName(reportDir) {
    const f = path.join(reportDir, ".platform");
    if (fs.existsSync(f)) {
        try { const n = JSON.parse(fs.readFileSync(f, "utf8")).metadata?.displayName; if (n) { return n; } } catch { /* Ordnername */ }
    }
    return strip(path.basename(reportDir), ".Report");
}

/** byPath-Modell des Berichts (definition.pbir) */
function localModelOf(reportDir) {
    const f = path.join(reportDir, "definition.pbir");
    if (!fs.existsSync(f)) { throw new Error(`${reportDir}: definition.pbir fehlt.`); }
    const pbir = JSON.parse(fs.readFileSync(f, "utf8"));
    const p = pbir.datasetReference?.byPath?.path;
    return p ? path.resolve(reportDir, p) : null;
}

/** Werkzeuge; DWG_FAB, DWG_TE, DWG_PBIR setzen andere Programme */
export const toolCmd = (tool, env = process.env) => ({ fab: env.DWG_FAB || "fab", te: env.DWG_TE || "te", pbir: env.DWG_PBIR || "pbir" })[tool];

/**
 * --model: Name des Modells oder "<Workspace>/<Modell>", wenn es in einem anderen Workspace liegt als der Bericht (wie
 * `dwg fabric pull` es ausgibt). Getrennt wird am ersten „/“, wie in den Pfaden der Fabric CLI.
 */
export function modelRefOf(value, workspace) {
    if (value == null) { return { model: null, modelWorkspace: null }; }
    const s = String(value), i = s.indexOf("/");
    if (i < 0) { return { model: strip(s, ".SemanticModel"), modelWorkspace: null }; }
    const mws = strip(s.slice(0, i).trim(), ".Workspace"), model = strip(s.slice(i + 1).trim(), ".SemanticModel");
    if (!mws || !model) { throw new Error(`--model „${s}“: erwartet <Modell> oder <Workspace>/<Modell>.`); }
    return { model, modelWorkspace: workspace && mws.toLowerCase() === workspace.toLowerCase() ? null : mws };
}

/** Datum und Uhrzeit für Meldungen (21.12.2026, 11:23) */
const when = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" }); };

/**
 * Bericht aus dem Workspace exportieren (Temp-Ordner, danach weg) und seine Prüfsumme bilden, wie dwg fabric pull sie
 * beim Holen merkt. { hash } oder { error } (nicht angemeldet, kein Zugriff, Bericht fehlt).
 */
async function serviceHash(fabItem, runner) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-vergleich-"));
    try {
        const r = await runner({ tool: "fab", cmd: toolCmd("fab"), args: ["export", fabItem, "-o", dir, "-f"], cwd: dir });
        if (r.code !== 0) { return { error: (full(r).split("\n").find(l => l.trim()) ?? "").trim().slice(0, 200) || `Exit ${r.code}` }; }
        const sub = fs.readdirSync(dir).find(n => /\.Report$/i.test(n));
        return sub ? { hash: reportHash(path.join(dir, sub)) } : { error: "fab export hat keinen Bericht geschrieben" };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/**
 * Bericht aus `dwg fabric pull` (Merkdatei .dwg-fabric-pull.json neben dem Bericht): Warnung, dass der Deploy den
 * Bericht im Workspace ersetzt; mit Runner Vergleich mit dem Stand im Workspace (abweichend: Problem).
 */
async function pulledCheck(plan, { dir, name, workspace, runner, problems, notes }) {
    const outDir = path.dirname(dir);
    const entry = readPullMarker(outDir).reports[path.basename(dir)];
    if (!entry) { return; }
    plan.pbip.pulled = { ...entry, file: path.join(outDir, PULL_MARKER) };
    const same = String(entry.workspace ?? "").toLowerCase() === workspace.toLowerCase() && String(entry.report ?? "").toLowerCase() === name.toLowerCase();
    if (!same) {
        notes.push(`Bericht geholt aus „${entry.workspace}“ („${entry.report}“), Ziel ist „${workspace}“ („${name}“): fab import -f ersetzt dort einen gleichnamigen Bericht.`);
        return;
    }
    const since = entry.syncedAt ? `dem letzten Deploy am ${when(entry.syncedAt)}` : `dem Holen am ${when(entry.pulledAt)}`;
    plan.warnings.push({ code: "SERVICE_REPLACE", text: `Der Bericht im Workspace wird ersetzt. Änderungen im Service seit ${since} gehen verloren.` });
    if (!runner || !entry.reportHash) {
        notes.push(`Vergleich mit dem Workspace: ${entry.reportHash ? "nicht geprüft" : "nicht möglich (keine Prüfsumme gemerkt)"}; die Warnung SERVICE_REPLACE gilt.`);
        return;
    }
    const c = await serviceHash(plan.pbip.fabItem, runner);
    plan.pbip.service = c.error ? { error: c.error } : { same: c.hash === entry.reportHash };
    if (c.error) { notes.push(`Vergleich mit dem Workspace nicht möglich (${c.error}); die Warnung SERVICE_REPLACE gilt.`); }
    else if (c.hash !== entry.reportHash) {
        problems.push(`Bericht: „${name}“ wurde im Workspace seit ${since} geändert; der Deploy würde diese Änderungen überschreiben. Erst neu holen `
            + `(node dwg.mjs fabric pull --workspace "${workspace}" --report "${entry.report}" --out "${rel(outDir)}" --force), dann erneut deployen; die Seiten baut dwg aus der Spec neu.`);
    } else { notes.push(`Bericht im Workspace unverändert seit ${since} (Vergleich per fab export).`); }
}

/**
 * Plan: liest nur. Probleme (problems) verhindern den Lauf; Hinweise (notes) nicht.
 * @param {object} o
 * @param {string} o.spec          App-Spec
 * @param {string} o.workspace     Workspace (Anzeigename, mit oder ohne .Workspace)
 * @param {string} [o.model]       Semantikmodell im Workspace (mit oder ohne .SemanticModel)
 * @param {string} [o.app]         Rayfin-App-Ordner
 * @param {string} [o.connector]   Konnektor in rayfin.yml (Vorgabe: der einzige fabric-semanticmodel)
 * @param {string} [o.itemName]    Name des App-Items (Vorgabe: wie rayfin, aus .deployments.json bzw. Projekt-ID)
 * @param {string} [o.pbip]        PBIP-Projektordner oder X.Report
 * @param {string} [o.report]      Bericht im PBIP-Ordner
 * @param {string} [o.localModel]  lokales X.SemanticModel (Vorgabe: byPath des Berichts)
 * @param {boolean} [o.noApp] @param {boolean} [o.noPbip] @param {boolean} [o.noValidate] @param {boolean} [o.refresh]
 * @param {boolean} [o.pbir]      zusätzlich pbir validate (externe CLI, nur nicht-kommerziell lizenziert)
 * @param {boolean} [o.allowSandboxData]  Sandbox-Modell (SANDBOX_DATA) trotzdem in einen Workspace ohne „sandbox“
 * @param {RegExp|string} [o.workspacePattern]  Muster für Sandbox-Workspaces (Vorgabe SANDBOX_WS)
 * @param {object} [deps]
 * @param {Function} [deps.runner]  mit Runner vergleicht der Plan einen mit `dwg fabric pull` geholten Bericht mit dem
 *                                  Stand im Workspace (fab export, nur lesend); ohne bleibt es bei der Warnung
 */
export async function planDeploy(o, { runner = null } = {}) {
    const problems = [], notes = [];
    if (!o.spec) { throw new Error("--spec fehlt."); }
    if (!o.workspace) { throw new Error("--workspace fehlt (Anzeigename des Fabric-Workspace)."); }
    const specFile = path.resolve(o.spec);
    const spec = readSpec(specFile);
    const workspace = strip(String(o.workspace), ".Workspace");
    const { model, modelWorkspace } = modelRefOf(o.model || null, workspace);
    const ws = `${workspace}.Workspace`;
    const plan = { specFile, spec, workspace, model, modelWorkspace, fab: { workspace: ws, model: model ? `${modelWorkspace ? `${modelWorkspace}.Workspace` : ws}/${model}.SemanticModel` : null },
        app: null, pbip: null, refresh: !!o.refresh, validate: !o.noValidate, pbirValidate: !!o.pbir && !o.noValidate, check: null, problems, notes, warnings: [] };
    if (o.pbir && o.noValidate) { notes.push("--pbir zusammen mit --no-validate: pbir validate entfällt."); }

    // Bericht zuerst: sein Modell ist das lokale Modell für check und app page
    let localModel = o.localModel ? path.resolve(o.localModel) : null;
    const wantPbip = !!o.pbip && !o.noPbip;
    if (o.pbip && o.noPbip) { notes.push("--no-pbip: kein Bericht."); }
    if (wantPbip) {
        try {
            const dir = findReport(o.pbip, o.report);
            if (!fs.existsSync(path.join(dir, "definition", "report.json"))) { throw new Error(`${dir} ist kein PBIR-Bericht (definition/report.json fehlt).`); }
            const byPath = localModelOf(dir);
            localModel ??= byPath;
            const name = reportName(dir);
            const pages = fs.existsSync(path.join(dir, "definition", "pages")) ? fs.readdirSync(path.join(dir, "definition", "pages")).filter(n => n !== "pages.json").length : 0;
            // nur neue Seiten: mit --add-only oder wenn die Spec es verlangt (deploy.addOnly, Stand aus einem bestehenden Projekt)
            const addOnly = o.addOnly ? "--add-only" : addOnlyOf(spec) ? "Spec (deploy.addOnly)" : null;
            plan.pbip = { dir, name, byPath, pagesBefore: pages, fabItem: `${ws}/${name}.Report`, addOnly: Boolean(addOnly), addOnlySource: addOnly };
            if (addOnly) {
                const clash = pageConflicts(dir, spec);
                if (clash.length) { problems.push(`Bericht: nur neue Seiten (${addOnly}). ${conflictText(clash)}`); }
            }
            // ChartKitchen und P&L, die im Bericht noch fehlen, trägt pbip pages --register ein
            const reg = missingVisuals(dir, spec);
            plan.pbip.registers = reg.filter(v => v.file).map(v => ({ displayName: v.displayName, version: v.version }));
            if (plan.pbip.registers.length) { notes.push(`Bericht: trägt ${plan.pbip.registers.map(v => `${v.displayName} ${v.version}`).join(" und ")} ein (fehlt bisher im Bericht).`); }
            // mit dwg fabric pull geholt: fab import -f ersetzt den Bericht im Workspace durch die lokale Kopie
            await pulledCheck(plan, { dir, name, workspace, runner, problems, notes });
            if (!model) { problems.push("Bericht: --model fehlt (Semantikmodell im Workspace, auf das der Bericht zeigt)."); }
            plan.schema = schemaPackages();
            if (!plan.schema && !plan.pbirValidate) { problems.push(`Bericht: ohne die npm-Pakete von dwg (ajv, als Plugin installiert) entfällt dwg validate, und nichts prüft die PBIR-Schemas. Im Repo-Klon \`npm ci\`, oder --pbir (externe pbir CLI, nur nicht-kommerziell lizenziert, siehe LIZENZEN.md).`); }
            else if (!plan.schema) { notes.push("dwg validate entfällt (npm-Pakete von dwg fehlen, als Plugin installiert): den Bericht prüft pbir validate (--pbir)."); }
            if (!byPath && !o.localModel) { notes.push("Bericht zeigt nicht per byPath auf ein Modell: te validate entfällt, check ohne Felder (oder --local-model)."); }
        } catch (e) { problems.push(`Bericht: ${e.message}`); }
    }
    if (localModel && !fs.existsSync(path.join(localModel, "definition"))) { problems.push(`Lokales Modell ${localModel} nicht gefunden (definition fehlt).`); localModel = null; }
    plan.localModel = localModel;
    // Modell mit synthetischen Daten (dwg sandbox: Tabelle _Sandbox oder Markierung) nur in einen Sandbox-Workspace
    if (localModel) {
        let sandbox = fs.existsSync(path.join(localModel, SANDBOX_MARKER));
        try { sandbox ||= readModel(localModel).tables.has("_Sandbox"); } catch { /* Lesefehler meldet dwg check */ }
        let sbWs;
        try { sbWs = isSandboxWorkspace(workspace, o.workspacePattern); } catch (e) { problems.push(e.message); sbWs = false; }
        if (sandbox && !sbWs) {
            const text = `Das lokale Modell ist als Sandbox gekennzeichnet (_Sandbox oder ${SANDBOX_MARKER}: synthetische Daten), der Workspace „${workspace}“ trägt nicht „sandbox“ im Namen. Vorher dwg sandbox swap --to real, oder einen Sandbox-Workspace nehmen.`;
            plan.warnings.push({ code: "SANDBOX_DATA", text });
            if (o.allowSandboxData) { notes.push("SANDBOX_DATA übersteuert (--allow-sandbox-data)."); }
            else { problems.push(`SANDBOX_DATA: ${text} Übersteuern nur mit --allow-sandbox-data.`); }
        } else if (!sandbox && sbWs) {
            plan.warnings.push({ code: "REAL_IN_SANDBOX", text: `Das lokale Modell ist nicht als Sandbox gekennzeichnet, der Workspace „${workspace}“ trägt „sandbox“ im Namen: echte Daten in der Sandbox? Erst dwg sandbox swap --to sandbox bzw. dwg sandbox up.` });
        }
    }

    if (o.app && o.noApp) { notes.push("--no-app: keine App."); }
    if (o.app && !o.noApp) {
        const dir = path.resolve(o.app);
        const app = { dir, connector: o.connector ?? null, target: null, item: null, itemSource: null, rayfin: rayfinMain(dir) };
        plan.app = app;
        try {
            if (!fs.existsSync(path.join(dir, "packages", "frontend", "src"))) { throw new Error(`${dir} ist keine Rayfin-App (packages/frontend/src fehlt).`); }
            if (!fs.existsSync(path.join(dir, "rayfin", "rayfin.yml"))) { throw new Error(`${dir}: rayfin/rayfin.yml fehlt.`); }
            const cons = connectorsOf(dir);
            const sm = cons.filter(c => c.type === "fabric-semanticmodel");
            if (!app.connector) {
                if (sm.length === 1) { app.connector = sm[0].name; }
                else { throw new Error(sm.length ? `mehrere Konnektoren fabric-semanticmodel (${sm.map(c => c.name).join(", ")}): --connector angeben.`
                    : "kein Konnektor fabric-semanticmodel in rayfin/rayfin.yml (rayfin connector add, vorher pack:add connectors und analytics)."); }
            }
            const con = cons.find(c => c.name === app.connector);
            if (!con) { throw new Error(`Konnektor "${app.connector}" fehlt in rayfin/rayfin.yml.`); }
            if (con.type !== "fabric-semanticmodel") { throw new Error(`Konnektor "${app.connector}" ist ${con.type}, gebraucht wird fabric-semanticmodel.`); }
            if (!fs.existsSync(path.join(dir, "packages", "frontend", "src", "hooks", "use-semantic-model-query.ts"))) {
                throw new Error("Hook use-semantic-model-query fehlt: npm run pack:add -- analytics");
            }
            app.target = connectorTarget(dir, app.connector);
            if (!app.target?.itemId) { problems.push(`App: Konnektor "${app.connector}" hat kein Ziel (config.itemId); erst rayfin connector add mit dem Modell.`); }
            if (!model) { notes.push(`App: ohne --model prüft dwg nicht, ob Konnektor "${app.connector}" auf das Modell zeigt.`); }
            const { id, recorded } = rayfinTarget(dir, workspace);
            if (o.itemName) {
                app.item = o.itemName; app.itemSource = "--item-name";
                if (recorded?.itemName && recorded.itemName.toLowerCase() !== o.itemName.toLowerCase()) {
                    problems.push(`App: in diesem Workspace steht schon „${recorded.itemName}“ (rayfin/.deployments.json); rayfin up lehnt --item-name „${o.itemName}“ ab. --item-name weglassen.`);
                }
            } else if (recorded?.itemName) { app.item = recorded.itemName; app.itemSource = "rayfin/.deployments.json"; app.recorded = recorded; }
            else { app.item = id; app.itemSource = "Projekt-ID aus rayfin.yml"; }
            if (!app.item) { problems.push("App: kein Item-Name (rayfin.yml ohne id): --item-name angeben."); }
            else if (BAD_ITEM_CHARS.test(app.item)) { problems.push(`App: Item-Name „${app.item}“ enthält ${app.item.match(BAD_ITEM_CHARS)[0]}; das scheitert in Fabric. Anderen Namen mit --item-name.`); }
            if (!fs.existsSync(app.rayfin)) { problems.push(`App: Rayfin-CLI fehlt (${rel(app.rayfin)}). Im App-Ordner: npx -y npm@11 install.`); }
        } catch (e) { problems.push(`App: ${e.message}`); }
    }
    if (!plan.app && !plan.pbip && !problems.length) { problems.push("Nichts zu tun: --app und/oder --pbip angeben."); }

    // dwg check liest nur; im Lauf noch einmal als eigener Schritt
    try {
        const res = await runCheck({ spec, model: localModel ? readModel(localModel) : null });
        plan.check = { counts: res.counts, top: res.findings.filter(f => f.severity === "error" && !f.waived).slice(0, 5).map(f => `${f.code}${f.page ? ` (${f.page}${f.tile ? `/${f.tile}` : ""})` : ""}: ${f.text}`) };
        if (res.counts.error) { problems.push(`dwg check: ${res.counts.error} Fehler (node dwg.mjs check --spec ${rel(specFile)}${localModel ? ` --model "${rel(localModel)}"` : ""}).`); }
    } catch (e) { problems.push(`dwg check: ${e.message}`); }

    plan.steps = steps(plan);
    return plan;
}

const NL = "\n     ";
/** Schritte des Laufs: Anzeige (show) mit Platzhaltern für IDs, die erst der Lauf kennt */
function steps(plan) {
    const s = [], specArgs = ["--spec", rel(plan.specFile)];
    const lm = plan.localModel ? ["--model", rel(plan.localModel)] : [];
    s.push({ id: "check", title: "dwg check", show: shell("node dwg.mjs", ["check", ...specArgs, ...lm]) });
    s.push({ id: "ids", title: "IDs lesen", show: [shell("fab", ["get", plan.fab.workspace, "-q", "id"]), ...(plan.model ? [shell("fab", ["get", plan.fab.model, "-q", "id"])] : []),
        ...(plan.modelWorkspace ? [shell("fab", ["get", `${plan.modelWorkspace}.Workspace`, "-q", "id"])] : [])].join(NL) });
    // Phase 1: lokal erzeugen und prüfen (online ändert sich nichts)
    if (plan.app) {
        const a = plan.app;
        s.push({ id: "app", title: "App erzeugen", show: shell("node dwg.mjs", ["app", "page", "--app", rel(a.dir), ...specArgs, "--connector", a.connector ?? "<Konnektor>", ...lm]) });
    }
    if (plan.pbip) {
        const p = plan.pbip;
        s.push({ id: "pages", title: "Bericht erzeugen", show: shell("node dwg.mjs", ["pbip", "pages", "--report", rel(p.dir), ...specArgs, ...(p.addOnly ? ["--add-only"] : []), ...(p.registers?.length ? ["--register"] : [])]) });
        if (plan.schema) { s.push({ id: "schema", title: "PBIR-Schemas", show: shell("node dwg.mjs", ["validate", rel(p.dir)]) }); }
        if (plan.validate && plan.localModel) { s.push({ id: "te", title: "Modell prüfen", show: shell("te", ["validate", "-m", rel(plan.localModel), "--errors-only"]) }); }
        if (plan.pbirValidate) { s.push({ id: "pbir", title: "Bericht prüfen (pbir)", show: shell("pbir", ["validate", rel(p.dir)]) }); }
    }
    // Phase 2: veröffentlichen
    if (plan.app) {
        s.push({ id: "up", title: "App deployen", show: `${shell("rayfin", upArgs(plan.app, "<Workspace-ID>"))} (im App-Ordner)` });
    }
    if (plan.pbip) {
        const p = plan.pbip;
        s.push({ id: "import", title: "Bericht importieren", show: `Kopie im Temp-Ordner, definition.pbir byConnection semanticmodelid=<Modell-ID>, dann${NL}${shell("fab", ["import", p.fabItem, "-i", "<Kopie>", "-f"])}` });
        s.push({ id: "rebind", title: "Rebind", show: `${shell("fab", ["get", p.fabItem, "-q", "id"])}${NL}${shell("fab", ["api", "-A", "powerbi", "groups/<Workspace-ID>/reports/<Bericht-ID>/Rebind", "-X", "post", "-i"])} <Datei: {"datasetId": "<Modell-ID>"}>` });
        // mit dwg fabric pull geholt: neuen Stand im Workspace merken, damit der nächste Plan wieder vergleichen kann
        if (p.pulled) { s.push({ id: "remember", title: "Stand merken", show: `${shell("fab", ["export", p.fabItem, "-o", "<Temp>", "-f"])} (Prüfsumme nach ${PULL_MARKER}, nur lesend)` }); }
    }
    if (plan.refresh && plan.model) {
        s.push({ id: "refresh", title: "Refresh", show: `${shell("fab", ["api", "-A", "powerbi", `groups/<${plan.modelWorkspace ? "Modell-Workspace-ID" : "Workspace-ID"}>/datasets/<Modell-ID>/refreshes`, "-X", "post", "-i"])} <Datei: {"notifyOption": "NoNotification"}>` });
    }
    return s;
}

function upArgs(a, workspaceId) {
    return ["up", "--workspace-id", workspaceId, ...(a.itemSource === "--item-name" ? ["--item-name", a.item] : []), "--yes", "--json"];
}

/** Plan als Text */
export function formatPlan(plan, { yes = false } = {}) {
    const L = [];
    const pages = plan.spec.pages ?? [];
    const tiles = pages.reduce((n, p) => n + (p.tiles?.length ?? 0), 0);
    L.push(yes ? "dwg deploy" : "dwg deploy · Plan (ändert nichts, auch lokal nicht; ausführen mit --yes)");
    L.push(`Spec: ${rel(plan.specFile)} („${plan.spec.name ?? ""}“), ${pages.length} Seiten, ${tiles} Kacheln`);
    // gerahmte Seiten nennen die alte Seite (framedFrom aus MockupKitchen)
    L.push(`  Seiten: ${pages.map(p => (p.framedFrom?.name ? `${p.name} (aus „${p.framedFrom.name}“)` : p.name)).join(", ") || "keine"}`);
    L.push(`Workspace: „${plan.workspace}“${plan.model ? `, Modell „${plan.model}“${plan.modelWorkspace ? ` aus Workspace „${plan.modelWorkspace}“` : ""}` : ""} (IDs liest der Lauf mit fab get)`);
    if (plan.localModel) { L.push(`Lokales Modell: ${rel(plan.localModel)}`); }
    if (plan.check) { L.push(`dwg check: ${plan.check.counts.error} Fehler, ${plan.check.counts.warn} Warnungen, ${plan.check.counts.info} Hinweise${plan.check.top.length ? `\n  ${plan.check.top.join("\n  ")}` : ""}`); }
    if (plan.app) {
        const a = plan.app;
        L.push(`Fabric App: ${rel(a.dir)}`);
        L.push(`  Konnektor: ${a.connector ?? "?"}${a.target?.itemId ? ` → Item ${a.target.itemId}${a.target.workspaceId ? ` in Workspace ${a.target.workspaceId}` : ""}` : ""}${plan.model ? `; der Lauf bricht ab, wenn das nicht „${plan.model}“ ist` : ""}`);
        L.push(`  Ziel-Item: „${a.item ?? "?"}“ (${a.itemSource ?? "?"}), Typ AppBackend in „${plan.workspace}“${a.recorded?.hostingUrl ? `, bisher ${a.recorded.hostingUrl}` : ""}`);
    } else { L.push("Fabric App: aus"); }
    if (plan.pbip) {
        const p = plan.pbip;
        L.push(`Power-BI-Bericht: ${rel(p.dir)} (${p.pagesBefore} Seiten bisher; ${p.addOnly ? `${p.addOnlySource ?? "--add-only"}: nur neue Seiten, vorhandene und Theme bleiben unverändert, eigene Seiten aus dieser Spec ersetzt dwg` : "pbip pages ersetzt gleichnamige"})`);
        L.push(`  Ziel-Item: ${p.fabItem} (fab import -f überschreibt ein vorhandenes${p.pulled ? `; geholt am ${when(p.pulled.pulledAt)}${p.service?.same ? ", im Workspace seitdem unverändert" : p.service?.same === false ? ", im Workspace seitdem GEÄNDERT" : ""}` : ""})`);
        L.push(`  Rebind: auf „${plan.model ?? "?"}“`);
        L.push(`  Prüfung: ${[plan.schema ? "dwg validate" : null, ...(plan.validate ? [plan.localModel ? "te validate" : null, plan.pbirValidate ? "pbir validate" : null] : [])].filter(Boolean).join(", ") || "keine"}${plan.validate ? "" : " (--no-validate: ohne te und pbir)"}`);
    } else { L.push("Power-BI-Bericht: aus"); }
    L.push(`Refresh des Modells: ${plan.refresh ? (plan.model ? "ja" : "ja, aber ohne --model nicht möglich") : "nein (--refresh schaltet ein)"}`);
    L.push("", "Schritte (erst alles lokal erzeugen und prüfen, dann veröffentlichen):");
    plan.steps.forEach((st, i) => {
        if (PUBLISH.includes(st.id) && !plan.steps.slice(0, i).some(x => PUBLISH.includes(x.id))) { L.push("  ── ab hier online ──"); }
        L.push(`  ${i + 1}. ${st.title}: ${st.show}`);
    });
    if (plan.warnings?.length) { L.push("", "Warnungen:", ...plan.warnings.map(w => `  ${w.code}: ${w.text}`)); }
    if (plan.notes.length) { L.push("", "Hinweise:", ...plan.notes.map(n => `  ${n}`)); }
    if (plan.problems.length) { L.push("", `Probleme (${plan.problems.length}, so läuft nichts):`, ...plan.problems.map(n => `  ${n}`)); }
    else if (!yes) { L.push("", "Bereit. Ausführen: derselbe Befehl mit --yes."); }
    return L.join("\n");
}

/** Standard-Runner: Programm ohne Shell, Ausgabe gesammelt */
export function defaultRunner({ cmd, args, cwd, env }) {
    return new Promise(resolve => {
        let stdout = "", stderr = "";
        let p;
        try { p = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...(env || process.env), NO_COLOR: "1", PYTHONIOENCODING: "utf-8" }, windowsHide: true }); }
        catch (e) { resolve({ code: 127, stdout, stderr: e.message }); return; }
        p.stdout.setEncoding("utf8"); p.stderr.setEncoding("utf8");
        p.stdout.on("data", d => { stdout += d; }); p.stderr.on("data", d => { stderr += d; });
        p.on("error", e => resolve({ code: 127, stdout, stderr: e.code === "ENOENT" ? `${cmd} nicht gefunden (PATH).` : e.message }));
        p.on("close", code => resolve({ code: code ?? 1, stdout, stderr }));
    });
}

/** Runner aus DWG_DEPLOY_RUNNER (nur für Tests: Modul mit export default async ({tool, cmd, args, cwd}) => {code, stdout, stderr}) */
export async function runnerFromEnv(env = process.env) {
    if (!env.DWG_DEPLOY_RUNNER) { return defaultRunner; }
    const { pathToFileURL } = await import("node:url");
    const m = await import(pathToFileURL(path.resolve(env.DWG_DEPLOY_RUNNER)).href);
    return m.default;
}

class StepError extends Error {}

/** erstes JSON-Objekt der Ausgabe (fab api, rayfin --json schreiben davor Text) */
export function jsonOf(text) {
    for (let i = text.indexOf("{"); i >= 0; i = text.indexOf("{", i + 1)) {
        let depth = 0, inStr = false, esc = false;
        for (let j = i; j < text.length; j++) {
            const c = text[j];
            if (inStr) { if (esc) { esc = false; } else if (c === "\\") { esc = true; } else if (c === '"') { inStr = false; } continue; }
            if (c === '"') { inStr = true; } else if (c === "{") { depth++; } else if (c === "}" && --depth === 0) {
                try { return JSON.parse(text.slice(i, j + 1)); } catch { break; }
            }
        }
    }
    return null;
}

const full = r => [r.stdout?.trim(), r.stderr?.trim()].filter(Boolean).join("\n") || "(keine Ausgabe)";

/**
 * Führt den Plan aus. Bricht beim ersten Fehler ab, mit der vollständigen Ausgabe des Befehls.
 * @param {object} plan  aus planDeploy
 * @param {object} [o]
 * @param {Function} [o.runner]  ({tool, cmd, args, cwd}) => Promise<{code, stdout, stderr}>
 * @param {Function} [o.log]
 * @returns {Promise<{ok: boolean, failed: string|null, error: string|null, ids: object, links: object, done: string[]}>}
 */
export async function runDeploy(plan, { runner = defaultRunner, log = console.log, release = releaseIdOf(plan), protocolDir = protocolDirOf(plan), now = () => new Date() } = {}) {
    if (plan.problems.length) { return { ok: false, failed: "plan", error: `Plan mit ${plan.problems.length} Problemen:\n  ${plan.problems.join("\n  ")}`, ids: {}, links: {}, done: [], release: null, status: "failed-local", published: [], protocol: null }; }
    const started = now().toISOString();
    log(`Release ${release}`);
    const r = await runSteps(plan, { runner, log, now, release });
    r.release = release;
    r.published = r.done.filter(d => PUBLISH.includes(d));
    r.status = r.ok ? "ok" : r.published.length ? "partial" : "failed-local";
    r.resume = r.ok ? null : resumeHint(plan, r);
    r.protocol = writeProtocol(plan, r, { protocolDir, started, finished: now().toISOString() });
    return r;
}

/** Schritte, die online etwas ändern */
export const PUBLISH = ["up", "import", "rebind", "refresh"];

/** Release-ID: Zeitpunkt (UTC) und Prüfsumme der Spec, z. B. 20261219-110742-3fa9c2d1 */
export function releaseIdOf(plan, date = new Date()) {
    const t = date.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    return `${t}-${specHash(plan).slice(0, 8)}`;
}
const specHash = plan => crypto.createHash("sha256").update(fs.readFileSync(plan.specFile)).digest("hex");
/** Protokollordner: .dwg/deploys neben der Spec */
export const protocolDirOf = plan => path.join(path.dirname(plan.specFile), ".dwg", "deploys");
const DWG_VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version; } catch { return null; } })();

/** Was nach einem Abbruch zu tun ist */
function resumeHint(plan, r) {
    const pub = r.published;
    if (!pub.length) { return "Online ist nichts verändert. Fehler beheben und denselben Befehl erneut ausführen."; }
    const live = [pub.includes("up") ? "die App" : null, pub.includes("import") ? `der Bericht${pub.includes("rebind") ? "" : " (ohne Rebind)"}` : null].filter(Boolean).join(" und ");
    if (r.failed === "refresh") { return `App und Bericht sind veröffentlicht, nur der Refresh scheiterte: im Dienst erneut anstoßen oder denselben Befehl mit --no-app.`; }
    const again = pub.includes("up") && plan.pbip ? " mit --no-app (die App ist schon auf diesem Stand)" : "";
    return `Teilweise veröffentlicht: ${live} ist live mit dieser Release, der Rest nicht. App und Bericht passen erst wieder zusammen, wenn der Lauf durch ist: Fehler beheben, dann denselben Befehl${again} erneut ausführen. Ein älterer Stand lässt sich nicht automatisch zurückholen.`;
}

/** Protokoll des Laufs als JSON; Fehler beim Schreiben brechen den Lauf nicht ab */
function writeProtocol(plan, r, { protocolDir, started, finished }) {
    if (!protocolDir) { return null; }
    const file = path.join(protocolDir, `${r.release}.json`);
    const data = { release: r.release, status: r.status, started, finished, dwg: DWG_VERSION,
        spec: { file: plan.specFile, name: plan.spec.name ?? null, sha256: specHash(plan) },
        workspace: plan.workspace, model: plan.model, ...(plan.modelWorkspace ? { modelWorkspace: plan.modelWorkspace } : {}), app: plan.app ? { dir: plan.app.dir, item: plan.app.item } : null,
        report: plan.pbip ? { dir: plan.pbip.dir, item: plan.pbip.fabItem } : null,
        steps: plan.steps.map(s => ({ id: s.id, title: s.title, state: r.done.includes(s.id) ? "ok" : s.id === r.failed ? "failed" : "skipped", online: PUBLISH.includes(s.id) })),
        published: r.published, failed: r.failed, error: r.error, resume: r.resume, ids: r.ids, links: r.links };
    try { fs.mkdirSync(protocolDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n"); return file; }
    catch { return null; }
}

async function runSteps(plan, { runner, log, now = () => new Date(), release = null }) {
    const ids = {}, links = {}, done = [];
    const tmp = [];
    let n = 0;
    const total = plan.steps.length;
    const step = t => log(`\n[${++n}/${total}] ${t}`);
    const run = async (tool, args, { cwd = process.cwd(), cmd } = {}) => {
        // dwg und rayfin laufen im selben Node (rayfin aus node_modules der App, ohne npx und Shell)
        const c = cmd ?? (tool === "dwg" || tool === "rayfin" ? process.execPath : toolCmd(tool));
        const a = tool === "dwg" ? [DWG, ...args] : tool === "rayfin" ? [plan.app.rayfin, ...args] : args;
        log(`  > ${tool === "dwg" ? shell("node dwg.mjs", args) : shell(tool, args)}`);
        return runner({ tool, cmd: c, args: a, cwd });
    };
    const must = async (tool, args, what, o) => {
        const r = await run(tool, args, o);
        if (r.code !== 0) { throw new StepError(`${what} gescheitert (Exit ${r.code}):\n${full(r)}`); }
        return r;
    };
    const idOf = async (fabPath, what) => {
        const r = await must("fab", ["get", fabPath, "-q", "id"], `${what} lesen`);
        const m = (r.stdout ?? "").match(GUID);
        if (!m) { throw new StepError(`${what}: keine ID in der Ausgabe von fab get "${fabPath}" -q id:\n${full(r)}`); }
        return m[0].toLowerCase();
    };
    const fabApi = async (endpoint, body, what) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-deploy-")); tmp.push(dir);
        const file = path.join(dir, "body.json");
        // fab api -i liest nicht als UTF-8: ASCII-sicher schreiben
        fs.writeFileSync(file, JSON.stringify(body).replace(/[\u007f-￿]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));
        const r = await must("fab", ["api", "-A", "powerbi", endpoint, "-X", "post", "-i", file], what);
        const j = jsonOf(r.stdout ?? "");
        const status = Number(j?.status_code ?? j?.statusCode ?? 200);
        if (status >= 400) { throw new StepError(`${what} gescheitert (HTTP ${status}):\n${full(r)}`); }
        return j;
    };
    try {
        const lm = plan.localModel ? ["--model", plan.localModel] : [];
        step("dwg check");
        const ck = await run("dwg", ["check", "--spec", plan.specFile, ...lm]);
        log(indent(ck.stdout));
        if (ck.code !== 0) { throw new StepError(`dwg check meldet Fehler (Exit ${ck.code}); nichts deployt.\n${full(ck)}`); }
        done.push("check");

        step("IDs lesen");
        ids.workspace = await idOf(plan.fab.workspace, `Workspace „${plan.workspace}“`);
        if (plan.model) { ids.model = await idOf(plan.fab.model, `Modell „${plan.model}“`); }
        if (plan.model && plan.modelWorkspace) { ids.modelWorkspace = await idOf(`${plan.modelWorkspace}.Workspace`, `Workspace „${plan.modelWorkspace}“ des Modells`); }
        log(`  Workspace ${ids.workspace}${ids.model ? `, Modell ${ids.model}` : ""}${ids.modelWorkspace ? ` (Workspace ${ids.modelWorkspace})` : ""}`);
        done.push("ids");

        if (plan.app) {
            const a = plan.app;
            if (ids.model && a.target?.itemId && a.target.itemId.toLowerCase() !== ids.model) {
                throw new StepError(`Konnektor "${a.connector}" zeigt auf Item ${a.target.itemId}, das Modell „${plan.model}“ hat ${ids.model}. In rayfin/rayfin.yml (connectors › ${a.connector} › config) anpassen oder rayfin connector add, dann erneut.`);
            }
            if (ids.model && a.target?.workspaceId && a.target.workspaceId.toLowerCase() !== ids.workspace) {
                log(`  Hinweis: Konnektor "${a.connector}" liest aus Workspace ${a.target.workspaceId}, die App geht nach ${ids.workspace}.`);
            }
            step("App erzeugen");
            const g = await must("dwg", ["app", "page", "--app", a.dir, "--spec", plan.specFile, "--connector", a.connector, ...lm], "dwg app page");
            log(indent(g.stdout.split(/\n\s*\n/)[0]));
            done.push("app");
        }

        if (plan.pbip) {
            const p = plan.pbip;
            step("Bericht erzeugen (pbip pages)");
            const pg = await must("dwg", ["pbip", "pages", "--report", p.dir, "--spec", plan.specFile, ...(p.addOnly ? ["--add-only"] : []), ...(p.registers?.length ? ["--register"] : [])], "dwg pbip pages");
            log(indent(pg.stdout));
            done.push("pages");
            if (plan.schema) {
                step("PBIR-Schemas (dwg validate)");
                await must("dwg", ["validate", p.dir], "dwg validate");
                done.push("schema");
            }
            if (plan.validate && plan.localModel) {
                step("Modell prüfen (te validate)");
                await must("te", ["validate", "-m", plan.localModel, "--errors-only"], "te validate");
                done.push("te");
            }
            if (plan.pbirValidate) {
                step("Bericht prüfen (pbir validate)");
                await must("pbir", ["validate", p.dir], "pbir validate");
                done.push("pbir");
            }
        }

        // ab hier online
        if (plan.app) {
            const a = plan.app;
            step("App deployen (rayfin up)");
            const up = await run("rayfin", upArgs(a, ids.workspace), { cwd: a.dir });
            const j = jsonOf(up.stdout ?? "");
            if (up.code !== 0 || j?.status !== "success") {
                throw new StepError(`rayfin up gescheitert (Exit ${up.code}${j?.status ? `, ${j.status}` : ""}):\n${full(up)}`);
            }
            const d = j.deployment ?? {};
            ids.app = d.rayfinItemId ?? null;
            links.app = d.hostingUrl ?? null;
            links.appPortal = d.fabricPortalUrl ?? null;
            log(`  App-Item „${d.itemName ?? a.item}“ ${ids.app ?? ""}${links.app ? `\n  ${links.app}` : ""}`);
            for (const sk of j.skippedConnectors ?? []) { log(`  Hinweis: Konnektor ${sk.name} übersprungen: ${sk.reason}`); }
            done.push("up");
        }
        if (plan.pbip) {
            const p = plan.pbip;
            step("Bericht importieren (fab import)");
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-deploy-")); tmp.push(dir);
            const stage = path.join(dir, path.basename(p.dir));
            // .pbi (lokale Einstellungen von Desktop) gehört nicht in den Dienst
            fs.cpSync(p.dir, stage, { recursive: true, filter: src => !path.relative(p.dir, src).split(path.sep).includes(".pbi") });
            const pbirFile = path.join(stage, "definition.pbir");
            const pbir = JSON.parse(fs.readFileSync(pbirFile, "utf8"));
            pbir.datasetReference = { byConnection: { connectionString: `semanticmodelid=${ids.model}` } };
            fs.writeFileSync(pbirFile, JSON.stringify(pbir, null, 2) + "\n");
            await must("fab", ["import", p.fabItem, "-i", stage, "-f"], "fab import");
            ids.report = await idOf(p.fabItem, `Bericht „${p.name}“ nach dem Import`);
            done.push("import");
            step("Rebind auf das Modell");
            await fabApi(`groups/${ids.workspace}/reports/${ids.report}/Rebind`, { datasetId: ids.model }, "Rebind");
            links.report = `https://app.powerbi.com/groups/${ids.workspace}/reports/${ids.report}`;
            log(`  ${links.report}`);
            done.push("rebind");
            if (p.pulled) {
                // nur lesend: neuer Stand im Workspace als Bezug für den nächsten Plan; scheitert es, bricht der Lauf nicht ab
                step("Stand merken");
                const outDir = path.dirname(p.dir), key = path.basename(p.dir);
                const { file, ...entry } = p.pulled;
                const c = await serviceHash(p.fabItem, async req => { log(`  > ${shell("fab", req.args)}`); return runner(req); });
                try { writePullMarker(outDir, key, { ...entry, reportHash: c.hash ?? null, syncedAt: now().toISOString(), release }); }
                catch (e) { log(`  Hinweis: ${PULL_MARKER} nicht geschrieben (${e.message}).`); }
                log(c.hash ? `  in ${PULL_MARKER} gemerkt` : `  Hinweis: Stand nicht gemerkt (${c.error}); der nächste Plan kann nicht vergleichen.`);
                done.push("remember");
            }
        }

        const mwsId = ids.modelWorkspace ?? ids.workspace;
        if (plan.refresh && ids.model) {
            step("Refresh des Modells");
            await fabApi(`groups/${mwsId}/datasets/${ids.model}/refreshes`, { notifyOption: "NoNotification" }, "Refresh");
            log("  angestoßen (läuft im Dienst weiter)");
            done.push("refresh");
        }
        if (ids.model) { links.model = `https://app.powerbi.com/groups/${mwsId}/datasets/${ids.model}/details`; }
        return { ok: true, failed: null, error: null, ids, links, done };
    } catch (e) {
        if (!(e instanceof StepError)) { throw e; }
        return { ok: false, failed: plan.steps[done.length]?.id ?? null, error: e.message, ids, links, done };
    } finally {
        for (const d of tmp) { fs.rmSync(d, { recursive: true, force: true }); }
    }
}

const indent = t => (t ?? "").trim().split("\n").filter(Boolean).map(l => `  ${l}`).join("\n");

/** Ergebnis als Text */
export function formatResult(r) {
    const L = [];
    if (r.ok) { L.push("", `Fertig: ${r.done.length} Schritte.${r.release ? ` Release ${r.release}.` : ""}`); }
    else {
        L.push("", `Abgebrochen bei „${r.failed}“ nach ${r.done.length} Schritten${r.done.length ? ` (${r.done.join(", ")})` : ""}.`, r.error);
        if (r.release) { L.push("", `Status: ${{ partial: "TEILWEISE VERÖFFENTLICHT", "failed-local": "nichts veröffentlicht" }[r.status] ?? r.status} (Release ${r.release})`); }
        if (r.resume) { L.push(r.resume); }
    }
    const id = Object.entries(r.ids).map(([k, v]) => `  ${{ workspace: "Workspace", model: "Modell", modelWorkspace: "Workspace des Modells", app: "App-Item", report: "Bericht" }[k] ?? k}: ${v}`);
    if (id.length) { L.push("IDs:", ...id); }
    const ln = Object.entries(r.links).filter(([, v]) => v).map(([k, v]) => `  ${{ app: "App", appPortal: "App im Portal", report: "Bericht", model: "Modell" }[k] ?? k}: ${v}`);
    if (ln.length) { L.push("Links:", ...ln); }
    if (r.protocol) { L.push(`Protokoll: ${rel(r.protocol)}`); }
    return L.join("\n");
}

/** Wert der Option als ein String (oder undefined) */
const one = (a, k) => {
    if (a[k] == null) { return undefined; }
    if (a[k] === true || Array.isArray(a[k])) { throw new Error(`--${k} braucht genau einen Wert.`); }
    return String(a[k]);
};
export const DEPLOY_OPTS = new Set(["add-only", "spec", "app", "pbip", "report", "workspace", "model", "local-model", "connector", "item-name",
    "plan", "yes", "no-app", "no-pbip", "no-validate", "pbir", "refresh", "json", "allow-sandbox-data"]);

/** Optionen der Kommandozeile → planDeploy-Optionen */
export function optionsOf(a) {
    const unknown = Object.keys(a).filter(k => k !== "_" && !DEPLOY_OPTS.has(k));
    if (unknown.length || a._.length) { throw new Error(`${[...unknown.map(k => `--${k}`), ...a._].join(", ")} gibt es bei deploy nicht (${[...DEPLOY_OPTS].map(k => `--${k}`).join(", ")}).`); }
    for (const k of ["add-only", "plan", "yes", "no-app", "no-pbip", "no-validate", "pbir", "refresh", "json", "allow-sandbox-data"]) { if (a[k] != null && a[k] !== true) { throw new Error(`--${k} hat keinen Wert („${a[k]}“).`); } }
    if (a.plan && a.yes) { throw new Error("--plan und --yes schließen sich aus."); }
    return { spec: one(a, "spec"), app: one(a, "app"), pbip: one(a, "pbip"), report: one(a, "report"), workspace: one(a, "workspace"), model: one(a, "model"),
        localModel: one(a, "local-model"), connector: one(a, "connector"), itemName: one(a, "item-name"),
        noApp: !!a["no-app"], noPbip: !!a["no-pbip"], noValidate: !!a["no-validate"], pbir: !!a.pbir, refresh: !!a.refresh, yes: !!a.yes, json: !!a.json,
        allowSandboxData: !!a["allow-sandbox-data"], addOnly: !!a["add-only"] };
}

/** Plan als JSON (ohne die ganze Spec) */
export function planJson(plan) {
    const { spec, ...rest } = plan;
    return { ...rest, spec: { name: spec.name ?? null, pages: (spec.pages ?? []).map(p => p.name) }, steps: plan.steps.map(({ id, title, show }) => ({ id, title, show })) };
}

/**
 * dwg deploy: Exit 0 (Plan ohne Probleme bzw. Lauf fertig), 1 (Probleme im Plan bzw. Lauf abgebrochen), 2 (Aufruffehler).
 */
export async function main(a, { log = console.log, runner } = {}) {
    let o;
    try { o = optionsOf(a); } catch (e) { console.error(`Fehler: ${e.message}`); return 2; }
    runner ??= await runnerFromEnv();
    let plan;
    try { plan = await planDeploy(o, { runner }); } catch (e) { console.error(`Fehler: ${e.message}`); return 2; }
    if (!o.yes) {
        log(o.json ? JSON.stringify({ mode: "plan", ...planJson(plan) }, null, 2) : formatPlan(plan));
        return plan.problems.length ? 1 : 0;
    }
    if (plan.problems.length) {
        log(o.json ? JSON.stringify({ mode: "run", ok: false, ...planJson(plan) }, null, 2) : formatPlan(plan, { yes: true }));
        return 1;
    }
    const quiet = o.json ? () => {} : log;
    if (!o.json) {
        log(formatPlan(plan, { yes: true }).split("\n\nSchritte:")[0]);
        if (plan.warnings?.length) { log(["", "Warnungen:", ...plan.warnings.map(w => `  ${w.code}: ${w.text}`)].join("\n")); }
    }
    const r = await runDeploy(plan, { runner, log: quiet });
    log(o.json ? JSON.stringify({ mode: "run", ...r, warnings: plan.warnings ?? [] }, null, 2) : formatResult(r));
    return r.ok ? 0 : 1;
}

export const _test = { findReport, reportName };
