// dwg model check: Reifeprüfung eines Semantikmodells für P&L und ChartKitchen. Je Punkt eine Ampel (grün, gelb,
// rot), ein Satz, was gefunden wurde, und ein Fix-Vorschlag; was `dwg model scaffold` anlegen kann, steht dabei.
// Mit einer Spec zusätzlich, welche Kacheln mit dem Modell gehen (wie `dwg check --model`).
import { readModel } from "../../pbip/lib/tmdl.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";
import { suggestBindings } from "../../templates/lib/suggest.mjs";
import { readModelTree, allMeasures } from "./read.mjs";
import { dateTableOf, families, sortColumns, accountTables, kpiDimensions, PNL_COLUMNS, SLOTS } from "./analyze.mjs";
import { planScaffold } from "./plan.mjs";

export const STATUS = ["green", "yellow", "red"];
const worst = list => list.reduce((a, b) => (STATUS.indexOf(b) > STATUS.indexOf(a) ? b : a), "green");
const q = (t, c) => `'${t}'[${c}]`;
const list = (arr, n = 6) => (arr.length > n ? `${arr.slice(0, n).join(", ")} und ${arr.length - n} weitere` : arr.join(", "));

/**
 * @param o.modelDir  *.SemanticModel
 * @param o.spec      gelesene App-Spec (optional)
 * @returns {Promise<{ model, items, families, templates, spec, counts }>}
 */
export async function modelCheck({ modelDir, spec = null }) {
    const model = readModelTree(modelDir);
    const plan = planScaffold(model, { kpi: undefined });
    const planned = area => plan.actions.filter(a => a.area === area);
    const items = [];
    const item = (id, area, title, status, text, fix = null, details = []) => {
        const n = planned(area).length;
        items.push({ id, area, title, status, text, fix, details, scaffold: n });
    };
    const modeText = model.directLake ? "Direct Lake" : "Import";

    // ---- Datum
    const dt = dateTableOf(model);
    if (!dt) {
        item("DATE_TABLE", "Datum", "Datumstabelle", "red", "Keine Datumstabelle gefunden: kein Vorjahr per Zeitintelligenz, keine Monatsachse.",
            model.directLake ? "Kalender im Lakehouse anlegen (Datum, Jahr, Monat, Monatsname, Periode, Ist), ins Modell nehmen und als Datumstabelle markieren."
                : "dwg model scaffold legt eine Datumstabelle (CALENDARAUTO) mit Beziehung zu den Fakten an.");
    } else if (!dt.marked) {
        item("DATE_TABLE", "Datum", "Datumstabelle", "yellow", `'${dt.table}' ist nicht als Datumstabelle markiert${dt.keyOk ? "" : `, ${dt.dateCol ?? "Datumsspalte"} ist kein Schlüssel`}.`,
            `te set "${dt.table}" -p dataCategory=Time --save (oder dwg model scaffold).`);
    } else if (!dt.keyOk) {
        item("DATE_TABLE", "Datum", "Datumstabelle", "yellow", `'${dt.table}' ist markiert, aber ${dt.dateCol ? `'${dt.dateCol}' ist kein Schlüssel` : "ohne Datumsspalte"}.`,
            dt.dateCol ? `te set "${dt.table}/${dt.dateCol}" -p isKey=true --save (oder dwg model scaffold).` : "Spalte vom Typ Datum anlegen.");
    } else {
        item("DATE_TABLE", "Datum", "Datumstabelle", "green", `'${dt.table}' markiert, Schlüssel ${dt.dateCol}.${dt.alsoMarked.length ? ` Weitere markiert: ${dt.alsoMarked.join(", ")}.` : ""}`);
    }
    if (dt) {
        if (dt.monthName?.sortBy) { item("MONTH_NAME", "Datum", "Monatsname", "green", `${q(dt.table, dt.monthName.name)} sortiert nach ${dt.monthName.sortBy}.`); }
        else if (dt.monthName) {
            item("MONTH_NAME", "Datum", "Monatsname", "yellow", `${q(dt.table, dt.monthName.name)} ohne Sortierspalte: Monate erscheinen alphabetisch (Apr, Aug, Dez …).`,
                dt.monthNo ? `te set "${dt.table}/${dt.monthName.name}" -p "sortByColumn=${dt.monthNo.name}" --save (oder dwg model scaffold).` : "Monatsnummer anlegen und als Sortierspalte setzen.");
        } else {
            item("MONTH_NAME", "Datum", "Monatsname", "yellow", `Kein Monatsname in '${dt.table}': die Zeitachse der ChartKitchen-Templates zeigt Datum oder Nummer.`,
                model.directLake ? "Spalte Monatsname (Jan, Feb …) mit Monat als Sortierspalte in der Quelle anlegen." : "dwg model scaffold legt Monatsname und Monat an.");
        }
        if (dt.period) { item("PERIOD", "Datum", "Periode", "green", `${q(dt.table, dt.period.name)} für die Periode des P&L-Visuals.`); }
        else {
            item("PERIOD", "Datum", "Periode", "yellow", "Keine Periodenspalte (Jahr-Monat, z. B. 2026-01): P&L-Templates mit Monatsspalten und Bestände brauchen sie.",
                model.directLake ? "Spalte Periode in der Quelle anlegen." : "dwg model scaffold legt Periode an.");
        }
        if (dt.flag) { item("ACTUAL", "Datum", "Ist-Grenze", "green", `${q(dt.table, dt.flag.name)} markiert die Monate mit Ist.`); }
        else if (dt.lastActual) { item("ACTUAL", "Datum", "Ist-Grenze", "green", `Measure [${dt.lastActual.name}] liefert die Grenze für „bis Ist“.`); }
        else {
            item("ACTUAL", "Datum", "Ist-Grenze", "yellow", "Keine Ist-Spalte und kein Measure „Letzter Ist-Tag“: Plan und Vorjahr lassen sich nicht auf die Ist-Monate begrenzen.",
                "Spalte Ist (WAHR bis zum letzten Ist-Monat) in der Datumstabelle, oder dwg model scaffold legt das Measure „Letzter Ist-Tag“ an.");
        }
    }

    // ---- Szenarien
    const fams = families(model);
    const rows = fams.map(f => ({
        label: f.label || f.ac.name, table: f.table, perAccount: f.perAccount, stock: f.stock,
        slots: Object.fromEntries(SLOTS.map(s => [s, f.slots[s] ? "have" : plan.actions.some(a => a.kind === "measure" && a.stem === f.label && a.slot === s) ? "plan" : "none"])),
    }));
    // Ampel nach dem Stand im Modell: was scaffold erst anlegt, fehlt noch
    const famStatus = r => {
        const s = Object.fromEntries(Object.entries(r.slots).map(([k, v]) => [k, v === "have" ? "have" : "none"]));
        if (r.stock) { return s.PY === "none" && s.PL === "none" ? "red" : s.PY === "none" || s.PL === "none" ? "yellow" : "green"; }
        if (s.PY === "none" && s.PL === "none" && s.FC === "none") { return "red"; }
        if (s.PY === "none" || s.PL === "none") { return "yellow"; }
        if (s["PY bis Ist"] === "none" && s.PY !== "none" || s["PL bis Ist"] === "none" && s.PL !== "none") { return "yellow"; }
        return "green";
    };
    for (const r of rows) { r.status = famStatus(r); }
    const multi = rows.filter((r, i) => fams[i].scenarios.size >= 2);
    if (!fams.length) {
        item("SCENARIOS", "Szenarien", "Szenario-Measures", "red", "Keine Kennzahl als Measure: Kacheln brauchen Measures (Umsatz AC, Umsatz PY …).",
            "Ist-Measures anlegen (z. B. Umsatz AC = SUM ( 'Fakten'[Betrag] )), dann dwg model scaffold.");
    } else if (!multi.length) {
        item("SCENARIOS", "Szenarien", "Szenario-Measures", "red", `Nur Ist-Kennzahlen (${list(rows.map(r => r.label))}), kein Vorjahr, Plan oder Forecast.`,
            "dwg model scaffold legt Vorjahr per Zeitintelligenz an; Plan und Forecast brauchen Plandaten in der Faktentabelle.");
    } else {
        const st = worst(multi.map(r => r.status));
        const need = r => ["PY", "PL", ...(r.stock ? [] : ["PY bis Ist", "PL bis Ist"].filter(s => r.slots[s.slice(0, 2)] === "have"))];
        const gaps = multi.filter(r => r.status !== "green").map(r => `${r.label} (${need(r).filter(s => r.slots[s] !== "have").join(", ")})`);
        item("SCENARIOS", "Szenarien", "Szenario-Measures", st,
            st === "green" ? `${multi.length} Kennzahlen mit AC, PY, PL und „bis Ist“.` : `${multi.length} Kennzahlen mit Szenarien, Lücken: ${list(gaps, 4)}.`,
            st === "green" ? null : "dwg model scaffold legt an, was sich aus vorhandenen Measures ableiten lässt (Tabelle unten: +).");
    }

    // ---- Sortierung
    const accs = accountTables(model);
    const sorts = sortColumns(model, { skipTables: accs.map(a => a.table) });
    if (sorts.missing.length) {
        item("SORT", "Sortierung", "Sortierspalten", "yellow", `Sortierspalte vorhanden, aber nicht gesetzt: ${list(sorts.missing.map(s => `${q(s.table, s.col)} → ${s.sibling}`), 4)}.`,
            `te set "${sorts.missing[0].table}/${sorts.missing[0].col}" -p "sortByColumn=${sorts.missing[0].sibling}" --save (oder dwg model scaffold für alle).`);
    } else {
        item("SORT", "Sortierung", "Sortierspalten", "green", sorts.set.length ? `${sorts.set.length} ${sorts.set.length === 1 ? "Kategorie" : "Kategorien"} mit Sortierspalte (${list(sorts.set.map(s => q(s.table, s.col)), 3)}).` : "Keine Kategorie mit vorbereiteter Sortierspalte offen.",
            sorts.plain.length ? `Alphabetisch: ${list(sorts.plain.map(s => q(s.table, s.col)), 4)}. Für eine feste Reihenfolge Spalte „<Name> Sort“ in der Quelle anlegen.` : null);
    }

    // ---- Konten
    const pnlCols = PNL_COLUMNS.filter(p => p.need === "required").map(p => p.name);
    const main = accs.find(a => a.levels.length && a.linked.length) ?? accs[0];
    if (!accs.length) {
        item("ACCOUNTS", "Konten", "Kontendimension", "red", "Keine Kontentabelle mit Ebenen (L1..Ln): GuV-Templates des P&L-Visuals (T03, T04, 12x) gehen nicht.",
            `Kontenplan als CSV (KontoID, Konto, ParentID oder L1..Ln, SortOrder, RowType, FormulaDef, SignConvention), dann dwg model scaffold --accounts kontenplan.csv.`);
    } else {
        const details = accs.map(a => `${a.table}: Ebenen ${a.levels.join(", ") || "keine"}; ${a.missing.length ? `fehlt ${a.missing.join(", ")}` : "alle P&L-Spalten"}${a.linked.length ? `; mit ${a.linked.join(", ")} verbunden` : "; ohne Beziehung zu Fakten"}`);
        const issues = [];
        if (!main.levels.length) { issues.push("keine Ebenen L1..Ln"); }
        if (main.missing.length) { issues.push(`fehlt ${main.missing.join(", ")}`); }
        const unsorted = main.levelSort.filter(l => !l.sortBy).map(l => l.col);
        if (unsorted.length) { issues.push(`${unsorted.join(", ")} ohne Sortierspalte`); }
        if (!main.linked.length) { issues.push("keine Beziehung zu einer Faktentabelle"); }
        item("ACCOUNTS", "Konten", "Kontendimension", issues.length ? "yellow" : "green",
            issues.length ? `'${main.table}': ${issues.join("; ")}.` : `'${main.table}' mit ${main.levels.join(", ")} und allen P&L-Spalten (${pnlCols.join(", ")}).`,
            issues.length ? (main.missing.length ? `Spalten in der Quelle ergänzen (Vorlage: specs/guv.json und das Showcase-Modell, Tabelle Konto).${unsorted.length ? ` Ebenen mit „L1 Sort“ sortieren (nicht nach SortOrder: mehrere Konten je Ebene).` : ""}`
                : unsorted.length ? `Sortierspalte je Ebene (z. B. „${unsorted[0]} Sort“ = kleinste SortOrder der Ebene) anlegen und setzen.` : "Beziehung von der Faktentabelle (Konto-ID) zur Kontentabelle anlegen.") : null,
            accs.length > 1 ? details : []);
    }

    // ---- Kennzahl-Dimension
    const kd = kpiDimensions(model);
    if (kd.calcGroups.length) {
        item("KPI", "Kennzahl", "Kennzahl-Dimension", "green", `Calculation Group ${kd.calcGroups.map(c => `'${c.table}' (${list(c.items, 4)})`).join(", ")}: als Kategorie für KPI-Karten.`);
    } else if (kd.tables.some(t => t.used)) {
        const t = kd.tables.find(x => x.used);
        item("KPI", "Kennzahl", "Kennzahl-Dimension", t.sortBy ? "green" : "yellow", `${q(t.table, t.column)} mit Measures, die danach schalten${t.sortBy ? "" : ", aber ohne Sortierspalte"}.`,
            t.sortBy ? null : `Sortierspalte für ${q(t.table, t.column)} setzen.`);
    } else {
        const hint = kd.tables.length ? ` ${q(kd.tables[0].table, kd.tables[0].column)} gibt es, aber kein Measure schaltet danach.` : kd.fieldParams.length ? ` Feldparameter (${kd.fieldParams.join(", ")}) tauschen Measures, taugen aber nicht als Kartenkategorie.` : "";
        item("KPI", "Kennzahl", "Kennzahl-Dimension", "yellow", `Keine Kennzahl-Dimension: KPI-Karten (ChartKitchen cards) brauchen eine Kategorie „Kennzahl“ mit je einem Wert für AC, PY, PL.${hint}`,
            "dwg model scaffold legt die Calculation Group Kennzahl mit Platzhalter-Measures (Kennzahl AC, PY, PL …) an.");
    }

    // ---- Templates
    const templates = templateCoverage(modelDir);
    const byVisual = v => templates.filter(t => t.visual === v);
    const okCount = v => byVisual(v).filter(t => t.ok).length;
    const missingRoles = {};
    for (const t of templates.filter(x => !x.ok)) { for (const r of t.missing) { (missingRoles[r] ??= []).push(t.id); } }
    const tplStatus = templates.every(t => t.ok) ? "green" : okCount("pnl") === 0 && okCount("chartkitchen") === 0 ? "red" : "yellow";
    item("TEMPLATES", "Templates", "Templates", tplStatus, `ChartKitchen ${okCount("chartkitchen")} von ${byVisual("chartkitchen").length}, P&L ${okCount("pnl")} von ${byVisual("pnl").length} Templates finden ihre Pflichtfelder.`,
        tplStatus === "green" ? null : `Es fehlt: ${Object.entries(missingRoles).map(([r, ids]) => `${r} (${list(ids, 4)})`).join("; ")}.`);

    // ---- Spec
    let specResult = null;
    if (spec) {
        specResult = await specCoverage(spec, modelDir);
        const st = specResult.errors ? "red" : specResult.warnings ? "yellow" : "green";
        item("SPEC", "Spec", "Kacheln der Spec", st, `${specResult.ok} von ${specResult.tiles} Kacheln gehen mit diesem Modell.`,
            specResult.errors ? "Fehlende Felder anlegen (dwg model scaffold) oder in der Spec umbinden; Details: dwg check --spec … --model …" : null,
            specResult.summary.map(p => `${p.level === "error" ? "Fehler" : "Warnung"}${p.page ? ` Seite „${p.page}“` : ""}${p.tile ? `, Kachel ${p.tile}` : ""}: ${p.text}`));
    }

    const counts = { green: 0, yellow: 0, red: 0 };
    for (const i of items) { counts[i.status]++; }
    return {
        model: { name: model.name, dir: modelDir, mode: modeText, culture: model.culture, tables: model.tables.size, measures: allMeasures(model).length },
        items, families: rows, templates, spec: specResult, counts, plan: { actions: plan.actions.length, skipped: plan.skipped },
    };
}

/** Templates, deren Pflichtrollen das Modell bedienen kann (Feld gesetzt oder Kandidaten zur Wahl) */
export function templateCoverage(modelDir) {
    const model = readModel(modelDir);
    const out = [];
    for (const t of loadCatalog().templates) {
        let rows;
        try { ({ rows } = suggestBindings(model, t, {}, null)); } catch (e) { out.push({ id: t.id, visual: t.visual, title: t.title?.de, ok: false, missing: [e.message] }); continue; }
        const has = role => { const r = rows.find(x => x.role === role); return Boolean(r && (r.value?.length || r.alternatives?.length)); };
        const missing = t.roles.filter(r => r.need === "required" && !has(r.role) && !(r.alt && r.alt.every(has))).map(r => r.role);
        out.push({ id: t.id, visual: t.visual, title: t.title?.de, ok: !missing.length, missing });
    }
    return out;
}

/** Kacheln der Spec gegen das Modell (dwg check --model, ohne Notation) */
export async function specCoverage(spec, modelDir) {
    const { checkSpecFile } = await import("../../app/lib/check.mjs");
    const r = await checkSpecFile(spec, { model: readModel(modelDir) });
    const problems = r.findings.filter(f => f.level !== "info").map(f => ({ level: f.level, code: f.code, page: f.page, tile: f.tile, text: f.text }));
    const bad = new Set(problems.filter(p => p.level === "error" && p.tile).map(p => `${p.page}\u0000${p.tile}`));
    // je Kachel: fehlende Felder zusammengefasst, sonst der Satz ohne Ortsangabe
    const byTile = new Map();
    for (const p of problems) {
        const key = `${p.level}\u0000${p.page ?? ""}\u0000${p.tile ?? ""}`;
        const e = byTile.get(key) ?? { level: p.level, page: p.page, tile: p.tile, missing: new Set(), other: new Set() };
        const m = /Tabelle '((?:[^']|'')+)' fehlt/.exec(p.text) ?? /('(?:[^']|'')+'\[[^\]]+\]) ist kein Measure/.exec(p.text)
            ?? /Spalte ('(?:[^']|'')+'\[[^\]]+\]) fehlt/.exec(p.text) ?? /Measure (\[[^\]]+\]) fehlt/.exec(p.text);
        if (p.code === "FIELD" && m) { e.missing.add(m[0].startsWith("Tabelle") ? `Tabelle '${m[1]}'` : m[1]); }
        else { e.other.add(p.text.replace(/^Seite „[^“]*“(, Kachel [^,:]+)?[,:]\s*/, "")); }
        byTile.set(key, e);
    }
    const summary = [...byTile.values()].map(e => ({ level: e.level, page: e.page, tile: e.tile,
        text: [e.missing.size ? `fehlt ${[...e.missing].join(", ")}` : null, ...e.other].filter(Boolean).join("; ") }));
    return { tiles: r.tiles, ok: r.tiles - bad.size, errors: problems.filter(p => p.level === "error").length, warnings: problems.filter(p => p.level === "warn").length, problems, summary };
}

// ---- Ausgabe

const LABEL = { green: "grün", yellow: "gelb", red: "rot " };
const COLOR = { green: "\x1b[32m", yellow: "\x1b[33m", red: "\x1b[31m" };
const MARK = { have: "✓", plan: "+", none: "·" };

export function formatModelCheck(r, { color = false, modelArg = null } = {}) {
    const c = (st, s) => (color ? `${COLOR[st]}${s}\x1b[0m` : s);
    const L = [];
    L.push(`dwg model check · ${r.model.name} (${r.model.mode}${r.model.culture ? `, ${r.model.culture}` : ""}, ${r.model.tables} Tabellen, ${r.model.measures} Measures)`, "");
    const w = Math.max(...r.items.map(i => i.title.length));
    for (const i of r.items) {
        L.push(`  ${c(i.status, LABEL[i.status])}  ${i.title.padEnd(w)}  ${i.text}`);
        for (const d of i.details) { L.push(`  ${" ".repeat(w + 8)}${d}`); }
        if (i.fix) { L.push(`  ${" ".repeat(w + 8)}→ ${i.fix}`); }
        if (i.id === "SCENARIOS" && r.families.length) {
            L.push("", ...formatFamilies(r.families, w + 8), "");
        }
    }
    L.push("", `Ergebnis: ${r.counts.green} grün, ${r.counts.yellow} gelb, ${r.counts.red} rot.`);
    if (r.plan.actions) {
        L.push(`dwg model scaffold kann ${r.plan.actions} Änderungen anlegen. Plan: node dwg.mjs model scaffold --model "${modelArg ?? r.model.dir}"`);
    }
    return L.join("\n");
}

function formatFamilies(rows, indent) {
    const pad = " ".repeat(indent);
    const shown = rows.filter(r => Object.values(r.slots).filter(v => v !== "none").length > 1 || rows.length <= 12).slice(0, 30);
    const w = Math.max(9, ...shown.map(r => r.label.length));
    const head = ["AC", "PY", "PL", "FC", "PY bis", "PL bis", "PL FY", "FC FY", "ΔPY", "ΔPL"];
    const cols = [["AC"], ["PY"], ["PL"], ["FC"], ["PY bis Ist"], ["PL bis Ist"], ["PL FY"], ["FC FY"], ["DPY", "DPY%"], ["DPL", "DPL%"]];
    const cw = h => Math.max(3, h.length + 1);
    const out = [`${pad}${"Kennzahl".padEnd(w)}  ${head.map(h => h.padEnd(cw(h))).join("")}  (✓ da, + legt scaffold an, · fehlt)`];
    for (const r of shown) {
        const cells = cols.map((cs, k) => {
            const v = cs.map(s => r.slots[s]).find(x => x === "have") ?? cs.map(s => r.slots[s]).find(x => x === "plan") ?? "none";
            return MARK[v].padEnd(cw(head[k]));
        });
        out.push(`${pad}${r.label.padEnd(w)}  ${cells.join("")}${r.stock ? " Bestand" : r.perAccount ? " je Konto" : ""}`);
    }
    const hidden = rows.length - shown.length;
    if (hidden > 0) { out.push(`${pad}… ${hidden} weitere Einzelkennzahlen nur mit Ist (--json zeigt alle)`); }
    return out;
}

