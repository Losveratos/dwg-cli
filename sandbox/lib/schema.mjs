// dwg sandbox schema: Struktur eines Semantikmodells (TMDL), eines Gold-Lakehouse (fab) oder eines Notebook-Exports
// (sandbox/notebook/schema_export.py) als schema.json, Version 1 (Datenvertrag in sandbox/DESIGN.md).
//
//   readSchemaFromTmdl(modelDir)                          TMDL, usage aus Measures und Calculation Items
//   readSchemaFromLakehouse({ workspace, lakehouse })     fab ls + fab table schema, Beziehungen abgeleitet
//   readSchemaFromExport(obj)                             JSON des Notebooks, Beziehungen abgeleitet
//   inferRelationships(tables)                            Schlüsselnamen und Datumsspalten → Beziehungen (inferred)
//   analyzeDax(expr)                                      kleiner DAX-Leser: Aggregationen, Filterwerte, Wahrheitswerte
//   maskDax(expr, blocked)                                DAX ohne Kommentare, Literale gesperrter Spalten ersetzt
//   resolveNeverGenerate(schema, never)                   neverGenerateFrom → Spalten des Schemas (sonst UsageError)
//   applyNeverToSchema(schema, never)                     Pflichtwerte gesperrter Spalten fallen aus dem Schema
//   requiredSummary(schema)                               Anzahl Pflichtwerte und Spalten (Meldung von schema)
//
// In schema.json landen nur Namen, Typen, Schlüssel, Sortierung und Formate. Keine Measure- oder M-Ausdrücke, keine
// Beschreibungen, keine Annotations, keine Servernamen. Werte aus DAX-Filtern (requiredValues) sind Metadaten und
// gehören hinein, damit die Measures auf den synthetischen Daten nicht leer bleiben.
import fs from "node:fs";
import path from "node:path";
import { parseTmdl, readModelTree } from "../../model/lib/read.mjs";
import { unquote, unquoteFormat } from "../../pbip/lib/tmdl.mjs";
import { defaultRunner, toolCmd, jsonOf } from "../../deploy/lib/deploy.mjs";
import { UsageError } from "./errors.mjs";

export const SCHEMA_VERSION = 1;

const kids = (n, type) => n.children.filter(c => c.type === type);
const lower = s => String(s ?? "").toLowerCase();
/** Vergleichsform eines Namens: klein, ohne Akzente, nur Buchstaben und Ziffern */
const norm = s => lower(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^a-z0-9]/g, "");

// ---- Datentypen

const TMDL_TYPES = { string: "string", int64: "int64", double: "double", decimal: "decimal", datetime: "dateTime", boolean: "boolean" };
/** TMDL-Datentyp → dataType (unbekannt, z. B. binary oder fehlend bei berechneten Spalten: string) */
export const tmdlType = t => TMDL_TYPES[lower(t)] ?? "string";

const SPARK = {
    string: "string", varchar: "string", char: "string", text: "string",
    long: "int64", bigint: "int64", int: "int64", integer: "int64", short: "int64", smallint: "int64", byte: "int64", tinyint: "int64",
    double: "double", float: "double", real: "double",
    decimal: "decimal", numeric: "decimal", dec: "decimal",
    timestamp: "dateTime", timestampntz: "dateTime", timestamp_ntz: "dateTime", timestampltz: "dateTime", timestamp_ltz: "dateTime", date: "dateTime",
    boolean: "boolean", bool: "boolean",
};
/** Delta-/Spark-Typ (string, long, decimal(18,2), timestamp_ntz, LongType …) → dataType oder null, wenn unbekannt */
export function sparkType(t) {
    const base = lower(t).trim().replace(/\(.*$/s, "").replace(/\s.*$/s, "").replace(/type$/, "");
    return SPARK[base] ?? null;
}
/** Spark-Typen, die sich nicht als CSV-Spalte erzeugen lassen (array<…>, struct<…>, map<…>, binary) → Grundtyp oder null */
export function unsupportedSpark(t) {
    const base = /^[a-z_]+/.exec(lower(t).trim())?.[0]?.replace(/type$/, "") ?? "";
    return ["array", "struct", "map", "binary"].includes(base) ? base : null;
}

const NUMERIC = new Set(["int64", "double", "decimal"]);

// ---- DAX

const AGG1 = new Set(["SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "DISTINCTCOUNT", "DISTINCTCOUNTNOBLANK", "MEDIAN", "PRODUCT"]);
const AGGX = new Set(["SUMX", "AVERAGEX", "MINX", "MAXX", "MEDIANX", "PRODUCTX", "COUNTX", "COUNTAX"]);
const FILTER_ARGS = { CALCULATE: 1, CALCULATETABLE: 1, FILTER: 1, KEEPFILTERS: 0 };
/** Funktionen, deren Ergebnis für den Vergleich der Wert einer Spalte ist: SELECTEDVALUE('T'[C]) = "x" */
const VALUE_FNS = new Set(["SELECTEDVALUE", "MAX", "MIN", "VALUES", "DISTINCT", "FIRSTNONBLANK", "LASTNONBLANK", "FIRSTNONBLANKVALUE", "LASTNONBLANKVALUE"]);
/** Tabellenfunktionen als erstes Argument von FILTER: FILTER(ALL('T'), [C] = "x") */
const TABLE_FNS = new Set(["ALL", "ALLSELECTED", "ALLNOBLANKROW", "VALUES", "DISTINCT", "ALLEXCEPT"]);
/** Vergleich mit einem Wert, der den Wert aber nicht verlangt (Bindung für den Scan, kein Pflichtwert) */
const MATCH_FNS = new Set(["CONTAINSSTRING", "CONTAINSSTRINGEXACT", "SEARCH", "FIND"]);

/**
 * DAX in Tokens: Strings ("" maskiert), 'Tabelle' ('' maskiert), [Spalte] (]] maskiert), Kommentare // -- /* *\/,
 * Zahlen, Namen, Operatoren. Tabelle direkt vor [Spalte] wird zu einem Verweis { t: "ref", table, column }.
 * Mit { comments: true } stehen Kommentare als { t: "comment" } dabei (für maskDax; nicht für analyzeDax).
 */
export function tokenizeDax(text, { comments = false } = {}) {
    const s = String(text ?? "");
    const raw = [];
    let i = 0;
    const quoted = (open, close, t) => {
        let j = i + 1, v = "";
        for (; j < s.length; j++) {
            if (s[j] === close) { if (s[j + 1] === close) { v += close; j++; continue; } break; }
            v += s[j];
        }
        raw.push({ t, v, start: i, end: j + 1 });
        i = j + 1;
    };
    const comment = end => { if (comments) { raw.push({ t: "comment", v: s.slice(i, end), start: i, end }); } i = end; };
    while (i < s.length) {
        const c = s[i], d = s[i + 1];
        if (/\s/.test(c)) { i++; continue; }
        if ((c === "/" && d === "/") || (c === "-" && d === "-")) { const j = s.indexOf("\n", i); comment(j < 0 ? s.length : j); continue; }
        if (c === "/" && d === "*") { const j = s.indexOf("*/", i + 2); comment(j < 0 ? s.length : j + 2); continue; }
        if (c === '"') { quoted('"', '"', "str"); continue; }
        if (c === "'") { quoted("'", "'", "tbl"); continue; }
        if (c === "[") { quoted("[", "]", "col"); continue; }
        const num = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i, i + 40));
        if (num) { raw.push({ t: "num", v: Number(num[0]), start: i, end: i + num[0].length }); i += num[0].length; continue; }
        const id = /^[\p{L}_][\p{L}\p{N}_.]*/u.exec(s.slice(i, i + 200));
        if (id) { raw.push({ t: "id", v: id[0], start: i, end: i + id[0].length }); i += id[0].length; continue; }
        const two = s.slice(i, i + 2);
        if (["==", "<>", "<=", ">=", "&&", "||"].includes(two)) { raw.push({ t: "op", v: two, start: i, end: i + 2 }); i += 2; continue; }
        raw.push({ t: "op", v: c, start: i, end: i + 1 });
        i++;
    }
    // Tabelle[Spalte] zusammenfassen ('T' [C] mit Leerzeichen erlaubt, T[C] nur direkt aneinander)
    const out = [];
    for (let k = 0; k < raw.length; k++) {
        const a = raw[k], b = raw[k + 1];
        if (b?.t === "col" && (a.t === "tbl" || (a.t === "id" && a.end === b.start))) {
            out.push({ t: "ref", table: a.v, column: b.v, start: a.start, end: b.end });
            k++;
            continue;
        }
        out.push(a);
    }
    return out;
}

/** Index der schließenden Klammer zu jeder öffnenden ( bzw. { */
function matchBrackets(toks) {
    const close = new Map(), stack = [];
    toks.forEach((t, k) => {
        if (t.t !== "op") { return; }
        if (t.v === "(" || t.v === "{") { stack.push(k); }
        else if ((t.v === ")" || t.v === "}") && stack.length) { close.set(stack.pop(), k); }
    });
    return close;
}

/** Argumente zwischen open und close (exklusiv), getrennt an Kommas der obersten Ebene → Token-Listen */
function splitArgs(toks, open, close) {
    return argRanges(toks, open, close).map(([a, b]) => toks.slice(a, b));
}
/** wie splitArgs, aber als Indexbereiche [von, bis) */
function argRanges(toks, open, close) {
    const out = [];
    let from = open + 1, lvl = 0;
    for (let k = open + 1; k < close; k++) {
        const t = toks[k];
        if (t.t === "op" && (t.v === "(" || t.v === "{")) { lvl++; }
        if (t.t === "op" && (t.v === ")" || t.v === "}")) { lvl--; }
        if (lvl === 0 && t.t === "op" && t.v === ",") { out.push([from, k]); from = k + 1; }
    }
    if (from < close || out.length) { out.push([from, close]); }
    return out;
}

const literal = t => t && (t.t === "str" || t.t === "num");
const isOp = (t, ...v) => t?.t === "op" && v.includes(t.v);
const isId = (t, ...v) => t?.t === "id" && v.includes(t.v.toUpperCase());
const ARITH = ["&", "+", "-", "*", "/"];

/**
 * Liest aus einem DAX-Ausdruck, was der Generator braucht. Namen noch so, wie sie im Ausdruck stehen.
 * @returns {{ aggregated: {table, column, fn}[], required: {table, column, value}[], bools: {table, column}[],
 *             boolCandidates: {table, column}[], strings: string[], literals: {value, table, column, start, end}[] }}
 *   boolCandidates: Spalte allein als Filter (CALCULATE(…, 'T'[C])), zählt nur bei boolean-Spalten
 *   literals: jedes String-Literal mit der Spalte, mit der es verglichen wird (sonst table/column null)
 */
export function analyzeDax(expr) {
    const toks = tokenizeDax(expr);
    const close = matchBrackets(toks);
    const open = new Map([...close].map(([a, b]) => [b, a]));
    // FILTER(T, [C] = "x"): [C] im Bedingungsteil gehört zu T
    for (let k = 0; k < toks.length; k++) {
        if (!isId(toks[k], "FILTER") || !isOp(toks[k + 1], "(") || !close.has(k + 1)) { continue; }
        const ranges = argRanges(toks, k + 1, close.get(k + 1));
        if (ranges.length < 2) { continue; }
        const [a, b] = ranges[0];
        let table = null;
        if (b - a === 1 && (toks[a].t === "tbl" || toks[a].t === "id")) { table = toks[a].v; }
        else if (toks[a]?.t === "id" && TABLE_FNS.has(toks[a].v.toUpperCase()) && isOp(toks[a + 1], "(") && close.get(a + 1) === b - 1
            && (toks[a + 2]?.t === "tbl" || toks[a + 2]?.t === "id")) { table = toks[a + 2].v; }
        if (!table) { continue; }
        for (const [x, y] of ranges.slice(1)) {
            for (let j = x; j < y; j++) { if (toks[j].t === "col") { toks[j] = { t: "ref", table, column: toks[j].v, start: toks[j].start, end: toks[j].end, implicit: true }; } }
        }
    }
    const r = { aggregated: [], required: [], bools: [], boolCandidates: [], strings: toks.filter(t => t.t === "str").map(t => t.v), literals: [] };
    const refOf = t => ({ table: t.table, column: t.column });
    const bound = new Map();                      // str-Token → Spalte
    const bind = (lit, ref, req) => {
        if (!literal(lit) || !ref) { return; }
        if (lit.t === "str" && !bound.has(lit)) { bound.set(lit, refOf(ref)); }
        if (req) { r.required.push({ ...refOf(ref), value: lit.v }); }
    };
    // Spaltenwert ab Index i: 'T'[C] oder SELECTEDVALUE('T'[C]) → { ref, next } bzw. endend bei Index j → { ref, first }
    const valueAt = i => {
        const t = toks[i];
        if (t?.t === "ref") { return { ref: t, next: i + 1 }; }
        if (t?.t === "id" && VALUE_FNS.has(t.v.toUpperCase()) && isOp(toks[i + 1], "(") && toks[i + 2]?.t === "ref" && close.has(i + 1)
            && (close.get(i + 1) === i + 3 || isOp(toks[i + 3], ","))) { return { ref: toks[i + 2], next: close.get(i + 1) + 1 }; }
        return null;
    };
    const valueEndingAt = j => {
        const t = toks[j];
        if (t?.t === "ref") { return { ref: t, first: j }; }
        if (isOp(t, ")") && open.has(j)) {
            const o = open.get(j);
            const v = valueAt(o - 1);
            if (v && v.next === j + 1) { return { ref: v.ref, first: o - 1 }; }
        }
        return null;
    };
    const negated = first => isId(toks[first - 1], "NOT") || (isOp(toks[first - 1], "(") && isId(toks[first - 2], "NOT"));
    // Spalten, die schon direkt aggregiert werden (SUM('T'[C])), zählen in SUMX(…, SUM('T'[C])) nicht noch einmal
    const direct = new Set();
    toks.forEach((t, k) => {
        if (t.t === "id" && AGG1.has(t.v.toUpperCase()) && isOp(toks[k + 1], "(") && toks[k + 2]?.t === "ref" && close.get(k + 1) === k + 3) { direct.add(toks[k + 2]); }
    });
    for (let k = 0; k < toks.length; k++) {
        const t = toks[k], next = toks[k + 1];
        if (t.t === "id" && isOp(next, "(") && close.has(k + 1)) {
            const fn = t.v.toUpperCase();
            const ranges = argRanges(toks, k + 1, close.get(k + 1));
            const args = ranges.map(([a, b]) => toks.slice(a, b));
            if (AGG1.has(fn) && args.length === 1 && args[0].length === 1 && args[0][0].t === "ref") {
                r.aggregated.push({ ...refOf(args[0][0]), fn });
            } else if (AGGX.has(fn) && args.length >= 2) {
                for (const a of args.slice(1)) { for (const x of a) { if (x.t === "ref" && !direct.has(x)) { r.aggregated.push({ ...refOf(x), fn }); } } }
            } else if (fn === "TREATAS" && args.length >= 2 && isOp(args[0][0], "{")) {
                const cols = args.slice(1).map(a => (a.length === 1 && a[0].t === "ref" ? a[0] : null));
                const o = ranges[0][0];
                for (const el of close.has(o) ? splitArgs(toks, o, close.get(o)) : []) {
                    if (el.length === 1 && literal(el[0])) { bind(el[0], cols[0], true); continue; }
                    if (isOp(el[0], "(") && isOp(el[el.length - 1], ")")) {
                        splitArgs(el, 0, el.length - 1).forEach((p, n) => { if (p.length === 1) { bind(p[0], cols[n], true); } });
                    }
                }
            } else if (fn === "SWITCH" && args.length >= 3) {
                // SWITCH(SELECTEDVALUE('T'[C]), "a", …, "b", …, sonst)
                const [a, b] = ranges[0];
                const v = valueAt(a);
                if (v && v.next === b) {
                    for (let i = 1; i + 1 < args.length; i += 2) { if (args[i].length === 1) { bind(args[i][0], v.ref, true); } }
                }
            } else if (MATCH_FNS.has(fn) && args.length >= 2) {
                const refs = args.filter(a => a.length === 1 && a[0].t === "ref").map(a => a[0]);
                for (const a of args) { if (a.length === 1 && refs[0]) { bind(a[0], refs[0], false); } }
            } else if (fn in FILTER_ARGS) {
                args.slice(FILTER_ARGS[fn]).forEach(a => { if (a.length === 1 && a[0].t === "ref" && !a[0].implicit) { r.boolCandidates.push(refOf(a[0])); } });
            }
            continue;
        }
        // Vergleich: Spaltenwert = Wert, Wert = Spaltenwert (auch <>, dann kein Pflichtwert)
        if (isOp(t, "=", "==", "<>")) {
            const req = t.v !== "<>";
            const left = valueEndingAt(k - 1), right = valueAt(k + 1);
            if (left && literal(toks[k + 1]) && !isOp(toks[k + 2], ...ARITH)) { bind(toks[k + 1], left.ref, req && !negated(left.first)); }
            if (right && literal(toks[k - 1]) && !isOp(toks[k - 2], ...ARITH)) { bind(toks[k - 1], right.ref, req && !negated(k - 1)); }
            if (left && req && isId(toks[k + 1], "TRUE", "FALSE")) { r.bools.push(refOf(left.ref)); }
            continue;
        }
        // Spaltenwert IN { "x", "y" }  bzw.  "x" IN VALUES('T'[C])
        if (isId(t, "IN")) {
            const left = valueEndingAt(k - 1);
            if (left && isOp(next, "{") && close.has(k + 1)) {
                const req = !negated(left.first);
                for (const el of splitArgs(toks, k + 1, close.get(k + 1))) { if (el.length === 1) { bind(el[0], left.ref, req); } }
            }
            const right = valueAt(k + 1);
            if (right && literal(toks[k - 1])) { bind(toks[k - 1], right.ref, !negated(k - 1)); }
        }
    }
    r.literals = toks.filter(t => t.t === "str").map(t => ({ value: t.v, table: bound.get(t)?.table ?? null, column: bound.get(t)?.column ?? null, start: t.start, end: t.end }));
    return r;
}

/**
 * DAX für Ausgaben ohne Geheimnisse (dataset.mjs): Kommentare entfernt, String-Literale gesperrter Spalten durch
 * "gesperrt" ersetzt, auch wo derselbe Wert ungebunden noch einmal vorkommt.
 * @param {string} expr
 * @param {{table, column}[]} blocked  Spalten aus neverGenerateFrom (Groß-/Kleinschreibung egal)
 */
export function maskDax(expr, blocked = []) {
    const s = String(expr ?? "");
    const keys = new Set(blocked.map(b => `${lower(b.table)}\u0000${lower(b.column)}`));
    const hit = new Set(), values = new Set();
    if (keys.size) {
        for (const l of analyzeDax(s).literals) {
            if (l.table != null && keys.has(`${lower(l.table)}\u0000${lower(l.column)}`)) { hit.add(l.start); values.add(l.value); }
        }
    }
    let out = "", pos = 0;
    for (const t of tokenizeDax(s, { comments: true })) {
        if (t.t === "comment") { out += s.slice(pos, t.start) + (t.v.startsWith("/*") ? " " : ""); pos = t.end; continue; }
        if (t.t === "str" && (hit.has(t.start) || values.has(t.v))) { out += `${s.slice(pos, t.start)}"gesperrt"`; pos = t.end; }
    }
    out += s.slice(pos);
    return out.replace(/[ \t]+$/gm, "").replace(/\s+$/, "");
}

// ---- Tabellenart

const DATE_NAME = /^(?:dim[\s_-]?|d[\s_-])?(?:kalender|calendar|calender|date|dates|datum|zeit|time)$/i;
const SORTISH = /sort|order|reihenfolge|ordinal|sortierung|^nr$|^jahr$|^year$|^monat$|^month$|^quartal|^quarter|^tag$|^day$|^woche|^week/i;
const GEO = new Set(["latitude", "longitude"]);

/** Spalten einer Tabelle, die in einer Beziehung stehen */
const relColumns = (table, rels) => new Set(rels.flatMap(r => [r.from[0] === table.name ? r.from[1] : null, r.to[0] === table.name ? r.to[1] : null]).filter(Boolean));

/** Zahlenspalten, die nach Werten aussehen (keine Schlüssel, Sortier-, Geo- oder Datumsteile) */
function valueColumns(table, rels) {
    const inRel = relColumns(table, rels);
    const sortTargets = new Set(table.columns.map(c => c.sortBy).filter(Boolean));
    return table.columns.filter(c => NUMERIC.has(c.dataType) && !c.isKey && !c.calculated && !inRel.has(c.name) && !sortTargets.has(c.name)
        && !GEO.has(lower(c._dataCategory)) && !SORTISH.test(c.name));
}

/** Datumstabelle nach Name: Kalender/Calendar/Date mit Datumsschlüssel (Schlüssel, Ziel einer Beziehung oder Datum/Date) */
function looksLikeDateTable(table, rels) {
    if (!DATE_NAME.test(table.name)) { return false; }
    const targets = new Set(rels.filter(r => r.to[0] === table.name).map(r => r.to[1]));
    return table.columns.some(c => c.dataType === "dateTime" && (c.isKey || targets.has(c.name) || /^(datum|date)$/i.test(c.name)));
}

/**
 * kind je Tabelle nach DESIGN.md. Reihenfolge: Calculation Group → calculated, Feldparameter/What-if → parameter,
 * Datumstabelle → date, berechnete Tabelle → calculated, Brücke → bridge, Fakten → fact, sonst dimension.
 * Fakten: n-Seite mindestens einer Beziehung, Wertspalten, selbst nie 1-Seite.
 */
function classify(tables, rels) {
    for (const t of tables) {
        const info = t._info ?? {};
        const many = rels.filter(r => r.from[0] === t.name || (r.cardinality === "manyToMany" && r.to[0] === t.name));
        const one = rels.filter(r => r.cardinality !== "manyToMany" && r.to[0] === t.name);
        const m2m = rels.some(r => r.cardinality === "manyToMany" && (r.from[0] === t.name || r.to[0] === t.name));
        const values = valueColumns(t, rels);
        const inRel = relColumns(t, rels);
        let kind = "dimension";
        if (info.calculationGroup) { kind = "calculated"; }
        else if (info.parameter) { kind = "parameter"; }
        else if (info.timeCategory || info.dateTable || t.isDateTable || looksLikeDateTable(t, rels)) { kind = "date"; }
        else if (info.calculatedTable) { kind = "calculated"; }
        else if (!values.length && !one.length && (many.length >= 2 || (m2m && t.columns.every(c => inRel.has(c.name))))) { kind = "bridge"; }
        else if (many.length && values.length && !one.length) { kind = "fact"; }
        t.kind = kind;
    }
}

// ---- Beziehungen ableiten

const GENERIC_KEY = new Set(["id", "key", "sk", "nr"]);
const TABLE_PREFIX = /^(?:dim|fact|fct|fakt|fakten|d|f|tbl|t|stg|gold|silver)[\s_-]+/i;
const TABLE_PREFIX_CAMEL = /^(?:Dim|Fact|Fakt|Tbl)(?=[A-ZÄÖÜ])/;

/** Varianten eines Wortstamms für den Vergleich Tabelle ↔ Schlüssel (Kunden/Kunde, customers/customer) */
function variants(s) {
    const n = norm(s);
    const v = new Set([n]);
    for (const suf of ["es", "s", "en", "n", "e"]) { if (n.length > suf.length + 2 && n.endsWith(suf)) { v.add(n.slice(0, -suf.length)); } }
    return v;
}
const overlap = (a, b) => [...a].some(x => b.has(x));
const tableBase = name => variants(String(name).replace(TABLE_PREFIX, "").replace(TABLE_PREFIX_CAMEL, ""));
/**
 * Stamm eines Schlüsselnamens: mit Trenner in jeder Schreibweise (kunde_id, CUSTOMER_KEY, KUNDE_NR), ohne Trenner nur
 * nach Kleinbuchstabe oder Ziffer (KundeID, CustomerKey). PAID, VALID, RISK sind keine Schlüssel.
 */
export function keyStem(col) {
    const s = String(col ?? "");
    return /^(.+?)[\s_-]+(?:id|key|sk|nr)$/i.exec(s)?.[1] ?? /^(.*[\p{Ll}\d])(?:ID|Id|Key|SK|Nr)$/u.exec(s)?.[1] ?? null;
}

/** Datumstabelle unter den Tabellen (markiert, kind date oder nach Name) und ihre Schlüsselspalte */
function dateTableOf(tables) {
    const dt = tables.find(t => t.isDateTable || t.kind === "date" || t._info?.dateTable) ?? tables.find(t => looksLikeDateTable(t, []))
        ?? tables.find(t => DATE_NAME.test(t.name) && t.columns.some(c => c.dataType === "dateTime"));
    if (!dt) { return null; }
    const dates = dt.columns.filter(c => c.dataType === "dateTime");
    const key = dates.find(c => c.isKey) ?? dates.find(c => /^(datum|date)$/i.test(c.name)) ?? dates[0];
    return key ? { table: dt.name, column: key.name } : null;
}

/**
 * Beziehungen aus Schlüsselnamen: Spalte XyzID/XyzKey/Xyz_id in Tabelle A, dieselbe Spalte eindeutig als Schlüssel in
 * Tabelle B (isKey, sonst Tabellenname passt zum Stamm, sonst B hat nur ID/Key und heißt wie der Stamm). Dazu
 * Datumsspalten faktenartiger Tabellen → Datumstabelle (erste Datum/Date-Spalte aktiv, weitere inaktiv).
 * @param {{name, columns: {name, dataType, isKey?}[], isDateTable?, kind?}[]} tables
 * @returns {{from: [string, string], to: [string, string], cardinality: "manyToOne", active: boolean, inferred: true, crossFilter: "single"}[]}
 */
export function inferRelationships(tables) {
    const rels = [];
    const seen = new Set();
    const add = (a, ac, b, bc) => {
        const id = `${a}\u0000${ac}\u0000${b}\u0000${bc}`;
        if (seen.has(id) || a === b) { return; }
        seen.add(id);
        const active = !rels.some(r => r.active && r.from[0] === a && r.to[0] === b);
        rels.push({ from: [a, ac], to: [b, bc], cardinality: "manyToOne", active, inferred: true, crossFilter: "single" });
    };
    // Spalten je Vergleichsname
    const byKey = new Map();
    for (const t of tables) {
        for (const c of t.columns) {
            if (c.calculated) { continue; }
            const stem = keyStem(c.name);
            if (!stem && !c.isKey) { continue; }
            const k = norm(c.name);
            if (!byKey.has(k)) { byKey.set(k, { stem, holders: [] }); }
            byKey.get(k).holders.push({ table: t, column: c });
        }
    }
    const owners = new Set();
    for (const [k, { stem, holders }] of [...byKey.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
        if (GENERIC_KEY.has(k)) { continue; }
        const sv = stem ? variants(stem) : new Set();
        const baseOf = h => [...tableBase(h.table.name)][0];
        // Schlüsselträger: isKey, Tabelle heißt wie der Stamm (Kunde ↔ KundeID) oder endet darauf (Bilanzkonto ↔ KontoID)
        const keyed = holders.filter(h => h.column.isKey);
        const cands = keyed.length ? keyed : holders.filter(h => [...sv].some(v => [...tableBase(h.table.name)].some(b => b === v || b.endsWith(v))));
        let generic = null;
        if (!cands.length && stem) {
            // Tabelle heißt wie der Stamm und hat eine Spalte ID/Key
            const byName = tables.filter(t => !holders.some(h => h.table === t) && overlap(tableBase(t.name), sv));
            const g = byName.map(t => ({ table: t, column: t.columns.find(c => GENERIC_KEY.has(norm(c.name))) })).filter(h => h.column);
            if (g.length === 1) { generic = g[0]; }
        }
        for (const h of holders) {
            if (cands.includes(h)) { continue; }
            let owner = generic;
            if (!owner && cands.length === 1) { owner = cands[0]; }
            if (!owner && cands.length > 1) {
                // Bilanz.KontoID → Bilanzkonto, Fakten.KontoID → Konto
                const own = baseOf(h);
                const pre = cands.filter(c => baseOf(c).startsWith(own) && baseOf(c) !== own);
                const exact = cands.filter(c => overlap(tableBase(c.table.name), sv));
                owner = pre.length === 1 ? pre[0] : exact.length === 1 ? exact[0] : null;
            }
            if (!owner) { continue; }
            owners.add(owner.table.name);
            add(h.table.name, h.column.name, owner.table.name, owner.column.name);
        }
    }
    // Datumsspalten → Datumstabelle
    const dk = dateTableOf(tables);
    if (dk) {
        for (const t of tables) {
            if (t.name === dk.table || owners.has(t.name) || rels.some(r => r.from[0] === t.name && r.to[0] === dk.table)) { continue; }
            const nSide = rels.some(r => r.from[0] === t.name);
            const values = t.columns.some(c => NUMERIC.has(c.dataType) && !c.isKey && !keyStem(c.name) && !SORTISH.test(c.name));
            if (!nSide && !values) { continue; }
            const dates = t.columns.filter(c => c.dataType === "dateTime" && !c.calculated);
            const first = dates.find(c => /^(datum|date)$/i.test(c.name)) ?? dates[0];
            for (const c of [first, ...dates.filter(c => c !== first)].filter(Boolean)) { add(t.name, c.name, dk.table, dk.column); }
        }
    }
    return rels;
}

// ---- Ausgabe

/** Tabelle in der Form von schema.json (Hilfsfelder mit _ fallen weg) */
function outTable(t) {
    const o = { name: t.name, entity: t.entity ?? null };
    if (t.schema) { o.schema = t.schema; }
    Object.assign(o, { kind: t.kind, isDateTable: !!t.isDateTable, hidden: !!t.hidden, calculatedTable: !!t.calculatedTable });
    o.columns = t.columns.map(c => {
        const col = { name: c.name, sourceColumn: c.sourceColumn ?? null, dataType: c.dataType, isKey: !!c.isKey, hidden: !!c.hidden,
            sortBy: c.sortBy ?? null, calculated: !!c.calculated };
        if (c.formatString) { col.formatString = c.formatString; }
        if (c.unsupported) { col.unsupported = c.unsupported; }
        return col;
    });
    return o;
}

/** Spalten mit Typ ohne CSV-Form (array, struct, map, binary) als Notiz */
const unsupportedNotes = tables => tables.flatMap(t => t.columns.filter(c => c.unsupported)
    .map(c => `'${t.name}'[${c.name}]: Typ ${c.unsupported}, wird nicht erzeugt (in Bericht und Modell nicht nutzbar).`));

function finish(source, tables, relationships, measures = [], usage = { aggregated: [], requiredValues: [], filteredBool: [] }) {
    const notes = unsupportedNotes(tables);
    return {
        schemaVersion: SCHEMA_VERSION,
        source,
        tables: tables.map(outTable),
        relationships: relationships.map(r => ({ from: r.from, to: r.to, cardinality: r.cardinality, active: r.active, inferred: !!r.inferred,
            ...(r.crossFilter ? { crossFilter: r.crossFilter } : {}) })),
        measures,
        usage,
        ...(notes.length ? { notes } : {}),
    };
}

/** Schlüssel der 1-Seite inferierter Beziehungen als isKey markieren, Datumstabelle markieren */
function markKeys(tables, rels) {
    const byName = new Map(tables.map(t => [t.name, t]));
    for (const r of rels) {
        if (r.cardinality === "manyToMany") { continue; }
        const c = byName.get(r.to[0])?.columns.find(x => x.name === r.to[1]);
        if (c) { c.isKey = true; }
    }
}

// ---- TMDL

/** Beziehungen aus relationships.tmdl mit Kardinalität, isActive und Filterrichtung; 1:n wird zu n:1 gedreht */
function readTmdlRelationships(modelDir) {
    const f = path.join(modelDir, "definition", "relationships.tmdl");
    if (!fs.existsSync(f)) { return []; }
    const end = v => { const m = /^('(?:[^']|'')*'|[^.]+)\.(.+)$/.exec(String(v ?? "").trim()); return m ? [unquote(m[1]), unquote(m[2].trim())] : null; };
    const out = [];
    for (const r of kids(parseTmdl(fs.readFileSync(f, "utf8")), "relationship")) {
        let from = end(r.props.fromColumn), to = end(r.props.toColumn);
        if (!from || !to) { continue; }
        let fc = lower(r.props.fromCardinality || "many"), tc = lower(r.props.toCardinality || "one");
        if (fc === "one" && tc === "many") { [from, to, fc, tc] = [to, from, tc, fc]; }
        const cardinality = fc === "many" && tc === "many" ? "manyToMany" : fc === "one" && tc === "one" ? "oneToOne" : "manyToOne";
        out.push({ from, to, cardinality, active: lower(r.props.isActive) !== "false", inferred: false,
            crossFilter: lower(r.props.crossFilteringBehavior) === "bothdirections" ? "both" : "single" });
    }
    return out;
}

/** Partitionen und Calculation Group je Tabelle direkt aus TMDL (entityName, schemaName, Art, Quelltext für NAMEOF) */
function readTmdlPartitions(modelDir) {
    const dir = path.join(modelDir, "definition", "tables");
    const out = new Map();
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".tmdl")).sort()) {
        for (const t of kids(parseTmdl(fs.readFileSync(path.join(dir, file), "utf8")), "table")) {
            out.set(t.name, kids(t, "partition").map(p => ({
                kind: lower(String(p.value ?? "").split(/\s/)[0]) || null,
                entity: p.props.entityName ? unquote(p.props.entityName.trim()) : null,
                schema: p.props.schemaName ? unquote(p.props.schemaName.trim()) : null,
                source: p.props.source ?? null,
            })));
        }
    }
    return out;
}

/** Verweis im Ausdruck → [Tabelle, Spalte] des Modells (Groß-/Kleinschreibung egal) oder null */
function resolver(tables) {
    const byLower = new Map(tables.map(t => [lower(t.name), t]));
    return ({ table, column }) => {
        const t = byLower.get(lower(table));
        const c = t?.columns.find(x => lower(x.name) === lower(column));
        return c ? { t, c } : null;
    };
}

/**
 * schema.json aus einem TMDL-Modell.
 * @param {string} modelDir  *.SemanticModel (mit definition/tables)
 * @returns {object} schema.json-Objekt (schemaVersion 1)
 */
export function readSchemaFromTmdl(modelDir) {
    const model = readModelTree(modelDir);
    const parts = readTmdlPartitions(modelDir);
    const rels = readTmdlRelationships(modelDir);
    const tables = [];
    for (const t of model.tables.values()) {
        const ps = parts.get(t.name) ?? [];
        const entityPart = ps.find(p => p.entity);
        const calcPart = ps.find(p => p.kind === "calculated");
        const calculatedTable = !t.calculationGroup && ps.length > 0 && ps.every(p => p.kind === "calculated");
        const parameter = calculatedTable && /\b(NAMEOF|GENERATESERIES)\s*\(/i.test(String(calcPart?.source ?? ""));
        tables.push({
            name: t.name, entity: entityPart?.entity ?? null, schema: entityPart?.schema ?? null,
            isDateTable: t.dataCategory === "Time", hidden: t.isHidden, calculatedTable: calculatedTable || !!t.calculationGroup,
            _info: { calculationGroup: !!t.calculationGroup, calculatedTable, parameter, timeCategory: t.dataCategory === "Time" },
            columns: [...t.columns.values()].map(c => ({
                name: c.name, sourceColumn: c.calculated ? null : (c.sourceColumn ? unquote(c.sourceColumn.trim()) : c.name),
                dataType: tmdlType(c.dataType), isKey: c.isKey, hidden: c.isHidden, sortBy: c.sortBy, calculated: c.calculated,
                formatString: c.formatString ? unquoteFormat(c.formatString.trim()) : null, _dataCategory: c.dataCategory,
                unsupported: lower(c.dataType) === "binary" ? "binary" : null,
            })),
        });
    }
    // Schlüssel: isKey oder 1-Seite einer Beziehung
    markKeys(tables, rels);
    classify(tables, rels);

    // Measures und usage (Measures und Calculation Items)
    const measures = [];
    const exprs = [];
    for (const t of model.tables.values()) {
        for (const m of t.measures.values()) { measures.push({ table: t.name, name: m.name }); exprs.push(m.expr); }
        for (const item of t.calculationGroup?.items ?? []) { exprs.push(item.expr); }
    }
    const usage = usageOf(exprs, tables);
    return finish({ kind: "tmdl", name: model.name }, tables, rels, measures, usage);
}

/** usage aus DAX-Ausdrücken: nur Verweise auf echte Spalten, Reihenfolge des ersten Auftretens, ohne Doppelte */
export function usageOf(exprs, tables) {
    const find = resolver(tables);
    const aggregated = [], aggSeen = new Set();
    const required = new Map();
    const bools = [], boolSeen = new Set();
    const addBool = hit => {
        const k = `${hit.t.name}\u0000${hit.c.name}`;
        if (!boolSeen.has(k)) { boolSeen.add(k); bools.push({ table: hit.t.name, column: hit.c.name }); }
    };
    for (const e of exprs) {
        if (!e) { continue; }
        const a = analyzeDax(e);
        for (const x of a.aggregated) {
            const hit = find(x);
            if (!hit) { continue; }
            const k = `${hit.t.name}\u0000${hit.c.name}\u0000${x.fn}`;
            if (!aggSeen.has(k)) { aggSeen.add(k); aggregated.push({ table: hit.t.name, column: hit.c.name, fn: x.fn }); }
        }
        for (const x of a.required) {
            const hit = find(x);
            if (!hit) { continue; }
            const k = `${hit.t.name}\u0000${hit.c.name}`;
            if (!required.has(k)) { required.set(k, { table: hit.t.name, column: hit.c.name, values: [] }); }
            const r = required.get(k);
            if (!r.values.includes(x.value)) { r.values.push(x.value); }
        }
        for (const x of a.bools) { const hit = find(x); if (hit) { addBool(hit); } }
        for (const x of a.boolCandidates) { const hit = find(x); if (hit && hit.c.dataType === "boolean") { addBool(hit); } }
    }
    return { aggregated, requiredValues: [...required.values()], filteredBool: bools };
}

// ---- Lakehouse (fab) und Export

const stripSuffix = (s, suf) => (lower(s).endsWith(lower(suf)) ? s.slice(0, -suf.length) : s);

/** JSON aus einer Ausgabe: ganzer Text, sonst erstes Objekt bzw. erstes Array */
function jsonAny(text) {
    const s = String(text ?? "").trim();
    if (!s) { return null; }
    try { return JSON.parse(s); } catch { /* weiter */ }
    const o = jsonOf(s);
    if (o) { return o; }
    const i = s.indexOf("["), j = s.lastIndexOf("]");
    if (i >= 0 && j > i) { try { return JSON.parse(s.slice(i, j + 1)); } catch { /* kein JSON */ } }
    return null;
}

/** erste Liste in einem JSON-Wert, deren Einträge passen (Tiefensuche, deterministisch) */
function findList(v, pred, depth = 0) {
    if (depth > 6 || v == null) { return null; }
    if (Array.isArray(v)) {
        if (v.length && v.every(pred)) { return v; }
        for (const x of v) { const r = findList(x, pred, depth + 1); if (r) { return r; } }
        return null;
    }
    if (typeof v === "object") { for (const k of Object.keys(v)) { const r = findList(v[k], pred, depth + 1); if (r) { return r; } } }
    return null;
}

const NAME_KEYS = ["name", "col_name", "column_name", "columnName", "column", "Name"];
const TYPE_KEYS = ["type", "data_type", "dataType", "datatype", "Type", "colType"];
const pick = (o, keys) => { for (const k of keys) { if (typeof o?.[k] === "string") { return o[k]; } } return null; };

/** Zeilen einer Textausgabe ohne Rahmenzeichen, Zellen getrennt an │ | Tab oder zwei Leerzeichen */
function textRows(text) {
    return String(text ?? "").split(/\r?\n/)
        .map(l => l.replace(/[│┃║]/g, "|").trim())
        .filter(l => l && !/^[-=+|─━┄┈╌═┼┬┴┌┐└┘├┤╭╮╯╰\s:]+$/.test(l))
        .map(l => (l.includes("|") ? l.replace(/^\|/, "").replace(/\|$/, "").split("|") : l.split(/\t|\s{2,}/)).map(x => x.trim()));
}

/**
 * Spalten aus der Ausgabe von `fab table schema`: JSON (Liste mit name/type), Spark-Baum (|-- a: string) oder Tabelle
 * mit Kopfzeile name/type. Spaltentypen als Text.
 * @returns {{name: string, type: string}[]}
 */
export function parseTableSchema(text) {
    const j = jsonAny(text);
    if (j) {
        const list = findList(j, x => x && typeof x === "object" && pick(x, NAME_KEYS) && pick(x, TYPE_KEYS));
        if (list) { return list.map(x => ({ name: pick(x, NAME_KEYS), type: pick(x, TYPE_KEYS) })); }
        // Delta-Schema als JSON-Text { type: struct, fields: [...] }
        const fields = findList(j, x => x && typeof x === "object" && typeof x.name === "string" && x.type != null);
        if (fields) { return fields.map(x => ({ name: x.name, type: typeof x.type === "string" ? x.type : "string" })); }
    }
    const tree = [...String(text ?? "").matchAll(/^\s*\|--\s*(.+?):\s*([A-Za-z_]+(?:\(\s*\d+\s*,\s*\d+\s*\))?)/gm)];
    if (tree.length) { return tree.map(m => ({ name: m[1].trim(), type: m[2] })); }
    const rows = textRows(text);
    const h = rows.findIndex(r => r.some(c => /^(name|col_name|column(_name)?|spalte)$/i.test(c)) && r.some(c => /^(type|data_?type|typ)$/i.test(c)));
    if (h >= 0) {
        const ni = rows[h].findIndex(c => /^(name|col_name|column(_name)?|spalte)$/i.test(c));
        const ti = rows[h].findIndex(c => /^(type|data_?type|typ)$/i.test(c));
        return rows.slice(h + 1).filter(r => r[ni] && r[ti] && !r[ni].startsWith("#")).map(r => ({ name: r[ni], type: r[ti] }));
    }
    // ohne Kopfzeile: zwei Zellen je Zeile, zweite ist ein bekannter Typ
    return rows.filter(r => r.length >= 2 && sparkType(r[1])).map(r => ({ name: r[0], type: r[1] }));
}

/** Namen aus der Ausgabe von `fab ls` (JSON oder Text, eine Zeile je Eintrag) */
export function parseLs(text) {
    const j = jsonAny(text);
    if (j) {
        const list = findList(j, x => typeof x === "string" || (x && typeof x === "object" && pick(x, NAME_KEYS)));
        if (list) { return list.map(x => (typeof x === "string" ? x : pick(x, NAME_KEYS))).map(cleanLsName).filter(Boolean); }
    }
    const rows = textRows(text);
    const head = rows.findIndex(r => r.some(c => /^name$/i.test(c)));
    if (head >= 0) {
        const ni = rows[head].findIndex(c => /^name$/i.test(c));
        return rows.slice(head + 1).map(r => cleanLsName(r[ni])).filter(Boolean);
    }
    return rows.map(r => cleanLsName(r[0])).filter(Boolean);
}
const cleanLsName = s => {
    const v = String(s ?? "").trim().replace(/\/+$/, "").replace(/\.(Table|Folder|Schema)$/i, "");
    return v && !/^(name|type|\*|total\b.*)$/i.test(v) && !/\s{2,}/.test(v) ? v : null;
};

/** Tabelle aus Lakehouse oder Export: name = entity = Tabellenname, Typen aus Spark */
function lakeTable(name, schema, cols) {
    return {
        name, entity: name, schema: schema ?? null, isDateTable: false, hidden: false, calculatedTable: false, _info: {},
        columns: cols.map(c => ({ name: c.name, sourceColumn: c.name, dataType: sparkType(c.type) ?? "string", isKey: false, hidden: false, sortBy: null, calculated: false,
            unsupported: unsupportedSpark(c.type) })),
    };
}

/** Datumstabelle markieren, Beziehungen ableiten, Schlüssel setzen, kind bestimmen */
function finishLake(source, tables) {
    tables.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const dk = dateTableOf(tables);
    // isDateTable bleibt false (es gibt kein dataCategory), kind date trägt die Information
    if (dk) { tables.find(t => t.name === dk.table)._info.dateTable = true; }
    const rels = inferRelationships(tables);
    markKeys(tables, rels);
    if (dk) { const c = tables.find(t => t.name === dk.table).columns.find(x => x.name === dk.column); c.isKey = true; }
    classify(tables, rels);
    return finish(source, tables, rels);
}

/**
 * schema.json aus einem Lakehouse über fab: `fab ls …/Tables`, je Tabelle `fab table schema …/Tables/<t>` (bei
 * Lakehouses mit Schemas `Tables/<schema>/<t>`). Erst mit `--output_format json`, sonst Text.
 * @param {object} o
 * @param {string} o.workspace   Workspace (mit oder ohne .Workspace)
 * @param {string} o.lakehouse   Lakehouse (mit oder ohne .Lakehouse)
 * @param {Function} [o.runner]  ({tool, cmd, args, cwd}) => Promise<{code, stdout, stderr}>
 * @param {string[]} [o.schemas] Schemas, wenn bekannt (sonst erkannt: Eintrag ohne Tabellenschema mit eigenen Einträgen)
 */
export async function readSchemaFromLakehouse({ workspace, lakehouse, runner = defaultRunner, schemas = null, cwd = process.cwd() }) {
    if (!workspace || !lakehouse) { throw new Error("Workspace und Lakehouse angeben (--lakehouse <ws>/<lh>)."); }
    const ws = stripSuffix(String(workspace), ".Workspace"), lh = stripSuffix(String(lakehouse), ".Lakehouse");
    const base = `${ws}.Workspace/${lh}.Lakehouse/Tables`;
    const cmd = toolCmd("fab");
    let json = true;
    // erst JSON; scheitert der Aufruf damit, aber ohne die Option nicht, bleibt es bei Text
    const fab = async args => {
        if (!json) { return runner({ tool: "fab", cmd, args, cwd }); }
        const r = await runner({ tool: "fab", cmd, args: [...args, "--output_format", "json"], cwd });
        if (r.code === 0) { return r; }
        const t = await runner({ tool: "fab", cmd, args, cwd });
        if (t.code === 0) { json = false; }
        return t;
    };
    const fail = (what, r) => new Error(`fab ${what} fehlgeschlagen (Exit ${r.code}):\n${[r.stdout?.trim(), r.stderr?.trim()].filter(Boolean).join("\n") || "(keine Ausgabe)"}`);

    const ls = await fab(["ls", base]);
    if (ls.code !== 0) { throw fail(`ls "${base}"`, ls); }
    const entries = [...new Set(parseLs(ls.stdout))].sort();
    const tables = [];
    const readTable = async rel => {
        const r = await fab(["table", "schema", `${base}/${rel}`]);
        if (r.code !== 0) { return { r, cols: null }; }
        const cols = parseTableSchema(r.stdout);
        return { r, cols: cols.length ? cols : null };
    };
    for (const e of entries) {
        const asSchema = schemas ? schemas.includes(e) : false;
        if (!asSchema) {
            const { r, cols } = await readTable(e);
            if (cols) { tables.push(lakeTable(e, null, cols)); continue; }
            if (schemas) { throw fail(`table schema "${base}/${e}"`, r); }
        }
        // Schema-Ordner: Tabellen darunter
        const sub = await fab(["ls", `${base}/${e}`]);
        const inner = sub.code === 0 ? [...new Set(parseLs(sub.stdout))].sort() : [];
        if (!inner.length) { throw new Error(`${base}/${e}: weder Tabelle noch Schema mit Tabellen (fab table schema und fab ls ohne Ergebnis).`); }
        for (const t of inner) {
            const { r, cols } = await readTable(`${e}/${t}`);
            if (!cols) { throw fail(`table schema "${base}/${e}/${t}"`, r); }
            tables.push(lakeTable(t, e, cols));
        }
    }
    // gleiche Tabellennamen in mehreren Schemas: Schema voranstellen
    const count = new Map();
    for (const t of tables) { count.set(t.name, (count.get(t.name) ?? 0) + 1); }
    for (const t of tables) { if (count.get(t.name) > 1 && t.schema) { t.name = `${t.schema}_${t.name}`; } }
    return finishLake({ kind: "lakehouse", name: lh }, tables);
}

/**
 * schema.json aus dem JSON von sandbox/notebook/schema_export.py.
 * @param {{format: "dwg-sandbox-export", exportVersion: 1, lakehouse?: string, tables: {schema?: string|null, name: string, columns: {name: string, type: string, nullable?: boolean}[]}[]}} obj
 */
export function readSchemaFromExport(obj) {
    if (!obj || typeof obj !== "object" || !Array.isArray(obj.tables)) { throw new UsageError("Export ohne tables: erwartet das JSON aus sandbox/notebook/schema_export.py."); }
    if (obj.exportVersion != null && Number(obj.exportVersion) !== 1) { throw new UsageError(`Exportversion ${obj.exportVersion} unbekannt (erwartet 1).`); }
    const tables = obj.tables.map((t, i) => {
        if (!t?.name || !Array.isArray(t.columns)) { throw new UsageError(`Export: Tabelle ${i + 1} ohne name oder columns.`); }
        return lakeTable(String(t.name), t.schema ?? null, t.columns.map(c => ({ name: String(c.name), type: String(c.type ?? "string") })));
    });
    const count = new Map();
    for (const t of tables) { count.set(t.name, (count.get(t.name) ?? 0) + 1); }
    for (const t of tables) { if (count.get(t.name) > 1 && t.schema) { t.name = `${t.schema}_${t.name}`; } }
    return finishLake({ kind: "export", name: obj.lakehouse ? String(obj.lakehouse) : null }, tables);
}

// ---- neverGenerateFrom

/** 'T'[C] oder T[C] → [T, C] */
const refText = s => { const m = /^'?(.*?)'?\[(.+)\]$/.exec(String(s).trim()); return m ? [m[1].replace(/''/g, "'"), m[2].replace(/\]\]/g, "]")] : null; };

/**
 * neverGenerateFrom einmal zentral auflösen: Liste von 'Tabelle'[Spalte], Groß-/Kleinschreibung egal, gegen die
 * Spalten des Schemas. Kein Array, falsche Form oder unbekannte Spalte → UsageError (Exit 2).
 * @returns {{table, column, key: boolean}[]}  Namen wie im Schema; key: Schlüssel oder Teil einer Beziehung
 */
export function resolveNeverGenerate(schema, never) {
    if (never == null) { return []; }
    if (!Array.isArray(never)) { throw new UsageError(`neverGenerateFrom: Liste erwartet (["'Tabelle'[Spalte]"]), nicht ${JSON.stringify(never)}.`); }
    const tables = schema?.tables ?? [];
    const inRel = new Set((schema?.relationships ?? []).flatMap(r => [r.from, r.to]).filter(Array.isArray).map(([t, c]) => `${lower(t)}\u0000${lower(c)}`));
    const out = [], seen = new Set();
    for (const ref of never) {
        const obj = ref && typeof ref === "object" && typeof ref.table === "string" && typeof ref.column === "string";
        if (typeof ref !== "string" && !obj) { throw new UsageError(`neverGenerateFrom: Eintrag ${JSON.stringify(ref)} ist kein Text ('Tabelle'[Spalte]).`); }
        const r = obj ? [ref.table, ref.column] : refText(ref);
        if (!r) { throw new UsageError(`neverGenerateFrom „${ref}“: Form 'Tabelle'[Spalte].`); }
        const t = tables.find(x => lower(x.name) === lower(r[0]));
        if (!t) { throw new UsageError(`neverGenerateFrom „${ref}“: Tabelle '${r[0]}' gibt es im Schema nicht.`); }
        const c = t.columns.find(x => lower(x.name) === lower(r[1]));
        if (!c) { throw new UsageError(`neverGenerateFrom „${ref}“: Spalte [${r[1]}] gibt es in '${t.name}' nicht.`); }
        const k = `${t.name}\u0000${c.name}`;
        if (seen.has(k)) { continue; }
        seen.add(k);
        out.push({ table: t.name, column: c.name, key: !!c.isKey || inRel.has(`${lower(t.name)}\u0000${lower(c.name)}`) });
    }
    return out;
}

/** Spaltenliste (aufgelöst oder als Text) → aufgelöst */
const resolved = (schema, never) => (Array.isArray(never) && never.every(x => x && typeof x === "object" && "table" in x) ? never : resolveNeverGenerate(schema, never));

/**
 * neverGenerateFrom im Schema: Pflichtwerte dieser Spalten fallen weg (sie sollen weder einer KI noch dem Generator
 * vorliegen). Die Eingabe bleibt unverändert.
 * @returns {{ schema, dropped: string[] }}
 */
export function applyNeverToSchema(schema, never = []) {
    const refs = resolved(schema, never);
    if (!refs.length || !schema.usage?.requiredValues) { return { schema, dropped: [] }; }
    const keys = new Set(refs.map(r => `${r.table}\u0000${r.column}`));
    const dropped = [];
    const keep = schema.usage.requiredValues.filter(r => {
        const hit = keys.has(`${r.table}\u0000${r.column}`);
        if (hit) { dropped.push(`'${r.table}'[${r.column}]`); }
        return !hit;
    });
    return { schema: { ...schema, usage: { ...schema.usage, requiredValues: keep } }, dropped };
}

/** Pflichtwerte im Schema: Anzahl Werte und Spalten */
export function requiredSummary(schema) {
    const rv = schema?.usage?.requiredValues ?? [];
    return { values: rv.reduce((a, r) => a + (r.values?.length ?? 0), 0), columns: rv.length };
}
