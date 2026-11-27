// Einheit, Art und Wertungsrichtung einer Kennzahl (docs/notation.md, 2.4). Rein, ohne Dateizugriffe.
// Einheit (erste Quelle gewinnt): measure.unit der Kachel, Formatstring des AC-Measures (Kachel-formats vor dem
// Modell, wie tileFormats in app/lib/app.mjs), Rohname des AC-Measures, sonst unbekannt (null).
import { parseRef, resolveField } from "../../pbip/lib/tmdl.mjs";
import { loadNotation } from "./source.mjs";

/** Rolle der Ist-Kennzahl je Visual */
export const AC_ROLE = { chartkitchen: "actual", pnl: "ac" };

/** Währungszeichen mit eindeutigem Code; `$` und `¥` sind mehrdeutig (USD, CAD, AUD …; JPY, CNY) */
const SYMBOL = { "€": "EUR", "£": "GBP" };
/** Gebietsschema-Code `[$$-409]`: Zeichen plus Gebietsschema (LCID hex) → Code */
const LOCALE_CURRENCY = { "$-409": "USD", "$-1009": "CAD", "$-c09": "AUD", "$-1409": "NZD", "$-2809": "USD", "¥-411": "JPY", "¥-804": "CNY" };
const ISO = /^[A-Z]{3}$/;

/** Literale eines Formatstrings: "…" in Anführungszeichen und mit \ maskierte Zeichen; Rest ohne Literale */
function splitFormat(fmt) {
    const literals = [];
    let rest = "";
    for (let i = 0; i < fmt.length; i++) {
        const c = fmt[i];
        if (c === '"') {
            const j = fmt.indexOf('"', i + 1);
            literals.push(fmt.slice(i + 1, j < 0 ? fmt.length : j));
            i = j < 0 ? fmt.length : j;
        } else if (c === "\\" && i + 1 < fmt.length) {
            literals.push(fmt[++i]);
        } else { rest += c; }
    }
    return { literals, rest };
}

/** Einheitentext normalisieren: „ Stk.“ → „Stk“ (wie measure.unit), Leerzeichen weg */
const cleanUnit = s => s.trim().replace(/^([A-Za-zÄÖÜäöüß]+)\.$/, "$1");

/**
 * Einheit aus einem Formatstring (Konzept 2.4, Schritt 1).
 *   `#,##0 "EUR"` → EUR; `[$€-407]`, `€` → EUR; `£` → GBP; `[$$-409]` → USD; `$` allein → `currency` oder unbekannt
 *   (ambiguous); `%` → %; andere Literale (`" Stk."`, `" hl"`, `"°C"`) → dieser Text; `#,##0`, `0.0`, Datum → null.
 * @returns {{ unit: string|null, ambiguous: boolean }}
 */
export function unitFromFormat(fmt, currency = null) {
    if (typeof fmt !== "string" || !fmt.trim()) { return { unit: null, ambiguous: false }; }
    const { literals, rest } = splitFormat(fmt);
    const texts = literals.map(s => s.trim()).filter(Boolean);
    // 1. Währungscode als Literal, auch mit Größenordnung davor („Mio. EUR“)
    for (const t of texts) {
        const code = t.split(/\s+/).find(w => ISO.test(w));
        if (code) { return { unit: code, ambiguous: false }; }
    }
    // 2. Gebietsschema-Code [$<Zeichen oder Code>-<LCID>]
    let ambiguous = false;
    for (const m of rest.matchAll(/\[\$([^\]-]*)(?:-([0-9A-Fa-f]+))?\]/g)) {
        const sym = m[1].trim();
        if (ISO.test(sym)) { return { unit: sym, ambiguous: false }; }
        if (SYMBOL[sym]) { return { unit: SYMBOL[sym], ambiguous: false }; }
        const code = LOCALE_CURRENCY[`${sym}-${(m[2] ?? "").toLowerCase()}`];
        if (code) { return { unit: code, ambiguous: false }; }
        if (sym === "$" || sym === "¥") { ambiguous = true; }
    }
    const plain = rest.replace(/\[[^\]]*\]/g, "");
    // 3. Währungszeichen im Format oder als Literal
    for (const s of [plain, ...texts]) {
        for (const [sym, code] of Object.entries(SYMBOL)) { if (s.includes(sym)) { return { unit: code, ambiguous: false }; } }
        if (/[$¥]/.test(s)) { ambiguous = true; }
    }
    if (ambiguous) { return currency ? { unit: currency, ambiguous: false } : { unit: null, ambiguous: true }; }
    // 4. Prozent, dann andere Literale
    if (plain.includes("%") || texts.includes("%")) { return { unit: "%", ambiguous: false }; }
    // die Einheit steht hinten: "ca. "#,##0" Stk." ergibt Stk
    const other = texts.findLast(t => /[A-Za-zÄÖÜäöüß°²³]/.test(t));
    return { unit: other ? cleanUnit(other) : null, ambiguous: false };
}

/**
 * Einheit aus dem Rohnamen des AC-Measures (Konzept 2.4, Schritt 2; nicht parseMeasureName, das €, $, £, # verwirft):
 * `%`, Quote, Marge → %; führendes € → EUR; #, Anzahl → Stk; sonst null.
 */
export function unitFromName(name) {
    if (typeof name !== "string") { return null; }
    const n = name.trim();
    if (/%|quote|marge/i.test(n)) { return "%"; }
    if (n.startsWith("€")) { return "EUR"; }
    if (/^#|(^|[^a-zäöüß])anzahl/i.test(n)) { return "Stk"; }
    return null;
}

const sameField = (a, b) => Boolean(a && b && a.name === b.name && (!a.table || !b.table || a.table === b.table));
const tryParse = r => { try { return parseRef(r); } catch { return null; } };

/**
 * AC-Measure einer Kachel: Referenz, Rohname und Formatstring (Kachel-formats unter `[actual]`/`[ac]` oder dem Measure
 * gehen vor, dann das Modell; dynamische Formatstrings zählen nicht, die App kann sie nicht auswerten).
 * @returns {{ ref: string|null, name: string|null, format: string|null }}
 */
export function acMeasure(tile, model) {
    const role = AC_ROLE[tile?.visual] ?? "actual";
    const ref = [].concat(tile?.bindings?.[role] ?? [])[0];
    if (typeof ref !== "string") { return { ref: null, name: null, format: null }; }
    const parsed = tryParse(ref);
    const own = tile.formats ?? {};
    let format = typeof own[`[${role}]`] === "string" ? own[`[${role}]`] : null;
    let m = null;
    if (model && parsed) { try { m = resolveField(model, ref, "Measure"); } catch { /* fehlt oder freier Ausdruck */ } }
    if (format == null) {
        const hit = Object.entries(own).find(([k]) => sameField(tryParse(k), m ?? parsed));
        if (hit && typeof hit[1] === "string") { format = hit[1]; }
    }
    if (format == null && m) {
        const t = model.tables.get(m.table);
        if (!t?.dynamicFormats?.has(m.name)) { format = t?.formats.get(m.name) ?? null; }
    }
    return { ref, name: parsed?.name ?? null, format };
}

/** Stamm des Rohnamens ohne Szenario- und Gesamtjahr-Kürzel und ohne Einheitenpräfix, Schreibweise bleibt („GuV AC“ → „GuV“) */
export function measureStem(name, notation = loadNotation()) {
    if (typeof name !== "string") { return ""; }
    const drop = new Set([...Object.values(notation.scenarios).flatMap(s => s.aliases), "fy", "gesamtjahr"]);
    return name.split(/\s+/).filter(w => w && !drop.has(w.toLowerCase()) && !/^[€$£#]+$/.test(w)).join(" ").trim();
}

/** Enthält der Rohname ein Kostentoken (Teilwort, damit deutsche Komposita wie „Materialaufwand“ zählen)? */
export const isCostName = (name, notation = loadNotation()) =>
    typeof name === "string" && notation.costTokens.some(t => name.toLowerCase().includes(t));

/**
 * measure einer Kachel bestimmen (Konzept 2.4): Angaben aus tile.measure gehen vor, der Rest wird abgeleitet.
 * `good` ohne Angabe: Kostentoken im Rohnamen → down, sonst up. `kind` ohne Angabe: ratio bei %, sonst flow.
 * @returns {{ unit, kind, good, scaleGroup, source: { unit, kind, good }, ambiguous, name, stem, format }}
 */
export function deriveMeasure(tile, model, notation = loadNotation()) {
    const given = tile?.measure && typeof tile.measure === "object" ? tile.measure : {};
    const ac = acMeasure(tile, model);
    let unit = null, unitSource = null, ambiguous = false;
    if (typeof given.unit === "string" && given.unit.trim()) { unit = given.unit.trim(); unitSource = "measure"; }
    if (!unit) {
        const f = unitFromFormat(ac.format, notation.currency);
        ambiguous = f.ambiguous;
        if (f.unit) { unit = f.unit; unitSource = "format"; }
    }
    if (!unit) {
        const n = unitFromName(ac.name);
        if (n) { unit = n; unitSource = "name"; }
    }
    const kind = given.kind ?? (unit === "%" ? "ratio" : "flow");
    const kindSource = given.kind ? "measure" : unit === "%" ? "unit" : "default";
    const cost = isCostName(ac.name, notation);
    const good = given.good ?? (cost ? "down" : "up");
    const goodSource = given.good ? "measure" : cost ? "name" : "default";
    return {
        unit, kind, good, scaleGroup: given.scaleGroup ?? null,
        source: { unit: unitSource, kind: kindSource, good: goodSource },
        ambiguous, name: ac.name, stem: measureStem(ac.name, notation), format: ac.format,
    };
}
