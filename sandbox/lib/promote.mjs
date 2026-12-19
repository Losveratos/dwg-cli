// dwg sandbox promote: das lokale Modell, in der Sandbox weitergebaut (Measures, Beziehungen) und wieder auf die echte
// Quelle getauscht, in den Ziel-Workspace bringen. dwg deploy lädt kein Semantikmodell hoch; das macht nur dieser Weg.
//
//   planPromote(o)            liest nur. Probleme sperren den Lauf.
//   formatPromotePlan(plan)   Plan als Text
//   runPromote(plan, o)       führt aus (fab über o.runner)
//
// Sperren: Modell steht auf Sandbox (_Sandbox, Markierung .dwg-sandbox.json, Zustand, CSV aus SandboxFolder), die
// Verbindung ist ein Platzhalter, oder der Ziel-Workspace trägt „sandbox“ im Namen. Importiert wird eine Kopie ohne
// .pbi (lokaler Cache von Desktop). fab import -f überschreibt das Modell im Ziel.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultRunner, toolCmd, shell, workspacePatternOf, SANDBOX_WS } from "../../deploy/lib/deploy.mjs";
import { verifySandboxCopy, sandboxState, maskText, modelNameOf, STATE_FILE } from "./swap.mjs";
import { UsageError } from "./errors.mjs";

const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const strip = (s, suffix) => (s && s.toLowerCase().endsWith(suffix.toLowerCase()) ? s.slice(0, -suffix.length) : s);

/**
 * Plan: liest nur.
 * @param {object} o
 * @param {string} o.modelDir     lokales X.SemanticModel (auf real)
 * @param {string} o.workspace    Ziel-Workspace (Anzeigename, mit oder ohne .Workspace)
 * @param {string} [o.name]       Name des Modells im Ziel (Vorgabe: .platform bzw. Ordner)
 * @param {RegExp|string} [o.workspacePattern]  Muster für Sandbox-Workspaces (die sind als Ziel gesperrt)
 */
export function planPromote(o = {}) {
    if (!o.modelDir) { throw new UsageError("--model fehlt."); }
    if (!o.workspace) { throw new UsageError("--workspace fehlt (Ziel-Workspace, Anzeigename)."); }
    let pattern;
    try { pattern = workspacePatternOf(o.workspacePattern); } catch (e) { throw new UsageError(e.message); }
    const modelDir = path.resolve(o.modelDir);
    if (!fs.existsSync(path.join(modelDir, "definition", "tables"))) { throw new UsageError(`Kein TMDL-Modell unter ${o.modelDir} (definition/tables fehlt).`); }
    const problems = [], notes = [];
    const workspace = strip(String(o.workspace), ".Workspace");
    const modelName = strip(String(o.name ?? modelNameOf(modelDir)), ".SemanticModel");
    const ws = `${workspace}.Workspace`;
    const plan = { modelDir, workspace, modelName, fab: { workspace: ws, model: `${ws}/${modelName}.SemanticModel` }, problems, notes };

    // Ziel: nie ein Sandbox-Workspace (Vorgabe oder eigenes Muster), Namen mit „sandbox“ in jeder Form auch nicht
    if (pattern.test(workspace) || SANDBOX_WS.test(workspace) || /sandbox/i.test(workspace)) {
        problems.push(`Ziel-Workspace „${workspace}“ trägt „sandbox“ im Namen: promote bringt das echte Modell in die Produktion, nicht in eine Sandbox. Dort arbeitet dwg sandbox up.`);
    }
    if (/\(sandbox\)\s*$/i.test(modelName)) { problems.push(`Modellname „${modelName}“ endet auf „(Sandbox)“: das ist der Name aus der Sandbox. --name mit dem echten Namen angeben.`); }
    if (/[<>:"/\\|?*]/.test(modelName)) { problems.push(`Modellname „${modelName}“ enthält Zeichen, die als Item-Name scheitern.`); }

    // Modell muss auf real stehen
    const s = sandboxState(modelDir);
    const v = verifySandboxCopy(modelDir);
    if (s.marker) { problems.push(`${STATE_FILE} liegt im Modellordner: Modell steht auf Sandbox. Erst dwg sandbox swap --to real.`); }
    if (s.state === "extern" || s.state === "alt") { problems.push("Zustand von dwg sandbox gefunden (Modell auf Sandbox): erst dwg sandbox swap --to real."); }
    if (v.marked && !s.marker) { problems.push("Tabelle _Sandbox im Modell: Modell steht auf Sandbox. Erst dwg sandbox swap --to real."); }
    if (v.sandbox && !v.marked) { problems.push(`Modell liest aus CSV (SandboxFolder): Modell steht auf Sandbox. Erst dwg sandbox swap --to real.`); }
    if (v.placeholder) { problems.push("Verbindung ist ein Platzhalter (<…> oder Null-GUID): erst dwg sandbox swap --to real --endpoint … --database …."); }
    if (v.roles) { notes.push(`${v.roles} Rollen${v.members ? ` mit ${v.members} Mitgliedern` : ""} gehen mit ins Ziel.`); }
    notes.push(`fab import -f überschreibt „${modelName}“ in „${workspace}“ (Measures, Beziehungen, Partitionen). Berichte darauf bleiben verbunden; danach neu laden.`);
    notes.push("Importiert wird eine Kopie ohne .pbi (Cache von Power BI Desktop bleibt lokal).");
    plan.steps = [
        { id: "ids", title: "Workspace-ID", show: shell("fab", ["get", ws, "-q", "id"]) },
        { id: "import", title: "Modell importieren", show: `Kopie ohne .pbi, dann ${shell("fab", ["import", plan.fab.model, "-i", "<Kopie>", "-f"])}` },
    ];
    return plan;
}

/** Plan als Text */
export function formatPromotePlan(plan, { yes = false } = {}) {
    const L = [yes ? "dwg sandbox promote" : "dwg sandbox promote · Plan (ändert nichts; ausführen mit --yes)"];
    L.push(`Modell: ${plan.modelDir} → ${plan.fab.model}`);
    L.push("", "Schritte:");
    plan.steps.forEach((st, i) => L.push(`  ${i + 1}. ${st.title}: ${st.show}`));
    if (plan.notes.length) { L.push("", "Hinweise:", ...plan.notes.map(n => `  ${n}`)); }
    if (plan.problems.length) { L.push("", `Probleme (${plan.problems.length}, so läuft nichts):`, ...plan.problems.map(n => `  ${n}`)); }
    else if (!yes) { L.push("", "Bereit. Ausführen: derselbe Befehl mit --yes."); }
    return L.join("\n");
}

class StepError extends Error {}
const full = r => maskText([r.stdout?.trim(), r.stderr?.trim()].filter(Boolean).join("\n") || "(keine Ausgabe)");

/**
 * Führt den Plan aus.
 * @returns {Promise<{ok, failed, error, ids, done, notes}>}
 */
export async function runPromote(plan, { runner = defaultRunner, log = console.log } = {}) {
    if (plan.problems.length) { return { ok: false, failed: "plan", error: `Plan mit ${plan.problems.length} Problemen:\n  ${plan.problems.join("\n  ")}`, ids: {}, done: [], notes: [] }; }
    const ids = {}, done = [], notes = [], tmp = [];
    let n = 0;
    const step = t => log(`\n[${++n}/${plan.steps.length}] ${t}`);
    const must = async (args, what) => {
        log(`  > ${shell("fab", args)}`);
        const r = await runner({ tool: "fab", cmd: toolCmd("fab"), args, cwd: process.cwd() });
        if (r.code !== 0) { throw new StepError(`${what} gescheitert (Exit ${r.code}):\n${full(r)}`); }
        return r;
    };
    const idOf = async (fabPath, what) => {
        const r = await must(["get", fabPath, "-q", "id"], `${what} lesen`);
        const m = (r.stdout ?? "").match(GUID);
        if (!m) { throw new StepError(`${what}: keine ID in der Ausgabe von fab get "${fabPath}" -q id:\n${full(r)}`); }
        return m[0].toLowerCase();
    };
    try {
        step("Workspace-ID");
        ids.workspace = await idOf(plan.fab.workspace, `Workspace „${plan.workspace}“`);
        done.push("ids");

        step("Modell importieren (fab import)");
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-promote-")); tmp.push(dir);
        const copy = path.join(dir, `${plan.modelName.replace(/[<>:"/\\|?*]/g, "_")}.SemanticModel`);
        fs.cpSync(plan.modelDir, copy, { recursive: true, filter: src => { const r = path.relative(plan.modelDir, src).split(path.sep); return !r.includes(".pbi") && r[0] !== STATE_FILE; } });
        // seit dem Plan geändert? noch einmal prüfen, auf der Kopie, die hochgeht
        const v = verifySandboxCopy(copy);
        const s = sandboxState(plan.modelDir);
        if (v.sandbox || v.placeholder || s.marker || s.state) { throw new StepError("Modell steht (wieder) auf Sandbox oder Platzhalter: nichts importiert. Erst dwg sandbox swap --to real."); }
        await must(["import", plan.fab.model, "-i", copy, "-f"], "fab import");
        ids.model = await idOf(plan.fab.model, `Modell „${plan.modelName}“ nach dem Import`);
        done.push("import");
        notes.push(`Jetzt neu laden: fab api -A powerbi "groups/${ids.workspace}/datasets/${ids.model}/refreshes" -X post -i <Datei: {"notifyOption": "NoNotification"}>`);
        return { ok: true, failed: null, error: null, ids, done, notes };
    } catch (e) {
        if (!(e instanceof StepError)) { throw e; }
        return { ok: false, failed: plan.steps[done.length]?.id ?? null, error: e.message, ids, done, notes };
    } finally {
        for (const d of tmp) { fs.rmSync(d, { recursive: true, force: true }); }
    }
}

/** Ergebnis als Text */
export function formatPromoteResult(r) {
    if (!r.ok) { return `Abbruch bei ${r.failed ?? "?"}:\n${r.error}${r.done.length ? `\nErledigt: ${r.done.join(", ")}` : ""}`; }
    return [`Fertig: ${r.done.length} Schritte.`, `  Workspace ${r.ids.workspace}, Modell ${r.ids.model}`, ...r.notes.map(x => `  ${x}`)].join("\n");
}
