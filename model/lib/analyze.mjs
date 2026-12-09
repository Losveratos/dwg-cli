// Gemeinsame Analyse für dwg model check und scaffold: Datumstabelle, Szenario-Familien je Kennzahl, Sortierspalten,
// Kontendimensionen und Kennzahl-Dimension. Rein lesend, ohne Daten (nur TMDL).
import { parseMeasureName, COLUMN_RULES, LEVEL_RX } from "../../templates/lib/suggest.mjs";
import { scenarioAliases } from "../../notation/lib/source.mjs";
import { allMeasures, neighbours } from "./read.mjs";

export const SCENARIOS = ["AC", "PY", "PL", "FC"];
const ALIASES = scenarioAliases();

// ---- Datum

const DATE_TABLE_RX = /kalend|calend|date|datum|zeit|time|dim[\s_-]*date/i;
const DATE_COL_RX = /^(datum|date|tag|day[\s_]*date)$/i;
const MONTH_NAME_RX = /^(monatsname|month[\s_]*name|monat[\s_]*name|monat[\s_]*text)$/i;
const MONTH_NO_RX = /^(monat|month|monatsnummer|monat[\s_]*nr|month[\s_]*(no|nr|number|num))$/i;
const YEAR_RX = /^(jahr|year|kalenderjahr|calendar[\s_]*year)$/i;
const PERIOD_RX = /^(periode|period|jahr[\s_-]*monat|year[\s_-]*month(?:[\s_-]*(?:name|number|key))?|start[\s_]*of[\s_]*month|monatsanfang|monatsbeginn)$/i;
const FLAG_RX = /^(ist|is[\s_]*actual|ist[\s_-]*monat|ist[\s_-]*flag|actual|hat[\s_]*ist|is[\s_]*ist|istmonat)$/i;
const LAST_ACTUAL_RX = /letzte[rs]?[\s_-]*ist|last[\s_]*actual|ist[\s_-]*bis|ist[\s_-]*stichtag/i;

const isDateType = c => c.dataType === "dateTime" || (!c.dataType && /dd|yyyy|general date|short date|long date/i.test(c.formatString ?? "") && !/mmm|hh/i.test(c.formatString ?? ""));

/** Datumsspalte einer Tabelle: Schlüssel vom Typ Datum vor „Datum“/„Date“ vor irgendeiner Datumsspalte */
function dateColumnOf(t) {
    const cols = [...t.columns.values()];
    return cols.find(c => c.isKey && (isDateType(c) || DATE_COL_RX.test(c.name)))
        ?? cols.find(c => DATE_COL_RX.test(c.name) && (isDateType(c) || !c.dataType))
        ?? (DATE_TABLE_RX.test(t.name) ? cols.find(isDateType) : null) ?? null;
}

/**
 * Datumstabelle: markiert (dataCategory Time) oder Kandidat (Name wie Kalender/Date mit Datumsspalte, oder Ziel einer
 * Beziehung über eine Datumsspalte).
 * @returns {{ table, dateCol, marked, keyOk, monthName, monthNo, year, period, flag, lastActual, candidates: string[] } | null}
 */
export function dateTableOf(model) {
    const tables = [...model.tables.values()].filter(t => !t.calculationGroup);
    const marked = tables.filter(t => /^time$/i.test(t.dataCategory ?? ""));
    let pick = marked[0] ?? null;
    const candidates = [];
    if (!pick) {
        for (const t of tables) {
            const dc = dateColumnOf(t);
            if (!dc) { continue; }
            const target = model.relationships.some(r => r.to[0] === t.name && r.to[1] === dc.name);
            if (DATE_TABLE_RX.test(t.name) && t.measures.size <= 2 || target && t.measures.size === 0) { candidates.push(t.name); }
        }
        pick = candidates.length ? model.tables.get(candidates[0]) : null;
    }
    if (!pick) { return null; }
    const cols = [...pick.columns.values()];
    const dateCol = dateColumnOf(pick);
    const flag = cols.find(c => FLAG_RX.test(c.name) && (c.dataType === "boolean" || !c.dataType)) ?? null;
    // Grenze „bis Ist“ als Datum: Name mit Tag/Datum oder Datumsformat (ein Measure mit Monatsnummer taugt nicht)
    const lastActual = allMeasures(model).find(m => LAST_ACTUAL_RX.test(m.name) && (/tag|datum|date|day/i.test(m.name) || /dd|yyyy|date/i.test(m.formatString ?? ""))) ?? null;
    return {
        table: pick.name, marked: marked.includes(pick), dateCol: dateCol?.name ?? null, keyOk: Boolean(dateCol?.isKey),
        monthName: cols.find(c => MONTH_NAME_RX.test(c.name)) ?? null,
        monthNo: cols.find(c => MONTH_NO_RX.test(c.name) && c.dataType !== "string") ?? null,
        year: cols.find(c => YEAR_RX.test(c.name)) ?? null,
        period: cols.find(c => PERIOD_RX.test(c.name)) ?? null,
        flag, lastActual,
        candidates: candidates.length ? candidates : marked.map(t => t.name),
        alsoMarked: marked.slice(1).map(t => t.name),
    };
}

/** Datumsspalten in Faktentabellen (Tabellen mit Measures oder Beziehungen ins Datum) für eine neue Datumstabelle */
export function factDateColumns(model) {
    const out = [];
    for (const t of model.tables.values()) {
        if (t.calculationGroup || DATE_TABLE_RX.test(t.name) && t.measures.size === 0) { continue; }
        for (const c of t.columns.values()) { if (isDateType(c) && DATE_COL_RX.test(c.name)) { out.push([t.name, c.name]); } }
    }
    return out;
}

// ---- Szenario-Familien

/** Name zerlegen; „ΔPY“ und „Δ PY“ gleich behandeln */
export function slotOf(name) {
    const p = parseMeasureName(name.replace(/Δ\s*/g, " Δ "));
    if (p.scen === "MIX" || p.scen === "BM") { return { ...p, slot: null }; }
    const scen = p.scen ?? "AC";
    if (p.delta) { return { ...p, slot: p.scen === "PY" || p.scen === "PL" || p.scen === "FC" ? `D${p.scen}${/%/.test(name) ? "%" : ""}` : null }; }
    const other = p.variants.filter(v => v !== "bisist");
    if (other.length) { return { ...p, slot: null }; }
    const bis = p.variants.includes("bisist");
    if (p.fy && !bis) { return { ...p, slot: scen === "PL" || scen === "FC" ? `${scen} FY` : null }; }
    if (bis && !p.fy) { return { ...p, slot: scen === "PY" || scen === "PL" ? `${scen} bis Ist` : null }; }
    return { ...p, slot: bis || p.fy ? null : scen };
}

export const SLOTS = ["AC", "PY", "PL", "FC", "PY bis Ist", "PL bis Ist", "PL FY", "FC FY", "DPY", "DPL", "DPY%", "DPL%"];

/** Token-Stil des Modells: welches Wort steht für AC, PY, PL, FC (am häufigsten), Standard die IBCS-Kürzel */
export function tokenStyle(model) {
    const count = {};
    for (const m of allMeasures(model)) {
        for (const w of m.name.replace(/Δ/g, " ").split(/[\s_\-/()]+/)) {
            const scen = Object.entries(ALIASES).find(([, as]) => as.includes(w.toLowerCase()))?.[0];
            if (scen && SCENARIOS.includes(scen)) { (count[scen] ??= {})[w] = (count[scen][w] ?? 0) + 1; }
        }
    }
    return Object.fromEntries(SCENARIOS.map(s => [s, Object.entries(count[s] ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0] ?? s]));
}

/** Wort eines Szenarios im Namen finden (Groß-/Kleinschreibung egal), sonst null */
export function scenarioWord(name, scen) {
    for (const w of name.split(/[\s_\-/()]+/)) { if (ALIASES[scen].includes(w.toLowerCase())) { return w; } }
    return null;
}

/** Bestände (Stand am Stichtag): kein „bis Ist“ und kein Gesamtjahr */
const STOCK_RX = /bilanz|balance|bestand|stock|liquidit|stichtag|kasse/i;
const GUV_RX = /^(guv|g&v|p&l|pnl|gewinn|ergebnisrechnung|income|bilanz|balance|cash|cashflow|bestand|stock|liquidit)/i;

/**
 * Familien je Stamm: { stem, label, table, ac, slots: { AC: measure, PY: …, "PL bis Ist": … }, scenarios: Set, perAccount }
 * Familie = Stamm mit Ist-Kennzahl. perAccount: GuV/Bilanz/Cashflow je Konto (fürs P&L-Visual, keine KPI-Karte).
 */
export function families(model) {
    const by = new Map();
    for (const m of allMeasures(model)) {
        const s = slotOf(m.name);
        // Platzhalter der Kennzahl-Gruppe (BLANK ()) sind keine Kennzahl
        // Datums-Measures (Letzter Ist-Tag, Today) auch nicht
        if (!s.slot || /^\s*BLANK\s*\(\s*\)\s*$/i.test(m.expr) || /dd|yyyy|general date/i.test(m.formatString ?? "")) { continue; }
        const e = by.get(s.stem) ?? { stem: s.stem, slots: {} };
        if (!e.slots[s.slot]) { e.slots[s.slot] = m; }
        by.set(s.stem, e);
    }
    const out = [];
    for (const e of by.values()) {
        const ac = e.slots.AC;
        if (!ac) { continue; }
        const word = scenarioWord(ac.name, "AC");
        const label = (word ? ac.name.replace(new RegExp(`(^|[\\s_])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s_])`), "$1") : ac.name).replace(/\s{2,}/g, " ").trim();
        const scenarios = new Set(SCENARIOS.filter(s => e.slots[s]));
        out.push({ stem: e.stem, label, table: ac.table, ac, word, slots: e.slots, scenarios, perAccount: GUV_RX.test(e.stem), stock: STOCK_RX.test(e.stem), isRatio: /%/.test(ac.formatString ?? "") || /%|quote|marge|rate|ratio/i.test(ac.name) });
    }
    return out.sort((a, b) => b.scenarios.size - a.scenarios.size || Number(a.perAccount) - Number(b.perAccount) || a.label.localeCompare(b.label));
}

// ---- Sortierspalten

const SORT_NAME_RX = /(sort|sortierung|reihenfolge|order|ordinal|rang|rank)$/i;
const ID_RX = /(^|[\s_])(key|nr|no|id)$|id$/i;
const CATEGORY_RX = /region|kanal|channel|land|country|produkt|product|kunde|customer|sorte|kategorie|category|segment|markt|market|sparte|bereich|division|gruppe|group|linie|line|typ|type|klasse|class|stufe|status|phase/i;

/** mögliche Sortierspalte zu einer Spalte im selben Tisch */
export function siblingSort(t, col) {
    const n = col.name;
    for (const cand of [`${n} Sort`, `${n}Sort`, `${n}_Sort`, `${n} Sortierung`, `${n} Reihenfolge`, `${n} Order`, `${n}Order`, `Sort ${n}`, `${n} Nr`, `${n}Nr`, `${n} Rang`]) {
        const c = [...t.columns.values()].find(x => x.name.toLowerCase() === cand.toLowerCase());
        if (c && c.name !== n && c.dataType !== "string") { return c; }
    }
    return null;
}

/**
 * Kategorie-Spalten in Dimensionen: { set: [{table, col, sortBy}], missing: [{table, col, sibling}], plain: [{table, col}] }
 * set = hat Sortierspalte, missing = Sortierspalte da, aber nicht gesetzt, plain = alphabetisch ohne Kandidat.
 */
export function sortColumns(model, { skipTables = [] } = {}) {
    const skip = new Set(skipTables);
    const dims = new Set(model.relationships.map(r => r.to[0]));
    const out = { set: [], missing: [], plain: [] };
    for (const t of model.tables.values()) {
        if (skip.has(t.name) || t.calculationGroup || t.isHidden || /^time$/i.test(t.dataCategory ?? "")) { continue; }
        // Dimensionen: Ziel einer Beziehung; ohne Beziehungen alle Tabellen ohne Measures
        if (dims.size ? !dims.has(t.name) : t.measures.size) { continue; }
        for (const c of t.columns.values()) {
            if (c.isHidden || (c.dataType && c.dataType !== "string") || ID_RX.test(c.name) || SORT_NAME_RX.test(c.name) || LEVEL_RX.test(c.name)) { continue; }
            if (Object.values(COLUMN_RULES).some(rx => rx.test(c.name))) { continue; }
            if (c.sortBy) { out.set.push({ table: t.name, col: c.name, sortBy: c.sortBy }); continue; }
            const sib = siblingSort(t, c);
            if (sib) { out.missing.push({ table: t.name, col: c.name, sibling: sib.name }); continue; }
            if (CATEGORY_RX.test(c.name)) { out.plain.push({ table: t.name, col: c.name }); }
        }
    }
    return out;
}

// ---- Kontendimension

/** P&L-Spalten des Visuals: Rolle → Spaltenname im Gerüst */
export const PNL_COLUMNS = [
    { role: "account", name: "KontoID", need: "required", label: "Konto-ID" },
    { role: "accountName", name: "Konto", need: "optional", label: "Kontoname" },
    { role: "parent", name: "ParentID", need: "optional", label: "Eltern-Konto" },
    { role: "sortOrder", name: "SortOrder", need: "required", label: "Sortierung" },
    { role: "rowType", name: "RowType", need: "required", label: "Zeilentyp" },
    { role: "formulaDef", name: "FormulaDef", need: "required", label: "Formel" },
    { role: "signConvention", name: "SignConvention", need: "required", label: "Vorzeichen" },
    { role: "displayInvert", name: "DisplayInvert", need: "required", label: "Anzeige umkehren" },
    { role: "varianceInvert", name: "VarianceInvert", need: "required", label: "Abweichung umkehren" },
    { role: "comment", name: "Kommentar", need: "optional", label: "Kommentar" },
];

/**
 * Kontentabellen: Tabellen mit Ebenen L1..Ln oder Konto-ID und Zeilentyp.
 * @returns {{ table, levels: string[], found: {role: col}, missing: string[], levelSort: {col, sortBy}[], linked: string[], score }[]}
 */
export function accountTables(model) {
    const out = [];
    for (const t of model.tables.values()) {
        if (t.calculationGroup) { continue; }
        const cols = [...t.columns.values()];
        const levels = cols.map(c => ({ c, m: LEVEL_RX.exec(c.name) })).filter(x => x.m).sort((a, b) => Number(a.m[1]) - Number(b.m[1])).map(x => x.c);
        const found = {};
        for (const p of PNL_COLUMNS) {
            const c = cols.find(x => COLUMN_RULES[p.role]?.test(x.name));
            if (c) { found[p.role] = c.name; }
        }
        const accountish = found.account || /konto|account|kostenart|position/i.test(t.name);
        if (!levels.length && !(found.account && found.rowType) && !(accountish && found.sortOrder)) { continue; }
        const missing = PNL_COLUMNS.filter(p => p.need === "required" && !found[p.role]).map(p => p.name);
        const linked = neighbours(model, t.name).filter(n => (model.tables.get(n)?.measures.size ?? 0) > 0);
        const levelSort = levels.map(c => ({ col: c.name, sortBy: c.sortBy }));
        out.push({ table: t.name, levels: levels.map(c => c.name), found, missing, levelSort, linked,
            score: levels.length * 3 + Object.keys(found).length * 2 + (linked.length ? 5 : 0) });
    }
    return out.sort((a, b) => b.score - a.score || a.table.localeCompare(b.table));
}

// ---- Kennzahl-Dimension

const KPI_COL_RX = /^(kennzahl|kennzahlen|kpi|kpis|metric|metrics|measure|kpi[\s_]*name|kennzahl[\s_]*name)$/i;

/** { calcGroups: [{table, column, items}], tables: [{table, column, sortBy, used}], fieldParams: [table] } */
export function kpiDimensions(model) {
    const calcGroups = [], tables = [], fieldParams = [];
    const exprs = allMeasures(model).map(m => m.expr).join("\n");
    for (const t of model.tables.values()) {
        if (t.calculationGroup) {
            const col = [...t.columns.values()].find(c => c.dataType === "string" || !c.dataType && !/ordinal/i.test(c.name));
            calcGroups.push({ table: t.name, column: col?.name ?? t.name, items: t.calculationGroup.items.map(i => i.name), precedence: t.calculationGroup.precedence });
            continue;
        }
        const cols = [...t.columns.values()];
        if (cols.some(c => /felder$|fields$/i.test(c.name)) && cols.some(c => /reihenfolge$|order$/i.test(c.name))) { fieldParams.push(t.name); continue; }
        for (const c of cols) {
            if (!KPI_COL_RX.test(c.name)) { continue; }
            const quoted = new RegExp(`'?${t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'?\\s*\\[${c.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]`, "i");
            tables.push({ table: t.name, column: c.name, sortBy: c.sortBy, used: quoted.test(exprs) });
        }
    }
    return { calcGroups, tables, fieldParams };
}
