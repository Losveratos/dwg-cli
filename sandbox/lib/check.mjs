// dwg sandbox check: prüft einen Ausgabeordner von generate gegen schema.json. Je Befund eine Stufe (rot, gelb,
// info), ein Satz und der Ort. Rot heißt: Bericht oder Measures zeigen damit Falsches oder nichts.
//
//   checkData({ schema, dataDir, modelDir, never }) → Promise<{ findings, counts }>
//   formatCheck(r, { color })                → Text
//
// Geprüft: Dateien und Kopfzeilen (sourceColumn), Typen parsen, Schlüssel eindeutig und nicht leer, Fremdschlüssel
// treffen (Anteil Waisen), Pflichtwerte (requiredValues) vorhanden und von Fakten getroffen, Datumstabelle lückenlos
// über die Fakten, keine verdächtigen echten Daten (E-Mails außerhalb example.*, IBAN), Kennzeichnung _Sandbox.csv.
// neverGenerateFrom (never): rot, wenn schema.json für eine gesperrte Spalte Pflichtwerte trägt oder die Daten Werte
// aus den Pflichtwerten bzw. (mit modelDir) aus den Literalen des Modells für diese Spalte enthalten; gelb, wenn eine
// gesperrte Spalte ohne Schlüsselrolle nicht leer ist. Werte erscheinen dabei nie im Bericht, nur ihre Anzahl.
// Mit modelDir: jedes Measure aus dem TMDL (readModelTree, nicht aus schema.json) einmal ohne Gruppierung in
// Mini-DAX: leer oder 0 → gelb, von Mini-DAX nicht unterstützt → info, Fehler → rot.
import fs from "node:fs";
import path from "node:path";
import { parseCsv, fileBase } from "./generate.mjs";
import { readModelTree, allMeasures, mref } from "../../model/lib/read.mjs";
import { resolveNeverGenerate, analyzeDax } from "./schema.mjs";
import { createEngine } from "../../app/test/minidax.mjs";

export const LEVELS = ["red", "yellow", "info"];
const LABEL = { red: "rot ", yellow: "gelb", info: "info" };
const COLOR = { red: "\x1b[31m", yellow: "\x1b[33m", info: "\x1b[36m" };
const TITLE = {
    FILE_MISSING: "Datei", HEADER: "Kopfzeile", TYPE: "Typen", KEY_DUP: "Schlüssel", KEY_BLANK: "Schlüssel", FK_ORPHAN: "Fremdschlüssel",
    FK_BLANK: "Fremdschlüssel", REQUIRED_MISSING: "Pflichtwerte", REQUIRED_NOFACT: "Pflichtwerte", DATE_GAP: "Datumstabelle",
    DATE_RANGE: "Datumstabelle", DATE_KEY: "Datumstabelle", REAL_EMAIL: "Echte Daten?", REAL_IBAN: "Echte Daten?", MARKER_MISSING: "Kennzeichnung",
    NO_ROWS: "Zeilen", MEASURE_EMPTY: "Measure", MEASURE_UNSUPPORTED: "Measure", MEASURE_ERROR: "Measure", MODEL: "Modell",
    NEVER_SCHEMA: "Gesperrt", NEVER_VALUES: "Gesperrt", NEVER_FILLED: "Gesperrt",
};
const SKIP_KINDS = new Set(["parameter", "calculated"]);
const q = (t, c) => `'${t}'[${c}]`;
const pct = x => `${(x * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
const fmt = n => Number(n).toLocaleString("de-DE");
const sample = (arr, n = 3) => arr.slice(0, n).map(v => JSON.stringify(v)).join(", ") + (arr.length > n ? " …" : "");

const EMAIL = /[A-Z0-9._%+-]+@([A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,})/gi;
const OK_DOMAIN = /(^|\.)example\.(com|org|net)$/i;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g;

/** IBAN-Muster mit gültiger Prüfziffer (Modulo 97), damit Artikelnummern nicht anschlagen */
export function looksLikeIban(text) {
    for (const m of String(text).toUpperCase().matchAll(IBAN)) {
        const s = m[0].replace(/ /g, "");
        if (s.length < 15 || s.length > 34) { continue; }
        const r = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, ch => String(ch.charCodeAt(0) - 55));
        let mod = 0;
        for (const d of r) { mod = (mod * 10 + Number(d)) % 97; }
        if (mod === 1) { return true; }
    }
    return false;
}

/** Text aus der CSV in den Wert des Datentyps; undefined = parst nicht */
function parseValue(s, dataType) {
    if (s === "") { return null; }
    switch (dataType) {
        case "int64": return /^-?\d+$/.test(s) ? Number(s) : undefined;
        case "double": case "decimal": return /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s) ? Number(s) : undefined;
        case "boolean": return s === "true" ? true : s === "false" ? false : undefined;
        case "dateTime": {
            const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
            if (!m) { return undefined; }
            const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
            if (d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) { return undefined; }
            return `${m[1]}-${m[2]}-${m[3]}T${m[4] ?? "00"}:${m[5] ?? "00"}:${m[6] ?? "00"}`;
        }
        default: return s;
    }
}

/**
 * @param o.schema    schema.json (Objekt)
 * @param o.dataDir   Ausgabeordner von generate (tables/*.csv, _Sandbox.csv)
 * @param o.modelDir  *.SemanticModel (optional): Measures aus dem TMDL in Mini-DAX
 * @param o.never     neverGenerateFrom ('T'[C] oder aufgelöst)
 * @returns {Promise<{ findings: {level, code, table, column, text}[], counts }>}
 */
export async function checkData({ schema, dataDir, modelDir = null, never = [] }) {
    const refs = resolveNeverGenerate(schema, never);
    const blocked = new Set(refs.map(r => `${r.table}\u0000${r.column}`));
    const findings = [];
    const add = (level, code, text, table = null, column = null) => findings.push({ level, code, table, column, text });
    const tables = (schema.tables ?? []).filter(t => !SKIP_KINDS.has(t.kind));
    const byName = new Map(schema.tables.map(t => [t.name, t]));
    const data = new Map();               // Tabelle → { columns: [Modellnamen], rows, types }

    // ---- Dateien, Kopfzeilen, Typen
    for (const t of tables) {
        const file = path.join(dataDir, "tables", `${fileBase(t)}.csv`);
        if (!fs.existsSync(file)) { add("red", "FILE_MISSING", `${path.relative(dataDir, file)} fehlt.`, t.name); continue; }
        const [header = [], ...lines] = parseCsv(fs.readFileSync(file, "utf8"));
        const cols = t.columns.filter(c => !c.calculated && !c.unsupported);
        const pos = cols.map(c => header.indexOf(c.sourceColumn || c.name));
        const missing = cols.filter((c, i) => pos[i] < 0).map(c => c.sourceColumn || c.name);
        if (missing.length) { add("red", "HEADER", `'${t.name}': Spalten fehlen in der CSV: ${missing.join(", ")}.`, t.name); }
        const extra = header.filter(h => !cols.some(c => (c.sourceColumn || c.name) === h));
        if (extra.length) { add("yellow", "HEADER", `'${t.name}': Spalten in der CSV, die das Schema nicht kennt: ${extra.join(", ")}.`, t.name); }
        const bad = new Map();
        const rows = lines.filter(l => !(l.length === 1 && l[0] === "")).map((l, li) => cols.map((c, i) => {
            if (pos[i] < 0) { return null; }
            const v = parseValue(l[pos[i]] ?? "", c.dataType);
            if (v === undefined) { if (!bad.has(c.name)) { bad.set(c.name, { n: 0, ex: l[pos[i]], line: li + 2 }); } bad.get(c.name).n++; return null; }
            return v;
        }));
        for (const [c, b] of bad) { add("red", "TYPE", `${q(t.name, c)}: ${b.n === 1 ? "1 Wert passt" : `${fmt(b.n)} Werte passen`} nicht zu ${byName.get(t.name).columns.find(x => x.name === c).dataType} (z. B. Zeile ${b.line}: ${JSON.stringify(b.ex)}).`, t.name, c); }
        if (!rows.length) { add(t.kind === "fact" ? "red" : "yellow", "NO_ROWS", `'${t.name}' hat keine Zeilen.`, t.name); }
        data.set(t.name, { columns: cols.map(c => c.name), types: cols.map(c => c.dataType), rows });
    }
    const colIdx = (t, c) => data.get(t)?.columns.indexOf(c) ?? -1;
    const valuesOf = (t, c) => { const i = colIdx(t, c); return i < 0 ? null : data.get(t).rows.map(r => r[i]); };

    // ---- Schlüssel
    const rels = (schema.relationships ?? []).filter(r => data.has(r.from?.[0]) && data.has(r.to?.[0]));
    const keyCols = new Set();
    for (const t of tables) { for (const c of t.columns) { if (c.isKey && !c.calculated) { keyCols.add(`${t.name}\u0000${c.name}`); } } }
    for (const r of rels) { if ((r.cardinality ?? "manyToOne") !== "manyToMany") { keyCols.add(`${r.to[0]}\u0000${r.to[1]}`); } }
    for (const k of keyCols) {
        const [t, c] = k.split("\u0000");
        const vals = valuesOf(t, c);
        if (!vals) { continue; }
        const blank = vals.filter(v => v == null).length;
        if (blank) { add("red", "KEY_BLANK", `${q(t, c)}: ${fmt(blank)} leere Schlüssel.`, t, c); }
        const seen = new Set(), dup = new Set();
        for (const v of vals) { if (v == null) { continue; } if (seen.has(v)) { dup.add(v); } seen.add(v); }
        if (dup.size) { add("red", "KEY_DUP", `${q(t, c)}: ${dup.size === 1 ? "1 doppelter Schlüssel" : `${fmt(dup.size)} doppelte Schlüssel`} (${sample([...dup])}).`, t, c); }
    }

    // ---- Fremdschlüssel
    for (const r of rels) {
        const from = valuesOf(...r.from), to = valuesOf(...r.to);
        if (!from || !to) { continue; }
        const keys = new Set(to.filter(v => v != null));
        let blank = 0;
        const orphans = new Set();
        let orphanRows = 0;
        for (const v of from) {
            if (v == null) { blank++; continue; }
            if (!keys.has(v)) { orphanRows++; orphans.add(v); }
        }
        const n = from.length || 1;
        if (orphanRows) {
            const share = orphanRows / n;
            add(share >= 0.05 ? "red" : "yellow", "FK_ORPHAN",
                `${q(...r.from)} → ${q(...r.to)}: ${fmt(orphanRows)} Zeilen (${pct(share)}) ohne Treffer (${sample([...orphans])}).`, r.from[0], r.from[1]);
        }
        if (blank && r.active !== false) { add("yellow", "FK_BLANK", `${q(...r.from)}: ${fmt(blank)} leere Fremdschlüssel (${pct(blank / n)}).`, r.from[0], r.from[1]); }
    }

    // ---- Pflichtwerte: vorhanden, und eine Faktzeile trifft ein Mitglied mit dem Wert
    const factRels = rels.filter(r => byName.get(r.from[0])?.kind === "fact" && r.active !== false);
    for (const rv of schema.usage?.requiredValues ?? []) {
        if (blocked.has(`${rv.table}\u0000${rv.column}`)) { continue; }
        const vals = valuesOf(rv.table, rv.column);
        if (!vals) { if (data.has(rv.table)) { add("red", "REQUIRED_MISSING", `${q(rv.table, rv.column)} fehlt, Pflichtwerte ${sample(rv.values ?? [], 6)} nicht prüfbar.`, rv.table, rv.column); } continue; }
        const have = new Set(vals.map(v => String(v)));
        const miss = (rv.values ?? []).filter(v => !have.has(String(v)));
        if (miss.length) { add("red", "REQUIRED_MISSING", `${q(rv.table, rv.column)}: Werte fehlen, Measures bleiben leer: ${sample(miss, 6)}.`, rv.table, rv.column); continue; }
        if (byName.get(rv.table)?.kind === "fact") { continue; }
        for (const fr of factRels.filter(r => r.to[0] === rv.table)) {
            const keyVals = valuesOf(...fr.to), fkVals = new Set(valuesOf(...fr.from));
            const hit = new Set();
            keyVals.forEach((k, i) => { if (fkVals.has(k)) { hit.add(String(vals[i])); } });
            const noFact = (rv.values ?? []).filter(v => !hit.has(String(v)));
            if (noFact.length) { add("yellow", "REQUIRED_NOFACT", `${q(rv.table, rv.column)}: keine Zeile in '${fr.from[0]}' für ${sample(noFact, 6)}.`, rv.table, rv.column); }
        }
    }

    // ---- Datumstabelle lückenlos über die Fakten
    for (const t of tables.filter(t => t.kind === "date" || t.isDateTable)) {
        const kc = t.columns.find(c => c.isKey && c.dataType === "dateTime") ?? t.columns.find(c => c.dataType === "dateTime" && !c.calculated);
        const vals = kc ? valuesOf(t.name, kc.name) : null;
        if (!vals) { continue; }
        const dates = [...new Set(vals.filter(Boolean).map(v => v.slice(0, 10)))].sort();
        if (!dates.length) { continue; }
        const monthly = dates.every(d => d.endsWith("-01")) && dates.length > 1 && dates.some((d, i) => i > 0 && dayDiff(dates[i - 1], d) > 1);
        const gaps = [];
        for (let i = 1; i < dates.length; i++) {
            const expect = monthly ? nextMonth(dates[i - 1]) : nextDay(dates[i - 1]);
            if (dates[i] !== expect) { gaps.push(`${dates[i - 1]} → ${dates[i]}`); }
        }
        if (gaps.length) { add("red", "DATE_GAP", `'${t.name}': ${gaps.length === 1 ? "1 Lücke" : `${fmt(gaps.length)} Lücken`} in ${kc.name} (${gaps.slice(0, 3).join(", ")}${gaps.length > 3 ? " …" : ""}).`, t.name, kc.name); }
        for (const r of rels.filter(r => r.to[0] === t.name)) {
            const fv = valuesOf(...r.from).filter(Boolean).map(v => v.slice(0, 10)).sort();
            if (!fv.length) { continue; }
            const lo = fv[0], hi = fv[fv.length - 1];
            const last = monthly ? endOfMonth(dates[dates.length - 1]) : dates[dates.length - 1];
            if (lo < dates[0] || hi > last) {
                add("red", "DATE_RANGE", `'${t.name}' deckt ${dates[0]} bis ${last} ab, ${q(...r.from)} reicht von ${lo} bis ${hi}.`, t.name, kc.name);
            }
        }
    }

    // ---- verdächtige echte Daten
    for (const t of tables) {
        const d = data.get(t.name);
        if (!d) { continue; }
        d.types.forEach((ty, i) => {
            if (ty !== "string") { return; }
            const badMail = new Set(), iban = new Set();
            for (const r of d.rows) {
                const v = r[i];
                if (typeof v !== "string") { continue; }
                for (const m of v.matchAll(EMAIL)) { if (!OK_DOMAIN.test(m[1])) { badMail.add(m[0]); } }
                if (looksLikeIban(v)) { iban.add(v); }
            }
            const c = d.columns[i];
            if (badMail.size) { add("red", "REAL_EMAIL", `${q(t.name, c)}: E-Mails außerhalb example.com/.org (${sample([...badMail])}).`, t.name, c); }
            if (iban.size) { add("red", "REAL_IBAN", `${q(t.name, c)}: Werte wie eine IBAN (${sample([...iban])}).`, t.name, c); }
        });
    }
    // ---- neverGenerateFrom
    if (refs.length) {
        const lc = s => String(s).toLowerCase();
        const fromModel = new Map();          // gesperrte Spalte → Literale aus dem Modell
        if (modelDir) {
            try {
                const m = readModelTree(modelDir);
                const exprs = [...m.tables.values()].flatMap(t => [...[...t.measures.values()].map(x => x.expr), ...(t.calculationGroup?.items ?? []).map(i => i.expr),
                    ...[...t.columns.values()].filter(c => c.calculated).map(c => c.expr)]);
                for (const e of exprs) {
                    for (const l of e ? analyzeDax(e).literals : []) {
                        const r = l.table != null && refs.find(x => lc(x.table) === lc(l.table) && lc(x.column) === lc(l.column));
                        if (!r) { continue; }
                        const k = `${r.table}\u0000${r.column}`;
                        if (!fromModel.has(k)) { fromModel.set(k, new Set()); }
                        fromModel.get(k).add(String(l.value));
                    }
                }
            } catch { /* Modell nicht lesbar: meldet der Teil Measures */ }
        }
        for (const r of refs) {
            const k = `${r.table}\u0000${r.column}`;
            const inSchema = (schema.usage?.requiredValues ?? []).filter(x => x.table === r.table && x.column === r.column).flatMap(x => x.values ?? []);
            if (inSchema.length) { add("red", "NEVER_SCHEMA", `${q(r.table, r.column)} ist gesperrt (neverGenerateFrom), schema.json trägt aber ${fmt(inSchema.length)} Pflichtwerte. Schema mit der Einstellung neu erzeugen.`, r.table, r.column); }
            const vals = valuesOf(r.table, r.column);
            if (!vals) { continue; }
            const secret = new Set([...inSchema.map(String), ...(fromModel.get(k) ?? [])]);
            const leaked = new Set(vals.filter(v => v != null && secret.has(String(v))).map(String));
            if (leaked.size) { add("red", "NEVER_VALUES", `${q(r.table, r.column)} ist gesperrt, enthält aber ${fmt(leaked.size)} ${leaked.size === 1 ? "Wert" : "Werte"} aus ${inSchema.length ? "den Pflichtwerten" : "dem Modell"}.`, r.table, r.column); }
            const filled = vals.filter(v => v != null).length;
            if (!r.key && filled) { add("yellow", "NEVER_FILLED", `${q(r.table, r.column)} ist gesperrt und sollte leer sein, hat aber ${fmt(filled)} Werte.`, r.table, r.column); }
        }
    }

    if (!fs.existsSync(path.join(dataDir, "_Sandbox.csv"))) { add("yellow", "MARKER_MISSING", "_Sandbox.csv fehlt: Daten sind nicht als synthetisch gekennzeichnet."); }

    // ---- Measures in Mini-DAX
    let measureCount = 0, measuresWithValue = 0;
    if (modelDir) {
        let model;
        try { model = readModelTree(modelDir); } catch (e) { add("red", "MODEL", `Modell nicht lesbar: ${e.message}`); }
        if (model) {
            const measures = Object.fromEntries(allMeasures(model).map(m => [m.name, m.expr]));
            measureCount = Object.keys(measures).length;
            const engineTables = Object.fromEntries([...data].map(([n, d]) => [n, { columns: d.columns, rows: d.rows }]));
            const relSrc = model.relationships.length ? model.relationships : (schema.relationships ?? []);
            const engineRels = relSrc.filter(r => r.active !== false && engineTables[r.from[0]] && engineTables[r.to[0]]
                && engineTables[r.from[0]].columns.includes(r.from[1]) && engineTables[r.to[0]].columns.includes(r.to[1]))
                .map(r => ({ from: r.from, to: r.to }));
            const facts = tables.filter(t => t.kind === "fact" && engineTables[t.name]).sort((a, b) => engineTables[b.name].rows.length - engineTables[a.name].rows.length);
            const fact = facts[0]?.name ?? Object.keys(engineTables)[0];
            let engine = null;
            try { engine = fact ? createEngine({ fact, tables: engineTables, relationships: engineRels, measures }) : null; }
            catch (e) { add("red", "MODEL", `Mini-DAX ließ sich nicht aufbauen: ${e.message}`); }
            const calculated = new Set((schema.tables ?? []).flatMap(t => t.columns.filter(c => c.calculated || SKIP_KINDS.has(t.kind)).map(c => `${t.name}[${c.name}]`)));
            const skippedTables = new Set((schema.tables ?? []).filter(t => SKIP_KINDS.has(t.kind)).map(t => t.name));
            for (const [name] of engine ? Object.entries(measures).sort(([a], [b]) => a.localeCompare(b)) : []) {
                try {
                    const res = engine.query(`EVALUATE SUMMARIZECOLUMNS("v", ${mref(name)})`);
                    const v = res.rows[0]?.[0] ?? null;
                    if (v == null || v === 0) { add("yellow", "MEASURE_EMPTY", `[${name}] ist ${v == null ? "leer" : "0"} über alle Daten.`, null, name); }
                    else { measuresWithValue++; }
                } catch (e) {
                    const msg = String(e.message ?? e);
                    const col = /Spalte (?:'?)([^'[\]]+?)'?\[([^\]]+)\] fehlt/.exec(msg);
                    const rel = /keine Beziehung zu '([^']+)'/.exec(msg);
                    if (col && (calculated.has(`${col[1]}[${col[2]}]`) || skippedTables.has(col[1]))) {
                        add("info", "MEASURE_UNSUPPORTED", `[${name}]: liest ${q(col[1], col[2])}, das die Sandbox nicht erzeugt (berechnet oder Parameter).`, null, name);
                    } else if (rel && skippedTables.has(rel[1])) {
                        add("info", "MEASURE_UNSUPPORTED", `[${name}]: liest '${rel[1]}', das die Sandbox nicht erzeugt.`, null, name);
                    } else if (/nicht unterstützt|nur über VALUES|nur mit TREATAS|mehreren Faktentabellen|keine Beziehung|nicht die Faktentabelle|keine Faktentabelle/.test(msg)) {
                        add("info", "MEASURE_UNSUPPORTED", `[${name}]: Mini-DAX kann das nicht rechnen (${msg.replace(/^Mini-DAX:\s*/, "").slice(0, 120)}).`, null, name);
                    } else {
                        add("red", "MEASURE_ERROR", `[${name}]: ${msg.replace(/^Mini-DAX:\s*/, "")}`, null, name);
                    }
                }
            }
        }
    }

    const counts = {
        red: findings.filter(f => f.level === "red").length,
        yellow: findings.filter(f => f.level === "yellow").length,
        info: findings.filter(f => f.level === "info").length,
        tables: data.size,
        rows: [...data.values()].reduce((a, d) => a + d.rows.length, 0),
        measures: measureCount,
        measuresWithValue,
    };
    findings.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
    return { findings, counts };
}

const dayDiff = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const nextDay = d => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const nextMonth = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };
const endOfMonth = d => { const y = +d.slice(0, 4), m = +d.slice(5, 7); return `${d.slice(0, 8)}${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`; };

/** Befunde als Text, im Stil von dwg model check */
export function formatCheck(r, { color = false } = {}) {
    const c = (lv, s) => (color ? `${COLOR[lv]}${s}\x1b[0m` : s);
    const k = r.counts;
    const L = [`dwg sandbox check · ${fmt(k.tables)} Tabellen, ${fmt(k.rows)} Zeilen${k.measures ? `, ${fmt(k.measures)} Measures (${fmt(k.measuresWithValue)} mit Wert)` : ""}`, ""];
    if (!r.findings.length) { L.push("  Keine Befunde."); }
    const w = Math.max(0, ...r.findings.map(f => (TITLE[f.code] ?? f.code).length));
    for (const f of r.findings) { L.push(`  ${c(f.level, LABEL[f.level])}  ${(TITLE[f.code] ?? f.code).padEnd(w)}  ${f.text}`); }
    L.push("", `Ergebnis: ${k.red} rot, ${k.yellow} gelb, ${k.info} info.`);
    return L.join("\n");
}
