// Kacheln ohne Custom Visual: Tabelle (table), Text (text), Bild (image) und Platzhalter (placeholder).
// Ein Modul für CLI, App und Bericht: `dwg app page` kopiert es als vendor/dwg-native/native.js in die App (mit
// native.d.ts), deshalb ohne Node-Importe. MockupKitchen kennt diese Arten als Kachel „table“ (Engine native),
// „text“, „image“ und alle übrigen, die dwg nicht baut (Platzhalter mit Art, Engine und Rollen, Rundweg ohne Verlust).
//
//   { "visual": "table", "bindings": { "rows": ["'T'[Land]"], "values": ["'T'[Umsatz AC]", "'T'[Umsatz PY]"] } }
//   { "visual": "text", "text": "## Überschrift\nText mit **fett** und *kursiv*\n- Punkt" }
//   { "visual": "image", "src": "assets/logo.png", "alt": "Logo" }
//   { "visual": "placeholder", "kind": "gantt", "engine": "custom", "title": "Projektplan",
//     "roles": { "category": ["'P'[Projekt]"], "start": ["'P'[Start]"] }, "text": "Notiz aus dem Mockup" }

/** Arten ohne Custom Visual */
export const NATIVE_VISUALS = ["table", "text", "image", "placeholder"];
/** Arten ohne Abfrage (statischer Inhalt) */
export const STATIC_VISUALS = ["text", "image", "placeholder"];
export const isNativeVisual = v => NATIVE_VISUALS.includes(v);
export const isStaticVisual = v => STATIC_VISUALS.includes(v);

/** Rollen der Tabelle in der Form von ROLES des Adapters (kind je Rolle, Reihenfolge, Höchstzahl) */
export const TABLE_ROLES = { kind: { rows: "Grouping", values: "Measure" }, order: ["rows", "values"], max: { rows: 8, values: 12 } };
/** Felder einer Kachel ohne Custom Visual, die die Spec kennt (außer id, visual, rect, title, subtitle, filters) */
const KEYS = {
    table: ["bindings", "sortBy", "displayNames", "formats", "showItemsWithNoData", "objects"],
    text: ["text", "field", "objects"],
    image: ["src", "alt", "fit", "objects"],
    placeholder: ["kind", "engine", "roles", "text", "objects"],
};
export const IMAGE_FITS = ["contain", "cover"];
/** Bildformate, die App (Data-URL) und Power BI (RegisteredResources) zeigen */
export const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp" };
const BASE = new Set(["id", "visual", "rect", "title", "subtitle", "filters", "pixelFree", "dwgId", "measure", "options", "alternatives", "switchLabel", "switchIndex"]);
const COLUMN_RX = /^\s*'(?:[^']|'')+'\s*\[(?:[^\]]|\]\])+\]\s*$/;
const MEASURE_RX = /^\s*(?:'(?:[^']|'')+'|[A-Za-z_][\w ]*)?\s*\[(?:[^\]]|\]\])+\]\s*$/;
const isObject = v => v != null && typeof v === "object" && !Array.isArray(v);
const list = v => [].concat(v ?? []).filter(x => x != null);

/** Aufbau einer Kachel table, text, image oder placeholder (für specProblems); at: „Seite …, Kachel …“ */
export function nativeProblems(t, at) {
    const out = [];
    const known = new Set([...BASE, ...(KEYS[t.visual] ?? [])]);
    const extra = Object.keys(t).filter(k => !known.has(k));
    if (extra.length) { out.push(`${at}: ${extra.join(", ")} gibt es bei visual „${t.visual}“ nicht (${KEYS[t.visual].join(", ")}).`); }
    if (t.visual === "table") {
        if (!isObject(t.bindings)) { out.push(`${at}: bindings fehlt ({ "rows": ["'T'[Spalte]"], "values": ["'T'[Measure]"] }).`); return out; }
        for (const role of Object.keys(t.bindings)) { if (!TABLE_ROLES.kind[role]) { out.push(`${at}: Tabelle kennt die Rolle „${role}“ nicht (rows, values).`); } }
        const rows = list(t.bindings.rows), values = list(t.bindings.values);
        if (!rows.length && !values.length) { out.push(`${at}: Tabelle ohne Felder (rows und/oder values).`); }
        if (rows.some(r => typeof r !== "string" || !COLUMN_RX.test(r))) { out.push(`${at}: rows nimmt Spalten mit Tabelle ('Tabelle'[Spalte]).`); }
        if (values.some(r => typeof r !== "string" || !r.trim())) { out.push(`${at}: values nimmt Measures ('Tabelle'[Measure]) oder DAX-Ausdrücke.`); }
        for (const [role, max] of Object.entries(TABLE_ROLES.max)) { if (list(t.bindings[role]).length > max) { out.push(`${at}: ${role} nimmt höchstens ${max} Felder.`); } }
    } else if (t.visual === "text") {
        if (typeof t.text !== "string") { out.push(`${at}: text fehlt (Markdown light: # Überschrift, **fett**, *kursiv*, - Punkt).`); }
        if (t.field != null && (typeof t.field !== "string" || !MEASURE_RX.test(t.field))) { out.push(`${at}: field muss ein Feld sein ('Tabelle'[Feld]).`); }
    } else if (t.visual === "image") {
        if (t.src != null && (typeof t.src !== "string" || !t.src.trim())) { out.push(`${at}: src muss ein Dateipfad relativ zur Spec sein (z. B. "assets/logo.png").`); }
        else if (t.src != null && !/^data:/.test(t.src) && !IMAGE_TYPES[extOf(t.src)]) { out.push(`${at}: Bildformat „${extOf(t.src) || "ohne Endung"}“ geht nicht (${Object.keys(IMAGE_TYPES).join(", ")}).`); }
        else if (t.src != null && /^[a-z]+:\/\//i.test(t.src)) { out.push(`${at}: src aus dem Netz (${t.src}) lädt dwg nicht; Datei neben die Spec legen.`); }
        if (t.alt != null && typeof t.alt !== "string") { out.push(`${at}: alt muss ein Text sein.`); }
        if (t.fit != null && !IMAGE_FITS.includes(t.fit)) { out.push(`${at}: fit „${t.fit}“ gibt es nicht (${IMAGE_FITS.join(", ")}).`); }
    } else if (t.visual === "placeholder") {
        if (typeof t.kind !== "string" || !t.kind) { out.push(`${at}: kind fehlt (Art aus MockupKitchen, z. B. "gantt").`); }
        if (t.engine != null && typeof t.engine !== "string") { out.push(`${at}: engine muss ein Text sein (native, deneb, custom, ck).`); }
        if (t.text != null && typeof t.text !== "string") { out.push(`${at}: text muss ein Text sein.`); }
        if (t.roles != null) {
            if (!isObject(t.roles)) { out.push(`${at}: roles muss ein Objekt sein ({ "rolle": ["'Tabelle'[Feld]"] }).`); }
            else {
                for (const [role, refs] of Object.entries(t.roles)) {
                    if (list(refs).some(r => typeof r !== "string" || !MEASURE_RX.test(r))) { out.push(`${at}: roles.${role} nimmt Felder ('Tabelle'[Feld]).`); }
                }
            }
        }
    }
    return out;
}

/** Felder einer Kachel ohne Abfrage, die es im Modell geben soll: [{ role, ref }] (Text: field, Platzhalter: roles) */
export function staticFields(t) {
    if (t.visual === "text") { return t.field ? [{ role: "text", ref: t.field }] : []; }
    if (t.visual === "placeholder") { return Object.entries(isObject(t.roles) ? t.roles : {}).flatMap(([role, refs]) => list(refs).map(ref => ({ role, ref }))); }
    return [];
}

export const extOf = src => (/\.([a-z0-9]+)(?:[?#].*)?$/i.exec(String(src ?? ""))?.[1] ?? "").toLowerCase();

// ---------------------------------------------------------------------------------------------------- Tabelle
/** Ergebnisspalte des n-ten Werts (ab 1) */
export const valueColumn = n => `v${n}`;
/** Anzeigename eines Felds: Measure- bzw. Spaltenname ohne Tabelle */
export const bareName = ref => /\[((?:[^\]]|\]\])+)\]\s*$/.exec(String(ref))?.[1].replace(/\]\]/g, "]") ?? String(ref).trim();

/**
 * Spalten der Tabelle in Anzeigereihenfolge: { key (Ergebnisspalte), ref, label, measure }. Ergebnisspalten wie die
 * Abfrage sie liefert: Gruppenspalten als 'Tabelle'[Spalte] (Konnektor: Tabelle[Spalte]), Werte als [v1] …
 */
export function tableColumns(tile) {
    const b = tile.bindings ?? {}, names = tile.displayNames ?? {};
    const name = (ref, key) => names[ref] ?? names[key] ?? bareName(ref);
    return [
        ...list(b.rows).map(ref => ({ key: ref, ref, label: name(ref, ref), measure: false })),
        ...list(b.values).map((ref, i) => ({ key: `[${valueColumn(i + 1)}]`, ref, label: name(ref, `[${valueColumn(i + 1)}]`), measure: true })),
    ];
}

/**
 * DAX der Tabelle wie Power BI sie für tableEx stellt: SUMMARIZECOLUMNS über rows, je Wert eine Spalte. Filter als
 * TREATAS (lit: daxLiteral des Adapters), Sortierung nach Sortierspalten bzw. einem Wert ({ measure, desc }).
 * @returns {{ query: string }}
 */
export function tableQuery(bindings, { filters = [], sortBy = {}, showItemsWithNoData = false } = {}, lit = v => JSON.stringify(v)) {
    const rows = list(bindings?.rows), values = list(bindings?.values);
    if (!rows.length && !values.length) { throw new Error("Tabelle ohne Felder (rows, values)."); }
    for (const r of rows) { if (!COLUMN_RX.test(r)) { throw new Error(`Tabelle, rows: „${r}“ ist keine Spaltenreferenz ('Tabelle'[Spalte]).`); } }
    const order = [], groupBy = [...rows];
    const clean = e => String(e).replace(/\s+/g, " ").trim();
    for (const [gi, g] of rows.entries()) {
        const s = sortBy?.[g];
        if (s && typeof s === "object") {
            const m = clean(s.measure ?? "");
            const i = values.findIndex(v => clean(v) === m || m === valueColumn(values.indexOf(v) + 1));
            if (i < 0) { throw new Error(`sortBy für „${g}“: „${s.measure}“ steht nicht in values.`); }
            if (gi !== rows.length - 1) { throw new Error(`sortBy für „${g}“: nach einem Wert sortiert nur die innerste Spalte (${rows[rows.length - 1]}).`); }
            order.push(`[${valueColumn(i + 1)}]${s.desc ? " DESC" : ""}`, g);
        } else if (typeof s === "string" && s) {
            if (!COLUMN_RX.test(s)) { throw new Error(`Sortierspalte „${s}“ ist keine Spaltenreferenz.`); }
            if (!groupBy.includes(s)) { groupBy.push(s); }
            order.push(s);
        } else { order.push(g); }
    }
    const tf = filters.map(f => {
        if (!COLUMN_RX.test(f.column)) { throw new Error(`Filterspalte „${f.column}“ ist keine Spaltenreferenz.`); }
        return `TREATAS({${f.values.map(v => lit(v, f.type)).join(", ")}}, ${f.column})`;
    });
    const indent = "        ";
    const args = [...groupBy, ...tf, ...values.map((e, i) => `"${valueColumn(i + 1)}", ${e}`)];
    let table = `SUMMARIZECOLUMNS(\n${args.map(a => indent + a).join(",\n")}\n    )`;
    if (showItemsWithNoData && groupBy.length) {
        table = `ADDMISSINGITEMS(\n${groupBy.map(a => indent + a).join(",\n")},\n    ${table},\n${groupBy.map(a => indent + a).join(",\n")}\n    )`;
        if (tf.length) { table = `CALCULATETABLE(\n    ${table},\n${tf.map(f => indent + f).join(",\n")}\n    )`; }
    }
    return { query: `EVALUATE\n    ${table}${order.length ? `\nORDER BY ${order.join(", ")}` : ""}` };
}

/**
 * Zahl nach einem Formatstring wie in Power BI, so weit die App ihn braucht: Nachkommastellen, Tausendertrennung,
 * Prozent (`0.0 %`), Text vor und nach der Zahl (`#,##0 "€"`). Ohne Format Tausendertrennung ohne Nachkommastellen
 * bei ganzen Zahlen, sonst höchstens zwei.
 */
export function formatValue(v, fmt, locale = "de-DE") {
    if (v == null || v === "") { return ""; }
    if (typeof v !== "number") { return String(v); }
    const f = String(fmt ?? "").split(";")[0];
    if (!f) { return v.toLocaleString(locale, { maximumFractionDigits: Number.isInteger(v) ? 0 : 2 }); }
    const pct = /%/.test(f.replace(/"[^"]*"/g, ""));
    const num = /[#0][#0,.]*/.exec(f.replace(/"[^"]*"/g, m => " ".repeat(m.length)));
    const dec = num ? (/\.([0#]+)/.exec(num[0])?.[1].length ?? 0) : 0;
    const group = num ? num[0].includes(",") && !/,$/.test(num[0]) : false;
    const text = (pct ? v * 100 : v).toLocaleString(locale, { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: group });
    if (!num) { return text; }
    const before = f.slice(0, num.index).replace(/"([^"]*)"/g, "$1").replace(/\\(.)/g, "$1");
    const after = f.slice(num.index + num[0].length).replace(/"([^"]*)"/g, "$1").replace(/\\(.)/g, "$1");
    return `${before}${text}${after}`.trim();
}

// ---------------------------------------------------------------------------------------------------- Text
/**
 * Markdown light → Blöcke: Überschriften (#, ##, ###), Absätze, Aufzählung (- oder *), Leerzeile trennt Absätze.
 * Je Block Läufe mit fett (**…**) und kursiv (*…* oder _…_). Kein HTML, keine Links.
 * @returns {{ type: "h1" | "h2" | "h3" | "p" | "li", runs: { text: string, bold?: true, italic?: true }[] }[]}
 */
export function markdownBlocks(md) {
    const out = [];
    let para = null;
    const flush = () => { if (para) { out.push({ type: "p", runs: inlineRuns(para.join(" ")) }); para = null; } };
    for (const raw of String(md ?? "").replace(/\r\n?/g, "\n").split("\n")) {
        const line = raw.trim();
        if (!line) { flush(); continue; }
        const h = /^(#{1,3})\s+(.*)$/.exec(line);
        const li = /^[-*•]\s+(.*)$/.exec(line);
        if (h) { flush(); out.push({ type: `h${h[1].length}`, runs: inlineRuns(h[2]) }); }
        else if (li) { flush(); out.push({ type: "li", runs: inlineRuns(li[1]) }); }
        else { (para ??= []).push(line); }
    }
    flush();
    return out;
}

/** fett und kursiv in einer Zeile; nicht geschlossene Marken bleiben Text */
export function inlineRuns(s) {
    const runs = [];
    const rx = /\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_/g;
    let at = 0, m;
    while ((m = rx.exec(s))) {
        if (m.index > at) { runs.push({ text: s.slice(at, m.index) }); }
        runs.push(m[1] != null ? { text: m[1], bold: true } : { text: m[2] ?? m[3], italic: true });
        at = m.index + m[0].length;
    }
    if (at < s.length) { runs.push({ text: s.slice(at) }); }
    return runs.length ? runs : [{ text: "" }];
}

// ---------------------------------------------------------------------------------------------------- Platzhalter
/** Kurzbezeichnung einer MockupKitchen-Art für den Platzhalter (deutsch, englisch) */
const KIND_LABEL = {
    gantt: ["Gantt", "Gantt"], deneb: ["Deneb", "Deneb"], matrix: ["Matrix (nativ)", "Matrix (native)"], card: ["Karte (nativ)", "Card (native)"],
    multirow: ["Mehrzeilen-Karte", "Multi-row card"], gauge: ["Tacho", "Gauge"], ncolumn: ["Säulen (nativ)", "Column chart (native)"],
    nbar: ["Balken (nativ)", "Bar chart (native)"], nline: ["Linie (nativ)", "Line chart (native)"], ndonut: ["Donut", "Donut"], pie: ["Kreis", "Pie"],
    treemap: ["Treemap", "Treemap"], decomp: ["Zerlegungsbaum", "Decomposition tree"], map: ["Karte (Geo)", "Map"], area: ["Fläche", "Area"],
    slicer: ["Slicer", "Slicer"], button: ["Schaltfläche", "Button"], text: ["Text", "Text"], image: ["Bild", "Image"],
};
const ENGINE_LABEL = { native: ["nativ", "native"], deneb: ["Deneb", "Deneb"], custom: ["Custom Visual", "custom visual"], ck: ["ChartKitchen", "ChartKitchen"] };
/** „Gantt · Custom Visual“ */
export function placeholderLabel(t, lang = "de") {
    const i = lang === "en" ? 1 : 0;
    const kind = KIND_LABEL[t.kind]?.[i] ?? t.kind ?? "?";
    const eng = t.engine ? ENGINE_LABEL[t.engine]?.[i] ?? t.engine : null;
    return eng && !/nativ|native/i.test(kind) ? `${kind} · ${eng}` : kind;
}
