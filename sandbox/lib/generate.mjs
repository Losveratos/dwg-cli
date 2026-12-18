// dwg sandbox generate: synthetische Daten aus schema.json und profile.json. Gleicher Seed, gleiche Eingabe →
// byte-gleiche Ausgabe; Zufall nur über rng.mjs (Ströme und Werte je Stelle, nie Math.random).
//
//   generate(schema, profile)  → { tables: { <Modellname>: { columns, rows } }, control }
//   writeOutput(outDir, result, schema, { measures, profile }) → geschriebene Dateien (relativ zu outDir)
//   toCsv(header, rows, types), parseCsv(text)   CSV (Komma, RFC 4180)
//   fileBase(table)            Dateiname ohne Endung für tables/ (entity, sonst Name)
//   schemaHash(schema)         Kennzeichnung der Schema-Datei in _Sandbox.csv und control.json
//
// Reihenfolge per Beziehungsgraph: Datum und Dimensionen, Brücken, dann Fakten. Nicht erzeugt werden berechnete
// Spalten und Tabellen der Art parameter oder calculated (stehen in control.skipped).
// Datumswerte in `rows` wie im Showcase-Datensatz ("2026-08-01T00:00:00"), in der CSV nur das Datum.
//
// Fakten: ein Raster aus Monat × Kombination der Hauptdimensionen (× Konto × Szenario). Je Kombination ein Niveau
// (Pareto bei Kunden, Zipf bei Produkten), Saison, Trend und Rauschen; Konten als Anteil am Umsatz (fixe Konten ohne
// Saison), Szenarien aus derselben Basis: PY aus dem Ist des Vorjahres, PL und BU aus der glatten Basis mal Faktor je
// Kombination und Jahr, FC bis Ist gleich AC, danach PL mal Faktor; AC nur bis actualTo.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRng, zipfWeights, sampler, uniformAt, uniformsAt, normalAt } from "./rng.mjs";
import { createNamer, geoTuples, monthNames, monthLongNames, weekdayNames, categoryDefaults, slug } from "./names.mjs";
import { proposeProfile, resolveColumn, accountStructure, months as monthList, SCENARIOS, SEASONS, scenarioCode } from "./profile.mjs";

const SKIP_KINDS = new Set(["parameter", "calculated"]);
const RANK = { date: 0, dimension: 1, bridge: 2, fact: 3 };
const isNumType = t => ["int64", "double", "decimal"].includes(t);
const pad = (n, w = 2) => String(n).padStart(w, "0");
const iso = (y, m, d = 1) => `${y}-${pad(m)}-${pad(d)}T00:00:00`;
const ymOf = (y, m) => `${y}-${pad(m)}`;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const round = (v, d = 2) => { if (v == null || !Number.isFinite(v)) { return null; } const f = 10 ** d; const r = Math.round(v * f) / f; return r === 0 ? 0 : r; };
const addDays = (isoDate, n) => { const t = Date.UTC(+isoDate.slice(0, 4), +isoDate.slice(5, 7) - 1, +isoDate.slice(8, 10)) + n * 86400000; const d = new Date(t); return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); };

/** stabiler Hash der Schema-Datei (Inhalt), Kennzeichnung für _Sandbox.csv */
export function schemaHash(schema) {
    return `sha256:${crypto.createHash("sha256").update(JSON.stringify(schema)).digest("hex").slice(0, 16)}`;
}

/** Dateiname (ohne .csv) einer Tabelle in tables/: Quelltabelle im Lakehouse, sonst Modellname ohne verbotene Zeichen */
export const fileBase = table => String(table.entity || table.name).replace(/[\\/:*?"<>|]/g, "_");

// ---------------------------------------------------------------- Profil zusammenführen

/** Profil des Menschen über dem Vorschlag: fehlende Tabellen und Spalten kommen aus dem Vorschlag */
function mergeProfile(schema, given) {
    const g = given ?? {};
    const rows = Object.fromEntries(Object.entries(g.tables ?? {}).filter(([, t]) => t?.rows != null).map(([n, t]) => [n, t.rows]));
    const base = proposeProfile(schema, { from: g.period?.from, to: g.period?.to, actualTo: g.period?.actualTo, seed: g.seed ?? undefined,
        lang: g.locale, rows }).profile;
    const notes = [];
    const out = { ...base, ...g, period: { ...base.period, ...(g.period ?? {}) }, tables: {} };
    for (const [name, bt] of Object.entries(base.tables)) {
        const gt = g.tables?.[name];
        if (!gt) { if (g.tables) { notes.push(`'${name}': nicht im Profil, aus dem Vorschlag ergänzt.`); } out.tables[name] = bt; continue; }
        const columns = {};
        for (const [c, bs] of Object.entries(bt.columns)) {
            const gs = gt.columns?.[c];
            if (!gs) { if (gt.columns) { notes.push(`'${name}'[${c}]: nicht im Profil, aus dem Vorschlag ergänzt.`); } columns[c] = bs; continue; }
            columns[c] = gs.role && gs.role !== bs.role ? gs : { ...bs, ...gs };
        }
        for (const c of Object.keys(gt.columns ?? {})) { if (!bt.columns[c]) { notes.push(`'${name}'[${c}]: im Profil, aber nicht erzeugbar (berechnet oder unbekannt), übergangen.`); } }
        out.tables[name] = { ...bt, ...gt, columns };
    }
    for (const name of Object.keys(g.tables ?? {})) { if (!base.tables[name]) { notes.push(`'${name}': im Profil, aber nicht erzeugbar, übergangen.`); } }
    return { profile: out, notes };
}

// ---------------------------------------------------------------- Erzeugen

/**
 * @param schema   schema.json (Version 1)
 * @param profile  profile.json (Version 1); Fehlendes kommt aus proposeProfile
 * @returns {{ tables: Record<string, { columns: string[], rows: any[][] }>, control }}
 */
export function generate(schema, profileIn) {
    const { profile, notes } = mergeProfile(schema, profileIn);
    const seed = profile.seed;
    const lang = profile.locale === "en" ? "en" : "de";
    const period = profile.period;
    const allMonths = monthList(period.from, period.to);
    const y0 = Number(period.from.slice(0, 4));
    const genTables = schema.tables.filter(t => !SKIP_KINDS.has(t.kind) && profile.tables[t.name]);
    const skipped = schema.tables.filter(t => SKIP_KINDS.has(t.kind)).map(t => ({ table: t.name, reason: `Art ${t.kind}` }));
    const calculatedColumns = [];
    for (const t of genTables) { for (const c of t.columns) { if (c.calculated) { calculatedColumns.push({ table: t.name, column: c.name }); } } }

    const ctx = { seed, lang, period, allMonths, y0, tables: {}, info: {}, weights: new Map(), notes };
    const specsOf = t => t.columns.filter(c => !c.calculated && profile.tables[t.name].columns[c.name])
        .map(c => ({ col: c, name: c.name, spec: resolveColumn(profile.tables[t.name].columns[c.name]) }));

    for (const t of order(genTables, profile, notes)) {
        const tp = profile.tables[t.name];
        const cols = specsOf(t);
        let res;
        if (t.kind === "date" || t.isDateTable || cols.some(c => c.spec.role === "date" && t.kind !== "fact")) { res = genDate(ctx, t, tp, cols); }
        else if (t.kind === "fact") { res = genFact(ctx, t, tp, cols, profile); }
        else if (t.kind === "bridge") { res = genBridge(ctx, t, tp, cols); }
        else { res = genDimension(ctx, t, tp, cols); }
        ctx.tables[t.name] = res;
    }

    // Ausgabe in Schema-Reihenfolge
    const tables = {};
    for (const t of genTables) { if (ctx.tables[t.name]) { tables[t.name] = ctx.tables[t.name]; } }
    const control = buildControl(schema, profile, tables, { skipped, calculatedColumns, notes, events: ctx.events ?? [] });
    return { tables, control };
}

/** Reihenfolge nach Abhängigkeiten (Fremdschlüssel), bei Gleichstand Datum, Dimension, Brücke, Fakt, dann Schema */
function order(tables, profile, notes) {
    const names = new Set(tables.map(t => t.name));
    const deps = new Map(tables.map(t => [t.name, new Set(Object.values(profile.tables[t.name].columns)
        .filter(s => s.role === "foreignKey" && names.has(s.to?.[0]) && s.to[0] !== t.name).map(s => s.to[0]))]));
    const rest = tables.map((t, i) => ({ t, i })).sort((a, b) => (RANK[a.t.kind] ?? 1) - (RANK[b.t.kind] ?? 1) || a.i - b.i);
    const done = new Set(), out = [];
    while (rest.length) {
        let k = rest.findIndex(({ t }) => [...deps.get(t.name)].every(d => done.has(d)));
        if (k < 0) { k = 0; notes.push(`Zyklus in den Beziehungen bei '${rest[0].t.name}': Reihenfolge nach Art.`); }
        const [{ t }] = rest.splice(k, 1);
        done.add(t.name);
        out.push(t);
    }
    return out;
}

/** Werte einer Zielspalte (verschieden, in Zeilenreihenfolge) mit Zeilenindex */
function targetValues(ctx, to) {
    const res = ctx.tables[to[0]];
    if (!res) { return { values: [], rows: [] }; }
    const i = res.columns.indexOf(to[1]);
    if (i < 0) { return { values: [], rows: [] }; }
    const seen = new Map();
    res.rows.forEach((r, k) => { const v = r[i]; if (v != null && !seen.has(v)) { seen.set(v, k); } });
    return { values: [...seen.keys()], rows: [...seen.values()] };
}

/** Gewichte der Mitglieder einer Zieltabelle: pareto (Zipf 1,1), zipf (0,7), uniform; gemischt und leicht verrauscht */
function weightsOf(ctx, to, skew, n) {
    const k = `${to[0]}\u0000${to[1]}\u0000${skew}\u0000${n}`;
    if (ctx.weights.has(k)) { return ctx.weights.get(k); }
    const rng = createRng(ctx.seed, to[0], "gewichte", skew);
    const base = skew === "pareto" ? zipfWeights(n, 1.1) : skew === "zipf" ? zipfWeights(n, 0.7) : Array(n).fill(1 / Math.max(1, n));
    const perm = rng.shuffle([...Array(n).keys()]);
    const jitter = skew === "uniform" ? 0.15 : 0.25;
    const w = perm.map(p => base[p] * rng.lognormal(0, jitter));
    const total = w.reduce((a, b) => a + b, 0) || 1;
    const out = w.map(x => x / total);
    ctx.weights.set(k, out);
    return out;
}

// ---------------------------------------------------------------- Datum

function genDate(ctx, t, tp, cols) {
    const grain = tp.grain === "day" ? "day" : "month";
    const dates = [];
    for (const ym of ctx.allMonths) {
        const [y, m] = ym.split("-").map(Number);
        if (grain === "month") { dates.push([y, m, 1]); } else { for (let d = 1; d <= daysIn(y, m); d++) { dates.push([y, m, d]); } }
    }
    const values = {};
    for (const { name, spec, col } of cols) {
        if (spec.role === "date") { values[name] = dates.map(([y, m, d]) => iso(y, m, d)); continue; }
        if (spec.role === "datepart") { values[name] = dates.map(([y, m, d]) => datePartValue(ctx, spec.part, y, m, d, col.dataType)); continue; }
        if (spec.role === "sortOf") { continue; }
        values[name] = dates.map((_, i) => simpleValue(ctx, t, name, spec, col, i));
    }
    values.__dates = dates;
    sortColumns(ctx, t, cols, values, dates.length, null);
    ctx.info[t.name] = { grain };
    return toTable(cols, values, dates.length);
}

/** ISO-Woche */
function isoWeek(y, m, d) {
    const date = new Date(Date.UTC(y, m - 1, d));
    const day = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - day + 3);
    const first = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
    return 1 + Math.round(((date - first) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
}

function datePartValue(ctx, part, y, m, d, dataType) {
    const q = Math.ceil(m / 3);
    const num = isNumType(dataType);
    switch (part) {
        case "date": return iso(y, m, d);
        case "year": return num ? y : String(y);
        case "month": return num ? m : pad(m);
        case "monthName": return monthNames[ctx.lang][m - 1];
        case "monthLong": return monthLongNames[ctx.lang][m - 1];
        case "monthYear": return `${monthNames[ctx.lang][m - 1]} ${y}`;
        case "quarter": return num ? q : `Q${q}`;
        case "quarterNo": return q;
        case "yearQuarter": return num ? y * 10 + q : `${y} Q${q}`;
        case "period": return num ? y * 100 + m : ymOf(y, m);
        case "yearMonth": return num ? y * 100 + m : ymOf(y, m);
        case "weekday": { const w = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; return num ? w + 1 : weekdayNames[ctx.lang][w]; }
        case "weekdayNo": return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7 + 1;
        case "day": return d;
        case "week": return isoWeek(y, m, d);
        case "isActual": return ymOf(y, m) <= ctx.period.actualTo;
        default: return null;
    }
}

/** natürliche Sortierung eines Datumsteils (Monatsname → Monat, Quartal → 1..4 …) */
function datePartSort(part, y, m, d) {
    switch (part) {
        case "monthName": case "monthLong": case "month": return m;
        case "quarter": case "quarterNo": return Math.ceil(m / 3);
        case "yearQuarter": return y * 10 + Math.ceil(m / 3);
        case "period": case "yearMonth": case "monthYear": return y * 100 + m;
        case "weekday": case "weekdayNo": return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7 + 1;
        default: return null;
    }
}

// ---------------------------------------------------------------- Dimensionen

function genDimension(ctx, t, tp, cols) {
    const struct = tp.structure ? accountStructure(tp, ctx.lang) : null;
    const parentChild = cols.some(c => c.spec.role === "level" && c.spec.parent);
    let n = Math.max(0, Math.round(Number(tp.rows) || 0));
    let nodes = null;                     // je Zeile Knoten der Struktur
    if (struct?.structure === "pnl") {
        nodes = parentChild ? [...struct.nodes, ...struct.leaves] : struct.leaves;
        n = nodes.length;
    } else if (struct) {
        const rng = createRng(ctx.seed, t.name, "ebenen");
        n = Math.max(n, struct.leaves.length);
        nodes = Array.from({ length: n }, (_, i) => (i < struct.leaves.length ? struct.leaves[i] : struct.leaves[rng.int(0, struct.leaves.length - 1)]));
    }
    const keyCol = cols.find(c => c.spec.role === "key");
    if (keyCol?.spec.fromCategory && keyCol.spec.values?.length) { n = keyCol.spec.values.length; }
    const values = {};
    const info = { struct, nodes };

    // Schlüssel
    if (keyCol) { values[keyCol.name] = keyValues(ctx, t, keyCol, n, struct, nodes); }
    // Geografie: Land, Region, Stadt passen je Zeile zusammen
    const geoCols = cols.filter(c => c.spec.role === "name" && ["country", "region", "city"].includes(c.spec.kind));
    if (geoCols.length) {
        const tuples = geoRows(ctx, t, geoCols, n);
        for (const c of geoCols) { values[c.name] = tuples.map(g => g[c.spec.kind]); }
    }
    // Personen und Firmen je Zeile
    const person = cols.some(c => c.spec.role === "name" && c.spec.kind === "person")
        ? (() => { const nm = createNamer(createRng(ctx.seed, t.name, "personen"), ctx.lang); return Array.from({ length: n }, () => nm.person()); })() : null;
    for (const c of cols) {
        if (values[c.name] || c.spec.role === "sortOf" || c.spec.role === "email") { continue; }
        const s = c.spec;
        if (s.role === "foreignKey") { values[c.name] = fkColumn(ctx, t, c, n); continue; }
        if (s.role === "category") { values[c.name] = categoryColumn(ctx, t, c, n); continue; }
        if (s.role === "level") { values[c.name] = levelColumn(ctx, c, nodes, struct, n, values, keyCol); continue; }
        if (s.role === "name") { values[c.name] = nameColumn(ctx, t, c, n, nodes, person); continue; }
        values[c.name] = Array.from({ length: n }, (_, i) => simpleValue(ctx, t, c.name, s, c.col, i));
    }
    // E-Mail nach Person oder Firma der Zeile
    for (const c of cols.filter(c => c.spec.role === "email")) {
        const nm = createNamer(createRng(ctx.seed, t.name, c.name), ctx.lang);
        const company = cols.find(x => x.spec.role === "name" && x.spec.kind === "company");
        values[c.name] = Array.from({ length: n }, (_, i) => nm.email(person ? person[i].full : company ? values[company.name][i] : `${slug(t.name, ".")}.${i + 1}`));
    }
    sortColumns(ctx, t, cols, values, n, info);
    ctx.info[t.name] = info;
    // Szenario-Dimension: Kürzel je Zeile
    if (tp.scenarios && values[tp.scenarios]) {
        info.scenarioCodes = values[tp.scenarios].map(v => scenarioCode(v) ?? "PL");
    }
    return toTable(cols, values, n);
}

function keyValues(ctx, t, keyCol, n, struct, nodes) {
    const s = keyCol.spec, num = isNumType(keyCol.col.dataType);
    let keys;
    if (s.fromCategory && s.values?.length) {
        keys = s.values.slice(0, n);
    } else if (struct?.structure === "pnl") {
        keys = nodes.map(nd => {
            const k = nd.isLeaf ? (4 + nd.block) * 1000 + (nd.index < 10 ? nd.index * 100 : nd.index * 10) : (nd.block + 1) * 10;
            return num ? k : nd.isLeaf ? String(k) : `S${k}`;
        });
    } else if (num) {
        keys = Array.from({ length: n }, (_, i) => i + 1);
    } else {
        const pattern = s.pattern ?? `${(String(t.name).replace(/[^A-Za-z]/g, "")[0] ?? "X").toUpperCase()}{000}`;
        const width = Math.max((/\{(0+)\}/.exec(pattern)?.[1].length ?? 3), String(n).length);
        keys = Array.from({ length: n }, (_, i) => (/\{0+\}/.test(pattern) ? pattern.replace(/\{0+\}/, pad(i + 1, width)) : `${pattern}${pad(i + 1, width)}`));
    }
    // Pflichtwerte: fehlende ersetzen die letzten Schlüssel, die nicht selbst Pflicht sind
    const req = (s.fromCategory ? [] : s.values ?? []).map(v => (num ? Number(v) : String(v)));
    const have = new Set(keys);
    let j = keys.length - 1;
    for (const v of req) {
        if (have.has(v)) { continue; }
        while (j >= 0 && req.includes(keys[j])) { j--; }
        if (j < 0) { ctx.notes.push(`'${t.name}'[${keyCol.name}]: zu wenige Zeilen für Pflichtwert ${v}.`); break; }
        have.delete(keys[j]);
        keys[j] = v;
        have.add(v);
        j--;
    }
    return keys;
}

/** Zeilen mit Land, Region, Stadt; Pflichtwerte zuerst, ohne Land-Spalte nur der Heimatmarkt */
function geoRows(ctx, t, geoCols, n) {
    const rng = createRng(ctx.seed, t.name, "geo");
    let tuples = geoTuples(ctx.lang);
    const kinds = new Set(geoCols.map(c => c.spec.kind));
    const home = tuples[0].country;
    if (!kinds.has("country")) { tuples = tuples.filter(g => g.country === home); }
    const req = [];
    for (const c of geoCols) {
        for (const v of c.spec.values ?? []) {
            let hit = tuples.find(g => g[c.spec.kind] === v);
            if (!hit) {
                const like = tuples[0];
                hit = { ...like, [c.spec.kind]: v, w: like.w };
                if (c.spec.kind === "country") { hit.region = v; hit.city = v; }
                if (c.spec.kind === "region") { hit.city = `${v} ${ctx.lang === "en" ? "Centre" : "Mitte"}`; }
                tuples.push(hit);
            }
            req.push(hit);
        }
    }
    const pick = sampler(tuples.map(g => g.w));
    return Array.from({ length: n }, (_, i) => (i < req.length ? req[i] : tuples[pick(rng)]));
}

/** Kategorie: jeder Wert mindestens einmal (an zufälligen Zeilen), Rest nach Gewicht */
function categoryColumn(ctx, t, c, n) {
    const s = c.spec;
    const vals = s.values?.length ? s.values : ["A", "B", "C"];
    const w = s.weights?.length === vals.length ? s.weights : vals.map(() => 1);
    const rng = createRng(ctx.seed, t.name, c.name);
    const pick = sampler(w);
    const out = Array.from({ length: n }, () => vals[pick(rng)]);
    if (n >= vals.length) {
        const pos = rng.shuffle([...Array(n).keys()]).slice(0, vals.length);
        vals.forEach((v, i) => { out[pos[i]] = v; });
    }
    return out.map(v => castText(v, c.col.dataType));
}

function levelColumn(ctx, c, nodes, struct, n, values, keyCol) {
    const s = c.spec;
    if (!struct || !nodes) { return Array(n).fill(null); }
    if (s.parent) {
        const keys = values[keyCol?.name] ?? [];
        const blockKey = new Map(nodes.map((nd, i) => [nd, keys[i]]).filter(([nd]) => !nd.isLeaf).map(([nd, k]) => [nd.block, k]));
        return nodes.map(nd => (nd.isLeaf ? blockKey.get(nd.block) ?? null : null));
    }
    if (s.attr === "sign") { return nodes.map(nd => nd.sign); }
    if (s.attr === "rowType") { return nodes.map(nd => (nd.isLeaf ? "Account" : "Subtotal")); }
    if (s.attr === "area") { return nodes.map(nd => (nd.cls === "revenue" || nd.cls === "deduction" ? (ctx.lang === "en" ? "Revenue" : "Erlöse") : nd.cls ? (ctx.lang === "en" ? "Expenses" : "Kosten") : null)); }
    if (s.attr === "sortOrder") { return nodes.map(nd => nd.sortOrder); }
    const d = struct.depthOf(s.level);
    return nodes.map(nd => (nd.isLeaf ? nd.path[d] ?? nd.path[nd.path.length - 1] : s.level === 1 ? nd.path[0] : null));
}

function nameColumn(ctx, t, c, n, nodes, person) {
    const s = c.spec;
    let out;
    if (s.kind === "account" && nodes) {
        out = nodes.map(nd => (nd.isLeaf ? nd.path[2] ?? nd.path[nd.path.length - 1] : nd.path[0]));
    } else if (s.kind === "person" && person) {
        out = person.map(p => (s.part === "first" ? p.first : s.part === "last" ? p.last : p.full));
    } else if (s.kind === "channel") {
        const d = categoryDefaults("channel", ctx.lang).values;
        out = Array.from({ length: n }, (_, i) => (i < d.length ? d[i] : `${d[i % d.length]} ${Math.floor(i / d.length) + 1}`));
    } else {
        const nm = createNamer(createRng(ctx.seed, t.name, c.name), ctx.lang);
        const make = { company: nm.company, product: nm.product, brand: nm.brand, person: () => nm.person().full }[s.kind];
        out = Array.from({ length: n }, (_, i) => (make ? make() : `${c.name} ${i + 1}`));
    }
    // Pflichtwerte: die ersten Zeilen tragen sie
    (s.values ?? []).forEach((v, i) => { if (!out.includes(v) && i < n) { out[i] = v; } });
    return out.map(v => castText(v, c.col.dataType));
}

/** Fremdschlüssel in Dimension oder Brücke: erst jedes Ziel einmal, dann nach Gewicht */
function fkColumn(ctx, t, c, n) {
    const { values } = targetValues(ctx, c.spec.to);
    if (!values.length) { ctx.notes.push(`'${t.name}'[${c.name}]: Ziel ${c.spec.to.join(".")} ohne Werte, bleibt leer.`); return Array(n).fill(null); }
    const rng = createRng(ctx.seed, t.name, c.name);
    const pick = sampler(weightsOf(ctx, c.spec.to, c.spec.skew ?? "uniform", values.length));
    const order = rng.shuffle([...Array(n).keys()]);
    const out = Array(n);
    order.forEach((row, k) => { out[row] = k < values.length ? values[k] : values[pick(rng)]; });
    return out;
}

/** einfache Rollen je Zeile, Zufall an der Stelle (Tabelle, Spalte, Zeile) */
function simpleValue(ctx, t, name, s, col, i, rowDate = null) {
    const u = () => uniformAt(ctx.seed, t.name, name, i);
    switch (s.role) {
        case "null": return null;
        case "constant": return s.value ?? null;
        case "text": return `${name} ${i + 1}`;
        case "code": {
            const p = s.pattern ?? "C-{0000}";
            const w = /\{(0+)\}/.exec(p)?.[1].length ?? 4;
            return p.replace(/\{0+\}/, pad(1000 + i + 1, w));
        }
        case "phone": return createNamer(createRng(ctx.seed, t.name, name, i), ctx.lang).phone();
        case "email": return `${slug(t.name, ".")}.${i + 1}@example.com`;
        case "bool": return u() < (s.p ?? 0.8);
        case "percent": return round((s.min ?? 0) + ((s.max ?? 1) - (s.min ?? 0)) * u(), s.decimals ?? 4);
        case "price": case "quantity": case "amount": {
            const v = (s.mean ?? 1) * Math.exp(normalAt(-((s.spread ?? 0.5) ** 2) / 2, s.spread ?? 0.5, ctx.seed, t.name, name, i));
            return round(v, col.dataType === "int64" ? 0 : s.decimals ?? 2);
        }
        case "datepart": {
            const base = rowDate ?? iso(...ctx.period.from.split("-").map(Number), 1);
            const off = s.offset ?? [0, 0];
            const dt = s.part === "date" || s.offset ? addDays(base, Math.round(off[0] + (off[1] - off[0]) * u())) : base;
            const [y, m, d] = [+dt.slice(0, 4), +dt.slice(5, 7), +dt.slice(8, 10)];
            return datePartValue(ctx, s.part, y, m, d, col.dataType);
        }
        case "category": {
            const vals = s.values?.length ? s.values : ["A", "B", "C"];
            return castText(vals[sampler(s.weights?.length === vals.length ? s.weights : vals.map(() => 1))({ next: u })], col.dataType);
        }
        case "name": return `${name} ${i + 1}`;
        default: return null;
    }
}

const castText = (v, dataType) => (v == null ? null : isNumType(dataType) ? (Number.isFinite(Number(v)) ? Number(v) : null) : dataType === "boolean" ? Boolean(v) : v);

/** Sortierspalten: je Wert der sortierten Spalte genau ein Sortierwert (Power BI verlangt das) */
function sortColumns(ctx, t, cols, values, n, info) {
    for (const c of cols.filter(c => c.spec.role === "sortOf")) {
        const ofName = c.spec.of;
        const of = cols.find(x => x.name === ofName);
        const src = values[ofName];
        if (!of || !src) { values[c.name] = Array(n).fill(null); ctx.notes.push(`'${t.name}'[${c.name}]: sortiert '${ofName}', die nicht erzeugt wird.`); continue; }
        const raw = Array.from({ length: n }, (_, i) => {
            const s = of.spec;
            if (s.role === "category") { const k = (s.values ?? []).indexOf(src[i]); return k < 0 ? (s.values?.length ?? 0) + 1 : k + 1; }
            if (s.role === "datepart" && values.__dates) { const [y, m, d] = values.__dates[i]; return datePartSort(s.part, y, m, d); }
            if (s.role === "datepart" && typeof src[i] === "string" && /^\d{4}-\d{2}/.test(src[i])) { return Number(src[i].slice(0, 4)) * 100 + Number(src[i].slice(5, 7)); }
            if (s.role === "datepart") { return MONTH_SORT(src[i]) ?? null; }
            if (info?.struct?.structure === "pnl" && (s.role === "level" || (s.role === "name" && s.kind === "account"))) {
                const nd = info.nodes[i];
                return s.role === "level" && s.level === 1 ? nd.blockSort : nd.sortOrder;
            }
            return null;
        });
        // je Wert der kleinste Sortierwert; ohne Vorgabe Rang nach erstem Auftreten
        const map = new Map();
        let rank = 0;
        src.forEach((v, i) => {
            const r = raw[i] ?? null;
            if (!map.has(v)) { map.set(v, r ?? ++rank); } else if (r != null && r < map.get(v)) { map.set(v, r); }
        });
        values[c.name] = src.map(v => castText(map.get(v), c.col.dataType));
    }
}
const MONTH_SORT = v => { for (const l of ["de", "en"]) { const k = monthNames[l].indexOf(v); if (k >= 0) { return k + 1; } const j = monthLongNames[l].indexOf(v); if (j >= 0) { return j + 1; } } return null; };

function toTable(cols, values, n) {
    const columns = cols.map(c => c.name);
    const rows = Array.from({ length: n }, (_, i) => columns.map(c => values[c]?.[i] ?? null));
    return { columns, rows };
}

// ---------------------------------------------------------------- Brücken

function genBridge(ctx, t, tp, cols) {
    const fks = cols.filter(c => c.spec.role === "foreignKey");
    if (fks.length < 2) { return genDimension(ctx, t, tp, cols); }
    const [owner, other] = fks;
    const ov = targetValues(ctx, owner.spec.to).values, tv = targetValues(ctx, other.spec.to).values;
    const rng = createRng(ctx.seed, t.name, "paare");
    const pick = sampler(weightsOf(ctx, other.spec.to, other.spec.skew ?? "uniform", tv.length));
    const [lo, hi] = tp.perOwner ?? [1, 3];
    const pairs = [];
    const used = new Set();
    for (const o of ov) {
        const k = Math.min(tv.length, rng.int(lo, hi));
        const chosen = [];
        for (let a = 0; chosen.length < k && a < k * 20; a++) { const v = tv[pick(rng)]; if (!chosen.includes(v)) { chosen.push(v); } }
        for (const v of chosen) { pairs.push([o, v]); used.add(v); }
    }
    // jedes Ziel der zweiten Seite mindestens einmal
    tv.filter(v => !used.has(v)).forEach((v, i) => pairs.push([ov[i % ov.length], v]));
    pairs.sort((a, b) => ov.indexOf(a[0]) - ov.indexOf(b[0]) || tv.indexOf(a[1]) - tv.indexOf(b[1]));
    const n = pairs.length;
    const values = { [owner.name]: pairs.map(p => p[0]), [other.name]: pairs.map(p => p[1]) };
    for (const c of cols) {
        if (values[c.name] || c.spec.role === "sortOf") { continue; }
        if (c.spec.role === "foreignKey") { values[c.name] = fkColumn(ctx, t, c, n); continue; }
        if (c.spec.role === "percent" && c.spec.share) {
            // Anteile je erster Seite summieren zu 1
            const out = Array(n).fill(0);
            const groups = new Map();
            pairs.forEach((p, i) => { if (!groups.has(p[0])) { groups.set(p[0], []); } groups.get(p[0]).push(i); });
            for (const [o, idx] of groups) {
                const w = idx.map(i => 0.4 + uniformAt(ctx.seed, t.name, c.name, o, pairs[i][1]));
                const total = w.reduce((a, b) => a + b, 0);
                let rest = 1;
                idx.forEach((i, k) => { const v = k === idx.length - 1 ? round(rest, 4) : round(w[k] / total, 4); out[i] = v; rest = round(rest - v, 4); });
            }
            values[c.name] = out;
            continue;
        }
        if (c.spec.role === "category") { values[c.name] = categoryColumn(ctx, t, c, n); continue; }
        values[c.name] = Array.from({ length: n }, (_, i) => simpleValue(ctx, t, c.name, c.spec, c.col, i));
    }
    sortColumns(ctx, t, cols, values, n, null);
    ctx.info[t.name] = {};
    return toTable(cols, values, n);
}

// ---------------------------------------------------------------- Fakten

function genFact(ctx, t, tp, cols, profile) {
    const { seed, period, y0 } = ctx;
    const T = t.name;
    const isDateT = name => ctx.info[name]?.grain != null;
    const dateCol = cols.find(c => c.spec.role === "foreignKey" && isDateT(c.spec.to[0]) && !c.spec.offset) ?? cols.find(c => c.spec.role === "date");
    const accountCol = cols.find(c => c.spec.role === "foreignKey" && ctx.info[c.spec.to[0]]?.struct?.structure === "pnl");
    const scenFk = cols.find(c => c.spec.role === "foreignKey" && ctx.info[c.spec.to[0]]?.scenarioCodes);
    const axisCol = cols.find(c => c.spec.scenarioAxis);
    const mainCols = cols.filter(c => c.spec.role === "foreignKey" && c !== dateCol && c !== accountCol && c !== scenFk && !c.spec.offset && !isDateT(c.spec.to[0]));
    const otherDateFks = cols.filter(c => c.spec.role === "foreignKey" && isDateT(c.spec.to[0]) && c !== dateCol);
    const scenCols = cols.filter(c => c.spec.role === "scenario");
    const hasScen = scenCols.length > 0 || Boolean(scenFk || axisCol);
    const months = dateCol ? ctx.allMonths.filter(m => hasScen || m <= period.actualTo) : [null];

    // Konten
    const accounts = accountCol ? (() => {
        const info = ctx.info[accountCol.spec.to[0]];
        const res = ctx.tables[accountCol.spec.to[0]];
        const ci = res.columns.indexOf(accountCol.spec.to[1]);
        return info.nodes.map((nd, i) => ({ nd, key: res.rows[i][ci] })).filter(x => x.nd.isLeaf)
            .map(x => ({ ...x.nd, key: x.key }));
    })() : [null];
    const costNegative = accountCol ? profile.tables[accountCol.spec.to[0]]?.costSign !== "positive" : false;

    // Szenario-Achse
    const scenarios = scenFk ? (() => {
        const { values, rows } = targetValues(ctx, scenFk.spec.to);
        const codes = ctx.info[scenFk.spec.to[0]].scenarioCodes;
        return values.map((v, k) => ({ value: v, code: codes[rows[k]] }));
    })() : axisCol ? (axisCol.spec.values ?? []).map(v => ({ value: v, code: scenarioCode(v) ?? "PL" })) : [null];

    // Kombinationen der Hauptdimensionen
    const dims = mainCols.map(c => {
        const { values } = targetValues(ctx, c.spec.to);
        return { c, values, w: weightsOf(ctx, c.spec.to, c.spec.skew ?? "uniform", values.length) };
    }).filter(d => d.values.length);
    const target = Math.max(1, Math.round((Number(tp.rows) || 1) / (months.length * accounts.length * scenarios.length)));
    const combos = buildCombos(ctx, T, dims, target);
    if (combos.length > target * 1.2) {
        ctx.notes.push(`'${T}': ${combos.length} statt ${target} Kombinationen, damit jedes Mitglied der Hauptdimensionen vorkommt (mehr Zeilen als im Profil).`);
    }

    // Niveau, Trend, Saison je Kombination
    const amountSpec = cols.find(c => c.spec.role === "amount" && c.spec.base)?.spec ?? cols.find(c => c.spec.role === "amount")?.spec ?? resolveColumn({ role: "amount" });
    const season = SEASONS[amountSpec.season] ?? SEASONS.standard;
    const trend = Number(amountSpec.trend ?? 0.04);
    const levels = combos.map(cb => cb.idx.reduce((p, j, d) => p * dims[d].w[j] * dims[d].values.length, 1)
        * Math.exp(normalAt(-0.06, 0.35, seed, T, "niveau", cb.key)));
    const meanL = levels.reduce((a, b) => a + b, 0) / Math.max(1, levels.length);
    const cinfo = combos.map((cb, k) => {
        const [u1, u2, u3] = uniformsAt(seed, T, "kombi", cb.key);
        return {
            ...cb, L: levels[k] / meanL,
            g: Math.max(0.7, 1 + trend + normalAt(0, 0.05, seed, T, "trend", cb.key)),
            s: 0.6 + 0.8 * u1, disc: 0.12 * u2, pf: 0.92 + 0.16 * u3,
        };
    });

    // Preise: Listenpreis der Produktdimension, sonst je Mitglied der ersten Hauptdimension
    const qtyCol = cols.find(c => c.spec.role === "quantity" && !c.spec.scenario);
    const priceCol = cols.find(c => c.spec.role === "price");
    const qtySpec = qtyCol?.spec ?? cols.find(c => c.spec.role === "scenario" && c.spec.measure === "quantity")?.spec ?? resolveColumn({ role: "quantity" });
    let listPrice = null;
    for (const [d, dim] of dims.entries()) {
        const res = ctx.tables[dim.c.spec.to[0]];
        const pc = profile.tables[dim.c.spec.to[0]] && Object.entries(profile.tables[dim.c.spec.to[0]].columns).find(([, s]) => s.role === "price");
        if (!pc) { continue; }
        const ki = res.columns.indexOf(dim.c.spec.to[1]), pi = res.columns.indexOf(pc[0]);
        const map = new Map(res.rows.map(r => [r[ki], r[pi]]));
        listPrice = cb => (Number(map.get(dim.values[cb.idx[d]])) || 0) * (1 - cb.disc);
        break;
    }
    if (!listPrice && priceCol) {
        const ps = priceCol.spec;
        listPrice = cb => {
            const member = dims.length ? dims[dims.length > 1 ? 1 : 0].values[cb.idx[dims.length > 1 ? 1 : 0]] : "alle";
            return ps.mean * Math.exp(normalAt(-(ps.spread ** 2) / 2, ps.spread, seed, T, "preis", member)) * (1 - cb.disc);
        };
    }
    const hasQty = Boolean(qtyCol) || cols.some(c => c.spec.role === "scenario" && c.spec.measure === "quantity") || cols.some(c => c.spec.role === "quantity");
    const usePrice = Boolean(listPrice) && hasQty;
    const meanMoney = Number(amountSpec.mean ?? 10000);
    const qtyMean = Number(qtySpec.mean ?? 120);
    const qtyDec = qtyCol ? (qtyCol.col.dataType === "int64" ? 0 : qtyCol.spec.decimals ?? 0) : 0;

    // Geschichten
    const events = (tp.events ?? []).map(e => {
        const d = dims.findIndex(x => x.c.name === e.column);
        if (d < 0) { return null; }
        const res = ctx.tables[dims[d].c.spec.to[0]];
        const ki = res.columns.indexOf(dims[d].c.spec.to[1]);
        const member = res.rows[(Number(e.row) || 1) - 1]?.[ki];
        return member == null ? null : { d, member, from: e.from, factor: Number(e.factor) || 1 };
    }).filter(Boolean);
    ctx.events = [...(ctx.events ?? []), ...events.map(e => ({ table: T, column: dims[e.d].c.name, value: e.member, from: e.from, factor: e.factor }))];

    // ---- Modell je Kombination und Monat
    const cache = new Map();
    const index = (ci, y, m, mode) => {
        const k = `${ci}|${y}|${m}|${mode}`;
        if (cache.has(k)) { return cache.get(k); }
        const c = cinfo[ci];
        const seas = m ? 1 + (season[m - 1] - 1) * c.s : 1;
        const grow = y ? Math.pow(c.g, y - y0) : 1;
        let v;
        if (mode === "fix") { v = c.L * grow; }
        else if (mode === "pl") { v = c.L * seas * grow; }
        else {
            v = c.L * seas * grow * Math.exp(normalAt(-0.0025, 0.07, seed, T, "rauschen", c.key, y ?? 0, m ?? 0));
            for (const e of events) { if (y != null && dims[e.d].values[c.idx[e.d]] === e.member && ymOf(y, m) >= e.from) { v *= e.factor; } }
        }
        cache.set(k, v);
        return v;
    };
    const price = (ci, y, m, mode) => {
        if (!usePrice) { return null; }
        const infl = y ? Math.pow(1.02, y - y0) : 1;
        const p = listPrice(cinfo[ci]) * infl * (mode === "act" ? 1 + normalAt(0, 0.01, seed, T, "preisrauschen", cinfo[ci].key, y ?? 0, m ?? 0) : 1);
        return round(p, 2);
    };
    const qty = (ci, y, m, mode) => round(qtyMean * index(ci, y, m, mode), qtyDec);
    const money = (ci, y, m, mode) => (usePrice ? round(qty(ci, y, m, mode) * price(ci, y, m, mode), 2) : meanMoney * index(ci, y, m, mode));
    const drift = (a, y) => (a && !a.revenueLeaf ? Math.exp(normalAt(0, 0.04, seed, T, "abweichung", a.key, y ?? 0)) : 1);
    /** Betrag eines Kontos: Ist (act) oder Plan (pl) */
    const accountValue = (ci, a, y, m, mode) => {
        if (!a || a.revenueLeaf) { return money(ci, y, m, mode); }
        const noise = mode === "act" ? Math.exp(normalAt(0, a.fixed ? 0.02 : 0.04, seed, T, "konto", cinfo[ci].key, a.key, y ?? 0, m ?? 0)) * drift(a, y) : 1;
        const base = a.fixed ? (usePrice ? qtyMean * index(ci, y, m, "fix") * listPrice(cinfo[ci]) : meanMoney * index(ci, y, m, "fix")) : money(ci, y, m, mode);
        return base * a.ratio * noise;
    };
    const signed = (a, v) => (v != null && a && costNegative && a.sign < 0 ? -v : v);
    const isActual = (y, m) => y == null || ymOf(y, m) <= period.actualTo;

    // Familien: Basis je Spalte, Verhältnis zur Treiberfamilie
    const amountCols = cols.filter(c => c.spec.role === "amount");
    const familyOf = c => (c.spec.role === "scenario" ? (c.spec.of ?? `~${c.spec.family ?? ""}`) : c.name);
    const measureOf = c => (c.spec.role === "scenario" ? (c.spec.of ? cols.find(x => x.name === c.spec.of)?.spec.role ?? "amount" : c.spec.measure ?? "amount") : c.spec.role);
    const driver = amountCols.find(c => c.spec.base) ?? amountCols[0] ?? null;
    const triple = usePrice && qtyCol && priceCol ? amountCols.find(c => !c.spec.base && /umsatz|revenue|sales|erlös|erloes|betrag|amount|wert|value/i.test(c.name)) ?? amountCols.find(c => !c.spec.base) : null;
    const ratioOf = new Map();
    for (const c of [...amountCols, ...scenCols]) {
        const fam = familyOf(c);
        if (ratioOf.has(fam)) { continue; }
        const spec = c.spec.role === "scenario" ? (cols.find(x => x.name === c.spec.of)?.spec ?? c.spec) : c.spec;
        ratioOf.set(fam, driver && fam !== driver.name && fam !== triple?.name ? Number(spec.mean ?? meanMoney) / meanMoney : 1);
    }
    const famNoise = (fam, ci, a, y, m) => ((ratioOf.get(fam) ?? 1) !== 1 ? Math.exp(normalAt(0, 0.05, seed, T, "familie", fam, cinfo[ci].key, a?.key ?? "", y ?? 0, m ?? 0)) : 1);
    const onRevenue = a => !a || a.revenueLeaf;

    /** Wert einer Familie (Betrag oder Menge) im Ist- oder Planmodell */
    const famValue = (fam, kind, ci, a, y, m, mode) => {
        if (kind === "quantity") { return onRevenue(a) ? qty(ci, y, m, mode) : null; }
        if (kind === "price") { return onRevenue(a) ? price(ci, y, m, mode) : null; }
        return accountValue(ci, a, y, m, mode) * (ratioOf.get(fam) ?? 1) * (mode === "act" ? famNoise(fam, ci, a, y, m) : 1);
    };
    const factorAt = (range, code, ci, y, ...more) => { const [lo, hi] = range ?? SCENARIOS[code]?.factor ?? [1, 1]; return lo + (hi - lo) * uniformAt(seed, T, "faktor", code, cinfo[ci].key, y ?? 0, ...more); };
    const fyCache = new Map();
    /** Szenario-Wert einer Familie; null, wo es keinen gibt (AC nach actualTo, PY ohne Ist im Vorjahr) */
    const scenValue = (code, fam, kind, ci, a, y, m, spec = {}) => {
        switch (code) {
            case "AC": return isActual(y, m) ? famValue(fam, kind, ci, a, y, m, "act") : null;
            case "PY": {
                if (y == null) { return null; }
                if (!isActual(y - 1, m)) { return null; }
                return famValue(fam, kind, ci, a, y - 1, m, "act") * factorAt(spec.factor, "PY", ci, y, a?.key ?? "", m, fam);
            }
            case "PL": case "BU": {
                const v = famValue(fam, kind, ci, a, y, m, "pl");
                return v == null ? null : v * factorAt(spec.factor, code, ci, y) * (1 + normalAt(0, 0.01, seed, T, code, fam, cinfo[ci].key, a?.key ?? "", y ?? 0, m ?? 0));
            }
            case "FC": {
                if (isActual(y, m)) { return scenValue("AC", fam, kind, ci, a, y, m); }
                const pl = scenValue("PL", fam, kind, ci, a, y, m, { factor: plFactorOf(fam) });
                return pl == null ? null : pl * factorAt(spec.factor, "FC", ci, y);
            }
            case "FY": {
                const k = `${fam}|${kind}|${ci}|${a?.key ?? ""}|${y}|${spec.basis ?? "FC"}`;
                if (!fyCache.has(k)) {
                    let s = 0, any = false;
                    for (let mm = 1; mm <= 12; mm++) {
                        const v = roundFor(scenValue(spec.basis ?? "FC", fam, kind, ci, a, y, mm, { factor: (spec.basis === "PL" ? plFactorOf(fam) : fcFactorOf(fam)) }), kind);
                        if (v != null) { s += v; any = true; }
                    }
                    fyCache.set(k, any ? s : null);
                }
                return fyCache.get(k);
            }
            default: return scenValue("PL", fam, kind, ci, a, y, m, spec);
        }
    };
    const plFactorOf = fam => scenCols.find(c => familyOf(c) === fam && c.spec.scenario === "PL")?.spec.factor;
    const fcFactorOf = fam => scenCols.find(c => familyOf(c) === fam && c.spec.scenario === "FC")?.spec.factor;
    const amountDec = c => (c.col.dataType === "int64" ? 0 : (c.spec.role === "scenario" ? (cols.find(x => x.name === c.spec.of)?.spec.decimals) : c.spec.decimals) ?? 2);
    const roundFor = (v, kind) => (v == null ? null : round(v, kind === "quantity" ? qtyDec : 2));

    // ---- Zeilen
    const colIdx = new Map(cols.map((c, i) => [c.name, i]));
    const dateGrainOf = c => ctx.info[c.spec.to[0]]?.grain ?? "month";
    const dateKeys = c => { const tv = targetValues(ctx, c.spec.to).values; return { set: new Set(tv), min: tv[0], max: tv[tv.length - 1] }; };
    const otherDates = otherDateFks.map(c => ({ c, ...dateKeys(c), grain: dateGrainOf(c) }));
    const valueCols = cols.filter(c => ["amount", "quantity", "price", "scenario"].includes(c.spec.role));
    const rows = [];
    let r = 0;
    for (const ym of months) {
        const [y, m] = ym ? ym.split("-").map(Number) : [null, null];
        for (const sc of scenarios) {
            if (sc && sc.code === "AC" && !isActual(y, m)) { continue; }
            for (let ci = 0; ci < cinfo.length; ci++) {
                const cb = cinfo[ci];
                const day = dateCol && dateCol.spec.role === "foreignKey" && dateGrainOf(dateCol) === "day" && y
                    ? 1 + Math.floor(uniformAt(seed, T, "tag", cb.key, ym) * daysIn(y, m)) : 1;
                const rowDate = y ? iso(y, m, day) : null;
                for (const a of accounts) {
                    const row = Array(cols.length).fill(null);
                    let any = false;
                    for (const c of valueCols) {
                        const s = c.spec;
                        const act = isActual(y, m);
                        const plain = sc?.code ?? (act ? "AC" : s.onlyActual === false ? "PL" : null);
                        let v = null;
                        if (s.role === "price") {
                            if (onRevenue(a) && (!sc || sc.code === "AC") && (act || s.onlyActual === false)) {
                                v = usePrice ? price(ci, y, m, act ? "act" : "pl") : simpleValue(ctx, t, c.name, s, c.col, r);
                            }
                        } else if (c === triple && !sc) {
                            v = onRevenue(a) && act ? money(ci, y, m, "act") : null;
                        } else if (s.role === "quantity" && c !== qtyCol && !s.base) {
                            // weitere Mengen (Positionen, Stunden …): eigener Mittelwert und eigenes Rauschen auf derselben Basis
                            const mode = plain === "AC" ? "act" : "pl";
                            v = onRevenue(a) && plain ? round(Number(s.mean ?? qtyMean) * index(ci, y, m, mode)
                                * Math.exp(normalAt(0, 0.1, seed, T, c.name, cb.key, y ?? 0, m ?? 0)), c.col.dataType === "int64" ? 0 : s.decimals ?? 0) : null;
                        } else if (s.role === "quantity") {
                            v = onRevenue(a) && plain ? roundFor(scenValue(plain, c === qtyCol ? "~menge" : c.name, "quantity", ci, a, y, m), "quantity") : null;
                        } else if (s.role === "amount") {
                            v = plain ? signed(a, round(scenValue(plain, familyOf(c), "amount", ci, a, y, m), amountDec(c))) : null;
                        } else {
                            const kind = measureOf(c);
                            const raw = scenValue(s.scenario, familyOf(c), kind, ci, a, y, m, s);
                            v = kind === "amount" ? signed(a, round(raw, amountDec(c))) : roundFor(raw, kind);
                        }
                        if (v != null && c.col.dataType === "int64") { v = Math.round(v); }
                        row[colIdx.get(c.name)] = v;
                        if (v != null) { any = true; }
                    }
                    if (!any && valueCols.length) { continue; }
                    // Schlüssel und übrige Spalten
                    if (dateCol) { row[colIdx.get(dateCol.name)] = rowDate; }
                    dims.forEach((d, k) => { row[colIdx.get(d.c.name)] = d.values[cb.idx[k]]; });
                    if (accountCol && a) { row[colIdx.get(accountCol.name)] = a.key; }
                    if (sc) { row[colIdx.get((scenFk ?? axisCol).name)] = sc.value; }
                    for (const od of otherDates) {
                        const off = od.c.spec.offset ?? [0, 30];
                        let v = addDays(rowDate ?? od.min, Math.round(off[0] + (off[1] - off[0]) * uniformAt(seed, T, od.c.name, r)));
                        if (od.grain === "month") { v = `${v.slice(0, 8)}01T00:00:00`; }
                        if (v > od.max) { v = od.max; }
                        if (v < od.min) { v = od.min; }
                        row[colIdx.get(od.c.name)] = od.set.has(v) ? v : od.max;
                    }
                    for (const c of cols) {
                        const i = colIdx.get(c.name);
                        if (row[i] != null || valueCols.includes(c) || c === dateCol || c === accountCol || c === scenFk || c === axisCol
                            || otherDateFks.includes(c) || dims.some(d => d.c === c)) { continue; }
                        if (c.spec.role === "foreignKey") {
                            const tv = targetValues(ctx, c.spec.to).values;
                            row[i] = tv.length ? tv[Math.floor(uniformAt(seed, T, c.name, r) * tv.length)] : null;
                            continue;
                        }
                        if (c.spec.role === "date") { row[i] = rowDate; continue; }
                        row[i] = simpleValue(ctx, t, c.name, c.spec, c.col, r, rowDate);
                    }
                    rows.push(row);
                    r++;
                }
            }
        }
    }
    ctx.info[T] = { combos: cinfo.length, months: months.length, accounts: accounts.filter(Boolean).length };
    return { columns: cols.map(c => c.name), rows };
}

/** Kombinationen der Hauptdimensionen: alle, wenn wenige; sonst jedes Mitglied einmal, dann nach Gewicht (∝ w^0,8) */
function buildCombos(ctx, T, dims, target) {
    const keyOf = idx => idx.map((j, d) => dims[d].values[j]).join("|");
    const total = dims.reduce((p, d) => p * d.values.length, 1);
    const out = new Map();
    if (!dims.length) { return [{ idx: [], key: "alle" }]; }
    if (total <= target) {
        const rec = (d, idx) => { if (d === dims.length) { out.set(keyOf(idx), idx); return; } for (let j = 0; j < dims[d].values.length; j++) { rec(d + 1, [...idx, j]); } };
        rec(0, []);
    } else {
        const rng = createRng(ctx.seed, T, "kombinationen");
        const samplers = dims.map(d => sampler(d.w.map(w => Math.pow(w, 0.8))));
        const draw = () => samplers.map(s => s(rng));
        for (const [d, dim] of dims.entries()) {
            for (let j = 0; j < dim.values.length; j++) {
                for (let a = 0; a < 30; a++) {
                    const idx = draw();
                    idx[d] = j;
                    const k = keyOf(idx);
                    if (!out.has(k)) { out.set(k, idx); break; }
                }
            }
        }
        for (let a = 0; out.size < target && a < target * 50; a++) {
            const idx = draw();
            const k = keyOf(idx);
            if (!out.has(k)) { out.set(k, idx); }
        }
    }
    return [...out.entries()].map(([key, idx]) => ({ key, idx }))
        .sort((a, b) => { for (let d = 0; d < a.idx.length; d++) { if (a.idx[d] !== b.idx[d]) { return a.idx[d] - b.idx[d]; } } return 0; });
}

// ---------------------------------------------------------------- Kontrollwerte

function buildControl(schema, profile, tables, { skipped, calculatedColumns, notes, events }) {
    const byName = new Map(schema.tables.map(t => [t.name, t]));
    const rows = {}, sums = {}, years = {};
    for (const [name, tab] of Object.entries(tables)) {
        const t = byName.get(name);
        rows[name] = tab.rows.length;
        const numIdx = tab.columns.map((c, i) => [c, i]).filter(([c]) => isNumType(t.columns.find(x => x.name === c)?.dataType));
        const s = {};
        for (const [c, i] of numIdx) { let v = 0; for (const r of tab.rows) { if (r[i] != null) { v += r[i]; } } s[c] = round(v, 2); }
        if (numIdx.length) { sums[name] = s; }
        if (t.kind === "fact") {
            const dateI = tab.columns.findIndex(c => profile.tables[name]?.columns[c]?.role === "foreignKey" && profile.tables[profile.tables[name].columns[c].to[0]]?.grain
                && !profile.tables[name].columns[c].offset) ;
            const di = dateI >= 0 ? dateI : tab.columns.findIndex(c => profile.tables[name]?.columns[c]?.role === "date");
            if (di >= 0) {
                const y = {};
                for (const r of tab.rows) {
                    const k = String(r[di] ?? "").slice(0, 4) || "ohne Datum";
                    y[k] ??= Object.fromEntries(numIdx.map(([c]) => [c, 0]));
                    for (const [c, i] of numIdx) { if (r[i] != null) { y[k][c] += r[i]; } }
                }
                for (const k of Object.keys(y)) { for (const c of Object.keys(y[k])) { y[k][c] = round(y[k][c], 2); } }
                years[name] = Object.fromEntries(Object.keys(y).sort().map(k => [k, y[k]]));
            }
        }
    }
    return {
        hinweis: "Synthetische Daten (dwg sandbox), keine echten Werte",
        seed: profile.seed, schema: schemaHash(schema), period: profile.period, locale: profile.locale,
        rows, sums, years, events, skipped, calculatedColumns, notes,
    };
}

// ---------------------------------------------------------------- Schreiben

/** CSV-Feld: Text in Anführungszeichen, wenn nötig; leer = BLANK */
function csvField(v, dataType) {
    if (v == null) { return ""; }
    if (typeof v === "boolean") { return v ? "true" : "false"; }
    if (typeof v === "number") { return Number.isFinite(v) ? String(Object.is(v, -0) ? 0 : v) : ""; }
    let s = String(v);
    if (dataType === "dateTime" && /^\d{4}-\d{2}-\d{2}T00:00:00$/.test(s)) { s = s.slice(0, 10); }
    return /[",\r\n]|^\s|\s$/.test(s) || s === "" ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV aus Kopfzeile und Zeilen (types: Datentyp je Spalte für Datumswerte) */
export function toCsv(header, rows, types = []) {
    const lines = [header.map(h => csvField(h)).join(",")];
    for (const r of rows) { lines.push(r.map((v, i) => csvField(v, types[i])).join(",")); }
    return `${lines.join("\n")}\n`;
}

/** CSV lesen (RFC 4180: Anführungszeichen, verdoppelte Anführungszeichen, Zeilenumbrüche im Feld) → string[][] */
export function parseCsv(text) {
    const out = [];
    let row = [], cur = "", i = 0, quoted = false, wasQuoted = false;
    const s = text.replace(/^\uFEFF/, "");
    const push = () => { row.push(wasQuoted ? cur : cur); cur = ""; wasQuoted = false; };
    while (i < s.length) {
        const c = s[i];
        if (quoted) {
            if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i += 2; continue; } quoted = false; i++; continue; }
            cur += c; i++; continue;
        }
        if (c === '"' && cur === "") { quoted = true; wasQuoted = true; i++; continue; }
        if (c === ",") { push(); i++; continue; }
        if (c === "\r") { i++; continue; }
        if (c === "\n") { push(); out.push(row); row = []; i++; continue; }
        cur += c; i++;
    }
    if (cur !== "" || wasQuoted || row.length) { push(); out.push(row); }
    return out;
}

/**
 * Schreibt den Ausgabeordner: tables/<entity oder name>.csv, data/<name>.json, dataset.mjs, control.json, _Sandbox.csv.
 * @param o.measures  { Name: DAX } nur mit --model (sonst {})
 * @param o.profile   Profil (für Seed und Kennzeichnung)
 * @returns {string[]} geschriebene Dateien relativ zu outDir
 */
export function writeOutput(outDir, result, schema, { measures = {}, profile = null } = {}) {
    const byName = new Map(schema.tables.map(t => [t.name, t]));
    fs.mkdirSync(path.join(outDir, "tables"), { recursive: true });
    fs.mkdirSync(path.join(outDir, "data"), { recursive: true });
    const written = [];
    const write = (rel, text) => { fs.writeFileSync(path.join(outDir, rel), text); written.push(rel.split(path.sep).join("/")); };
    const imports = [], entries = [];
    const usedData = new Set(), usedCsv = new Set();
    let k = 0;
    for (const [name, tab] of Object.entries(result.tables)) {
        const t = byName.get(name);
        const cols = tab.columns.map(c => t.columns.find(x => x.name === c));
        let base = fileBase(t);
        while (usedCsv.has(base.toLowerCase())) { base = `${base}_${++k}`; }
        usedCsv.add(base.toLowerCase());
        write(path.join("tables", `${base}.csv`), toCsv(cols.map(c => c.sourceColumn || c.name), tab.rows, cols.map(c => c.dataType)));
        let d = slug(name) || "tabelle";
        while (usedData.has(d)) { d = `${d}-${++k}`; }
        usedData.add(d);
        write(path.join("data", `${d}.json`), `${JSON.stringify({ columns: tab.columns, rows: tab.rows })}\n`);
        const v = `t${imports.length}`;
        imports.push(`import ${v} from "./data/${d}.json" with { type: "json" };`);
        entries.push(`        ${JSON.stringify(name)}: ${v},`);
    }
    const names = new Set(Object.keys(result.tables));
    const rels = (schema.relationships ?? []).filter(r => r.active !== false && names.has(r.from[0]) && names.has(r.to[0])
        && result.tables[r.from[0]].columns.includes(r.from[1]) && result.tables[r.to[0]].columns.includes(r.to[1]));
    const facts = Object.keys(result.tables).filter(n => byName.get(n)?.kind === "fact");
    const fact = facts.sort((a, b) => result.tables[b].rows.length - result.tables[a].rows.length)[0] ?? Object.keys(result.tables)[0] ?? null;
    const seed = profile?.seed ?? result.control?.seed;
    const dataset = [
        `// Sandbox-Datensatz (dwg sandbox generate): synthetische Daten, keine echten Werte. Seed ${seed}, Schema ${schemaHash(schema)}.`,
        "// Format wie app/test/datasets/showcase.mjs: Tabellen mit Modellnamen, Zeilen als JSON, Beziehungen, Measures (nur mit --model).",
        ...imports,
        "",
        "export const model = {",
        `    fact: ${JSON.stringify(fact)},`,
        "    tables: {",
        ...entries,
        "    },",
        "    relationships: [",
        ...rels.map(r => `        { from: ${JSON.stringify(r.from)}, to: ${JSON.stringify(r.to)} },`),
        "    ],",
        `    measures: ${JSON.stringify(measures ?? {}, null, 4).replace(/\n/g, "\n    ")},`,
        "};",
        "",
    ].join("\n");
    write("dataset.mjs", dataset);
    write("control.json", `${JSON.stringify(result.control, null, 2)}\n`);
    const hint = (profile?.locale ?? result.control?.locale) === "en" ? "Synthetic data (dwg sandbox), not real values" : "Synthetische Daten (dwg sandbox), keine echten Werte";
    write("_Sandbox.csv", toCsv(["Hinweis", "Seed", "Schema"], [[hint, seed, schemaHash(schema)]]));
    return written;
}
