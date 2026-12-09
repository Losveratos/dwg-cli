// dwg model check | scaffold: Semantikmodell für P&L und ChartKitchen vorbereiten.
import fs from "node:fs";
import { args } from "../pbip/dwg-pbip.mjs";
import { readSpec } from "../templates/lib/readspec.mjs";
import { readModelTree } from "./lib/read.mjs";
import { modelCheck, formatModelCheck } from "./lib/check.mjs";
import { planScaffold } from "./lib/plan.mjs";
import { formatPlan, applyPlan } from "./lib/apply.mjs";

export const HELP = `dwg model · Semantikmodell für P&L und ChartKitchen vorbereiten

  check --model <X.SemanticModel> [--spec <app-spec.json>] [--json] [--strict]
        Reifeprüfung mit Ampel je Punkt: Datumstabelle, Monatsname, Periode, Ist-Grenze, Szenario-Measures je
        Kennzahl (AC, PY, PL, FC, bis Ist, Gesamtjahr, Abweichungen), Sortierspalten, Kontendimension (L1..Ln und
        P&L-Spalten), Kennzahl-Dimension für KPI-Karten, Templates mit ihren Pflichtfeldern. Mit --spec: welche
        Kacheln gehen und welche Felder fehlen. Exit 0 ohne Rot (--strict: auch ohne Gelb), 1 sonst, 2 bei Lesefehlern
  scaffold --model <X.SemanticModel> [--plan | --apply] [--measure <Stamm> …] [--accounts <kontenplan.csv>]
           [--accounts-table <Name>] [--account-key "'Fakten'[KontoID]"] [--kpi <Stamm,…> | --no-kpi] [--deltas] [--json]
        Legt an, was fehlt und sich ableiten lässt: Vorjahr (Szenario-Tausch oder Zeitintelligenz), Plan und Forecast
        (nur per Tausch), „bis Ist“, Gesamtjahr, Sortierspalten, Datumstabelle markieren, Calculation Group Kennzahl,
        Kontendimension aus einem Kontenplan. Standard --plan (nur zeigen); --apply schreibt über te script und prüft
        danach mit te validate --errors-only. Direct Lake: keine berechneten Spalten und Tabellen, dwg nennt den Weg
`;

const one = (a, k) => {
    if (a[k] == null) { return undefined; }
    if (a[k] === true || Array.isArray(a[k])) { throw new UsageError(`--${k} braucht genau einen Wert.`); }
    return a[k];
};
const many = (a, k) => (a[k] == null || a[k] === true ? undefined : [].concat(a[k]).flatMap(s => String(s).split(",")).map(s => s.trim()).filter(Boolean));
class UsageError extends Error {}

function modelArg(a) {
    const m = one(a, "model");
    if (!m) { throw new UsageError("--model fehlt (Ordner <Name>.SemanticModel)."); }
    if (!fs.existsSync(m)) { throw new UsageError(`Modell ${m} nicht gefunden.`); }
    return m;
}

function known(a, keys, cmd) {
    const bad = Object.keys(a).filter(k => k !== "_" && !keys.includes(k));
    if (bad.length || a._.length) { throw new UsageError(`${[...bad.map(k => `--${k}`), ...a._].join(", ")} gibt es bei model ${cmd} nicht (${keys.map(k => `--${k}`).join(", ")}).`); }
}

async function check(argv) {
    const a = args(argv);
    known(a, ["model", "spec", "json", "strict"], "check");
    const modelDir = modelArg(a);
    const specFile = one(a, "spec");
    let spec = null;
    if (specFile) { try { spec = readSpec(specFile); } catch (e) { throw new UsageError(e.message); } }
    let r;
    try { r = await modelCheck({ modelDir, spec }); } catch (e) { throw new UsageError(e.message); }
    console.log(a.json ? JSON.stringify(r, null, 2) : formatModelCheck(r, { color: process.stdout.isTTY && !process.env.NO_COLOR, modelArg: modelDir }));
    return r.counts.red || (a.strict && r.counts.yellow) ? 1 : 0;
}

async function scaffold(argv) {
    const a = args(argv);
    known(a, ["model", "plan", "apply", "measure", "accounts", "accounts-table", "account-key", "kpi", "no-kpi", "deltas", "json"], "scaffold");
    if (a.plan && a.apply) { throw new UsageError("--plan und --apply schließen sich aus."); }
    if (a.kpi != null && a["no-kpi"]) { throw new UsageError("--kpi und --no-kpi schließen sich aus."); }
    const modelDir = modelArg(a);
    let model;
    try { model = readModelTree(modelDir); } catch (e) { throw new UsageError(e.message); }
    let plan;
    try {
        plan = planScaffold(model, {
            stems: many(a, "measure"), accounts: one(a, "accounts"), accountTable: one(a, "accounts-table"), accountKey: one(a, "account-key"),
            kpi: a["no-kpi"] ? false : many(a, "kpi"), deltas: Boolean(a.deltas),
        });
    } catch (e) { throw e instanceof UsageError ? e : new UsageError(e.message); }
    if (!a.apply) {
        console.log(a.json ? JSON.stringify({ apply: false, ...plan }, null, 2) : formatPlan(plan, { modelName: model.name, modelArg: modelDir }));
        return 0;
    }
    if (!a.json) { console.log(formatPlan(plan, { modelName: model.name, apply: true, modelArg: modelDir }), "\n"); }
    if (!plan.actions.length && !plan.files.length) { if (a.json) { console.log(JSON.stringify({ apply: true, ok: true, ...plan }, null, 2)); } return 0; }
    const r = applyPlan(plan, modelDir, { log: a.json ? () => {} : console.log });
    if (a.json) { console.log(JSON.stringify({ apply: true, ...plan, result: r }, null, 2)); }
    else if (r.ok) { console.log(`\nFertig: ${plan.actions.length} Änderungen geschrieben (te ${r.te}). Prüfen: node dwg.mjs model check --model "${modelDir}"`); }
    return r.ok ? 0 : 1;
}

/** Exit-Code: 0 gut, 1 Befunde oder te-Fehler, 2 Aufruf- und Lesefehler */
export async function main(argv) {
    const [sub, ...rest] = argv;
    try {
        if (sub === "check") { return await check(rest); }
        if (sub === "scaffold") { return await scaffold(rest); }
        console.log(HELP);
        return sub ? 2 : 0;
    } catch (e) {
        console.error(`Fehler: ${e.message}`);
        return e instanceof UsageError ? 2 : 1;
    }
}
