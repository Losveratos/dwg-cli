// dwg sandbox profile: schlägt aus schema.json ein Profil vor (Rollen je Spalte, Zeilenmengen, Zeitraum, Szenarien).
// Der Mensch prüft die `notes` und gibt frei; generate liest nur das Profil (und füllt Fehlendes mit diesem Vorschlag).
//
//   proposeProfile(schema, { rows, from, to, actualTo, seed, lang, today, maxRows }) → { profile, notes }
//   resolveColumn(spec)        Rolle mit Standardwerten (das Profil nennt nur Abweichungen)
//   ROLE_DEFAULTS, SCENARIOS   Standardwerte je Rolle und Szenario
//   scenarioOf(name)           "Umsatz PY" → { code: "PY", family: "umsatz" }
//   scenarioCode(text)         "Vorjahr" → "PY"
//   accountStructure(tp, lang) Konten (GuV-Vorlage mit Pflichtwerten) oder generische Ebenen für eine Tabelle
//   months(from, to)           ["2025-01", …]
//
// Rollen: key, foreignKey, date, datepart, amount, quantity, price, percent, scenario, category, level, name, email,
// phone, code, text, bool, sortOf, constant, null.
import { createRng } from "./rng.mjs";
import { categoryDefaults, pnlTemplate, pnlClass } from "./names.mjs";

export const PROFILE_VERSION = 1;
export const DEFAULT_MAX_ROWS = 200000;
export const DEFAULT_SEED = 1882;

/** Standardwerte je Rolle; das Profil nennt nur, was davon abweicht oder abgeleitet ist */
export const ROLE_DEFAULTS = {
    key: {},
    foreignKey: { skew: "uniform" },
    date: {},
    datepart: {},
    amount: { mean: 10000, spread: 0.5, season: "standard", trend: 0.04, onlyActual: true, decimals: 2 },
    quantity: { mean: 120, spread: 0.5, decimals: 0, onlyActual: true },
    price: { mean: 40, spread: 0.5, decimals: 2, onlyActual: true },
    percent: { min: 0, max: 1, decimals: 4 },
    scenario: {},
    category: {},
    level: {},
    name: { kind: "text" },
    email: {},
    phone: {},
    code: { pattern: "C-{0000}" },
    text: {},
    bool: { p: 0.8 },
    sortOf: {},
    constant: { value: null },
    null: {},
};
export const ROLES = Object.keys(ROLE_DEFAULTS);

/** Szenarien: PY aus dem Vorjahr, PL und BU aus der glatten Basis mal Faktor je Kombination und Jahr, FC nach Ist aus PL */
export const SCENARIOS = {
    AC: {},
    PY: { factor: [0.98, 1.02] },
    PL: { factor: [1.0, 1.08] },
    BU: { factor: [0.99, 1.06] },
    FC: { factor: [0.97, 1.04] },
    FY: { basis: "FC" },
};

/** Saisonmuster je Monat (Mittel 1) */
export const SEASONS = {
    standard: [0.9, 0.88, 1.0, 0.97, 0.99, 1.0, 0.93, 0.9, 1.03, 1.06, 1.11, 1.23],
    summer: [0.74, 0.76, 0.88, 0.97, 1.08, 1.22, 1.32, 1.28, 1.04, 0.93, 0.84, 0.94],
    winter: [1.3, 1.22, 1.08, 0.94, 0.82, 0.74, 0.72, 0.76, 0.88, 1.02, 1.18, 1.34],
    retail: [0.82, 0.8, 0.92, 0.95, 0.97, 0.95, 0.94, 0.96, 0.98, 1.04, 1.2, 1.47],
    none: Array(12).fill(1),
};

export const resolveColumn = spec => ({ ...(ROLE_DEFAULTS[spec?.role] ?? {}), ...(spec ?? {}) });

const norm = s => String(s ?? "").toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
/** Name mit Binnenmajuskeln getrennt: "MonthName" → "month name" */
const words = s => norm(String(s ?? "").replace(/([a-zäöüß])([A-Z])/g, "$1 $2"));

// ---------------------------------------------------------------- Zeitraum

const ym = (y, m) => `${y}-${String(m).padStart(2, "0")}`;
const parseYm = s => { const m = /^(\d{4})-(\d{1,2})$/.exec(String(s ?? "").trim()); return m ? [Number(m[1]), Number(m[2])] : null; };

/** alle Monate von bis (beide eingeschlossen) als "JJJJ-MM" */
export function months(from, to) {
    const a = parseYm(from), b = parseYm(to);
    if (!a || !b) { throw new Error(`Zeitraum ungültig: ${from} bis ${to} (JJJJ-MM)`); }
    const out = [];
    for (let y = a[0], m = a[1]; y < b[0] || (y === b[0] && m <= b[1]); m++) {
        if (m > 12) { m = 1; y++; if (y > b[0]) { break; } }
        out.push(ym(y, m));
    }
    return out;
}

// ---------------------------------------------------------------- Namensmuster

const RX = {
    // Datumstabelle
    year: /^(jahr|year|kalenderjahr|calendar year|geschäftsjahr|geschaeftsjahr|fiscal year|gj|fy|yr)$/,
    monthName: /^(monatsname|month name|monat name|monat kurz|month short|monatsname kurz|month name short|monat text|month text)$/,
    monthLong: /^(monatsname lang|month name long|monat lang|month long)$/,
    month: /^(monat|month|monatsnummer|month no|month nr|month number|month num|month of year|monat nr|monatnr|monat nummer|mon)$/,
    quarter: /^(quartal|quarter|qtr|q|quartalsname|quarter name)$/,
    yearQuarter: /^(jahr quartal|year quarter|quartal jahr|quarter year|jahrquartal|yearquarter)$/,
    period: /^(periode|period|jahr monat|year month|jahrmonat|yearmonth|yyyymm|jjjjmm|monat jahr|month year|monatjahr|monthyear)$/,
    weekday: /^(wochentag|weekday|day of week|tag name|day name|wochentagname|weekday name|wochentag name)$/,
    day: /^(tag|day|tag im monat|day of month|tagnr|day no)$/,
    week: /^(kw|woche|week|kalenderwoche|week of year|iso week|kw nr|week no)$/,
    isActual: /^(ist|is actual|isactual|actual|ist monat|ist periode|has actual|abgeschlossen|closed|is past|vergangen|ist flag)$/,
    // Rollen
    key: /(^| )(id|key|schlüssel|schluessel|nr|nummer|no|code|sk|bk)$|id$|key$/,
    email: /(^| )(e ?mail|email|mail|mailadresse)( |$)|mail$/,
    phone: /(telefon|phone|tel|mobil|mobile|fax|handy)( |$)/,
    country: /^(land|country|staat|nation|landname|country name|länder|laender|countries)$/,
    region: /(^| )(region|bundesland|state|bezirk|gebiet|territory|vertriebsgebiet|province|provinz|kanton)( |$)|region$/,
    city: /(^| )(stadt|city|ort|town|standort|location|wohnort|sitz)( |$)/,
    channel: /(kanal|channel|vertriebsweg|vertriebskanal)/,
    segment: /segment/,
    productCategory: /(kategorie|category|warengruppe|produktgruppe|gruppe|group|sorte|sparte|linie|line|familie|family|klasse|class|subkategorie|subcategory)/,
    brand: /(marke|brand|hersteller|manufacturer)/,
    department: /(abteilung|department|kostenstelle|cost center|costcenter|bereich|division)/,
    status: /(^| )status( |$)/,
    type: /^(typ|type|art|kundentyp|customer type|kundenart)$/,
    size: /(größe|groesse|size|abc)/,
    priority: /priorit/,
    currency: /(währung|waehrung|currency|whrg)/,
    unit: /^(einheit|unit|uom|mengeneinheit|me)$/,
    first: /(vorname|first name|firstname|given name)/,
    last: /(nachname|last name|lastname|surname|family name|familienname)/,
    code: /(code|nr|nummer|number|sku|ean|gtin|kürzel|kuerzel|abk|kennung)$/,
    comment: /(kommentar|comment|bemerkung|notiz|note|hinweis|formel|formula|beschreibung|description|memo|text$)/,
    sinceDate: /(seit|since|gründung|gruendung|founded|eröffnung|eroeffnung|start|beginn|eintritt|anlage|created|erstellt)/,
    // Zahlen
    qty: /(^| )(menge|mengen|qty|quantity|stück|stueck|stk|anzahl|count|units?|volumen|volume|hl|hektoliter|liter|kg|tonnen|tons?|stunden|hours|absatz|pieces|pcs)( |$)|menge$|anzahl$/,
    price: /(^| )(preis|price|stückpreis|einzelpreis|listenpreis|list price|unit price|vk|ek|tarif)( |$)|preis$|price$/,
    percent: /%|(^| )(marge|margin|quote|anteil|share|ratio|prozent|percent|pct|rate|satz|gewichtung|weight)( |$)|quote$|(steuer|zins|rabatt|provisions|mwst|skonto)satz$|anteil$/,
    amount: /(betrag|amount|umsatz|revenue|sales|erlös|erloes|kosten|cost|wert|value|ebit|deckungsbeitrag|gewinn|profit|aufwand|expense|budget|saldo|balance|netto|brutto|net|gross|eur|usd|chf)/,
    costLike: /(kosten|cost|aufwand|expense|einkauf|purchase|cogs|wareneinsatz)/,
    active: /^(aktiv|active|is active|isactive|gültig|gueltig|valid)$/,
    // Konten
    level: /^(l|level|ebene|lvl|stufe)\s?(\d+)$/,
    parent: /^(parent id|parentid|parent|parent key|parentkey|übergeordnet|uebergeordnet|eltern id|elternid|parent konto|parentkonto)$/,
    sign: /^(sign|signconvention|sign convention|vorzeichen|faktor vorzeichen)$/,
    rowType: /^(rowtype|row type|zeilentyp|kontotyp|account type|knotentyp|node type)$/,
    area: /^(bereich|area|kontoart|kontenart|account class|kontenklasse|kategorie)$/,
    sortOrder: /^(sortorder|sort order|sortierung|reihenfolge|sort|order)$/,
};

const TOPIC = [
    ["customer", /(kunde|kunden|customer|client|debitor|abnehmer|käufer|kaeufer|buyer)/],
    ["supplier", /(lieferant|supplier|vendor|kreditor)/],
    ["product", /(produkt|product|artikel|article|item|sku|material|ware|sortiment)/],
    ["employee", /(mitarbeiter|employee|vertreter|sales ?rep|person|staff|verkäufer|verkaeufer|berater|manager|außendienst|aussendienst)/],
    ["scenario", /(szenario|scenario|version|datenart|wertart|value type)/],
    ["account", /(konto|konten|account|guv|pnl|p&l|p ?l|^gl|sachkonto|position|bilanz|kostenart)/],
    ["channel", /(kanal|channel)/],
    ["geo", /^(land|länder|laender|country|countries|region|regionen|geo|geografie|geography|stadt|städte|city|cities|standort|location|filiale|store|markt|gebiet|territory)/],
];
export function tableTopic(table) {
    if (table.kind === "date" || table.isDateTable) { return "date"; }
    const n = words(table.name);
    for (const [t, rx] of TOPIC) { if (rx.test(n)) { return t; } }
    return "other";
}

const SCEN_WORDS = [
    [/^(ac|ist|act|actual|actuals|istwert)$/, "AC"],
    [/^(py|vj|vorjahr|vorjahresist|prior year|ly|last year|vorjahreswert)$/, "PY"],
    [/^(pl|plan|planwert)$/, "PL"],
    [/^(bu|bud|budget)$/, "BU"],
    [/^(fc|fcst|forecast|prognose|hochrechnung|hr|erwartung)$/, "FC"],
    [/^(fy)$/, "FY"],
];
/** Szenario-Kürzel eines Wortes oder Wertes (Ist, Plan, Vorjahr, Forecast, AC, PY …) */
export function scenarioCode(text) {
    const w = norm(text);
    for (const [rx, code] of SCEN_WORDS) { if (rx.test(w)) { return code; } }
    return null;
}

/** Szenario einer Zahlenspalte aus dem Namen: Suffix ` AC`, `_PY`, ` Ist`, ` Plan` …, auch Präfix oder nackt */
export function scenarioOf(name) {
    let n = words(name).replace(/ prior year$/, " py").replace(/ last year$/, " py").replace(/^prior year /, "py ");
    const ws = n.split(" ").filter(Boolean);
    if (!ws.length) { return null; }
    const last = scenarioCode(ws[ws.length - 1]);
    if (last) {
        let rest = ws.slice(0, -1), basis;
        if (last === "FY") {
            const b = rest.length ? scenarioCode(rest[rest.length - 1]) : null;
            basis = b && b !== "FY" ? b : "FC";
            if (b) { rest = rest.slice(0, -1); }
        }
        return { code: last, family: rest.join(" "), ...(basis ? { basis } : {}) };
    }
    const first = scenarioCode(ws[0]);
    if (first && first !== "FY" && ws.length > 1) { return { code: first, family: ws.slice(1).join(" ") }; }
    return null;
}

const isNum = t => ["int64", "double", "decimal"].includes(t);

/** Sprache aus Tabellen- und Spaltennamen */
function guessLang(schema) {
    let de = 0, en = 0;
    const DE = /(datum|jahr|monat|kunde|produkt|umsatz|menge|preis|konto|kosten|betrag|land|stadt|kanal|kategorie|vorjahr|szenario|bezeichnung|artikel|ist$|stück)/;
    const EN = /(date|year|month|customer|product|sales|revenue|amount|qty|quantity|price|account|cost|country|city|channel|category|actual|scenario|item)/;
    for (const t of schema.tables ?? []) {
        for (const n of [t.name, ...(t.columns ?? []).map(c => c.name)]) {
            const w = words(n);
            if (DE.test(w)) { de++; }
            if (EN.test(w)) { en++; }
        }
    }
    return en > de ? "en" : "de";
}

// ---------------------------------------------------------------- Konten und Ebenen

const stems = s => words(s).split(" ").filter(w => w.length >= 4).map(w => w.slice(0, 5));
const shareStem = (a, b) => { const sa = stems(a), sb = stems(b); return sa.some(x => sb.some(y => x === y)); };

/**
 * Konten einer Tabelle mit GuV-Struktur oder generische Ebenen.
 * @param tp     Tabellenprofil (columns mit Rollen; level: k, attr, parent; values = Pflichtwerte)
 * @returns {{ structure, leaves: Node[], nodes: Node[], depthOf(k) }}
 *   Node: { path: [Block, Gruppe, Konto], cls, ratio, fixed, revenueLeaf, sign, block, isLeaf, sortOrder, required }
 */
export function accountStructure(tp, lang) {
    const cols = Object.entries(tp.columns ?? {});
    const levels = cols.filter(([, s]) => s.role === "level" && s.level != null).map(([name, s]) => ({ name, k: s.level, values: s.values ?? [] }))
        .sort((a, b) => a.k - b.k);
    const n = Math.max(1, ...levels.map(l => l.k));
    const nameCol = cols.find(([, s]) => s.role === "name" && s.kind === "account");
    if (tp.structure !== "pnl") { return genericLevels(tp, lang, levels, n); }
    const depthOf = k => (n === 1 ? 0 : n === 2 ? (k === 1 ? 0 : 2) : Math.min(k - 1, 2));
    // Vorlage flach: je Konto Pfad [Block, Gruppe, Konto]
    let leaves = [];
    for (const b of pnlTemplate(lang)) {
        for (const g of b.groups) {
            for (const a of g.accounts) {
                leaves.push({ path: [b.name, g.name, a.name], cls: g.cls ?? b.cls, ratio: a.ratio, fixed: Boolean(a.fixed), revenueLeaf: Boolean(a.revenueLeaf) });
            }
        }
    }
    const claimed = [new Set(), new Set(), new Set()];
    const blockOf = cls => leaves.find(l => l.cls === cls || (cls === "deduction" && l.cls === "revenue"))?.path[0] ?? leaves[leaves.length - 1].path[0];
    const required = [...levels.map(l => ({ d: depthOf(l.k), values: l.values })), ...(nameCol ? [{ d: 2, values: nameCol[1].values ?? [] }] : [])];
    const rename = (d, from, to) => { for (const l of leaves) { if (l.path[d] === from) { l.path[d] = to; } } claimed[d].add(to); };
    const namesAt = d => [...new Set(leaves.map(l => l.path[d]))];
    const clsOf = (d, h) => leaves.find(l => l.path[d] === h)?.cls;
    // 1. gleich (ohne Groß und Klein) oder gleicher Wortstamm derselben Klasse: umbenennen
    const open = [];
    for (const { d, values } of required) {
        for (const v of values) {
            const same = namesAt(d).find(h => h.toLowerCase() === String(v).toLowerCase());
            if (same) { rename(d, same, v); continue; }
            const cls = pnlClass(v);
            const cand = namesAt(d).find(h => !claimed[d].has(h) && (cls == null || clsOf(d, h) === cls) && shareStem(h, v));
            if (cand) { rename(d, cand, v); continue; }
            open.push({ d, v, cls });
        }
    }
    // 2. Ebene 1 (Block) mit bekannter Klasse: ersten freien Block derselben Klasse umbenennen, sonst neu anlegen
    for (const { d, v, cls } of open) {
        if (d === 0 && cls) {
            const cand = namesAt(0).find(h => !claimed[0].has(h) && clsOf(0, h) === cls);
            if (cand) { rename(0, cand, v); continue; }
        }
        const c = cls ?? "cost";
        const block = d === 0 ? v : blockOf(c);
        const leaf = { path: [block, v, v], cls: c, ratio: c === "revenue" ? 0.03 : 0.02, fixed: false, revenueLeaf: false, added: true };
        // eigene Gruppe, hinter das letzte Konto desselben Blocks
        let at = -1;
        leaves.forEach((l, i) => { if (l.path[0] === block) { at = i; } });
        leaves = at < 0 ? [...leaves, leaf] : [...leaves.slice(0, at + 1), leaf, ...leaves.slice(at + 1)];
        claimed[d].add(v);
    }
    // Blöcke, Sortierung, Vorzeichen
    const blocks = [...new Set(leaves.map(l => l.path[0]))];
    const perBlock = new Map();
    for (const l of leaves) {
        const b = blocks.indexOf(l.path[0]);
        const j = perBlock.get(b) ?? 0;
        perBlock.set(b, j + 1);
        Object.assign(l, { block: b, isLeaf: true, sign: l.cls === "revenue" ? 1 : -1, sortOrder: (b + 1) * 10 + j + 1, blockSort: (b + 1) * 10, index: j });
    }
    const nodes = blocks.map((name, b) => ({ path: [name, null, null], cls: leaves.find(l => l.block === b).cls, isLeaf: false, block: b,
        sign: leaves.find(l => l.block === b).cls === "revenue" ? 1 : -1, sortOrder: (b + 1) * 10, blockSort: (b + 1) * 10 }));
    if (!leaves.some(l => l.revenueLeaf)) { const r = leaves.find(l => l.cls === "revenue"); if (r) { r.revenueLeaf = true; r.ratio = 1; } }
    return { structure: "pnl", leaves, nodes, depthOf, levels: n };
}

/** generische Ebenen: Bereich A, Gruppe A1, Untergruppe A1a …; Pflichtwerte ersetzen die ersten erzeugten Namen */
function genericLevels(tp, lang, levels, n) {
    const de = lang !== "en";
    const label = d => (d === 0 ? (de ? "Bereich" : "Area") : d === 1 ? (de ? "Gruppe" : "Group") : d === 2 ? (de ? "Untergruppe" : "Subgroup") : `${de ? "Ebene" : "Level"} ${d + 1}`);
    const branch = [4, 3, 2, 2, 2];
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let paths = [[]];
    for (let d = 0; d < n; d++) {
        const req = levels.find(l => l.k === d + 1)?.values ?? [];
        const width = Math.max(branch[d] ?? 2, d === 0 ? req.length : 0);
        const next = [];
        for (const p of paths) {
            for (let i = 0; i < width; i++) {
                const code = d === 0 ? letters[i % 26] : d === 1 ? `${p.code ?? ""}${i + 1}` : `${p.code ?? ""}${String.fromCharCode(97 + (i % 26))}`;
                const q = [...p, `${label(d)} ${code}`];
                q.code = code;
                next.push(q);
            }
        }
        // Pflichtwerte: auf die ersten Namen dieser Ebene verteilen
        const distinct = [...new Set(next.map(p => p[d]))];
        req.forEach((v, i) => {
            const old = distinct[i % distinct.length];
            if (i < distinct.length) { for (const p of next) { if (p[d] === old) { p[d] = v; } } }
        });
        paths = next;
    }
    const leaves = paths.map((p, i) => ({ path: p.slice(), cls: null, isLeaf: true, block: 0, sign: 1, sortOrder: i + 1, blockSort: 1, index: i }));
    return { structure: "generic", leaves, nodes: [], depthOf: k => k - 1, levels: n };
}

// ---------------------------------------------------------------- Vorschlag

/**
 * @param schema  schema.json (Version 1)
 * @param o.rows      { Tabelle: Zeilen } überschreibt den Vorschlag
 * @param o.from      "JJJJ-MM" (Standard: Januar Vorjahr)
 * @param o.to        "JJJJ-MM" (Standard: Dezember laufendes Jahr)
 * @param o.actualTo  "JJJJ-MM" letzter Ist-Monat (Standard: Vormonat, höchstens to)
 * @param o.seed      Zahl (Standard 1882)
 * @param o.lang      de | en (Standard: aus den Namen)
 * @param o.today     Date für die Standardwerte des Zeitraums
 * @param o.maxRows   Obergrenze je Faktentabelle (Standard 200000)
 * @returns {{ profile, notes: string[] }}
 */
export function proposeProfile(schema, { rows: rowsOpt = {}, from, to, actualTo, seed = DEFAULT_SEED, lang, today = new Date(), maxRows = DEFAULT_MAX_ROWS } = {}) {
    if (!schema || !Array.isArray(schema.tables)) { throw new Error("schema.json ohne tables"); }
    const notes = [];
    const note = s => { if (!notes.includes(s)) { notes.push(s); } };
    const locale = lang === "en" || lang === "de" ? lang : guessLang(schema);
    if (!lang) { note(`Sprache ${locale} (aus den Spaltennamen).`); }

    // Zeitraum
    const y = today.getFullYear(), mNow = today.getMonth() + 1;
    const pFrom = from ?? `${y - 1}-01`, pTo = to ?? `${y}-12`;
    const all = months(pFrom, pTo);
    if (!all.length) { throw new Error(`Zeitraum leer: ${pFrom} bis ${pTo}`); }
    let pAct = actualTo ?? (mNow === 1 ? ym(y - 1, 12) : ym(y, mNow - 1));
    if (pAct > pTo) { pAct = pTo; }
    if (pAct < pFrom) { pAct = all[0]; note(`Ist bis ${pAct} gesetzt (vor dem Zeitraum angegeben).`); }
    if (!from || !to || !actualTo) { note(`Zeitraum ${pFrom} bis ${pTo}, Ist bis ${pAct}${!actualTo ? " (Vormonat von heute)" : ""}: anpassen mit --from, --to, --actual-to.`); }
    const actualMonths = all.filter(m => m <= pAct);

    // Tabellen, die erzeugt werden
    const tables = schema.tables.filter(t => !["parameter", "calculated"].includes(t.kind));
    for (const t of schema.tables) {
        if (t.kind === "parameter" || t.kind === "calculated") { note(`'${t.name}' (${t.kind}) wird nicht erzeugt.`); }
    }
    const byName = new Map(tables.map(t => [t.name, t]));
    const colOf = (t, c) => byName.get(t)?.columns.find(x => x.name === c);

    // Pflichtwerte, Aggregationen, Wahrheitswerte aus usage
    const req = new Map();                // "T\u0000C" → Werte
    const addReq = (t, c, vals) => { const k = `${t}\u0000${c}`; req.set(k, [...new Set([...(req.get(k) ?? []), ...vals.map(String)])]); };
    for (const r of schema.usage?.requiredValues ?? []) { addReq(r.table, r.column, r.values ?? []); }
    const aggregated = new Set((schema.usage?.aggregated ?? []).map(a => `${a.table}\u0000${a.column}`));
    const filteredBool = new Set((schema.usage?.filteredBool ?? []).map(a => `${a.table}\u0000${a.column}`));

    // Beziehungen: from = n-Seite (Fremdschlüssel), to = Schlüssel bzw. Wertevorrat
    const fks = new Map();                // "T\u0000C" → { to, active, cardinality }
    const targets = new Map();            // Tabelle → Schlüsselspalte (Ziel einer Beziehung)
    for (const r of schema.relationships ?? []) {
        if (!byName.has(r.from?.[0]) || !byName.has(r.to?.[0])) { continue; }
        if (!colOf(...r.from) || !colOf(...r.to)) { note(`Beziehung ${r.from.join(".")} → ${r.to.join(".")}: Spalte fehlt, übergangen.`); continue; }
        const k = `${r.from[0]}\u0000${r.from[1]}`;
        if (!fks.has(k) || r.active !== false) { fks.set(k, { to: [...r.to], active: r.active !== false, cardinality: r.cardinality ?? "manyToOne" }); }
        if ((r.cardinality ?? "manyToOne") !== "manyToMany" && !targets.has(r.to[0])) { targets.set(r.to[0], r.to[1]); }
    }
    // Pflichtwerte auf Fremdschlüsseln gehören zum Schlüssel der Zieltabelle
    for (const [k, vals] of [...req]) {
        const fk = fks.get(k);
        if (fk) { addReq(fk.to[0], fk.to[1], vals); }
    }

    const dateTables = new Set(tables.filter(t => t.kind === "date" || t.isDateTable).map(t => t.name));
    const keyOf = t => t.columns.find(c => c.isKey && !c.calculated)?.name ?? targets.get(t.name)
        ?? t.columns.find(c => !c.calculated && RX.key.test(words(c.name)) && !fks.has(`${t.name}\u0000${c.name}`))?.name ?? null;
    const sortTargets = t => {                // Sortierspalte → Spalte, die nach ihr sortiert
        const m = new Map();
        for (const c of t.columns) { if (c.sortBy && !m.has(c.sortBy)) { m.set(c.sortBy, c.name); } }
        return m;
    };
    const rng = createRng(seed, "profile");

    const profile = { profileVersion: PROFILE_VERSION, seed, period: { from: pFrom, to: pTo, actualTo: pAct }, locale, tables: {} };
    const facts = [];

    // ---- Datumstabellen
    const dateGrain = new Map();
    for (const t of tables.filter(t => dateTables.has(t.name))) {
        const cols = {};
        const st = sortTargets(t);
        const key = t.columns.find(c => c.isKey && c.dataType === "dateTime")?.name ?? t.columns.find(c => c.dataType === "dateTime" && !c.calculated)?.name;
        let day = false;
        for (const c of t.columns) {
            if (c.calculated) { note(`'${t.name}'[${c.name}] ist berechnet: wird nicht erzeugt.`); continue; }
            const w = words(c.name);
            if (c.name === key) { cols[c.name] = { role: "date" }; continue; }
            if (st.has(c.name) && !RX.month.test(w) && !RX.year.test(w)) { cols[c.name] = { role: "sortOf", of: st.get(c.name) }; continue; }
            const part = datePart(c, w, filteredBool.has(`${t.name}\u0000${c.name}`));
            if (part) {
                if (["day", "weekday", "weekdayNo", "week"].includes(part)) { day = true; }
                cols[c.name] = { role: "datepart", part };
                continue;
            }
            cols[c.name] = fallback(t, c, w, note);
        }
        if (!key) { note(`'${t.name}': keine Datumsspalte, Datumstabelle bleibt leer.`); }
        const grain = day ? "day" : "month";
        dateGrain.set(t.name, grain);
        const days = grain === "day" ? daysBetween(all[0], all[all.length - 1]) : all.length;
        profile.tables[t.name] = { rows: days, grain, columns: cols };
        note(`'${t.name}': eine Zeile je ${grain === "day" ? "Tag" : "Monat"}${grain === "month" ? " (keine Tagesspalten)" : ""}, ${days} Zeilen.`);
    }

    // ---- Dimensionen, Brücken, Fakten: Rollen je Spalte
    const accountTables = new Set();
    for (const t of tables.filter(t => !dateTables.has(t.name))) {
        const topic = tableTopic(t);
        const st = sortTargets(t);
        const key = t.kind === "fact" ? null : keyOf(t);
        const cols = {};
        const isFact = t.kind === "fact";
        const levelCols = t.columns.filter(c => RX.level.test(words(c.name)) || RX.parent.test(words(c.name)));
        const isAccount = !isFact && (topic === "account" || levelCols.length > 0);
        const scen = new Map();
        // Familien der Szenario-Spalten
        if (isFact) {
            for (const c of t.columns) {
                if (c.calculated || !isNum(c.dataType) || fks.has(`${t.name}\u0000${c.name}`)) { continue; }
                const s = scenarioOf(c.name);
                if (s) { scen.set(c.name, s); }
            }
        }
        const famBase = fam => [...scen].find(([, s]) => s.family === fam && s.code === "AC")?.[0] ?? null;
        for (const c of t.columns) {
            const k = `${t.name}\u0000${c.name}`;
            if (c.calculated) { note(`'${t.name}'[${c.name}] ist berechnet: wird nicht erzeugt.`); continue; }
            const w = words(c.name);
            const values = req.get(k);
            const fk = fks.get(k);
            if (c.name === key && !fk) {
                cols[c.name] = keySpec(t, c, w, values, topic, locale);
                continue;
            }
            if (fk) {
                const spec = { role: "foreignKey", to: fk.to };
                const target = byName.get(fk.to[0]);
                if (dateTables.has(fk.to[0])) {
                    const primary = !Object.values(cols).some(s => s.role === "foreignKey" && dateTables.has(s.to[0]) && !s.offset);
                    if (dateGrain.get(fk.to[0]) === "month") { spec.grainMonth = true; }
                    if (!primary || !fk.active) { spec.offset = [0, 30]; }
                } else {
                    const tt = tableTopic(target);
                    if (tt === "customer") { spec.skew = "pareto"; } else if (tt === "product" || tt === "supplier" || tt === "employee") { spec.skew = "zipf"; }
                }
                if (fk.cardinality === "manyToMany") { spec.manyToMany = true; }
                cols[c.name] = spec;
                continue;
            }
            if (st.has(c.name)) { cols[c.name] = { role: "sortOf", of: st.get(c.name) }; continue; }
            // ohne sortBy (Lakehouse): "KanalSort", "Kanal_Sort", "Kanal Reihenfolge" sortiert die Spalte "Kanal"
            const so = isNum(c.dataType) && /^(.+?) ?(sort|sortierung|order|reihenfolge|sortorder|sort order)$/.exec(w);
            const sortedCol = so && t.columns.find(x => x !== c && !x.calculated && words(x.name) === so[1]);
            if (sortedCol) { cols[c.name] = { role: "sortOf", of: sortedCol.name }; continue; }
            if (isAccount) {
                const lv = RX.level.exec(w);
                if (lv) { cols[c.name] = { role: "level", level: Number(lv[2]), ...(values ? { values } : {}) }; continue; }
                if (RX.parent.test(w)) { cols[c.name] = { role: "level", parent: true }; continue; }
                if (topic === "account") {
                    if (RX.sign.test(w)) { cols[c.name] = { role: "level", attr: "sign" }; continue; }
                    if (RX.rowType.test(w)) { cols[c.name] = { role: "level", attr: "rowType" }; continue; }
                    if (RX.area.test(w) && c.dataType === "string") { cols[c.name] = { role: "level", attr: "area" }; continue; }
                    if (RX.sortOrder.test(w) && isNum(c.dataType)) { cols[c.name] = { role: "level", attr: "sortOrder" }; continue; }
                    if (RX.comment.test(w) || /invert|brücke|bruecke|bridge/.test(w)) { cols[c.name] = { role: "null" }; continue; }
                    if (c.dataType === "string" && (w === words(t.name) || /^(konto|account|kontoname|account name|bezeichnung|name|kontobezeichnung|position)$/.test(w))) {
                        cols[c.name] = { role: "name", kind: "account", ...(values ? { values } : {}) };
                        continue;
                    }
                }
            }
            if (isFact && scen.has(c.name)) {
                const s = scen.get(c.name);
                const kind = familyKind(s.family);
                if (s.code === "AC") {
                    cols[c.name] = { ...numericSpec(t, c, kind, s.family, true), base: true };
                } else {
                    const of = famBase(s.family);
                    cols[c.name] = { role: "scenario", of, scenario: s.code, ...(of ? {} : { family: s.family, measure: kind }),
                        ...(SCENARIOS[s.code].factor ? { factor: SCENARIOS[s.code].factor } : {}), ...(s.basis ? { basis: s.basis } : {}) };
                }
                continue;
            }
            const spec = columnSpec(t, c, w, { values, topic, isFact, locale, aggregated: aggregated.has(k), filteredBool: filteredBool.has(k), note });
            cols[c.name] = spec;
        }
        const tp = { rows: 0, columns: cols };
        if (isAccount) {
            const hasLevels = Object.values(cols).some(s => s.role === "level" && s.level != null);
            const reqVals = Object.values(cols).flatMap(s => (s.role === "level" || s.role === "name" ? s.values ?? [] : []));
            const pnlLike = reqVals.length ? reqVals.some(v => pnlClass(v)) : topic === "account";
            tp.structure = pnlLike ? "pnl" : "generic";
            if (!hasLevels && tp.structure === "generic") { delete tp.structure; }
            if (tp.structure === "pnl") {
                const hasSign = Object.values(cols).some(s => s.attr === "sign");
                tp.costSign = hasSign ? "positive" : "negative";
                for (const spec of Object.values(cols)) { if (spec.role === "key") { delete spec.pattern; } }
                accountTables.add(t.name);
                note(`'${t.name}': GuV-Struktur aus der Vorlage${reqVals.length ? ", Pflichtwerte eingefügt" : ""}; Kosten ${hasSign ? "positiv mit Vorzeichenspalte" : "negativ in den Fakten"}.`);
            } else if (tp.structure === "generic") {
                note(`'${t.name}': generische Ebenen (Bereich, Gruppe …), keine GuV erkannt.`);
            }
        }
        // Szenario-Dimension: Werte des Namens bzw. Schlüssels sind Szenarien
        if (!isFact && topic === "scenario") {
            const vcol = Object.entries(cols).find(([, s]) => s.role === "category" || s.role === "name") ?? Object.entries(cols).find(([, s]) => s.role === "key");
            if (vcol) {
                const vals = vcol[1].values?.length ? vcol[1].values : categoryDefaults("scenario", locale).values;
                vcol[1].role = vcol[1].role === "key" ? "key" : "category";
                vcol[1].values = vals;
                delete vcol[1].kind;
                tp.scenarios = vcol[0];
                note(`'${t.name}': Szenario-Dimension mit ${vals.join(", ")}.`);
            }
        }
        if (isFact) {
            // Szenario-Spalte (Kategorie mit Szenario-Werten) in den Fakten
            for (const [name, s] of Object.entries(cols)) {
                if (s.role === "category" && (/szenario|scenario|version|datenart|wertart/.test(words(name)) || (s.values?.length && s.values.every(v => scenarioCode(v))))) {
                    s.values = s.values?.length ? s.values : categoryDefaults("scenario", locale).values;
                    s.scenarioAxis = true;
                    note(`'${t.name}'[${name}]: Szenario-Spalte mit ${s.values.join(", ")}.`);
                }
            }
            facts.push(t);
        }
        profile.tables[t.name] = tp;
    }

    // ---- Zeilenmengen der Dimensionen (Brücken zuletzt, sie richten sich nach ihrer ersten Dimension)
    const dims = tables.filter(t => !dateTables.has(t.name) && t.kind !== "fact");
    for (const t of [...dims.filter(t => t.kind !== "bridge"), ...dims.filter(t => t.kind === "bridge")]) {
        const tp = profile.tables[t.name];
        let n;
        if (tp.structure) {
            n = accountRows(tp, locale);
        } else if (tp.scenarios) {
            n = tp.columns[tp.scenarios].values.length;
        } else {
            const topic = tableTopic(t);
            const keySpecV = Object.values(tp.columns).find(s => s.role === "key");
            n = keySpecV?.values && keySpecV.fromCategory ? keySpecV.values.length
                : ({ customer: 40, product: 24, employee: 12, supplier: 20, channel: 5, geo: 16, account: 20 })[topic] ?? 12;
            const most = Math.max(0, ...Object.values(tp.columns).map(s => (s.role === "category" || s.role === "level" || s.role === "name") ? (s.values?.length ?? 0) : 0));
            const keyReq = keySpecV?.values?.length ?? 0;
            n = Math.max(n, most, keyReq);
            if (!keySpecV?.fromCategory) { n = Math.min(200, Math.max(10, n)); }
            if (t.kind === "bridge") {
                const owner = Object.values(tp.columns).find(s => s.role === "foreignKey");
                n = Math.round((profile.tables[owner?.to?.[0]]?.rows ?? 20) * 1.8);
                tp.perOwner = [1, 3];
            }
        }
        if (rowsOpt[t.name] != null) { n = Number(rowsOpt[t.name]); }
        tp.rows = n;
    }

    // ---- Fakten: Raster und Zeilen
    for (const t of facts) {
        const tp = profile.tables[t.name];
        const cols = Object.entries(tp.columns);
        const dateCol = cols.find(([, s]) => s.role === "foreignKey" && dateTables.has(s.to[0]) && !s.offset)?.[0]
            ?? cols.find(([, s]) => s.role === "date")?.[0] ?? null;
        if (!dateCol) {
            const d = t.columns.find(c => c.dataType === "dateTime" && !c.calculated && tp.columns[c.name]?.role !== "foreignKey");
            if (d) { tp.columns[d.name] = { role: "date", grainMonth: true }; note(`'${t.name}'[${d.name}]: Zeilendatum ohne Datumstabelle, je Monat.`); }
        }
        const dc = cols.find(([, s]) => s.role === "foreignKey" && dateTables.has(s.to[0]) && !s.offset)?.[0]
            ?? Object.entries(tp.columns).find(([, s]) => s.role === "date")?.[0] ?? null;
        const accountCol = cols.find(([, s]) => s.role === "foreignKey" && accountTables.has(s.to[0]))?.[0] ?? null;
        const scenarioFk = cols.find(([, s]) => s.role === "foreignKey" && profile.tables[s.to[0]]?.scenarios)?.[0] ?? null;
        const axisCol = cols.find(([, s]) => s.scenarioAxis)?.[0] ?? null;
        const main = cols.filter(([n, s]) => s.role === "foreignKey" && n !== dc && n !== accountCol && n !== scenarioFk && !s.offset && !dateTables.has(s.to[0]));
        const hasScen = cols.some(([, s]) => s.role === "scenario") || Boolean(scenarioFk || axisCol);
        const nMonths = dc ? (hasScen ? all.length : actualMonths.length) : 1;
        const nAcc = accountCol ? accountStructure(profile.tables[cols.find(([n]) => n === accountCol)[1].to[0]], locale).leaves.length : 1;
        const nScen = scenarioFk ? profile.tables[tp.columns[scenarioFk].to[0]].rows : axisCol ? tp.columns[axisCol].values.length : 1;
        const product = main.reduce((p, [, s]) => p * Math.max(1, distinctCount(profile, s.to)), 1);
        let combos = Math.min(product, Math.max(Math.min(product, 50), Math.round(product * 0.35)), 600);
        let n = nMonths * combos * nAcc * nScen;
        if (n > maxRows) {
            combos = Math.max(1, Math.floor(maxRows / (nMonths * nAcc * nScen)));
            n = nMonths * combos * nAcc * nScen;
            note(`'${t.name}': auf ${n} Zeilen begrenzt (Obergrenze ${maxRows}).`);
        }
        if (rowsOpt[t.name] != null) { n = Number(rowsOpt[t.name]); }
        tp.rows = n;
        tp.grain = [dc, ...main.map(([n]) => n), accountCol, scenarioFk ?? axisCol].filter(Boolean);
        // Basis-Betrag: Mittelwert je Zeile nach Name
        for (const [name, s] of Object.entries(tp.columns)) {
            if (s.role === "amount" && s.base) { note(`'${t.name}'[${name}]: Basis der Szenarien (Ist bis ${pAct}).`); }
            if (s.role === "scenario" && !s.of) { note(`'${t.name}'[${name}]: Szenario ${s.scenario} ohne Ist-Spalte, aus einer inneren Basis.`); }
        }
        // Geschichten: ein Mitglied der größten Hauptdimension bricht ein, eines wächst (letztes Ist-Jahr)
        const big = main.slice().sort((a, b) => distinctCount(profile, b[1].to) - distinctCount(profile, a[1].to))[0];
        if (big && dc && actualMonths.length >= 6) {
            const cnt = distinctCount(profile, big[1].to);
            if (cnt >= 4) {
                const lastYear = pAct.slice(0, 4);
                const startM = Math.max(1, Number(pAct.slice(5)) - 4);
                const a = rng.int(1, Math.max(1, Math.floor(cnt / 2))), b = rng.int(Math.floor(cnt / 2) + 1, cnt);
                tp.events = [
                    { column: big[0], row: a, from: ym(lastYear, startM), factor: 0.7 },
                    { column: big[0], row: b, from: ym(lastYear, Math.max(1, startM - 2)), factor: 1.25 },
                ];
                note(`'${t.name}': zwei Geschichten in ${big[0]} (Zeile ${a} ab ${tp.events[0].from} −30 %, Zeile ${b} ab ${tp.events[1].from} +25 %), in events änderbar.`);
            }
        }
    }
    return { profile, notes };
}

/** Zeilen einer Kontentabelle aus der Struktur (Konten, bei Parent-Child dazu die Blöcke) */
function accountRows(tp, lang) {
    const s = accountStructure(tp, lang);
    const parentChild = Object.values(tp.columns).some(c => c.role === "level" && c.parent);
    return s.leaves.length + (parentChild ? s.nodes.length : 0);
}

/** Anzahl der Werte, auf die ein Fremdschlüssel zeigt (Zeilen der Zieltabelle) */
function distinctCount(profile, to) {
    return profile.tables[to?.[0]]?.rows ?? 1;
}

function daysBetween(fromYm, toYm) {
    const [y1, m1] = fromYm.split("-").map(Number), [y2, m2] = toYm.split("-").map(Number);
    return Math.round((Date.UTC(y2, m2, 1) - Date.UTC(y1, m1 - 1, 1)) / 86400000);
}

/** Teil eines Datums aus Spaltenname und Typ, null wenn keiner passt */
function datePart(c, w, filtered) {
    const num = isNum(c.dataType), str = c.dataType === "string";
    if (c.dataType === "boolean") { return RX.isActual.test(w) || filtered ? "isActual" : null; }
    if (c.dataType === "dateTime") { return "date"; }
    if (RX.yearQuarter.test(w)) { return "yearQuarter"; }
    if (RX.monthLong.test(w)) { return "monthLong"; }
    if (RX.monthName.test(w) || (str && /^(monat|month)$/.test(w))) { return "monthName"; }
    if (RX.month.test(w)) { return num ? "month" : "monthName"; }
    if (RX.year.test(w)) { return "year"; }
    if (RX.quarter.test(w)) { return num ? "quarterNo" : "quarter"; }
    if (RX.period.test(w)) { return num ? "yearMonth" : /monat jahr|month year|monatjahr|monthyear/.test(w) ? "monthYear" : "period"; }
    if (RX.weekday.test(w)) { return num ? "weekdayNo" : "weekday"; }
    if (RX.week.test(w)) { return "week"; }
    if (RX.day.test(w) && num) { return "day"; }
    return null;
}

/** Art einer Szenario-Familie nach ihrem Namen */
function familyKind(family) {
    if (RX.qty.test(family)) { return "quantity"; }
    if (RX.price.test(family)) { return "price"; }
    return "amount";
}

/** Zahlenspalte in Fakten (Basis oder ohne Szenario) */
function numericSpec(t, c, kind, family, base) {
    const w = words(c.name);
    if (kind === "quantity") {
        return { role: "quantity", ...(/(^| )(hl|hektoliter|liter|kg|tonnen|tons?|stunden|hours)( |$)/.test(w) ? { mean: 60, decimals: 1 } : {}),
            ...(c.dataType === "int64" ? { decimals: 0 } : {}) };
    }
    if (kind === "price") { return { role: "price" }; }
    const spec = { role: "amount" };
    if (RX.costLike.test(w) || RX.costLike.test(family)) { spec.mean = 6500; }
    if (/(rabatt|discount|skonto|bonus|boni|nachlass|rebate)/.test(w)) { spec.mean = 600; }
    if (c.dataType === "int64") { spec.decimals = 0; }
    return spec;
}

function keySpec(t, c, w, values, topic, locale) {
    // Schlüssel, der selbst eine Kategorie ist (Kanal, Segment, Land …): Werte aus der Kategorie
    const cat = categoryTopic(w, topic);
    if (c.dataType === "string" && cat && !RX.key.test(w)) {
        const d = cat === "geo" ? null : categoryDefaults(cat, locale);
        const vals = [...new Set([...(values ?? []), ...(d?.values ?? [])])];
        if (vals.length) { return { role: "key", values: vals, fromCategory: true }; }
    }
    if (c.dataType === "string" && !RX.key.test(w) && (topic === "scenario")) {
        return { role: "key", values: values?.length ? values : categoryDefaults("scenario", locale).values, fromCategory: true };
    }
    const spec = { role: "key" };
    if (c.dataType === "string") {
        const letters = String(t.name).normalize("NFD").replace(/[^A-Za-z]/g, "");
        spec.pattern = `${(letters[0] ?? "X").toUpperCase()}{000}`;
    }
    if (values?.length) { spec.values = values; }
    return spec;
}

/** Kategorie-Thema einer Spalte (Kanal, Segment …), geo für Land/Region/Stadt */
function categoryTopic(w, topic) {
    if (RX.channel.test(w)) { return "channel"; }
    if (RX.segment.test(w)) { return "segment"; }
    if (RX.country.test(w) || RX.region.test(w) || RX.city.test(w)) { return "geo"; }
    if (RX.currency.test(w)) { return "currency"; }
    if (RX.unit.test(w)) { return "unit"; }
    if (RX.status.test(w)) { return "status"; }
    if (RX.priority.test(w)) { return "priority"; }
    if (RX.department.test(w)) { return "department"; }
    if (RX.type.test(w)) { return "type"; }
    if (RX.size.test(w)) { return "size"; }
    if (RX.productCategory.test(w)) { return topic === "scenario" ? "scenario" : "productCategory"; }
    return null;
}

/** Rolle einer gewöhnlichen Spalte (kein Schlüssel, kein Fremdschlüssel, keine Sortierspalte) */
function columnSpec(t, c, w, { values, topic, isFact, locale, aggregated, filteredBool, note }) {
    const tname = words(t.name);
    if (c.dataType === "boolean") {
        if (filteredBool || RX.isActual.test(w)) { return { role: "datepart", part: "isActual" }; }
        return RX.active.test(w) ? { role: "bool", p: 0.9 } : { role: "bool" };
    }
    if (c.dataType === "dateTime") {
        return isFact ? { role: "datepart", part: "date", offset: [0, 30] } : { role: "datepart", part: "date", offset: [-1800, 0] };
    }
    if (isNum(c.dataType)) {
        if (isFact) {
            const dp = datePart(c, w, false);
            if (dp && ["year", "month", "quarterNo", "yearMonth"].includes(dp)) { return { role: "datepart", part: dp }; }
            if (RX.percent.test(w)) { return percentSpec(w); }
            if (RX.price.test(w)) { return { role: "price" }; }
            if (RX.qty.test(w)) { return numericSpec(t, c, "quantity", "", false); }
            if (RX.amount.test(w) || aggregated || c.dataType !== "int64") {
                if (!RX.amount.test(w) && !aggregated) { note(`'${t.name}'[${c.name}]: als Betrag angenommen.`); }
                return numericSpec(t, c, "amount", "", false);
            }
            note(`'${t.name}'[${c.name}]: als Menge angenommen.`);
            return numericSpec(t, c, "quantity", "", false);
        }
        if (RX.percent.test(w)) { return percentSpec(w); }
        if (RX.price.test(w)) { return { role: "price" }; }
        if (RX.qty.test(w)) { return { role: "quantity", mean: 50, onlyActual: false }; }
        if (aggregated || RX.amount.test(w)) { return { role: "amount", mean: 5000, onlyActual: false }; }
        if (RX.year.test(w)) { return { role: "datepart", part: "year", offset: [-1800, 0] }; }
        note(`'${t.name}'[${c.name}]: Zahl ohne bekanntes Muster, als Menge angenommen.`);
        return { role: "quantity", mean: 50, onlyActual: false };
    }
    // Text
    if (values?.length) {
        if (RX.email.test(w)) { return { role: "email" }; }
        const cat = categoryTopic(w, topic);
        if (cat === "geo") { return { role: "name", kind: RX.country.test(w) ? "country" : RX.region.test(w) ? "region" : "city", values }; }
        if (w === tname || /name$|bezeichnung/.test(w)) { return { role: "name", kind: nameKind(topic, w), values }; }
        // Pflichtwerte mit den Standardwerten des Themas mischen (Reihenfolge der Standardwerte, neue hinten)
        const d = cat ? categoryDefaults(cat, locale) : null;
        if (d && values.some(v => d.values.includes(v))) {
            const extra = values.filter(v => !d.values.includes(v));
            return { role: "category", values: [...d.values, ...extra], weights: [...d.weights, ...extra.map(() => 0.1)] };
        }
        return { role: "category", values };
    }
    if (RX.email.test(w)) { return { role: "email" }; }
    if (RX.phone.test(w)) { return { role: "phone" }; }
    if (RX.first.test(w)) { return { role: "name", kind: "person", part: "first" }; }
    if (RX.last.test(w)) { return { role: "name", kind: "person", part: "last" }; }
    if (RX.country.test(w)) { return { role: "name", kind: "country" }; }
    if (RX.region.test(w)) { return { role: "name", kind: "region" }; }
    if (RX.city.test(w)) { return { role: "name", kind: "city" }; }
    if (RX.comment.test(w)) { return { role: "null" }; }
    const cat = categoryTopic(w, topic);
    if (cat && cat !== "geo") {
        const d = categoryDefaults(cat, locale);
        if (cat === "productCategory" && topic !== "product") { note(`'${t.name}'[${c.name}]: Kategorie mit Standardwerten (anpassen).`); }
        return { role: "category", values: d.values, weights: d.weights };
    }
    if (RX.brand.test(w)) { return { role: "name", kind: "brand" }; }
    if (w === tname || /^(name|bezeichnung|titel|title|kurzname|short name)$/.test(w) || new RegExp(`^${escapeRx(tname)} ?(name|bezeichnung)$`).test(w)
        || (topic !== "other" && /(name|bezeichnung)$/.test(w))) {
        return { role: "name", kind: nameKind(topic, w) };
    }
    if (RX.code.test(w) || RX.key.test(w)) { return { role: "code", pattern: `${(String(c.name).replace(/[^A-Za-z]/g, "")[0] ?? "C").toUpperCase()}-{0000}` }; }
    if (isFact) { note(`'${t.name}'[${c.name}]: Text ohne bekanntes Muster, als Kategorie angenommen.`); return { role: "category", values: ["A", "B", "C"] }; }
    note(`'${t.name}'[${c.name}]: Rolle unklar, als Text erzeugt.`);
    return { role: "text" };
}

const escapeRx = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function nameKind(topic, w) {
    if (topic === "customer" || topic === "supplier") { return "company"; }
    if (topic === "employee") { return "person"; }
    if (topic === "product") { return "product"; }
    if (topic === "account") { return "account"; }
    if (topic === "geo") { return RX.country.test(w) ? "country" : RX.region.test(w) ? "region" : "city"; }
    if (topic === "channel") { return "channel"; }
    return "text";
}

function percentSpec(w) {
    if (/marge|margin/.test(w)) { return { role: "percent", min: 0.12, max: 0.45 }; }
    if (/rabatt|discount|skonto/.test(w)) { return { role: "percent", min: 0, max: 0.15 }; }
    if (/anteil|share|gewichtung|weight/.test(w)) { return { role: "percent", share: true }; }
    if (/steuer|tax|mwst|vat/.test(w)) { return { role: "percent", min: 0.19, max: 0.19 }; }
    return { role: "percent" };
}

/** Rückfall für Spalten der Datumstabelle ohne Datumsteil */
function fallback(t, c, w, note) {
    note(`'${t.name}'[${c.name}]: kein Datumsteil erkannt, ${c.dataType === "string" ? "als Text" : "leer"} erzeugt.`);
    return c.dataType === "string" ? { role: "text" } : { role: "null" };
}
