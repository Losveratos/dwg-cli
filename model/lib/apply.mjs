// dwg model scaffold: Plan als Text, als C#-Skript für `te script` und Ausführung mit anschließendem
// `te validate --errors-only`. dwg schreibt TMDL nie selbst; was berechnete Tabellen erst nach dem Skript haben
// (ihre Spalten), läuft in einem zweiten te-Lauf (phase 2).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const cs = s => (s == null ? "null" : `@"${String(s).replace(/"/g, '""')}"`);
const T = t => `Model.Tables[${cs(t)}]`;
const C = (t, c) => `${T(t)}.Columns[${cs(c)}]`;

/** eine Aktion als C#-Anweisungen */
function statement(a) {
    switch (a.kind) {
    case "measure":
        return `{ var m = ${T(a.table)}.AddMeasure(${cs(a.name)}, ${cs(a.expr)}, ${cs(a.displayFolder ?? "")});` +
            `${a.formatString ? ` m.FormatString = ${cs(a.formatString)};` : ""}${a.description ? ` m.Description = ${cs(a.description)};` : ""} }`;
    case "dataCategory":
        return `${T(a.table)}.DataCategory = ${cs(a.value)};`;
    case "isKey":
        return `${C(a.table, a.column)}.IsKey = true;`;
    case "sortBy":
        return `${C(a.table, a.column)}.SortByColumn = ${C(a.table, a.sortBy)};`;
    case "calcColumn":
        return `{ var c = ${T(a.table)}.AddCalculatedColumn(${cs(a.name)}, ${cs(a.expr)});${a.formatString ? ` c.FormatString = ${cs(a.formatString)};` : ""} c.SummarizeBy = AggregateFunction.None; }`;
    case "calcTable":
        return `Model.AddCalculatedTable(${cs(a.table)}, ${cs(a.expr)});`;
    case "relationship":
        return `{ var r = Model.AddRelationship(); r.FromColumn = ${C(a.from[0], a.from[1])}; r.ToColumn = ${C(a.to[0], a.to[1])}; }`;
    case "calcGroup": {
        const lines = [`{ var g = Model.AddCalculationGroup(${cs(a.table)}); g.CalculationGroupPrecedence = ${a.precedence};`,
            `  g.Columns["Name"].Name = ${cs(a.column)};`];
        a.items.forEach((it, i) => {
            lines.push(`  { var i${i} = g.AddCalculationItem(${cs(it.name)}, ${cs(it.expr)}); i${i}.Ordinal = ${it.ordinal};${it.format ? ` i${i}.FormatStringExpression = ${cs(it.format)};` : ""} }`);
        });
        lines.push("}");
        return lines.join("\n");
    }
    case "table": {
        const lines = [`{ var t = Model.AddTable(${cs(a.table)});`, "  var alt = t.Partitions.ToList();",
            `  var p = t.AddMPartition(${cs(`${a.table} dwg`)}, ${cs(a.m)});`, "  foreach (var x in alt) x.Delete();", `  p.Name = ${cs(a.table)};`];
        for (const c of a.columns) {
            lines.push(`  { var c = t.AddDataColumn(${cs(c.name)}, ${cs(c.name)}, null, DataType.${c.type === "int" ? "Int64" : "String"}); c.SummarizeBy = AggregateFunction.None;${c.hidden ? " c.IsHidden = true;" : ""} }`);
        }
        for (const [col, by] of a.sortBy ?? []) { lines.push(`  t.Columns[${cs(col)}].SortByColumn = t.Columns[${cs(by)}];`); }
        lines.push("}");
        return lines.join("\n");
    }
    default:
        throw new Error(`Unbekannte Aktion ${a.kind}`);
    }
}

/** Skripte je Phase: [{ phase, code }] */
export function toScripts(actions) {
    const phases = [...new Set(actions.map(a => a.phase ?? 1))].sort();
    return phases.map(ph => ({
        phase: ph,
        code: [`// dwg model scaffold, Phase ${ph}`, ...actions.filter(a => (a.phase ?? 1) === ph).map(a => `// ${a.why ?? a.kind}\n${statement(a)}`)].join("\n") + "\n",
    }));
}

// ---- Text

const what = a => {
    switch (a.kind) {
    case "measure": return `+ Measure '${a.table}'[${a.name}] = ${a.expr.replace(/\s*\n\s*/g, " ")}`;
    case "dataCategory": return `~ '${a.table}' als Datumstabelle markieren (dataCategory ${a.value})`;
    case "isKey": return `~ '${a.table}'[${a.column}] als Schlüssel`;
    case "sortBy": return `~ '${a.table}'[${a.column}] sortieren nach ${a.sortBy}`;
    case "calcColumn": return `+ Spalte '${a.table}'[${a.name}] = ${a.expr}`;
    case "calcTable": return `+ Tabelle '${a.table}' = ${a.expr.replace(/\s*\n\s*/g, " ")}`;
    case "relationship": return `+ Beziehung '${a.from[0]}'[${a.from[1]}] → '${a.to[0]}'[${a.to[1]}]`;
    case "calcGroup": return `+ Calculation Group '${a.table}' (${a.items.map(i => i.name).join(", ")}), Rangfolge ${a.precedence}`;
    case "table": return `+ Tabelle '${a.table}' mit ${a.rows} Zeilen: ${a.columns.map(c => c.name).join(", ")}`;
    default: return a.kind;
    }
};

export function formatPlan(plan, { modelName, apply = false, modelArg = "<X.SemanticModel>" } = {}) {
    const L = [`dwg model scaffold · ${modelName}${apply ? "" : " (Plan, nichts geschrieben)"}`, ""];
    if (!plan.actions.length) { L.push("  Nichts anzulegen."); }
    const areas = [...new Set(plan.actions.map(a => a.area))];
    for (const area of areas) {
        L.push(`  ${area}`);
        for (const a of plan.actions.filter(x => x.area === area)) {
            const line = what(a);
            L.push(`    ${line.length > 170 ? `${line.slice(0, 167)}…` : line}`);
            if (a.why && a.kind !== "measure") { L.push(`        ${a.why}`); }
        }
    }
    const cg = plan.actions.find(a => a.kind === "calcGroup");
    if (cg) { L.push("", `  KPI-Karten (ChartKitchen cards): category ${cg.bind.category}, actual ${cg.bind.actual}${cg.bind.plan ? `, plan ${cg.bind.plan}` : ""}${cg.bind.previousYear ? `, previousYear ${cg.bind.previousYear}` : ""}`); }
    if (plan.skipped.length) {
        L.push("", "  Nicht anlegbar:");
        for (const s of plan.skipped) { L.push(`    - ${s.what}: ${s.why}`); }
    }
    for (const f of plan.files ?? []) { L.push("", `  Datei: ${f.path}`); }
    if (plan.notes.length) { L.push("", ...plan.notes.map(n => `  Hinweis: ${n}`)); }
    if (!apply && plan.actions.length) {
        L.push("", `${plan.actions.length} Änderungen. Schreiben (über te, danach te validate): node dwg.mjs model scaffold --model "${modelArg}" --apply`);
        L.push("Ist das Modell in Power BI Desktop offen: vorher schließen oder danach „Apply external changes“ (sonst überschreibt Desktop beim Speichern).");
    }
    return L.join("\n");
}

// ---- te

/** te-Aufruf; stdin leer (te script wartet sonst auf Eingabe) */
export function runTe(args, { bin = process.env.DWG_TE || "te", timeout = 600000 } = {}) {
    const r = spawnSync(bin, args, { encoding: "utf8", input: "", timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    const clean = s => (s ?? "").split(/\r?\n/).filter(l => l.trim() && !/^Warning: Early preview/i.test(l)).join("\n");
    return { status: r.error ? null : r.status, error: r.error, out: clean(r.stdout), err: clean(r.stderr) };
}

/** Ist te da? { ok, version } */
export function teAvailable(opts) {
    const r = runTe(["--version"], { ...opts, timeout: 60000 });
    const v = /(\d+\.\d+[\w.]*)/.exec(r.out)?.[1];
    return { ok: r.status === 0 && Boolean(v), version: v ?? null, error: r.error?.message ?? (r.status !== 0 ? r.err || r.out : null) };
}

/**
 * Plan schreiben: Skripte je Phase mit --save, danach te validate --errors-only. Dateien (Direct-Lake-Kontenplan) zuerst.
 * @returns {{ ok, steps: {what, status, out}[], validate: {ok, out} }}
 */
export function applyPlan(plan, modelDir, { log = () => {}, bin } = {}) {
    const steps = [];
    for (const f of plan.files ?? []) { fs.writeFileSync(f.path, f.text); steps.push({ what: `Datei ${f.path}`, status: 0, out: "" }); log(`  geschrieben: ${f.path}`); }
    const te = teAvailable({ bin });
    if (plan.actions.length && !te.ok) { throw new Error(`te nicht gefunden oder nicht lauffähig (${te.error ?? "keine Version"}). Tabular Editor CLI installieren oder DWG_TE setzen.`); }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-scaffold-"));
    let ok = true;
    for (const s of toScripts(plan.actions)) {
        const file = path.join(dir, `phase${s.phase}.csx`);
        fs.writeFileSync(file, s.code);
        log(`  te script, Phase ${s.phase} (${plan.actions.filter(a => (a.phase ?? 1) === s.phase).length} Änderungen, dauert rund eine Minute) …`);
        const r = runTe(["script", "-m", modelDir, "--file", file, "--save", "--non-interactive", "--stat"], { bin });
        steps.push({ what: `te script Phase ${s.phase}`, status: r.status, out: [r.out, r.err].filter(Boolean).join("\n"), script: file });
        if (r.status !== 0) { ok = false; log(`  te script Phase ${s.phase} fehlgeschlagen (Exit ${r.status}):\n${[r.out, r.err].filter(Boolean).join("\n")}\n  Skript: ${file}`); break; }
    }
    let validate = null;
    if (plan.actions.length) {
        const v = runTe(["validate", "-m", modelDir, "--errors-only", "--non-interactive"], { bin, timeout: 300000 });
        validate = { ok: v.status === 0, out: [v.out, v.err].filter(Boolean).join("\n") };
        log(`  te validate --errors-only: ${validate.ok ? "keine Fehler" : `Exit ${v.status}`}${validate.out && !validate.ok ? `\n${validate.out}` : ""}`);
        if (!validate.ok) { ok = false; }
    }
    if (ok) { fs.rmSync(dir, { recursive: true, force: true }); }
    return { ok, steps, validate, te: te.version };
}
