// Einheit, Art und Wertungsrichtung einer Kennzahl (docs/notation.md, 2.4). Rein, ohne Dateizugriffe.
// Einheit (erste Quelle gewinnt): measure.unit der Kachel, Formatstring des AC-Measures (Kachel-formats vor dem
// Modell, wie tileFormats in app/lib/app.mjs), Rohname des AC-Measures, sonst unbekannt (null).
import { parseRef, resolveField } from "../../pbip/lib/tmdl.mjs";
import { loadNotation } from "./source.mjs";

/** Rolle der Ist-Kennzahl je Visual */
export const AC_ROLE = { chartkitchen: "actual", pnl: "ac" };

/** Währungszeichen mit eindeutigem Code; `$` und `¥` sind mehrdeutig (USD, CAD, AUD …; JPY, CNY) */
const SYMBOL = { "€": "EUR", "£": "GBP" };
/** Gebietsschema-Code `[$¥-411]`: Zeichen plus Gebietsschema → Code. Jedes `[$$-…]` gilt als USD (Entscheidung Review 2.1) */
const LOCALE_CURRENCY = { "¥-411": "JPY", "¥-804": "CNY", "¥-ja-jp": "JPY", "¥-zh-cn": "CNY" };
const ISO = /^[A-Z]{3}$/;
/** gängige ISO-4217-Codes für Namen (dort ist nicht jedes Wort aus drei Großbuchstaben eine Währung: KPI, ROI) */
const CURRENCIES = new Set(["EUR", "USD", "GBP", "CHF", "JPY", "CNY", "CAD", "AUD", "NZD", "SEK", "NOK", "DKK", "PLN", "CZK",
    "HUF", "RON", "BGN", "TRY", "INR", "BRL", "MXN", "ZAR", "SGD", "HKD", "KRW", "AED", "SAR", "ILS", "THB"]);

/**
 * Erster Abschnitt eines Formatstrings (bis zum ersten `;` außerhalb von Literalen), getrennt in Literale ("…" und mit
 * \ maskierte Zeichen) und den Rest. Die Abschnitte für negative Werte und Null tragen oft Platzhalter („n/a“).
 */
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
        } else if (c === ";") {
            break;
        } else { rest += c; }
    }
    return { literals, rest };
}

/**
 * Größenwort vorn abziehen: „Mio. EUR“ → „EUR“, „TEUR“ → „EUR“, „T€“ → „€“, „Mio.“ → „“. Großes T und M und kleines k
 * nur allein oder vor einer Währung (klein t sind Tonnen, m Meter; „MWh“, „kWh“, „kg“ bleiben).
 */
function stripMagnitude(t) {
    return t.trim()
        .replace(/^(?:Tsd|Mio|Mrd|Mn|bn)\.?(?=\s|$|[A-Z]{3}$|[€$£¥]$)\s*/, "")
        .replace(/^(?:T|M|k)(?=$|\s|[A-Z]{3}$|[€$£¥]$)\s*/, "")
        .trim();
}

/** Einheitentext normalisieren: „ Stk.“ → „Stk“ (wie measure.unit), Leerzeichen weg */
const cleanUnit = s => s.trim().replace(/^([A-Za-zÄÖÜäöüß]+)\.$/, "$1");

/**
 * Einheit aus einem Formatstring (Konzept 2.4, Schritt 1), nur aus dem ersten Abschnitt.
 *   `#,##0 "EUR"`, `"Mio. EUR"`, `"TEUR"`, `"T€"`, `[$€-407]`, `€` → EUR; `£` → GBP; `[$$-409]`, `[$$-en-US]` → USD;
 *   `$` allein → `currency` oder unbekannt (ambiguous); `%` → %; andere Literale (`" Stk."`, `" hl"`, `"°C"`) → dieser
 *   Text ohne Größenwort; `#,##0`, `0.0`, `"Mio."` allein, Datum → null.
 * @returns {{ unit: string|null, ambiguous: boolean }}
 */
export function unitFromFormat(fmt, currency = null) {
    if (typeof fmt !== "string" || !fmt.trim()) { return { unit: null, ambiguous: false }; }
    const { literals, rest } = splitFormat(fmt);
    const texts = literals.map(stripMagnitude).filter(Boolean);
    // 1. Währungscode als Literal, auch mit Größenordnung davor („Mio. EUR“, „TEUR“)
    for (const t of texts) {
        const code = t.split(/\s+/).find(w => ISO.test(w));
        if (code) { return { unit: code, ambiguous: false }; }
    }
    // 2. Gebietsschema-Code [$<Zeichen oder Code>-<LCID oder Kultur>]
    let ambiguous = false;
    for (const m of rest.matchAll(/\[\$([^\]-]*)(?:-([^\]]+))?\]/g)) {
        const sym = m[1].trim();
        if (ISO.test(sym)) { return { unit: sym, ambiguous: false }; }
        if (SYMBOL[sym]) { return { unit: SYMBOL[sym], ambiguous: false }; }
        if (sym === "$" && m[2]) { return { unit: "USD", ambiguous: false }; }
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
    // 4. Prozent („% vom Umsatz“ zählt auch), dann andere Literale
    if (plain.includes("%") || texts.some(t => t.startsWith("%"))) { return { unit: "%", ambiguous: false }; }
    // die Einheit steht hinten: "ca. "#,##0" Stk." ergibt Stk
    const other = texts.findLast(t => /[A-Za-zÄÖÜäöüß°²³]/.test(t));
    return { unit: other ? cleanUnit(other) : null, ambiguous: false };
}

/** Wörter eines Namens, klein, ohne Satzzeichen („DB-Marge % AC“ → db, marge, ac) */
const wordsOf = name => name.toLowerCase().split(/[^a-zäöüß0-9]+/).filter(Boolean);

/**
 * Einheit aus dem Rohnamen des AC-Measures (Konzept 2.4, Schritt 2; nicht parseMeasureName, das €, $, £, # verwirft):
 * ein Währungscode als Wort geht vor („Rohmarge EUR“ → EUR); `%`, Quote, Marge als Wort oder Wortende („Retourenquote“,
 * „DB-Marge“, nicht „Quotenbereinigt“) → %; führendes € → EUR; führendes # oder Anzahl als Wort → Stk; sonst null.
 */
export function unitFromName(name) {
    if (typeof name !== "string") { return null; }
    const n = name.trim();
    const code = n.split(/[^A-Za-z]+/).find(w => CURRENCIES.has(w));
    if (code) { return code; }
    if (n.includes("%") || wordsOf(n).some(w => /(quote|quoten|marge|margen)$/.test(w))) { return "%"; }
    if (n.startsWith("€")) { return "EUR"; }
    if (n.startsWith("#") || wordsOf(n).includes("anzahl")) { return "Stk"; }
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
    const b = tile?.bindings != null && typeof tile.bindings === "object" ? tile.bindings : {};
    const ref = [].concat(b[role] ?? [])[0];
    if (typeof ref !== "string") { return { ref: null, name: null, format: null }; }
    const parsed = tryParse(ref);
    const own = tile.formats != null && typeof tile.formats === "object" && !Array.isArray(tile.formats) ? tile.formats : {};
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

/**
 * Kostentoken, die allein keine Kosten heißen, nur als Grundwort eines Kompositums („Fertigungsmaterial“; „Personal
 * FTE“ sind Köpfe, „Material“ allein kann Menge sein). „Materialaufwand“ trifft über „aufwand“.
 */
const MODIFIER_TOKENS = new Set(["material", "personal"]);

/**
 * Trägt der Rohname ein Kostentoken? Ein Wort trifft, wenn es das Token ist oder auf das Token endet (Grundwort eines
 * Kompositums: „Personalkosten“, „Materialaufwand“), mit Plural-Endung (en, n, s). Ein Token am Wortanfang trifft nicht
 * („Kostendeckungsbeitrag“, „Materialumsatz“, „Costa Rica“). Lieber weniger Treffer: VARIANCE_SIGN ist nur ein Hinweis.
 */
export function isCostName(name, notation = loadNotation()) {
    if (typeof name !== "string") { return false; }
    return wordsOf(name).some(w => notation.costTokens.some(t => {
        const m = new RegExp(`${t}(en|n|s)?$`).exec(w);
        if (!m) { return false; }
        const compound = m.index > 0;
        return compound || !MODIFIER_TOKENS.has(t);
    }));
}

const pickEnum = (v, list) => (list.includes(v) ? v : undefined);

/**
 * measure einer Kachel bestimmen (Konzept 2.4): Angaben aus tile.measure gehen vor, der Rest wird abgeleitet.
 * `good` ohne Angabe: Kostentoken im Rohnamen → down (source.good "name", nur für die Regel VARIANCE_SIGN; invertiert
 * wird nur bei ausdrücklichem measure.good), sonst up. `kind` ohne Angabe: ratio bei %, sonst flow. Ungültige Werte
 * in measure (meldet notationProblems) zählen als nicht gesetzt.
 * @returns {{ unit, kind, good, scaleGroup, source: { unit, kind, good }, ambiguous, name, stem, format }}
 */
export function deriveMeasure(tile, model, notation = loadNotation()) {
    const raw = tile?.measure != null && typeof tile.measure === "object" && !Array.isArray(tile.measure) ? tile.measure : {};
    const given = {
        unit: raw.unit, kind: pickEnum(raw.kind, ["flow", "stock", "ratio"]), good: pickEnum(raw.good, ["up", "down", "neutral"]),
        scaleGroup: raw.scaleGroup === false || (typeof raw.scaleGroup === "string" && raw.scaleGroup.trim()) ? raw.scaleGroup : undefined,
    };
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
