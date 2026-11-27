// Notationsquelle der CLI (docs/notation.md, 2.1 bis 2.3): notation/notation.json und der Spec-Block `notation`.
// Vorrang je Feld: notation.json < spec.notation < pages[i].notation. Kacheln steuern nur über `measure` und `objects`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const NOTATION_FILE = path.resolve(HERE, "../notation.json");

const isObject = v => v != null && typeof v === "object" && !Array.isArray(v);

/** Die Notation wirkt nur mit specVersion 2 oder einem notation-Block (Entscheidung 1) */
export function isNotationSpec(spec) {
    return Boolean(spec && typeof spec === "object" &&
        (spec.specVersion === 2 || (spec.notation != null && typeof spec.notation === "object" && !Array.isArray(spec.notation))));
}

function deepFreeze(o) {
    if (o && typeof o === "object" && !Object.isFrozen(o)) {
        Object.freeze(o);
        for (const v of Object.values(o)) { deepFreeze(v); }
    }
    return o;
}

let cached = null;
/** notation/notation.json, einmal gelesen und eingefroren (Aufrufer kopieren, bevor sie ändern) */
export function loadNotation() {
    cached ??= deepFreeze(JSON.parse(fs.readFileSync(NOTATION_FILE, "utf8")));
    return cached;
}

/** Szenario-Aliasse je Kürzel ({ AC: ["ac", "ist", …], … }), eine Wahrheit für parseMeasureName und die Regeln */
export function scenarioAliases(notation = loadNotation()) {
    return Object.fromEntries(Object.entries(notation.scenarios).map(([k, v]) => [k, [...v.aliases]]));
}

/** Zulässiges Szenario-Paar (scenarioPairs) für eine Menge von Kürzeln, in der Reihenfolge aus notation.json, sonst null */
export function scenarioPair(scens, notation = loadNotation()) {
    const set = new Set(scens);
    if (set.size !== 2) { return null; }
    const hit = notation.scenarioPairs.find(p => p.length === 2 && p.every(s => set.has(s)));
    return hit ? [...hit] : null;
}

/** Felder des Spec-Blocks notation (Konzept 2.3); pages[].notation trägt dieselben */
export const NOTATION_FIELDS = ["entity", "currency", "terms", "colors", "scaling", "scale", "waive"];
/** Hausfarben der Szenarien in notation.colors (ChartKitchen colors.actualColor, previousYearColor, planColor) */
export const SCENARIO_COLORS = ["AC", "PY", "PL"];
/** Werte von notation.scaling und notation.scale */
export const SCALING = ["auto", "k", "m", "b"];
export const SCALE_MODES = ["page", "off"];
/** Felder des Kachelfelds measure (Konzept 2.4) und ihre Werte */
export const MEASURE_FIELDS = ["unit", "kind", "good", "scaleGroup"];
export const KINDS = ["flow", "stock", "ratio"];
export const GOODS = ["up", "down", "neutral"];
/** Szenarien mit Hausbegriff im Visual (labels.labelAc … labelFc, beide Visuals) */
export const TERM_SCENARIOS = ["AC", "PY", "PL", "FC"];

const HEX_RX = /^#[0-9a-fA-F]{6}$/;
const CODE_RX = /^[A-Z][A-Z0-9_]*$/;
const list = a => a.map(v => `„${v}“`).join(", ");

/** Ein notation-Block (Spec oder Seite) gegen Konzept 2.3: Felder und Werte */
function blockProblems(n, at, notation) {
    if (!isObject(n)) { return [`${at}: notation muss ein Objekt sein ({ "entity", "currency", "terms", … }).`]; }
    const problems = [];
    for (const k of Object.keys(n)) {
        if (!NOTATION_FIELDS.includes(k)) { problems.push(`${at}: Feld „${k}“ gibt es in notation nicht (${NOTATION_FIELDS.join(", ")}).`); }
    }
    if (n.entity !== undefined && (typeof n.entity !== "string" || !n.entity.trim())) { problems.push(`${at}: entity muss ein Text sein (berichtende Einheit, Titelzeile „wer“).`); }
    if (n.currency !== undefined && (typeof n.currency !== "string" || !/^[A-Z]{3}$/.test(n.currency))) {
        problems.push(`${at}: currency „${n.currency}“ ist kein ISO-Code wie EUR oder USD.`);
    }
    if (n.terms !== undefined) {
        if (!isObject(n.terms)) { problems.push(`${at}: terms muss ein Objekt sein, z. B. { "AC": "Ist", "PL": "Budget" }.`); }
        else {
            for (const [k, v] of Object.entries(n.terms)) {
                if (!notation.scenarios[k]) { problems.push(`${at}: terms.${k}: Szenario gibt es nicht (${Object.keys(notation.scenarios).join(", ")}).`); }
                // Benchmark hat in keinem Visual eine Eigenschaft für den Hausbegriff (nur labelAc, labelPy, labelPl, labelFc)
                else if (!TERM_SCENARIOS.includes(k)) { problems.push(`${at}: terms.${k}: dafür gibt es im Visual keinen Hausbegriff (nur ${TERM_SCENARIOS.join(", ")}).`); }
                else if (typeof v !== "string" || !v.trim()) { problems.push(`${at}: terms.${k} muss ein Text sein.`); }
            }
        }
    }
    if (n.colors !== undefined) {
        if (!isObject(n.colors)) { problems.push(`${at}: colors muss ein Objekt sein ({ "preset": "blueOrange" } oder { "good": "#…", "bad": "#…" }).`); }
        else {
            const presets = Object.keys(notation.colors.presets);
            for (const [k, v] of Object.entries(n.colors)) {
                if (k === "preset") { if (!presets.includes(v)) { problems.push(`${at}: colors.preset „${v}“ gibt es nicht (${list(presets)}).`); } }
                else if (k === "good" || k === "bad" || SCENARIO_COLORS.includes(k)) {
                    if (typeof v !== "string" || !HEX_RX.test(v)) { problems.push(`${at}: colors.${k} „${v}“ ist keine Farbe wie #1E8F9E.`); }
                }
                else { problems.push(`${at}: colors.${k} gibt es nicht (preset, good, bad, ${SCENARIO_COLORS.join(", ")}).`); }
            }
            if (n.colors.preset !== undefined && (n.colors.good !== undefined || n.colors.bad !== undefined)) {
                problems.push(`${at}: colors hat preset und good/bad zugleich (eins von beiden).`);
            }
        }
    }
    if (n.scaling !== undefined && !SCALING.includes(n.scaling)) { problems.push(`${at}: scaling „${n.scaling}“ gibt es nicht (${list(SCALING)}).`); }
    if (n.scale !== undefined && !SCALE_MODES.includes(n.scale)) { problems.push(`${at}: scale „${n.scale}“ gibt es nicht (${list(SCALE_MODES)}).`); }
    if (n.waive !== undefined) {
        if (!Array.isArray(n.waive)) { problems.push(`${at}: waive muss eine Liste sein ([{ "rule", "reason", "page"?, "tile"? }]).`); }
        else {
            n.waive.forEach((w, i) => {
                const wat = `${at}, waive ${i + 1}`;
                if (!isObject(w)) { problems.push(`${wat}: erwartet { "rule": "CODE", "reason": "Begründung" }.`); return; }
                for (const k of Object.keys(w)) { if (!["rule", "reason", "page", "tile"].includes(k)) { problems.push(`${wat}: Feld „${k}“ gibt es nicht (rule, reason, page, tile).`); } }
                if (typeof w.rule !== "string" || !CODE_RX.test(w.rule)) { problems.push(`${wat}: rule fehlt (Regelcode wie SCALE_MIXED).`); }
                if (typeof w.reason !== "string" || !w.reason.trim()) { problems.push(`${wat}: reason fehlt (eine Ausnahme braucht eine Begründung).`); }
                for (const k of ["page", "tile"]) {
                    if (w[k] !== undefined && (typeof w[k] !== "string" || !w[k])) { problems.push(`${wat}: ${k} muss ein Text sein.`); }
                }
            });
        }
    }
    return problems;
}

/** Kachelfeld measure gegen Konzept 2.4 */
function measureProblems(m, at) {
    if (!isObject(m)) { return [`${at}: measure muss ein Objekt sein ({ "unit", "kind", "good", "scaleGroup" }).`]; }
    const problems = [];
    for (const k of Object.keys(m)) { if (!MEASURE_FIELDS.includes(k)) { problems.push(`${at}: measure.${k} gibt es nicht (${MEASURE_FIELDS.join(", ")}).`); } }
    if (m.unit !== undefined && (typeof m.unit !== "string" || !m.unit.trim())) { problems.push(`${at}: measure.unit muss ein Text sein (EUR, %, Stk …).`); }
    if (m.kind !== undefined && !KINDS.includes(m.kind)) { problems.push(`${at}: measure.kind „${m.kind}“ gibt es nicht (${list(KINDS)}).`); }
    if (m.good !== undefined && !GOODS.includes(m.good)) { problems.push(`${at}: measure.good „${m.good}“ gibt es nicht (${list(GOODS)}).`); }
    if (m.scaleGroup !== undefined && m.scaleGroup !== false && (typeof m.scaleGroup !== "string" || !m.scaleGroup.trim())) {
        problems.push(`${at}: measure.scaleGroup muss ein Name oder false sein.`);
    }
    return problems;
}

/**
 * Notationsfelder einer Spec prüfen (für specProblems in app/lib/app.mjs): specVersion, notation, pages[].notation,
 * tiles[].measure. Specs ohne diese Felder ergeben keine Meldung.
 */
export function notationProblems(spec) {
    if (!isObject(spec)) { return []; }
    const notation = loadNotation();
    const problems = [];
    if (spec.specVersion !== undefined && spec.specVersion !== 1 && spec.specVersion !== 2) {
        problems.push(`specVersion „${spec.specVersion}“ gibt es nicht (1 oder 2).`);
    }
    if (spec.notation !== undefined) { problems.push(...blockProblems(spec.notation, "notation", notation)); }
    for (const [pi, page] of (Array.isArray(spec.pages) ? spec.pages : []).entries()) {
        if (!isObject(page)) { continue; }
        const at = typeof page.name === "string" && page.name ? `Seite „${page.name}“` : `Seite ${pi + 1}`;
        if (page.notation !== undefined) { problems.push(...blockProblems(page.notation, `${at}, notation`, notation)); }
        for (const [ti, t] of (Array.isArray(page.tiles) ? page.tiles : []).entries()) {
            if (!isObject(t) || t.measure === undefined) { continue; }
            problems.push(...measureProblems(t.measure, `${at}, Kachel ${typeof t.id === "string" && t.id ? t.id : ti + 1}`));
        }
    }
    return problems;
}

/**
 * Notation einer Seite (pageIndex) oder der ganzen Spec (pageIndex null): notation.json, darüber spec.notation, darüber
 * pages[pageIndex].notation, je Feld (terms und colors je Schlüssel). Ergebnis:
 *   - alles aus notation.json (scenarios, scenarioPairs, numbers, title, time, widths, costTokens)
 *   - entity, currency (null, wenn nicht gesetzt), terms (je Szenario, Standard das Kürzel), scaling ("auto"),
 *     scale ("page"), waive (Spec und Seite zusammen; Einträge der Seite gelten für diese Seite)
 *   - houseColors: nur was Spec oder Seite setzen ({ preset?, good?, bad?, AC?, PY?, PL? }), daraus schreibt applyNotation Objekte
 *   - colors: Palette aus notation.json, good/bad nach preset bzw. houseColors, AC/PY/PL nach houseColors
 */
export function resolveNotation(spec, pageIndex = null) {
    const base = loadNotation();
    const own = isObject(spec?.notation) ? spec.notation : {};
    const page = pageIndex != null && Array.isArray(spec?.pages) ? spec.pages[pageIndex] : null;
    const pn = isObject(page?.notation) ? page.notation : {};
    // ungültige Werte (meldet notationProblems) zählen als nicht gesetzt, auch bei direktem Aufruf ohne checkSpec
    const pick = (key, valid) => [pn[key], own[key]].find(v => v !== undefined && valid(v));
    const terms = Object.fromEntries(Object.entries(base.scenarios).map(([k, v]) => [k, v.label]));
    for (const src of [own.terms, pn.terms]) {
        for (const [k, v] of Object.entries(isObject(src) ? src : {})) {
            if (terms[k] !== undefined && typeof v === "string" && v.trim()) { terms[k] = v.trim(); }
        }
    }
    const houseColors = {};
    const okPreset = v => typeof v === "string" && Object.hasOwn(base.colors.presets, v);
    const okHex = v => typeof v === "string" && HEX_RX.test(v);
    for (const src of [own.colors, pn.colors]) {
        if (!isObject(src)) { continue; }
        // ein Preset der Seite ersetzt Hex-Farben der Spec und umgekehrt (eine Quelle je Ebene)
        if (okPreset(src.preset)) { delete houseColors.good; delete houseColors.bad; houseColors.preset = src.preset; }
        if (okHex(src.good) || okHex(src.bad)) { delete houseColors.preset; }
        for (const k of ["good", "bad", ...SCENARIO_COLORS]) { if (okHex(src[k])) { houseColors[k] = src[k]; } }
    }
    const colors = JSON.parse(JSON.stringify(base.colors));
    const preset = houseColors.preset ? base.colors.presets[houseColors.preset] : null;
    if (preset) { Object.assign(colors, preset); }
    for (const k of ["good", "bad", ...SCENARIO_COLORS]) { if (houseColors[k]) { colors[k] = houseColors[k]; } }
    const waive = [
        ...(Array.isArray(own.waive) ? own.waive : []),
        ...(Array.isArray(pn.waive) ? pn.waive.map(w => (isObject(w) && w.page == null && page?.name ? { ...w, page: page.name } : w)) : []),
    ];
    return {
        ...JSON.parse(JSON.stringify(base)),
        colors,
        houseColors,
        entity: pick("entity", v => typeof v === "string" && v.trim() !== "")?.trim() ?? null,
        currency: pick("currency", v => typeof v === "string" && /^[A-Z]{3}$/.test(v)) ?? null,
        terms,
        scaling: pick("scaling", v => SCALING.includes(v)) ?? "auto",
        scale: pick("scale", v => SCALE_MODES.includes(v)) ?? "page",
        waive,
    };
}
