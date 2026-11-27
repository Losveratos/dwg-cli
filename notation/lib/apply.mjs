// applyNotation: eine Funktion für App und PBIR (docs/notation.md, 2.5 und 2.6). Aufgerufen am Anfang von
// generateAppPages (app/lib/app.mjs) und addPages (pbip/lib/report.mjs), damit beide Generatoren dieselben objects sehen.
//
// Je Kachel: measure bestimmen (unit.mjs), Objekte aus der Zuordnung Notation → Visual-Eigenschaften bilden, nur
// schreiben, was vom Standard des Visuals abweicht, mit tile.objects zusammenführen (der explizite Wert gewinnt je
// Eigenschaft und landet in overrides), measure entfernen und das App-Feld scale { group, unit, dir } schreiben
// (Gruppenschlüssel aus scale/src/groups.ts, geladen aus dem Adapter visuals/dist wie daxQuery).
// Specs ohne Notation (kein specVersion 2, kein notation-Block) kommen unverändert zurück.
//
// Nicht hier: die Skalenwerte fixedMax/fixedVarMax (Messung, Paket 2.5), Befunde der Regeln (rules/, Paket 2.3).
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isNotationSpec, resolveNotation } from "./source.mjs";
import { deriveMeasure } from "./unit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST_JS = path.resolve(HERE, "../../visuals/dist/dwg-visuals.js");

// Skalengruppen aus dem gebauten Adapter; fehlt dist (vor dem ersten Build), meldet erst applyNotation das
let groups = null;
try { groups = await import(pathToFileURL(DIST_JS).href); } catch { groups = null; }

/**
 * Standards der Visuals für die Eigenschaften, die die Notation setzt (ChartKitchen 1.58.0.0 und P&L 1.8.4.0,
 * Quelle: settings.ts und AGENT-GUIDE im Kitchen-Stand 536970c; die Capabilities der .pbiviz nennen nur die Typen).
 * Leere Begriffe heißen „Kürzel“ (labelAc "" zeigt AC).
 */
export const VISUAL_DEFAULTS = {
    chartkitchen: {
        labels: { labelAc: "", labelPy: "", labelPl: "", labelFc: "", displayUnits: "auto", unitSuffix: true, roundedZero: "signed" },
        colors: {
            variancePreset: "custom", goodColor: "#1E8F9E", badColor: "#D64541",
            actualColor: "#404040", previousYearColor: "#B3B3B3", planColor: "#404040",
        },
        ibcsTitle: { kpi: "", period: "" },
        chart: { invert: false },
    },
    pnl: {
        labels: { labelAc: "", labelPy: "", labelPl: "", labelFc: "" },
        style: { variancePreset: "auto", goodColor: "", badColor: "" },
        titleBlock: { unitLine: "", measureLine: "", periodLine: "" },
        numbers: { scaling: "auto", unitText: "EUR", ppUnit: "pp", roundedZero: "signed" },
    },
};

/** Hausbegriffe: Eigenschaft je Szenario (beide Visuals) */
const LABEL_PROPS = { AC: "labelAc", PY: "labelPy", PL: "labelPl", FC: "labelFc" };
const LABEL_SCEN = Object.fromEntries(Object.entries(LABEL_PROPS).map(([s, p]) => [p, s]));

const isObject = v => v != null && typeof v === "object" && !Array.isArray(v);
const clone = o => JSON.parse(JSON.stringify(o));
const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

/** gleicher Wert im Sinne des Visuals: Farben ohne Groß/klein, leere Begriffe gleich dem Kürzel */
function same(prop, a, b) {
    if (LABEL_SCEN[prop]) {
        const norm = v => (v == null || v === "" ? LABEL_SCEN[prop] : String(v).trim());
        return norm(a) === norm(b);
    }
    if (typeof a === "string" && typeof b === "string" && HEX.test(a) && HEX.test(b)) { return a.toLowerCase() === b.toLowerCase(); }
    return a === b;
}

function deepMerge(base, over) {
    const out = clone(base ?? {});
    for (const [o, props] of Object.entries(over ?? {})) {
        if (!isObject(props)) { continue; }
        out[o] = { ...(isObject(out[o]) ? out[o] : {}), ...clone(props) };
    }
    return out;
}

/** Template-Objekte der Kachel aus dem Katalog (chart.template bzw. columns.template), sonst {} */
export function templateObjects(catalog, tile) {
    const id = tile?.visual === "pnl" ? tile?.objects?.columns?.template : tile?.objects?.chart?.template;
    if (!id || !Array.isArray(catalog?.templates)) { return {}; }
    const t = catalog.templates.find(x => x.visual === tile.visual && String(x.id).toLowerCase() === String(id).toLowerCase());
    return t ? t.objects : {};
}

/** wirksame Objekte: Template plus tile.objects (je Eigenschaft gewinnt die Kachel) */
export const effectiveObjects = (catalog, tile) => deepMerge(templateObjects(catalog, tile), tile?.objects);

// ---------------------------------------------------------------- Titel

const MONTH_COL = /monat|month/i;
const YEAR_COL = /jahr|year/i;

/** Zeitraum aus festen Filtern von Seite und Kachel (Jahr, Monatsname), mit den Zeitkürzeln aus notation.json */
function periodOf(page, tile, notation, kind, ytd) {
    const years = [], months = [];
    for (const f of [...(page?.filters ?? []), ...(tile?.filters ?? [])]) {
        if (!isObject(f) || typeof f.column !== "string" || !Array.isArray(f.values) || !f.values.length) { continue; }
        const m = /\[((?:[^\]]|\]\])+)\]\s*$/.exec(f.column);
        const name = m ? m[1] : "";
        const vals = f.values;
        if (MONTH_COL.test(name) && !/quartal|quarter|nr|number|nummer|sort|start|end|ende/i.test(name) && vals.every(v => typeof v === "string")) {
            months.push(...vals);
        } else if (YEAR_COL.test(name) && !MONTH_COL.test(name) && !/quartal|quarter/i.test(name) && vals.every(v => /^\d{4}$/.test(String(v)))) {
            years.push(...vals.map(Number));
        }
    }
    if (!years.length && !months.length) { return null; }
    const { span, stockSuffix, ytdPrefix } = notation.time;
    const range = vs => (vs.length === 1 ? String(vs[0]) : `${vs[0]}${span}${vs.at(-1)}`);
    let month = months.length ? range(months) : null;
    if (month && months.length === 1) {
        if (kind === "stock" && !month.endsWith(stockSuffix)) { month += stockSuffix; }
        else if (kind !== "stock" && ytd) { month = `${ytdPrefix}${month}`; }
    }
    return [month, years.length ? range([...new Set(years)].sort((a, b) => a - b)) : null].filter(Boolean).join(" ");
}

const hasUnitText = s => /(^|\s)in\s+\S/.test(s);
/**
 * Einheiten, die ChartKitchen im Titeltext als „in <Einheit>“ erkennt und mit der Größenordnung verbindet (titleUnit
 * in visual.ts 1.58). Andere Einheiten hängt das Visual selbst aus dem Formatstring an; ein „in °C“ im kpi stünde
 * dann doppelt.
 */
const CK_TITLE_UNIT = /^([A-Z]{3}|[€$£¥₹%]|hl|l|kg|t|h|km|m²|m³|kWh|MWh|GWh|Stk\.?|Stück|FTE)$/;
/** nennt der Text die Einheit schon („Marge %“, „Umsatz EUR“)? Dann kein „in …“ dahinter */
const mentionsUnit = (s, unit) => (/^[A-Za-z]/.test(unit) ? new RegExp(`(^|[^A-Za-z])${unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z]|$)`).test(s) : s.includes(unit));

/** Größenordnung in Worten für die P&L-Zeile „was“ (das Visual setzt sie dort nicht selbst ein) */
const MAG = { de: { k: "Tsd.", m: "Mio.", b: "Mrd." }, en: { k: "thousand", m: "million", b: "billion" } };

// ---------------------------------------------------------------- Zuordnung Notation → Eigenschaften

/**
 * Was die Notation für eine Kachel entscheidet, je Objekt und Eigenschaft (auch Werte gleich dem Standard; geschrieben
 * wird nur, was abweicht). Konzept 2.5, Tabelle „Zuordnung Notation → Visual-Eigenschaften“.
 */
function decide(spec, page, tile, notation, m, eff) {
    const d = {};
    const set = (o, p, v) => { if (v !== undefined && v !== null) { (d[o] ??= {})[p] = v; } };
    const visual = tile.visual;
    const labelObj = "labels";
    for (const [scen, prop] of Object.entries(LABEL_PROPS)) { set(labelObj, prop, notation.terms[scen]); }
    const hc = notation.houseColors;
    const known = m.unit != null;
    if (visual === "chartkitchen") {
        set("colors", "variancePreset", hc.preset);
        set("colors", "goodColor", hc.good);
        set("colors", "badColor", hc.bad);
        set("colors", "actualColor", notation.colors.AC);
        set("colors", "previousYearColor", notation.colors.PY);
        set("colors", "planColor", notation.colors.PL);
        // Titel „was“: Titel der Kachel oder Stamm des AC-Measures, Einheit einmal im Titel (das Visual setzt die
        // Größenordnung davor: „Umsatz in EUR“ → „Umsatz in Mio. EUR“); Scatter trägt die Einheit an den Achsen
        const scatter = eff.chart?.orientation === "scatter";
        const base = (typeof tile.title === "string" && tile.title.trim()) || m.stem;
        const withUnit = known && !scatter && CK_TITLE_UNIT.test(m.unit) && !hasUnitText(base) && !mentionsUnit(base, m.unit);
        if (base) { set("ibcsTitle", "kpi", withUnit ? `${base} in ${m.unit}` : base); }
        // Titel „wann“: nur aus festen Filtern (Slicer folgen in der App später dem Zustand, Paket 2.6)
        const ytd = eff.chart?.cumulative === true && (eff.chart?.cumulativeKind ?? "ytd") === "ytd";
        set("ibcsTitle", "period", periodOf(page, tile, notation, m.kind, ytd) ?? undefined);
        set("labels", "displayUnits", notation.scaling);
        if (known) { set("labels", "unitSuffix", false); }
        set("labels", "roundedZero", notation.numbers.roundedZero);
        set("chart", "invert", m.good === "down");
    } else if (visual === "pnl") {
        set("style", "variancePreset", hc.preset);
        set("style", "goodColor", hc.good);
        set("style", "badColor", hc.bad);
        // Titel „wer“; „was“ nur mit eigenem Titel der Kachel und fester Berichtseinheit (sonst setzt das Visual
        // „… in Mio. EUR“ aus den Daten selbst, ein fester Text verlöre die Größenordnung); „wann“ setzt das Visual
        // aus den Daten samt YTD-Marke und Szenarien, ein statischer Text wäre ärmer
        set("titleBlock", "unitLine", notation.entity ?? undefined);
        const title = typeof tile.title === "string" ? tile.title.trim() : "";
        if (title && (hasUnitText(title) || (known && MAG.de[notation.scaling]))) {
            const lang = spec.lang === "en" ? "en" : "de";
            set("titleBlock", "measureLine", hasUnitText(title) ? title
                : lang === "de" ? `${title} in ${MAG.de[notation.scaling]} ${m.unit}` : `${title} in ${m.unit} ${MAG.en[notation.scaling]}s`);
        }
        set("numbers", "scaling", notation.scaling);
        if (known) { set("numbers", "unitText", m.unit); }
        set("numbers", "ppUnit", notation.numbers.ratioVarianceUnit === "pp" ? "pp" : "pctp");
        set("numbers", "roundedZero", notation.numbers.roundedZero);
        // Kosten (good down): P&L wertet über die Rolle varianceInvert (Daten), keine Eigenschaft; Befund VARIANCE_SIGN
    }
    return d;
}

// ---------------------------------------------------------------- applyNotation

/**
 * @param spec     App-Spec (wird nicht verändert)
 * @param catalog  Template-Katalog (loadCatalog(), visuals/dist/templates.json) für die wirksamen Objekte, oder null
 * @param model    readModel(...) für die Formatstrings, oder null
 * @returns {{ spec: object, findings: object[], tiles: object[] }} rein und idempotent; ohne Notation dieselbe Spec
 */
export function applyNotation(spec, catalog, model) {
    if (!isNotationSpec(spec)) { return { spec, findings: [], tiles: [] }; }
    if (typeof groups?.scaleGroup !== "function") {
        throw new Error("visuals/dist kennt keine Skalengruppen (scaleGroup): erst `node dwg.mjs visuals build`.");
    }
    const findings = [];
    const rows = [];
    const pages = Array.isArray(spec.pages) ? spec.pages : [];
    const outPages = pages.map((page, pi) => {
        if (!isObject(page) || !Array.isArray(page.tiles)) { return page; }
        const notation = resolveNotation(spec, pi);
        const pageName = typeof page.name === "string" ? page.name : null;
        const tiles = page.tiles.map((tile, ti) => {
            if (!isObject(tile) || !VISUAL_DEFAULTS[tile.visual]) { return tile; }
            const defaults = VISUAL_DEFAULTS[tile.visual];
            const m = deriveMeasure(tile, model, notation);
            const explicit = isObject(tile.objects) ? tile.objects : {};
            const eff0 = effectiveObjects(catalog, tile);
            const decided = decide(spec, page, tile, notation, m, eff0);
            const merged = clone(explicit);
            const derived = {};
            const overrides = [];
            for (const [o, props] of Object.entries(decided)) {
                for (const [p, v] of Object.entries(props)) {
                    const isDefault = same(p, v, defaults[o]?.[p]);
                    if (!isDefault) { (derived[o] ??= {})[p] = v; }
                    const ex = isObject(explicit[o]) ? explicit[o][p] : undefined;
                    if (ex !== undefined) {
                        if (!same(p, ex, v)) { overrides.push({ object: o, prop: p, explicit: ex, notation: v }); }
                    } else if (!isDefault) {
                        merged[o] = { ...(isObject(merged[o]) ? merged[o] : {}), [p]: v };
                    }
                }
            }
            const eff = deepMerge(templateObjects(catalog, tile), merged);
            // schon angewandt (scale da, measure weg): Schlüssel bleibt, sonst ginge eine Angabe aus measure verloren
            const keep = tile.measure === undefined && isObject(tile.scale);
            const key = keep ? clone(tile.scale) : groups.scaleGroup({
                visual: tile.visual, objects: eff, bindings: tile.bindings, unit: m.unit,
                scaleGroup: notation.scale === "off" ? false : m.scaleGroup, id: tile.id,
            });
            const { measure, scale, objects, ...rest } = tile;
            const out = { ...rest };
            if (Object.keys(merged).length || objects !== undefined) { out.objects = merged; }
            out.scale = key;
            rows.push({
                page: pi, tile: ti, pageName, id: tile.id ?? null, visual: tile.visual,
                measure: { unit: m.unit, kind: m.kind, good: m.good, scaleGroup: m.scaleGroup, source: m.source, ambiguous: m.ambiguous, name: m.name },
                scale: key, derived, overrides,
            });
            return out;
        });
        return { ...page, tiles };
    });
    return { spec: { ...spec, pages: outPages }, findings, tiles: rows };
}
