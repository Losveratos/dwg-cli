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

/** Template-Kennung der Kachel (chart.template bzw. columns.template), sonst null */
const templateId = tile => {
    const id = tile?.visual === "pnl" ? tile?.objects?.columns?.template : tile?.objects?.chart?.template;
    return typeof id === "string" && id && id !== "off" ? id : null;
};

/** Template-Objekte der Kachel aus dem Katalog (chart.template bzw. columns.template), sonst {} */
export function templateObjects(catalog, tile) {
    const id = templateId(tile);
    if (!id || !Array.isArray(catalog?.templates)) { return {}; }
    const t = catalog.templates.find(x => x.visual === tile.visual && String(x.id).toLowerCase() === String(id).toLowerCase());
    return t ? t.objects : {};
}

/**
 * Wendet das Visual das Template beim Laden erneut an? Ja, wenn template von templateApplied abweicht (fehlt
 * templateApplied, gilt "off"): dann schreibt es alle Eigenschaften des Presets und überschreibt tile.objects
 * (ChartKitchen syncChartTemplate, P&L syncMegaTemplate). `tile add` schreibt template und templateApplied zusammen.
 */
export function templatePending(catalog, tile) {
    const id = templateId(tile);
    if (!id || !Object.keys(templateObjects(catalog, tile)).length) { return false; }
    const o = tile.visual === "pnl" ? tile.objects?.columns : tile.objects?.chart;
    const applied = o?.templateApplied != null && o.templateApplied !== "" ? String(o.templateApplied) : "off";
    return applied !== id;
}

/** Hat das noch nicht angewandte Template diese Eigenschaft im Preset? Dann wäre ein Patch darauf wirkungslos. */
export const templateOwns = (catalog, tile, obj, prop) =>
    templatePending(catalog, tile) && templateObjects(catalog, tile)?.[obj]?.[prop] !== undefined;

/** Template und Objekte zusammenführen: bei angewandtem Template gewinnt die Kachel, sonst das Template */
export const withTemplate = (catalog, tile, objects) => (templatePending(catalog, tile)
    ? deepMerge(objects, templateObjects(catalog, tile)) : deepMerge(templateObjects(catalog, tile), objects));

/** wirksame Objekte: Template plus tile.objects (je Eigenschaft gewinnt die Kachel; ein noch nicht angewandtes Template gewinnt) */
export const effectiveObjects = (catalog, tile) => withTemplate(catalog, tile, tile?.objects);

// ---------------------------------------------------------------- Titel

const MONTH_COL = /monat|month/i;
const YEAR_COL = /jahr|year/i;
/** Spalten, die zwar Monat oder Jahr heißen, aber keinen Zeitraum nennen (als ganze Wörter: „Kalendermonat“ zählt) */
const NOT_PERIOD = new Set(["quartal", "quarter", "nr", "no", "number", "nummer", "sort", "start", "end", "ende", "of", "offset", "index"]);
const nameWords = n => n.toLowerCase().split(/[^a-zäöüß0-9]+/).filter(Boolean);
/** Monatsnamen (de, en; Kurz- und Langform) → 1..12, für lückenlose Spannen */
const MONTHS = ["jan", "feb", "mär|mar|maer", "apr", "mai|may", "jun", "jul", "aug", "sep", "okt|oct", "nov", "dez|dec"];
const monthIndex = v => {
    const k = String(v).trim().toLowerCase().slice(0, 3);
    const i = MONTHS.findIndex(m => m.split("|").includes(k));
    return i < 0 ? null : i + 1;
};

/** Werte der Zeitfilter einer Liste: { years: Set|null, months: string[]|null } (null = kein Filter dieser Art) */
function timeFilters(filters) {
    let years = null, months = null;
    for (const f of Array.isArray(filters) ? filters : []) {
        if (!isObject(f) || typeof f.column !== "string" || !Array.isArray(f.values) || !f.values.length) { continue; }
        const m = /\[((?:[^\]]|\]\])+)\]\s*$/.exec(f.column);
        const name = m ? m[1].replace(/\]\]/g, "]") : "";
        if (nameWords(name).some(w => NOT_PERIOD.has(w))) { continue; }
        const vals = f.values;
        if (MONTH_COL.test(name) && vals.every(v => typeof v === "string" && v.trim())) {
            // mehrere Filter derselben Art gelten alle: Schnitt
            months = months ? months.filter(v => vals.includes(v)) : [...vals];
        } else if (YEAR_COL.test(name) && !MONTH_COL.test(name) && vals.every(v => /^\d{4}$/.test(String(v)))) {
            const s = new Set(vals.map(Number));
            years = years ? new Set([...years].filter(y => s.has(y))) : s;
        }
    }
    return { years, months };
}

/** Liste als Spanne, wenn lückenlos („2024..2026“), sonst Aufzählung („2023, 2026“) */
function listOrSpan(items, indexOf, span) {
    if (items.length === 1) { return String(items[0]); }
    const idx = items.map(indexOf);
    const gapless = idx.every(i => i != null) && idx.every((i, k) => k === 0 || i === idx[k - 1] + 1);
    return gapless ? `${items[0]}${span}${items.at(-1)}` : items.join(", ");
}

/**
 * Zeitraum aus festen Filtern von Seite und Kachel (Jahr, Monatsname), mit den Zeitkürzeln aus notation.json. Seite
 * und Kachel gelten beide, die Werte werden geschnitten; ein Monatswert mit Jahr („Aug 2026“) bekommt kein zweites Jahr.
 */
function periodOf(page, tile, notation, kind, ytd) {
    const p = timeFilters(page?.filters), t = timeFilters(tile?.filters);
    const both = (a, b, cut) => (a && b ? cut(a, b) : a ?? b);
    const yearSet = both(p.years, t.years, (a, b) => new Set([...a].filter(y => b.has(y))));
    const months = both(p.months, t.months, (a, b) => a.filter(v => b.includes(v))) ?? [];
    const years = yearSet ? [...yearSet].sort((a, b) => a - b) : [];
    if (!years.length && !months.length) { return null; }
    const { span, stockSuffix, ytdPrefix } = notation.time;
    let month = null;
    if (months.length) {
        const ordered = months.map(v => v.trim()).sort((a, b) => (monthIndex(a) ?? 99) - (monthIndex(b) ?? 99));
        month = listOrSpan(ordered, monthIndex, span);
        if (ordered.length === 1) {
            if (kind === "stock") {
                // Stichtag: „Aug. 2026“, ein Jahr im Wert bleibt hinten
                month = month.replace(/^(\S+?)(\.?)(\s|$)/, (_, w, dot, rest) => `${w}${dot || stockSuffix}${rest}`);
            } else if (ytd) { month = `${ytdPrefix}${month}`; }
        }
    }
    const yearInMonth = months.some(v => /\b\d{4}\b/.test(v));
    const yearText = years.length && !yearInMonth ? listOrSpan(years, y => y, span) : null;
    return [month, yearText].filter(Boolean).join(" ");
}

/**
 * Einheiten, die ChartKitchen im Titeltext als „in <Einheit>“ erkennt und mit der Größenordnung verbindet (titleUnit
 * in visual.ts 1.58). Andere Einheiten hängt das Visual selbst aus dem Formatstring an; ein „in °C“ im kpi stünde
 * dann doppelt.
 */
const UNIT_ALT = "[A-Z]{3}|[€$£¥₹%]|hl|l|kg|t|h|km|m²|m³|kWh|MWh|GWh|Stk\\.?|Stück|FTE";
const CK_TITLE_UNIT = new RegExp(`^(${UNIT_ALT})$`);
/** „in <Einheit>“ im Titel, wie das Visual es erkennt (nur mit erkannter Einheit dahinter, „in Deutschland“ zählt nicht) */
const UNIT_IN_TEXT = new RegExp(`(^|\\s)in\\s+(?:(?:Tsd|Mio|Mrd)\\.\\s*|(?:k|m|bn)(?=[A-Z€$£¥]))?(${UNIT_ALT})(?=$|[\\s,;:.)/·|\\u2013-])`);
const hasUnitText = s => typeof s === "string" && UNIT_IN_TEXT.test(s);
const escapeRx = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const unitRx = unit => (/^[A-Za-z]/.test(unit) ? new RegExp(`(^|[^A-Za-z])${escapeRx(unit)}(?=[^A-Za-z]|$)`, "g") : new RegExp(`()${escapeRx(unit)}`, "g"));
/** nennt der Text die Einheit schon („Marge %“, „Umsatz EUR“)? */
const mentionsUnit = (s, unit) => { const rx = unitRx(unit); return rx.test(s); };
/** Einheitenzeichen aus dem Stamm ziehen: „DB-Marge %“ → „DB-Marge“, „Rohmarge EUR“ → „Rohmarge“ */
const withoutUnit = (s, unit) => s.replace(unitRx(unit), "$1").replace(/\s+/g, " ").trim();

/**
 * Ein kpi (ChartKitchen) bzw. eine measureLine (P&L) gleich dem Katalogtitel des Templates hat tile add geschrieben
 * („Säulen mit Vorjahres-Abweichung“), das ist kein Titel „was“: gilt als nicht gesetzt.
 */
function withoutTemplateTitle(objects, titles, visual) {
    const [obj, prop] = visual === "pnl" ? ["titleBlock", "measureLine"] : ["ibcsTitle", "kpi"];
    const v = isObject(objects[obj]) ? objects[obj][prop] : undefined;
    if (typeof v !== "string" || !titles.includes(v.trim())) { return objects; }
    const { [prop]: _, ...rest } = objects[obj];
    return { ...objects, [obj]: rest };
}

/** Katalogtitel des Templates der Kachel (so schreibt tile add kpi bzw. measureLine), de und en */
function templateTitles(catalog, tile) {
    const id = tile?.visual === "pnl" ? tile?.objects?.columns?.template : tile?.objects?.chart?.template;
    if (!id || !Array.isArray(catalog?.templates)) { return []; }
    const t = catalog.templates.find(x => x.visual === tile.visual && String(x.id).toLowerCase() === String(id).toLowerCase());
    return t?.title ? Object.values(t.title).filter(v => typeof v === "string") : [];
}

/** Größenordnung in Worten für die P&L-Zeile „was“ (das Visual setzt sie dort nicht selbst ein) */
const MAG = { de: { k: "Tsd.", m: "Mio.", b: "Mrd." }, en: { k: "thousand", m: "million", b: "billion" } };

// ---------------------------------------------------------------- Zuordnung Notation → Eigenschaften

/**
 * Was die Notation für eine Kachel entscheidet, je Objekt und Eigenschaft (auch Werte gleich dem Standard; geschrieben
 * wird nur, was abweicht). Konzept 2.5, Tabelle „Zuordnung Notation → Visual-Eigenschaften“.
 */
function decide(spec, page, tile, notation, m, eff, explicit) {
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
        // Größenordnung davor: „Umsatz in EUR“ → „Umsatz in Mio. EUR“); Scatter trägt die Einheit an den Achsen.
        // Ein Einheitenzeichen im Stamm wandert ans Ende („DB-Marge %“ → „DB-Marge in %“).
        const scatter = eff.chart?.orientation === "scatter";
        const title = typeof tile.title === "string" ? tile.title.trim() : "";
        const titleUnit = known && !scatter && CK_TITLE_UNIT.test(m.unit);
        let base = title || m.stem;
        if (!title && titleUnit && m.stem && mentionsUnit(m.stem, m.unit)) { base = withoutUnit(m.stem, m.unit); }
        const withUnit = titleUnit && base && !hasUnitText(base) && !mentionsUnit(base, m.unit);
        if (base) { set("ibcsTitle", "kpi", withUnit ? `${base} in ${m.unit}` : base); }
        // Titel „wann“: nur aus festen Filtern (Slicer folgen in der App später dem Zustand, Paket 2.6)
        const ytd = eff.chart?.cumulative === true && (eff.chart?.cumulativeKind ?? "ytd") === "ytd";
        set("ibcsTitle", "period", periodOf(page, tile, notation, m.kind, ytd) ?? undefined);
        // Berichtseinheit k/m/b nur für Größen: Quoten, Anteile (pct100) und Indizes (base100) haben keine
        // Größenordnung, dort bleibt der Standard des Visuals (wie DIGITS sie bei "none" ausnimmt). Nach dem ersten
        // Lauf fehlt measure, die Einheit steht dann nur noch in scale (sonst wäre der zweite Lauf nicht idempotent)
        const applied = tile.measure === undefined && isObject(tile.scale);
        const unitNow = applied ? tile.scale.unit : m.unit;
        const sizeless = unitNow === "%" || unitNow === "pp" ||
            eff.chart?.stackNormalize === "pct100" || eff.chart?.lineIndex === "base100";
        if (!sizeless) { set("labels", "displayUnits", notation.scaling); }
        // Einheit nur dann aus den Beschriftungen nehmen, wenn sie im Titel wirklich ankommt: aus dem Formatstring
        // hängt das Visual sie selbst an, sonst muss der wirksame kpi „in <Einheit>“ tragen
        const kpi = explicit.ibcsTitle?.kpi !== undefined ? explicit.ibcsTitle.kpi : d.ibcsTitle?.kpi;
        if (known && (m.source.unit === "format" || (!scatter && hasUnitText(kpi)))) { set("labels", "unitSuffix", false); }
        set("labels", "roundedZero", notation.numbers.roundedZero);
        // Wertung umkehren nur bei ausdrücklichem measure.good; ein Kostentoken im Namen ist nur ein Hinweis (VARIANCE_SIGN)
        if (m.source.good === "measure") { set("chart", "invert", m.good === "down"); }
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
            const explicit = withoutTemplateTitle(isObject(tile.objects) ? tile.objects : {}, templateTitles(catalog, tile), tile.visual);
            const eff0 = effectiveObjects(catalog, tile);
            const decided = decide(spec, page, tile, notation, m, eff0, explicit);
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
            const eff = withTemplate(catalog, tile, merged);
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
