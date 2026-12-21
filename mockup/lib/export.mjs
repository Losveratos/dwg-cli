// dwg mockup export: aus einer dwg App-Spec wird ein MockupKitchen-Stand, die Gegenrichtung zu `dwg mockup import`.
//
//   node dwg.mjs mockup export --in <app-spec.json> --out <Datei> [--model <Y.SemanticModel>] [--json]
//
// Ausgabe nach Dateiname:
//   <name>.mockup.json   Arbeitsdatei von MockupKitchen (Öffnen in MockupKitchen ab 0.14, wie „Speichern“ sie schreibt)
//   mockup-spec.json     Export-Spec specVersion 4 (wie MockupKitchen sie exportiert; liest `dwg mockup import`,
//                        MockupKitchen selbst öffnet keine Export-Spec)
//   <name>.zip           beides, wie „Alles als ZIP herunterladen“ (mockup-spec.json und die Arbeitsdatei)
//
// Rundlauf: export → in MockupKitchen ändern → MockupKitchen-Export → `dwg mockup import --base <app-spec.json>`.
// MockupKitchen kennt nur Seiten, Lage, Kachelart, Rollen, Rahmen und Gestaltung. Formatbereich der Visuals (objects),
// sortBy, displayNames, Filter je Seite und Kachel, Fußtext und ähnliches haben dort keinen Platz; `--base` holt sie
// aus der Ausgangs-Spec zurück, für jede Kachel, deren Art und Rollen in MockupKitchen unverändert geblieben sind.
//
// Lage: dwg-Rechtecke werden zu Brüchen im Pitch-Raum des dwg-Rasters (layout/pixelgrid.mjs, layoutOf der App),
// daraus ein Raster-Layout (grid) für MockupKitchen. MockupKitchen gibt die Brüche als visuals[].cell zurück, der
// Import legt sie wieder ins dwg-Raster: gleiche Pixel ohne Rundung, auch neben dem 1/24-Raster (Bruch mit Nenner P).
// Die Zuordnung Rollen → MockupKitchen-Rollen ist die Umkehrung des Konverters mockup_to_pbir.py (CK_ROLE,
// CK_ROLE_BY_KIND, ck_roles_for): Bezüge (plan, previousYear, forecast) gehen über den Feldnamen bzw. das Szenario.
import fs from "node:fs";
import path from "node:path";
import { PG } from "./shared.mjs";
import { readJsonFile } from "../../templates/lib/readspec.mjs";
import { layoutOf, isPhone, navigationOf, PHONE, checkSpec, addOnlyOf } from "../../app/lib/app.mjs";
import { readModel } from "../../pbip/lib/tmdl.mjs";
import { shellPalette } from "./lint.mjs";
import { readAppSpec } from "./fromapp.mjs";
import { linkTarget, drillFieldsOf, normRef } from "../../app/lib/drill.mjs";
import { normRef as kitchenRef } from "../../app/lib/native.mjs";
import { resolveDesign, mkZoneColors, mkSurfaceOut, mkTypo, mkTileScale, pageBgOf, tileInkOf, isDarkHex, KITCHEN_DEFAULTS } from "../../app/lib/design.mjs";

const TOOL = "MockupKitchen byDatenWG";
/** MockupKitchen-Version, deren Arbeitsdatei und Export-Spec dwg schreibt (Format seit 0.14 gleich: Arbeitsdatei
 * Version 2, specVersion 4; 0.15 ergänzt nur optionale Felder der Gestaltung) */
export const MK_VERSION = "0.15.1";
export const SPEC_VERSION = 4;

// ---------------------------------------------------------------------------------------------------- Katalog
// Auszug aus assets/mockup/catalog.js (MockupKitchen 0.15.1): nur die Kachelarten, die dwg baut (ChartKitchen-Modus
// oder P&L Statement). r(key, kind, req, max) wie role() im Katalog.
const r = (key, kind, req = false, max = 1) => ({ key, kind, req, max });
const R = {
    category: r("category", "column", true), time: r("category", "column", true), timeOpt: r("category", "column", false),
    series: r("series", "column"), seriesReq: r("series", "column", true), ac: r("ac", "measure", true),
    ref: r("ref", "measure", false, 2), refReq: r("ref", "measure", true, 2), ref3: r("ref", "measure", false, 3),
    fc: r("fc", "column"), fcM: r("fc", "measure"), rows: r("rows", "column", true, 4), cols: r("columns", "column", true, 2),
    x: r("x", "measure", true), y: r("y", "measure", true), size: r("size", "measure"), sizeReq: r("size", "measure", true),
    share: r("share", "measure", true), indicator: r("indicator", "measure", true), goal: r("goal", "measure"),
    rowType: r("rowType", "column"), multiples: r("multiples", "column"),
};
const TIME = [R.time, R.ac, R.ref, R.fc], STD = [R.category, R.ac, R.ref, R.fc];
const PNL_CV = { name: "pnlByDatenWG", guid: "pnlByDatenWG3F9A7D2C51E64B08A1C4E7F0B92D6358", map: { rows: "levels", ac: "ac", ref: "PNL_REF", fc: "fc", rowType: "rowType" } };
const PNL_CV_T = { ...PNL_CV, map: { ...PNL_CV.map, category: "period" } };
/** Bezugs-Buckets des P&L-Visuals nach Feldname (catalog.js PNL_REF) */
const PNL_REF = { py: /(?<![a-z])(py|vj|vorjahr|prior|previous|ly)(?![a-z])/i, pl: /(?<![a-z])(pl|bu|budget|plan|target)(?![a-z])/i, fc: /(?<![a-z])(fc|forecast|prognose)(?![a-z])/i };
const LABELS = {
    columns: "Säulen (Zeit)", colline: "Säulen + Linie", stackcol: "Säulen gestapelt", bars: "Balken (Struktur)", stackbar: "Balken gestapelt",
    dotplot: "Punktdiagramm", pareto: "Pareto", line: "Linie", slope: "Steigung", varint: "Abweichung integriert", wfint: "Brücke (Struktur)",
    waterfall: "Wasserfall", wfkombi: "Wasserfall mit Bezug", stockflow: "Bestand und Fluss", scatter: "Streuung", bubshare: "Blasen mit Anteil",
    areastack: "Fläche gestapelt", cumline: "Linie kumuliert", lineidx: "Serienlinien mit Index", marimekko: "Marimekko",
    scatpath: "Streuung mit Zeitpfad",
    kpi: "KPI-Kachel (ChartKitchen)", table: "Tabelle (ChartKitchen)", ckmatrix: "Matrix (ChartKitchen)", ckpnl: "GuV (ChartKitchen)",
    text: "Text", image: "Bild / Logo", gantt: "Gantt", deneb: "Deneb", matrix: "Matrix", card: "Karte", button: "Schaltfläche", slicer: "Slicer",
    pnl: "P&L Statement", pnlmega: "P&L Mega-Table", pnlbs: "P&L Bilanz/Cashflow", pnltree: "P&L Werttreiberbaum", pnlsankey: "P&L Sankey",
};
const ck = (roles, ckMode, extra = {}) => ({ engine: "ck", roles, ckMode, ...extra });
const pnl = (roles, cv, extra = {}) => ({ engine: "custom", roles, ckMode: null, customVisual: cv, ...extra });
export const KINDS = {
    columns: ck(TIME, "columns", { native: { type: "clusteredColumnChart", map: { category: "Category", ac: "Y", ref: "Y" } } }),
    colline: ck(TIME, "columns", { native: { type: "lineClusteredColumnComboChart", map: { category: "Category", ac: "Y", ref: "Y2" } } }),
    stackcol: ck([R.time, R.series, R.ac], "columns", { native: { type: "columnChart", map: { category: "Category", series: "Series", ac: "Y" } } }),
    bars: ck(STD, "bars", { native: { type: "clusteredBarChart", map: { category: "Category", ac: "Y", ref: "Y" } } }),
    stackbar: ck([R.category, R.series, R.ac], "bars", { native: { type: "barChart", map: { category: "Category", series: "Series", ac: "Y" } } }),
    // ab ChartKitchen 1.55 bis 1.57: Arten mit festen Optionen (catalog.js ckFixed), MockupKitchen zeichnet sie eigen
    areastack: ck([R.time, R.seriesReq, R.ac], "columns", { ckFixed: { stackShape: "area" }, native: { type: "areaChart", map: { category: "Category", series: "Series", ac: "Y" } } }),
    marimekko: ck([R.category, R.series, R.ac], "bars", { ckFixed: { stackNormalize: "pct100", stackThickness: "total" } }),
    cumline: ck(TIME, "line", { ckFixed: { cumulative: true }, native: { type: "lineChart", map: { category: "Category", ac: "Y", ref: "Y" } },
        opts: [{ key: "cumulativeKind", values: ["ytd", "qtd", "r12"], def: "ytd" }] }),
    lineidx: ck([R.time, R.seriesReq, R.ac], "line", { ckFixed: { lineSeries: true, lineIndex: "base100" }, native: { type: "lineChart", map: { category: "Category", series: "Series", ac: "Y" } } }),
    scatpath: ck([R.time, R.series, R.x, R.y, R.size], "scatter", { ckFixed: { scatterPath: "line", scatterColorBy: "group", scatterQuadrant: "off", scatterArrows: false },
        opts: [{ key: "scatterPlay", values: ["off", "on"], def: "off", bool: true }, { key: "scatterPathArrow", values: ["off", "on"], def: "off", bool: true }] }),
    dotplot: ck([R.category, R.ac, R.ref], "dumbbell", { native: { type: "clusteredBarChart", map: { category: "Category", ac: "Y", ref: "Y" } } }),
    pareto: ck([R.category, R.ac], "pareto", { native: { type: "lineClusteredColumnComboChart", map: { category: "Category", ac: "Y" } } }),
    line: ck(TIME, "line", { native: { type: "lineChart", map: { category: "Category", ac: "Y", ref: "Y" } } }),
    slope: ck([R.category, R.ac, R.refReq], "slope", { native: { type: "lineChart", map: { category: "Category", ac: "Y", ref: "Y" } } }),
    varint: ck([R.time, R.ac, R.refReq, R.fc], "intwaterfall"),
    wfint: ck([R.category, R.ac, R.refReq], "intwaterfall"),
    waterfall: ck([R.category, R.ac], "waterfall", { native: { type: "waterfallChart", map: { category: "Category", ac: "Y" } } }),
    wfkombi: ck([R.category, R.ac, R.refReq], "waterfall"),
    stockflow: ck([R.time, R.seriesReq, R.ac, R.ref, R.rowType], "stockflow", { opts: [{ key: "sfNet", values: ["on", "off"], def: "on", bool: true }] }),
    scatter: ck([R.category, R.x, R.y, R.size], "scatter", { native: { type: "scatterChart", map: { category: "Category", x: "X", y: "Y", size: "Size" } },
        opts: [{ key: "scatterQuadrant", values: ["off", "mean", "median"], def: "mean" }] }),
    bubshare: ck([R.category, R.x, R.y, R.sizeReq, R.share], "scatter", { native: { type: "scatterChart", map: { category: "Category", x: "X", y: "Y", size: "Size" } },
        ckFixed: { scatterQuadrant: "off", scatterValueLabels: true }, opts: [{ key: "scatterTotalBubble", values: ["off", "on"], def: "off", bool: true }] }),
    kpi: ck([R.indicator, R.goal, R.timeOpt], "cards", { native: { type: "card", map: { indicator: "Values" } },
        opts: [{ key: "cardTrendChart", values: ["off", "sparkline", "columns"], def: "sparkline", role: "category" }, { key: "cardTrendValue", values: ["last", "sum"], def: "last", role: "category" }] }),
    table: ck([R.rows, R.ac, R.ref], "table", { native: { type: "tableEx", map: { rows: "Values", ac: "Values", ref: "Values" } } }),
    ckmatrix: ck([R.rows, R.cols, R.ac, R.ref], "table", { native: { type: "pivotTable", map: { rows: "Rows", columns: "Columns", ac: "Values", ref: "Values" } } }),
    ckpnl: ck([R.rows, R.ac, R.ref, R.fc, R.rowType], "pnl"),
    pnl: pnl([R.rows, R.ac, R.ref3, R.fcM, R.rowType], PNL_CV),
    pnlmega: pnl([R.rows, R.timeOpt, R.ac, R.ref3, R.fcM, R.rowType], PNL_CV_T,
        { opts: [{ key: "template", obj: "columns", values: ["T01A", "T01B", "T01C", "T01D", "T02A", "T02B", "T02C", "T02D", "T02E", "T02F", "T03A", "T03B", "T04A", "T04B", "T04C", "T04D", "T04E", "12A", "12G", "12H"], def: "T01A" }] }),
    pnlbs: pnl([R.rows, R.time, R.ac, R.ref3, R.rowType], PNL_CV_T, { opts: [{ key: "template", obj: "columns", values: ["T05A", "T05B"], def: "T05A" }] }),
    pnltree: pnl([R.rows, R.timeOpt, R.ac, R.ref3, R.rowType], PNL_CV_T, { cvFixed: { "state.uiState": '{"view":"tree"}' },
        opts: [{ key: "treeCard", obj: "columns", values: ["months", "delta", "bridge"], def: "months" }] }),
    pnlsankey: pnl([R.rows, R.ac, R.rowType], PNL_CV, { cvFixed: { "state.uiState": '{"view":"sankey"}' } }),
    // Arten, die dwg nicht als Custom Visual baut (MockupKitchen 0.15.1, catalog.js): Tabelle nativ, Text und Bild als eigene
    // Kacheln, alle übrigen als Platzhalter (visual "placeholder"), damit der Rundweg sie zurückbringt
    ...OTHER_KINDS(),
};
/** Platzhalter-Arten aus dem Katalog: Rollen, Engine, nativer Typ, Custom Visual (Gantt) */
function OTHER_KINDS() {
    const o = (roles, engine, native = null, extra = {}) => ({ engine, roles, ckMode: null, native, ...extra });
    const nat = (type, map) => ({ type, map });
    const col = (k, req = true, max = 1) => r(k, "column", req, max), mea = (k, req = true, max = 1) => r(k, "measure", req, max);
    const ckLike = (roles, ckMode, native) => ({ engine: "ck", roles, ckMode, native });
    // areastack, marimekko, cumline, lineidx, scatpath stehen in KINDS (Arten mit festen Optionen, baut dwg)
    return {
        kombi: ckLike(STD, "columns", nat("clusteredColumnChart", { category: "Category", ac: "Y", ref: "Y" })),
        absvar: ckLike([R.category, R.ac, R.refReq], "columns", nat("clusteredColumnChart", { category: "Category", ac: "Y" })),
        relvar: ckLike([R.category, R.ac, R.refReq], "columns", nat("clusteredColumnChart", { category: "Category", ac: "Y" })),
        barskombi: ckLike([R.category, R.ac, R.refReq], "bars", nat("clusteredBarChart", { category: "Category", ac: "Y", ref: "Y" })),
        bullet: ckLike([R.category, R.ac, R.refReq], "bars", nat("clusteredBarChart", { category: "Category", ac: "Y", ref: "Y" })),
        tornado: ckLike([R.category, R.ac, R.refReq], "bars", nat("clusteredBarChart", { category: "Category", ac: "Y", ref: "Y" })),
        fan: ckLike(STD, "line", nat("lineChart", { category: "Category", ac: "Y", ref: "Y" })),
        zchart: ckLike([R.category, R.ac], "line", nat("lineChart", { category: "Category", ac: "Y" })),
        multiples: ckLike([R.category, R.seriesReq, R.ac, R.ref], "columns", nat("clusteredColumnChart", { category: "Category", series: "Rows", ac: "Y", ref: "Y" })),
        bridge: ckLike([R.category, R.ac, R.refReq], "catbridge", nat("waterfallChart", { category: "Category", ac: "Y" })),
        heatmap: ckLike([R.category, col("subcategory"), R.ac, R.ref], "table", nat("pivotTable", { category: "Rows", subcategory: "Columns", ac: "Values" })),
        sparktable: ckLike([R.rows, R.category, R.ac, R.ref], "table", nat("tableEx", { rows: "Values", ac: "Values" })),
        area: o([R.category, R.ac, R.series], "native", nat("areaChart", { category: "Category", ac: "Y", series: "Series" })),
        tree: o([R.category, col("subcategory", false), R.ac, R.ref], "native", nat("decompositionTreeVisual", { ac: "Analyze", category: "ExplainBy", subcategory: "ExplainBy" })),
        boxplot: o([R.category, r("ac", "any", true)], "deneb"),
        gantt: o([R.category, col("start"), col("end"), R.series], "custom", null,
            { customVisual: { name: "dataKitchenGantt", guid: "dataKitchenGanttD7C41F0A93E24B6BA1F3C5E8A20D9B44", map: { category: "task", start: "start", end: "end", series: "phase" } } }),
        card: o([R.indicator], "native", nat("card", { indicator: "Values" })),
        multirow: o([mea("values", true, 12)], "native", nat("multiRowCard", { values: "Values" })),
        matrix: o([R.rows, col("columns", false, 3), mea("values", true, 12)], "native", nat("pivotTable", { rows: "Rows", columns: "Columns", values: "Values" })),
        gauge: o([R.indicator, R.goal], "native", nat("gauge", { indicator: "Y", goal: "TargetValue" })),
        ncolumn: o([R.category, R.series, mea("values", true, 5)], "native", nat("clusteredColumnChart", { category: "Category", series: "Series", values: "Y" })),
        nbar: o([R.category, R.series, mea("values", true, 5)], "native", nat("clusteredBarChart", { category: "Category", series: "Series", values: "Y" })),
        nline: o([R.category, R.series, mea("values", true, 5)], "native", nat("lineChart", { category: "Category", series: "Series", values: "Y" })),
        ndonut: o([R.category, R.ac], "native", nat("donutChart", { category: "Category", ac: "Y" })),
        pie: o([R.category, R.ac], "native", nat("pieChart", { category: "Category", ac: "Y" })),
        treemap: o([R.category, R.ac], "native", nat("treemap", { category: "Group", ac: "Values" })),
        decomp: o([R.ac, col("category", true, 6)], "native", nat("decompositionTreeVisual", { ac: "Analyze", category: "ExplainBy" })),
        map: o([R.category, R.size], "native", nat("map", { category: "Category", size: "Size" })),
        deneb: o([r("values", "any", true, 20)], "deneb"),
        slicer: o([col("field")], "native", nat("slicer", { field: "Values" })),
        text: o([r("text", "any", false)], "native", nat("textbox", {})),
        image: o([], "native", nat("image", {})),
        button: o([], "native", nat("actionButton", {})),
    };
}
/** Typen ohne Darstellungsvarianten (Small Multiples, Feldparameter), catalog.js NO_VARIANTS */
const NO_VARIANTS = new Set(["multiples", "map", "treemap", "decomp", "pie", "gauge", "ndonut", "scatpath", "pnlmega", "pnlbs", "pnltree"]);
/** Rollen einer Kachel wie CAT.rolesFor: Small Multiples bringt die Rolle multiples */
export function rolesFor(kind, v) {
    const def = KINDS[kind];
    // Art, die dieser Katalog nicht kennt (neuere MockupKitchen): Rollen so, wie die Kachel sie trägt
    const base = def?.roles ?? Object.keys(v?.roles ?? {}).map(key => r(key, "any", false, 20));
    const variants = base.some(x => x.key === "category" && x.kind === "column") && !NO_VARIANTS.has(kind);
    return variants && v?.analysis?.smallMultiples ? [...base, R.multiples] : base;
}
/** ChartKitchen-Optionen für den Export wie CAT.ckPropsOf (nur engine ck) */
export function ckPropsOf(v) {
    const def = KINDS[v.kind]; if (!def || v.engine !== "ck") { return null; }
    const out = { ...(def.ckFixed ?? {}) };
    for (const o of def.opts ?? []) {
        if (o.obj || (o.role && !(v.roles?.[o.role] ?? []).length)) { continue; }
        const x = o.values.includes(v.ckProps?.[o.key]) ? v.ckProps[o.key] : o.def;
        out[o.key] = o.bool ? x === "on" : x;
    }
    return Object.keys(out).length ? out : null;
}
/** Format-Einstellungen des P&L-Visuals wie CAT.cvPropsOf (nur engine custom) */
export function cvPropsOf(v) {
    const def = KINDS[v.kind]; if (!def?.customVisual || v.engine !== "custom") { return null; }
    const out = { ...(def.cvFixed ?? {}) };
    for (const o of def.opts ?? []) {
        if (!o.obj) { continue; }
        const x = o.values.includes(v.ckProps?.[o.key]) ? v.ckProps[o.key] : o.def;
        out[`${o.obj}.${o.key}`] = o.bool ? x === "on" : x;
        if (o.key === "template") {
            out["columns.templateApplied"] = x;
            if (x === "T05A" && !(v.roles?.rowType ?? []).length) { out["statement.stockMode"] = "allStock"; }
        }
    }
    return Object.keys(out).length ? out : null;
}

// ---------------------------------------------------------------------------------------------------- Felder
/** 'Tabelle'[Feld] bzw. Tabelle[Feld] → { table, name }; [Measure] ohne Tabelle → { table: "", name } */
export function parseRef(ref) {
    const s = String(ref ?? "").trim();
    let m = /^'((?:[^']|'')+)'\s*\[((?:[^\]]|\]\])+)\]$/.exec(s);
    if (m) { return { table: m[1].replace(/''/g, "'"), name: m[2].replace(/\]\]/g, "]") }; }
    m = /^([A-Za-z_][\w]*)\s*\[((?:[^\]]|\]\])+)\]$/.exec(s);
    if (m) { return { table: m[1], name: m[2].replace(/\]\]/g, "]") }; }
    m = /^\[((?:[^\]]|\]\])+)\]$/.exec(s);
    if (m) { return { table: "", name: m[1].replace(/\]\]/g, "]") }; }
    return null;
}
/** Szenario eines Feldes aus dem Namen wie basis_of_name im Konverter (streng): PY, BU, FC, PL, AC oder null */
const BASIS_RX = [
    ["PY", /(^|[^A-Z])(PY|VJ|LY)(TD|YTD)?(?![A-Z])|Vorjahr|[Pp]rior ?[Yy]ear|[Pp]revious ?[Yy]ear|[Ll]ast ?[Yy]ear/],
    ["BU", /(^|[^A-Z])BU(?![A-Z])|Budget/],
    ["FC", /(^|[^A-Z])FC(?![A-Z])|Forecast|Prognose|Hochrechnung/],
    ["PL", /(^|[^A-Z])PL(?![A-Z])|Plan/],
    ["AC", /(^|[^A-Z])AC(?![A-Z])|(^|[^A-Za-z])Ist(?![a-z])|Actual/],
];
export const basisOfName = name => BASIS_RX.find(([, rx]) => rx.test(String(name ?? "")))?.[0] ?? null;
const BASIS_ROLE = { PY: "previousYear", PL: "plan", BU: "plan", FC: "forecast", AC: "actual" };
const ROLE_TOKEN = { plan: "PL", previousYear: "PY", forecast: "FC" };

/** Rollen der App-Spec, die gruppieren (Spalten); alle anderen sind Kennzahlen. Wie GROUPING_ROLE im Import. */
const GROUPING_ROLE = /^(category|series|colgroup|multiples|rowType|trend|fcFlag|levels|account|accountName|parent|period|colCategory|formulaDef|signConvention|displayInvert|varianceInvert|sortOrder|comment)$/;

// ---------------------------------------------------------------------------------------------------- Kachel → Mockup-Visual
const first = b => [].concat(b ?? [])[0];
const list = b => [].concat(b ?? []).filter(x => x != null);

/**
 * dwg-Kachel → { kind, engine, roles (Rollen-Schlüssel → DAX-Verweise), ckProps, analysis, scenario, lost[], lostRoles[] }.
 * lost: Rollen bzw. Angaben, die MockupKitchen nicht tragen kann (Hinweis; mit --base kommen sie zurück).
 * lostRoles: die Rollen der Spec darunter; `import --base` ergänzt sie auch, wenn in MockupKitchen Rollen geändert wurden.
 */
export function mockupKindOf(tile) {
    if (["table", "text", "image", "placeholder"].includes(tile.visual)) { return nativeKindOf(tile); }
    const b = tile.bindings ?? {}, o = tile.objects ?? {}, lost = [];
    const used = new Set();
    const take = (role, key, roles) => { if (b[role] == null) { return; } used.add(role); (roles[key] ??= []).push(...list(b[role])); };
    const roles = {}, analysis = {}, ckProps = {};
    let kind;
    if (tile.visual === "pnl") {
        const tpl = o.columns?.template, view = /"view"\s*:\s*"(\w+)"/.exec(String(o.state?.uiState ?? ""))?.[1];
        kind = view === "tree" ? "pnltree" : view === "sankey" ? "pnlsankey" : ["T05A", "T05B"].includes(tpl) ? "pnlbs" : b.period != null || (tpl && tpl !== "off") ? "pnlmega" : "pnl";
        take("levels", "rows", roles); take("ac", "ac", roles);
        for (const k of ["py", "pl"]) { take(k, "ref", roles); }
        if (KINDS[kind].roles.some(x => x.key === "fc")) { take("fc", "fc", roles); } else { take("fc", "ref", roles); }
        if (KINDS[kind].roles.some(x => x.key === "rowType")) { take("rowType", "rowType", roles); }
        if (KINDS[kind].roles.some(x => x.key === "category")) { take("period", "category", roles); }
        if (kind === "pnlmega" || kind === "pnlbs") { ckProps.template = tpl; }
        if (kind === "pnltree" && o.columns?.treeCard) { ckProps.treeCard = o.columns.treeCard; }
    } else {
        const mode = o.chart?.orientation ?? "columns", c = o.chart ?? {};
        const has = k => b[k] != null && list(b[k]).length > 0;
        const refRole = has("plan") || has("previousYear") || has("forecast");
        // Arten mit festen Optionen (MockupKitchen ab 0.11, ChartKitchen 1.55 bis 1.57) nach dem Formatbereich
        const stacked = has("series") ? (c.stackShape === "area" && mode === "columns" ? "areastack"
            : c.stackNormalize === "pct100" && c.stackThickness === "total" && mode === "bars" ? "marimekko" : null) : null;
        kind = stacked ?? { columns: has("lineMeasure") ? "colline" : has("series") ? "stackcol" : "columns", bars: has("series") ? "stackbar" : "bars",
            dumbbell: "dotplot", pareto: "pareto", slope: "slope", intwaterfall: "varint",
            // Konverter: wfint → catbridge, bridge → waterfall (der Katalog nennt es umgekehrt; dwg folgt dem Konverter)
            catbridge: "wfint",
            line: c.lineSeries && c.lineIndex === "base100" && has("series") ? "lineidx" : c.cumulative === true ? "cumline" : "line",
            waterfall: refRole ? "wfkombi" : "waterfall", stockflow: "stockflow",
            scatter: has("bubbleShare") ? "bubshare" : c.scatterPath === "line" ? "scatpath" : "scatter",
            cards: "kpi", table: has("colgroup") ? "ckmatrix" : "table", pnl: "ckpnl" }[mode];
        if (!kind) { kind = "columns"; lost.push(`Modus „${mode}“`); }
        const def = KINDS[kind], hasKey = k => def.roles.some(x => x.key === k);
        const catKey = hasKey("rows") ? "rows" : "category";
        if (kind === "kpi") {
            take("actual", "indicator", roles);
            for (const k of ["plan", "previousYear", "forecast"]) { take(k, "goal", roles); }
            take("trend", "category", roles);
            for (const k of ["cardTrendChart", "cardTrendValue"]) { if (o.chart?.[k] != null) { ckProps[k] = o.chart[k]; } }
        } else if (kind === "scatter" || kind === "bubshare" || kind === "scatpath") {
            take("category", "category", roles); take("xValue", "x", roles); take("actual", "y", roles); take("bubbleSize", "size", roles);
            if (kind === "bubshare") { take("bubbleShare", "share", roles); if (c.scatterTotalBubble != null) { ckProps.scatterTotalBubble = c.scatterTotalBubble ? "on" : "off"; } }
            else if (kind === "scatpath") {
                take("series", "series", roles);
                for (const k of ["scatterPlay", "scatterPathArrow"]) { if (c[k] != null) { ckProps[k] = c[k] ? "on" : "off"; } }
            } else if (c.scatterQuadrant != null) { ckProps.scatterQuadrant = c.scatterQuadrant; }
            if (has("multiples") && rolesFor(kind, { analysis: { smallMultiples: true } }).some(x => x.key === "multiples")) {
                analysis.smallMultiples = true; take("multiples", "multiples", roles);
            }
        } else {
            take("category", catKey, roles);
            if (hasKey("series")) { take("series", "series", roles); }
            take("actual", "ac", roles);
            // Säulen + Linie: die erste Referenz ist im Konverter lineMeasure
            if (kind === "colline") { take("lineMeasure", "ref", roles); }
            if (hasKey("ref")) { for (const k of ["plan", "previousYear", "forecast"]) { take(k, "ref", roles); } }
            if (hasKey("fc")) { take("fcFlag", "fc", roles); }
            if (hasKey("rowType")) { take("rowType", "rowType", roles); }
            if (hasKey("columns")) { take("colgroup", "columns", roles); }
            if (has("multiples") && rolesFor(kind, { analysis: { smallMultiples: true } }).some(x => x.key === "multiples")) {
                analysis.smallMultiples = true; take("multiples", "multiples", roles);
            }
            if (kind === "stockflow" && c.sfNet != null) { ckProps.sfNet = c.sfNet ? "on" : "off"; }
            if (kind === "cumline" && c.cumulativeKind != null) { ckProps.cumulativeKind = c.cumulativeKind; }
        }
    }
    const lostRoles = Object.keys(b).filter(role => !used.has(role) && list(b[role]).length);
    for (const role of lostRoles) { lost.push(`Rolle ${role}`); }
    // Bezüge: der Konverter ordnet nach dem Feldnamen, sonst nach den Kürzeln des Szenarios (ck_roles_for)
    const refs = tile.visual === "pnl" ? [] : ["plan", "previousYear", "forecast"].filter(k => list(b[k]).length && used.has(k));
    const pending = refs.filter(k => BASIS_ROLE[basisOfName(parseRef(first(b[k]))?.name)] !== k);
    // Szenario aus allen Bezügen in Bindungsreihenfolge: die Felder mit Kürzel im Namen nehmen ihren Platz, die übrigen
    // bekommen die freien Kürzel in derselben Reihenfolge; MockupKitchen meldet so keinen Widerspruch Szenario ↔ Bezug
    const scenario = pending.length || refs.length ? ["AC", ...refs.map(k => ROLE_TOKEN[k])].join("/") : null;
    for (const k of refs) {
        const by = BASIS_ROLE[basisOfName(parseRef(first(b[k]))?.name)];
        if (by && by !== k) { lost.push(`Bezug ${k} (Feldname nennt ${by})`); }
    }
    if (kind === "kpi" && refs.length > 1 && pending.length > (refs.includes("plan") && pending.includes("plan") ? 1 : 0)) { lost.push("KPI-Bezüge ohne Kürzel im Feldnamen"); }
    return { kind, engine: KINDS[kind].engine, roles, ckProps, analysis, scenario, lost, lostRoles };
}

/**
 * Kacheln ohne Custom Visual: Tabelle → table (Engine native, rows bis 4, erster Wert ac, weitere bis 2 als ref), Text →
 * text (content = Text, Rolle text = field), Bild → image (content = alt; die Datei kennt MockupKitchen nicht),
 * Platzhalter → seine Art mit Engine und Rollen (content = text).
 */
function nativeKindOf(tile) {
    const lost = [], roles = {};
    const out = (kind, engine, content = "") => ({ kind, engine, roles, ckProps: {}, analysis: {}, scenario: null, lost, lostRoles: [], content });
    if (tile.visual === "table") {
        const rows = list(tile.bindings?.rows), values = list(tile.bindings?.values);
        if (rows.length) { roles.rows = rows.slice(0, 4); }
        if (rows.length > 4) { lost.push(`Zeilen ab der fünften (${rows.length - 4})`); }
        if (values.length) { roles.ac = [values[0]]; }
        if (values.length > 1) { roles.ref = values.slice(1, 3); }
        if (values.length > 3) { lost.push(`Werte ab dem vierten (${values.length - 3})`); }
        const r = out("table", "native");
        // Spaltenformate: in MockupKitchen analysis.columnFormats mit field „Tabelle[Feld]“
        const cf = list(tile.columnFormats).filter(f => f?.field && f.rule).map(f => ({ field: kitchenRef(f.field), rule: f.rule, ...(f.note ? { note: f.note } : {}) }));
        if (cf.length) { r.analysis = { columnFormats: cf }; }
        return r;
    }
    if (tile.visual === "text") {
        if (tile.field) { roles.text = [tile.field]; }
        return out("text", "native", tile.text ?? "");
    }
    if (tile.visual === "image") {
        if (tile.src) { lost.push("Bilddatei (src)"); }
        return out("image", "native", tile.alt ?? "");
    }
    for (const [key, refs] of Object.entries(tile.roles ?? {})) { if (list(refs).length) { roles[key] = list(refs); } }
    return out(tile.kind, tile.engine ?? KINDS[tile.kind]?.engine ?? "native", tile.text ?? "");
}

// ---------------------------------------------------------------------------------------------------- Lage
const gcdN = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) { [a, b] = [b, a % b]; } return a || 1; };
const lcmN = (a, b) => a / gcdN(a, b) * b;
/** Kante pos (px ab content) als Bruch über P: kleinster Nenner aus 12, 24, 48, 96, sonst P selbst (pixelgenau) */
function edgeFrac(pos, P) {
    for (const d of [1, 12, 24, 48, 96]) { for (let a = 0; a <= d; a++) { if (PG.line(a, d, P) === pos) { const g = gcdN(a, d); return [a / g, d / g]; } } }
    const g = gcdN(pos, P);
    return [pos / g, P / g];
}
/** Kleinste Kachel im Pitch-Raum: Abstand g plus 8 px */
const MIN_EDGE = g => g + 8;
/**
 * Kanten einer Kachel im Pitch-Raum (px ab content; rechts und unten mit dem Abstand g): [x0, x1, y0, y1].
 * clamped = lag außerhalb des Inhalts bzw. war kleiner als die kleinste Kachel und wurde hineingeschoben.
 */
function tileEdges(rect, to) {
    const [x, y, w, h] = rect, c = to.content, g = to.g, Px = to.pitch.x, Py = to.pitch.y;
    const cl = (v, max) => Math.min(Math.max(v, 0), max);
    const e = [x - c.x, x + w + g - c.x, y - c.y, y + h + g - c.y];
    const lim = [Px, Px, Py, Py];
    const k = e.map((v, i) => cl(v, lim[i]));
    let clamped = k.some((v, i) => v !== e[i]);
    if (k[1] - k[0] < MIN_EDGE(g)) { k[0] = Math.max(0, k[1] - MIN_EDGE(g)); clamped = true; }
    if (k[3] - k[2] < MIN_EDGE(g)) { k[2] = Math.max(0, k[3] - MIN_EDGE(g)); clamped = true; }
    return { k, clamped };
}
const fracOfEdges = (k, to) => ({ x: [edgeFrac(k[0], to.pitch.x), edgeFrac(k[1], to.pitch.x)], y: [edgeFrac(k[2], to.pitch.y), edgeFrac(k[3], to.pitch.y)] });
/** Brüche einer Kachel im Pitch-Raum des dwg-Rasters; clamped = lag außerhalb des Inhalts und wurde hineingeschoben */
export function tileFractions(rect, to) {
    const { k, clamped } = tileEdges(rect, to);
    return { ...fracOfEdges(k, to), clamped };
}

/**
 * Kandidaten für eine gemeinsame Kante zwischen lo und hi (px im Pitch-Raum P), beste zuerst: Linien des Rasters mit
 * kleinem Nenner (1, 1/12, 1/24, 1/48, 1/96) bis g/2 neben den Kanten, nach Abstand zur Mitte; danach die Pixel
 * dazwischen, die als Bruch den kleinsten Nenner haben.
 */
function snapCandidates(lo, hi, P, g) {
    const tol = Math.ceil(g / 2), mid = (lo + hi) / 2, out = [], seen = new Set();
    const push = v => { if (v >= 0 && v <= P && !seen.has(v)) { seen.add(v); out.push(v); } };
    for (const d of [1, 12, 24, 48, 96]) {
        const lines = [];
        for (let a = 0; a <= d; a++) { const L = PG.line(a, d, P); if (L >= lo - tol && L <= hi + tol) { lines.push(L); } }
        lines.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b).forEach(push);
    }
    const own = [];
    for (let v = Math.ceil(lo); v <= hi; v++) { own.push([v, edgeFrac(v, P)[1]]); }
    own.sort((a, b) => a[1] - b[1] || Math.abs(a[0] - mid) - Math.abs(b[0] - mid) || a[0] - b[0]).forEach(([v]) => push(v));
    return out;
}

/**
 * Kanten einrasten statt Kacheln verwerfen (Review E5). Liegen zwei Kacheln mit weniger Abstand als dem Rasterabstand g
 * nebeneinander (Fabric Apps: 16 px bei g 18), überdecken sie sich im Pitch-Raum, ohne dass sich ihre Pixel berühren;
 * gridOf hätte eine davon verworfen. Je Achse werden das Ende der einen und der Anfang der anderen Kachel zu einer
 * gemeinsamen Rasterkante (snapCandidates; Kanten mit gleichem Wert bleiben gleich, ausgerichtete Kacheln bleiben
 * bündig). Echte Überlappung (gemeinsame Pixel) bleibt ein Befund von gridOf.
 * @param items [{ rect: [x, y, w, h], k: [x0, x1, y0, y1] }] (k aus tileEdges)
 * @returns {{ k: number[][], snapped: Set<number>, gap: number|null }} neue Kanten, Kacheln mit gerückter Kante, kleinster Abstand
 */
export function snapEdges(items, to) {
    const g = to.g, P = [to.pitch.x, to.pitch.y], min = MIN_EDGE(g);
    const k = items.map(it => [...it.k]);
    const px = items.map(({ rect: [x, y, w, h] }) => [[x, x + w], [y, y + h]]);
    const overlap = (a, b, ax, e) => e(a, ax)[0] < e(b, ax)[1] && e(b, ax)[0] < e(a, ax)[1];
    const pix = (i, ax) => px[i][ax], pit = (i, ax) => [k[i][2 * ax], k[i][2 * ax + 1]];
    const snapped = new Set();
    let gap = null;
    for (const ax of [0, 1]) {
        const parent = new Map();
        const find = v => { while (parent.get(v) !== v) { v = parent.get(v); } return v; };
        const join = (a, b) => { for (const v of [a, b]) { if (!parent.has(v)) { parent.set(v, v); } } parent.set(find(a), find(b)); };
        for (let a = 0; a < items.length; a++) {
            for (let b = 0; b < items.length; b++) {
                if (a === b) { continue; }
                // im Raster im Weg (beide Achsen überdecken sich im Pitch-Raum), aber keine gemeinsamen Pixel
                if (![0, 1].every(x => overlap(a, b, x, pit)) || [0, 1].every(x => overlap(a, b, x, pix))) { continue; }
                const s = pix(b, ax)[0] - pix(a, ax)[1];
                if (s < 0 || s >= g) { continue; }
                join(k[a][2 * ax + 1], k[b][2 * ax]);
                gap = gap == null ? s : Math.min(gap, s);
            }
        }
        const groups = new Map();
        for (const v of parent.keys()) { const r = find(v); groups.has(r) ? groups.get(r).push(v) : groups.set(r, [v]); }
        for (const vals of groups.values()) {
            const lo = Math.min(...vals), hi = Math.max(...vals);
            if (vals.length < 2 || hi - lo > g) { continue; }
            const hit = new Set(vals);
            const touched = k.map((e, i) => [i, e]).filter(([, e]) => hit.has(e[2 * ax]) || hit.has(e[2 * ax + 1]));
            const R = snapCandidates(lo, hi, P[ax], g).find(c => touched.every(([, e]) => {
                const a = hit.has(e[2 * ax]) ? c : e[2 * ax], b = hit.has(e[2 * ax + 1]) ? c : e[2 * ax + 1];
                return b - a >= min;
            }));
            if (R == null) { continue; }
            for (const [i, e] of touched) {
                for (const j of [2 * ax, 2 * ax + 1]) { if (hit.has(e[j]) && e[j] !== R) { e[j] = R; snapped.add(i); } }
            }
        }
    }
    return { k, snapped, gap };
}
const fkey = f => `${f[0]}/${f[1]}`;
const fval = f => f[0] / f[1];
/**
 * Raster-Layout (grid wie MockupKitchen) aus den Brüchen der Kacheln; Lücken werden leere Kacheln. Kacheln, die sich
 * überdecken, passen nicht ins Raster und fallen weg (in lost).
 * @returns { layout, lost: [Kachel-ID] }
 */
export function gridOf(items, nextId) {
    const empty = () => ({ id: nextId(), type: "leaf", visual: null });
    if (!items.length) { return { layout: empty(), lost: [] }; }
    const axis = sel => {
        const all = new Map([["0/1", [0, 1]], ["1/1", [1, 1]]]);
        for (const it of items) { for (const f of it.frac[sel]) { all.set(fkey(f), f); } }
        const sorted = [...all.values()].sort((a, b) => fval(a) - fval(b));
        const D = sorted.reduce((d, f) => lcmN(d, f[1]), 1);
        const idx = new Map(sorted.map((f, i) => [fkey(f), i]));
        const weights = sorted.slice(1).map((f, i) => (f[0] * (D / f[1])) - (sorted[i][0] * (D / sorted[i][1])));
        return { idx, weights };
    };
    const X = axis("x"), Y = axis("y");
    const occ = new Map(), children = [], lost = [];
    for (const it of items) {
        const c = X.idx.get(fkey(it.frac.x[0])), c1 = X.idx.get(fkey(it.frac.x[1]));
        const r0 = Y.idx.get(fkey(it.frac.y[0])), r1 = Y.idx.get(fkey(it.frac.y[1]));
        const cells = [];
        for (let rr = r0; rr < r1; rr++) { for (let cc = c; cc < c1; cc++) { cells.push(`${rr}:${cc}`); } }
        if (cells.some(k => occ.has(k))) { lost.push(it.node.id); continue; }
        cells.forEach(k => occ.set(k, it));
        children.push({ r: r0, c, rs: r1 - r0, cs: c1 - c, node: it.node });
    }
    const nr = Y.weights.length, nc = X.weights.length;
    // Lücken: größtes freies Rechteck je Startzelle (erst nach rechts, dann nach unten)
    for (let rr = 0; rr < nr; rr++) {
        for (let cc = 0; cc < nc; cc++) {
            if (occ.has(`${rr}:${cc}`)) { continue; }
            let cs = 1; while (cc + cs < nc && !occ.has(`${rr}:${cc + cs}`)) { cs++; }
            let rs = 1; while (rr + rs < nr && Array.from({ length: cs }, (_, i) => `${rr + rs}:${cc + i}`).every(k => !occ.has(k))) { rs++; }
            for (let a = rr; a < rr + rs; a++) { for (let b2 = cc; b2 < cc + cs; b2++) { occ.set(`${a}:${b2}`, true); } }
            children.push({ r: rr, c: cc, rs, cs, node: empty() });
        }
    }
    if (children.length === 1 && nr === 1 && nc === 1) { return { layout: children[0].node, lost }; }
    children.sort((a, b) => a.r - b.r || a.c - b.c);
    return { layout: { id: nextId(), type: "grid", cols: X.weights, rows: Y.weights, children }, lost };
}

// ---------------------------------------------------------------------------------------------------- Gestaltung
/**
 * Farben der dwg-Shell (DwgShell.tsx palette, hell) als MockupKitchen-design; Seitengrund aus der ersten Seite. Mit
 * spec.design (Oberflächen-Stil) dazu Zonen, Kopfband, Kachel und Schrift wie MockupKitchen ab 0.15 sie speichert: alle
 * Zonentöne fertig aufgelöst (resolveDesign), damit MockupKitchen zeigt, was die App zeigt.
 */
export function designOf(spec) {
    let p;
    try { p = shellPalette().light; } catch { p = { bg: "#edece7", surface: "#ffffff", panel: "#fbfaf7", text: "#1f2328", accent: "#a84a22" }; }
    const up = c => String(c).toUpperCase();
    const bg = up(spec.design?.colors?.pageBackground ?? spec.pages?.find(x => x.background)?.background ?? p.bg);
    const out = { radius: 8, tile: "border", pageBg: "custom", pageBgHex: bg, header: "custom", headerBg: up(p.panel), headerInk: up(p.text),
        accent: up(p.accent), palette: "teal", nativePalette: "neutral", tileBg: up(p.surface), ink: up(p.text) };
    // Farben ohne Zonen (design.accent, Paletten, Schrift der Kacheln), auch ohne Oberflächen-Stil
    const dz = spec.design ?? {};
    if (dz.accent) { out.accent = up(dz.accent); }
    if (dz.variancePalette) { out.palette = dz.variancePalette; }
    if (dz.nativePalette) { out.nativePalette = dz.nativePalette; }
    if (dz.brand?.colors?.length) { out.brand = { name: dz.brand.name ?? "", colors: dz.brand.colors.map(up), source: "list" }; }
    if (dz.colors?.tileInk) { out.ink = up(dz.colors.tileInk); }
    const r = resolveDesign(spec.design);
    if (!r) { return out; }
    Object.assign(out, { radius: spec.design.cornerRadius ?? 8, tile: r.tile.style, tileBg: up(r.tile.bg), headerBg: up(r.header.bg), headerInk: up(r.header.ink),
        surface: spec.design.surface ?? "custom",
        zones: { filterBg: up(r.filter.bg), filterInk: up(r.filter.ink), navBg: up(r.nav.bg), navInk: up(r.nav.ink), footerBg: up(r.footer.bg), footerInk: up(r.footer.ink),
            line: up(r.line), tileLine: up(r.tile.line), headerRule: r.header.rule } });
    if (spec.design.typography?.mode === "manual") { out.typo = { mode: "manual" }; }
    return out;
}

// ---------------------------------------------------------------------------------------------------- Arbeitsdatei
/**
 * Kennung, die MockupKitchen unverändert übernimmt (app.js ID_RX, ab 0.16.0): Buchstaben, Ziffern, _ . -, 1 bis 128
 * Zeichen, nicht nur Punkte. Andere Seiten- und Knoten-IDs ersetzt MockupKitchen beim Öffnen durch eine neue.
 */
export const isMkId = id => typeof id === "string" && /^[\p{L}\p{N}_.-]{1,128}$/u.test(id) && !/^\.+$/.test(id);
/** id eindeutig machen (seen: schon vergebene, als Schlüssel key(id)); hängt _ an, bleibt bei 128 Zeichen */
function uniqueId(id, seen, key = x => x) {
    while (seen.has(key(id))) { id = id.length < 128 ? `${id}_` : `${id.slice(0, 120)}_${seen.size}`; }
    seen.add(key(id));
    return id;
}

/** Eindeutige, für MockupKitchen und PBIR brauchbare Kachel-IDs: ID der Spec, bei Doppelungen p<Seite>_<ID> */
export function nodeIds(spec) {
    const count = new Map();
    for (const p of spec.pages ?? []) { for (const t of p.tiles ?? []) { count.set(t.id, (count.get(t.id) ?? 0) + 1); } }
    const ok = id => /^[A-Za-z0-9_.-]{1,128}$/.test(id) && isMkId(id);
    const out = new Map(), seen = new Set();
    (spec.pages ?? []).forEach((p, pi) => (p.tiles ?? []).forEach((t, ti) => {
        const id = ok(String(t.id)) && count.get(t.id) === 1 ? String(t.id) : `p${pi + 1}_${String(t.id ?? `t${ti + 1}`).replace(/[^A-Za-z0-9_.-]+/g, "_")}`.slice(0, 120);
        out.set(`${pi}:${ti}`, uniqueId(id, seen));
    }));
    return out;
}

/**
 * Seiten-IDs für MockupKitchen (Index → ID): Hauptseite einer Ansichtsgruppe (erste Seite mit dieser viewGroup) →
 * viewGroup, sonst id, ohne id pg<n>. Was MockupKitchen nicht als Kennung nimmt (Leerzeichen, Sonderzeichen, über 128
 * Zeichen, nur Punkte), wird wie in nodeIds() bereinigt: andere Zeichen → _, bleibt nichts, pg<n>. Eindeutig ohne
 * Rücksicht auf Groß/klein, stabil (gleiche Spec, gleiche IDs). Sprungziele (link), Ansichten (viewOf, viewGroup) und
 * die aktuelle Seite laufen über diese IDs, ziehen also mit; `import --base` findet die Seiten über dieselbe Zuordnung.
 * @returns {{ ids: Map<number, string>, groupRoot: Map<string, number>, cleaned: [string, string][] }}
 */
export function pageIdsOf(spec) {
    const pages = spec.pages ?? [];
    const groupRoot = new Map();
    pages.forEach((p, i) => { if (p.viewGroup && !groupRoot.has(p.viewGroup)) { groupRoot.set(p.viewGroup, i); } });
    const ids = new Map(), seen = new Set(), cleaned = [];
    pages.forEach((p, i) => {
        const raw = String(p.viewGroup && groupRoot.get(p.viewGroup) === i ? p.viewGroup : p.id ?? `pg${i + 1}`);
        let id = raw;
        if (!isMkId(id)) {
            id = raw.normalize("NFC").replace(/[^\p{L}\p{N}_.-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 120);
            if (!isMkId(id)) { id = `pg${i + 1}`; }
        }
        id = uniqueId(id, seen, x => x.toLowerCase());
        if (!isMkId(raw)) { cleaned.push([raw, id]); }
        ids.set(i, id);
    });
    return { ids, groupRoot, cleaned };
}

/** Herkunft einer gerahmten Seite (pages[].framedFrom der App- bzw. Mockup-Spec): { name, page? } oder null */
export function framedFromOf(page) {
    const f = page?.framedFrom;
    if (!f || typeof f !== "object" || typeof f.name !== "string" || !f.name) { return null; }
    return { name: f.name, ...(typeof f.page === "string" && f.page ? { page: f.page } : {}) };
}

/**
 * Stand aus einem bestehenden Projekt, wie MK_EXPORT.addOnlyOf in MockupKitchen: source.pbir, .rayfin oder .fabric,
 * oder eine Seite bzw. Kachel mit pbir, rayfin oder framedFrom. Dann trägt die Export-Spec meta.addOnly.
 */
export function stateAddOnly(state) {
    if (!state) { return false; }
    const src = state.source ?? {};
    if (src.pbir || src.rayfin || src.fabric) { return true; }
    const from = o => !!(o && (o.pbir || o.rayfin || o.framedFrom));
    const leaves = (n, out = []) => { if (!n) { return out; } if (n.type === "leaf") { out.push(n); } else { (n.children ?? []).forEach(c => leaves(c?.node, out)); } return out; };
    return (state.pages ?? []).some(p => p && (from(p) || leaves(p.layout).some(l => from(l.visual))));
}

/** Feld für MockupKitchen ({ table, name, kind, type, isNew }); kind aus dem Modell, sonst aus der Rolle */
function fieldOf(ref, role, model, hints, where) {
    const p = parseRef(ref);
    if (!p) { hints.push(`${where}: „${ref}“ ist kein Feldverweis ('Tabelle'[Feld]), weggelassen.`); return null; }
    let { table, name } = p;
    if (!table) {
        const home = model?.measureHome.get(name);
        if (home?.length) { table = home[0]; }
        else { hints.push(`${where}: Kennzahl [${name}] ohne Tabelle; MockupKitchen braucht Tabelle.Feld, weggelassen (--model nennt die Tabelle).`); return null; }
    }
    const t = model?.tables.get(table);
    const kind = t ? (t.measures.has(name) ? "measure" : t.columns.has(name) ? "column" : GROUPING_ROLE.test(role) ? "column" : "measure")
        : GROUPING_ROLE.test(role) ? "column" : "measure";
    return { table, name, kind, type: kind === "measure" ? "measure" : (t?.columns.get(name)?.dataType ?? ""), isNew: false };
}

/** Modell für MockupKitchen (Feldliste beim Bearbeiten) aus dem TMDL */
function mockupModel(model, name) {
    if (!model) { return { source: null, tables: [] }; }
    const tables = [...model.tables.values()].map(t => ({
        name: t.name, desc: "",
        columns: [...t.columns.entries()].map(([n, c]) => ({ name: n, kind: "column", type: c.dataType ?? "string", desc: "", hidden: false, format: c.formatString ?? "" })),
        measures: [...t.measures].map(n => ({ name: n, kind: "measure", type: "measure", desc: "", hidden: false, format: t.formats.get(n) ?? "" })),
    }));
    return { source: name, tables };
}

const SLICER_TYPE = s => (s.multi ? "list" : "dropdown");

/**
 * App-Spec → MockupKitchen-Arbeitsdatei (MK.state, Version 2, wie „Speichern“ in MockupKitchen 0.14).
 * @returns {{ state: object, hints: string[], placed: Map<string, {page: number, tile: object, frac: object, visual: object}> }}
 */
export function stateOf(spec, { model, modelName } = {}) {
    checkSpec(spec);
    const hints = [];
    const phone = isPhone(spec);
    const lang = spec.lang === "en" ? "en" : "de";
    const ids = nodeIds(spec);
    let n = 0; const nextId = () => `n${(n++).toString(36)}`;
    const pages0 = spec.pages ?? [];
    const W = phone ? PHONE.width : pages0[0]?.width ?? 1920, H = pages0[0]?.height ?? (phone ? PHONE.height : 1080);
    if (pages0.some(p => (p.width ?? W) !== W || (p.height ?? H) !== H)) {
        hints.push(`Seiten unterschiedlich groß; MockupKitchen hat eine Seitengröße für alle (${W} × ${H}). Mit --base bekommt jede Seite ihre Größe zurück.`);
    }
    const fieldMeta = {};
    const placed = new Map();
    // Seiten-IDs, die MockupKitchen behält (bereinigt); Ansichten: die erste Seite einer viewGroup ist die Hauptseite
    // (MockupKitchen: viewOf = ID der Hauptseite)
    const { ids: pageIds, groupRoot, cleaned } = pageIdsOf(spec);
    const renamed = [], lostBy = new Map();
    // Drill-through: Kachel → MockupKitchen-ID der Zielseite (visual.link), Zielseite mit Rolle drill
    const drillHints = new Set();
    const pages = pages0.map((p, pi) => {
        const to = layoutOf(spec, p);
        const where = t => `Seite „${p.name}“, Kachel ${t.id}`;
        const items = [];
        (p.tiles ?? []).forEach((t, ti) => {
            const id = ids.get(`${pi}:${ti}`);
            if (id !== t.id) { renamed.push([t.id, id]); }
            const visual = visualOf(t, model, hints, where(t), lostBy);
            const target = t.link ? linkTarget(spec, t.link) : undefined;
            if (target?.drillthrough) {
                visual.link = pageIds.get(pages0.indexOf(target));
                // MockupKitchen trägt je Verknüpfung ein Drill-Feld, die Kategorie der Kachel (export.js drillField)
                const cat = (visual.roles.category ?? visual.roles.rows ?? [])[0];
                const fields = drillFieldsOf(target);
                if (fields.length !== 1 || !cat || normRef(`'${cat.table.replace(/'/g, "''")}'[${cat.name}]`) !== fields[0]) {
                    drillHints.add(`Seite „${target.name}“: Drill-Felder ${fields.join(", ")}; MockupKitchen zeigt je Verknüpfung nur die Kategorie der Kachel als Drill-Feld. Mit --base bleiben die Felder.`);
                }
            }
            const node = { id, type: "leaf", visual, ...(t.pixelFree ? { pixelFree: true } : {}) };
            items.push({ node, tile: t, visual, edges: tileEdges(t.rect, to) });
        });
        // Kanten mit weniger Abstand als g aufs Raster rücken (Review E5), sonst verwürfe gridOf die Nachbarkachel
        const snap = snapEdges(items.map(it => ({ rect: it.tile.rect, k: it.edges.k })), to);
        items.forEach((it, i) => {
            it.frac = { ...fracOfEdges(snap.k[i], to), clamped: it.edges.clamped, ...(snap.snapped.has(i) ? { snapped: true } : {}) };
            if (it.edges.clamped) { hints.push(`${where(it.tile)}: lag außerhalb des Inhaltsbereichs, in MockupKitchen hineingeschoben; mit --base bleibt die Lage.`); }
            placed.set(it.node.id, { page: pi, tile: it.tile, frac: it.frac, visual: it.visual });
        });
        if (snap.snapped.size) {
            const moved = items.filter((_, i) => snap.snapped.has(i)).map(it => it.tile.id);
            hints.push(`Seite „${p.name}“: ${moved.length === 1 ? "Kachel" : `${moved.length} Kacheln`} ${moved.slice(0, 4).join(", ")}${moved.length > 4 ? ", …" : ""} mit weniger Abstand als ${to.g} px (${snap.gap} px) `
                + "an gemeinsame Rasterkanten gerückt; mit --base bleibt die Lage.");
        }
        const { layout, lost } = gridOf(items, nextId);
        for (const id of lost) { hints.push(`Seite „${p.name}“, Kachel ${placed.get(id).tile.id}: überdeckt eine andere Kachel, im Raster von MockupKitchen nicht darstellbar, weggelassen.`); placed.delete(id); }
        const out = { id: pageIds.get(pi), name: p.name, notes: "", question: p.description ?? "", layout };
        if (p.pixelFree) { out.pixelFree = true; }
        // Herkunft einer gerahmten Seite (MockupKitchen „In DatenWG-Standards bringen“): bleibt im Rundlauf
        const ff = framedFromOf(p);
        if (ff) { out.framedFrom = ff; }
        if (p.viewGroup) {
            const root = groupRoot.get(p.viewGroup);
            if (root !== pi) { out.viewOf = pageIds.get(root); out.role = "detail"; }
            out.viewLabel = p.viewLabel ?? p.name;
        } else if (p.drillthrough) { out.role = "drill"; }
        else if (p.tab === false) { out.role = "detail"; }
        return out;
    });
    hints.push(...drillHints);

    // Rahmen wie die dwg-Shell: Kopf 64 (Handy 56), Filter links (Handy Burger), Fuß 24 (Tab-Leiste 56)
    const nav = navigationOf(spec);
    const navPos = nav === "tabs" ? "tabs" : phone ? "burger" : "header";
    const slicers = spec.slicers ?? [];
    const filterFields = [];
    for (const s of slicers) {
        const f = fieldOf(s.column, "category", model, hints, `Slicer „${s.label ?? s.column}“`);
        if (!f) { continue; }
        f.kind = "column"; f.type = SLICER_TYPE(s);
        if (Array.isArray(s.default) && s.default.length) { f.default = s.default.join(", "); }
        filterFields.push(f);
        if (s.label && s.label !== f.name) { (fieldMeta[`${f.table}.${f.name}`] ??= {}).alias = s.label; }
    }
    const chrome = {
        header: { on: true, h: phone ? 56 : 64, logoPos: "none", title: spec.name ?? "", sub: "", navAuto: true, navOn: navPos === "header", nav: [] },
        nav: { on: false, w: 64 },
        filter: { on: phone ? slicers.length > 0 : slicers.length > 0, side: phone ? "burger" : "left", w: 200, topH: 56, collapsible: !phone, fields: filterFields },
        footer: { on: true, h: phone || nav === "tabs" ? 56 : 24, text: spec.footer ?? "" },
        navPos,
    };
    if ((spec.savedFilters ?? []).length && spec.chipRow === false) { chrome.chips = { on: false }; }
    const views = (spec.savedFilters ?? []).map((v, i) => ({
        id: `sf${i + 1}`, name: v.name ?? "",
        filters: (v.filters ?? []).map(f => { const p = parseRef(f.column); return `${p ? `${p.table}.${p.name}` : f.column} = ${(f.values ?? []).join(", ")}`; }).join("; "),
    }));
    // Sammelhinweise statt je Kachel (die Showcase hat 94 Kacheln mit doppelten IDs wie „karten“)
    if (renamed.length) {
        const [a, b] = renamed[0];
        hints.push(`${renamed.length} Kachel-IDs ${renamed.length === 1 ? "ist" : "sind"} nicht über alle Seiten eindeutig, in MockupKitchen mit Seitenpräfix (z. B. „${b}“ statt „${a}“); mit --base kommen die IDs zurück.`);
    }
    for (const [what, where] of lostBy) {
        hints.push(`${where.length === 1 ? where[0] : `${where.length} Kacheln (${where.slice(0, 2).join("; ")}${where.length > 2 ? "; …" : ""})`}: in MockupKitchen ohne ${what}; mit --base kommt es zurück, solange Art und Rollen gleich bleiben.`);
    }
    if (cleaned.length) {
        const [a, b] = cleaned[0];
        hints.push(`${cleaned.length} Seiten-ID${cleaned.length === 1 ? "" : "s"} mit Zeichen, die MockupKitchen nicht als Kennung nimmt, bereinigt (z. B. „${b}“ statt „${a}“; Sprungziele und Ansichten ziehen mit); mit --base kommen die IDs zurück.`);
    }
    if (spec.crossFilter === false) { hints.push("crossFilter: false hat in MockupKitchen keinen Platz (Querfilter immer an); mit --base bleibt es aus."); }
    const state = {
        version: 2, dfltV: 1, name: spec.name ?? "", tool: "dwg mockup export",
        canvas: phone ? { w: PHONE.width, h: H, preset: "1080x1920@400", base: PHONE.base } : { w: W, h: H, preset: W === 1920 && H === 1080 ? "1920x1080" : "custom" },
        spacing: { margin: 16, gutter: 12, pad: 8 },
        defScenario: "AC/PL",
        target: "app", views,
        chrome,
        design: designOf(spec),
        report: { audience: "", purpose: spec.about ?? "", decision: "", participants: "", version: "0.1", dataDate: "" },
        lang,
        fieldMeta,
        pages, cur: pages[0]?.id,
        model: mockupModel(model, modelName),
        newFields: [],
        pixel: { mode: "lattice", n: 12 },
    };
    // Stand aus einem bestehenden Projekt (deploy.addOnly): MockupKitchen erkennt ihn an source (MK_EXPORT.addOnlyOf),
    // exportiert dann meta.addOnly, und `mockup import` schreibt wieder deploy.addOnly. Gerahmte Seiten tragen es ohnehin.
    if (addOnlyOf(spec)) { state.source = { pbir: { from: "dwg mockup export", addOnly: true } }; }
    return { state, hints, placed };
}

/** Mockup-Visual (MK.state-Form) einer Kachel samt Visual-Wechsel */
function visualOf(t, model, hints, where, lostBy) {
    const one = (tile, label) => {
        const m = mockupKindOf(tile);
        if (m.lost.length) { const key = m.lost.join(", "); lostBy.has(key) || lostBy.set(key, []); lostBy.get(key).push(`${where}${label ? ` (Fassung „${label}“)` : ""}`); }
        const roles = {};
        const defs = rolesFor(m.kind, { roles: m.roles });
        for (const [key, refs] of Object.entries(m.roles)) {
            const rk = defs.find(x => x.key === key)?.kind;
            const asRole = rk === "column" ? "category" : rk === "measure" || rk === "any" ? "actual"
                : ["ac", "ref", "indicator", "goal", "x", "y", "size", "share", "values"].includes(key) ? "actual" : "category";
            const fs2 = refs.map(ref => fieldOf(ref, asRole, model, hints, where)).filter(Boolean);
            if (fs2.length) { roles[key] = fs2; }
        }
        const v = { kind: m.kind, engine: m.engine, title: tile.title ?? "", sub: "", scenario: m.scenario ?? "AC/PL", roles, notes: "", link: "", content: m.content ?? "",
            priority: "", status: "open", openQuestion: false, analysis: m.analysis };
        if (Object.keys(m.ckProps).length) { v.ckProps = Object.fromEntries(Object.entries(m.ckProps).filter(([, x]) => x != null)); }
        return v;
    };
    const v = one(t);
    if ((t.alternatives ?? []).length) {
        v.alts = t.alternatives.map(a => { const x = one({ ...a, title: a.title ?? t.title }, a.label); return { kind: x.kind, engine: x.engine, title: a.title ?? "", roles: x.roles, altLabel: a.label ?? "", ...(x.ckProps ? { ckProps: x.ckProps } : {}) }; });
        v.altIx = Number.isInteger(t.switchIndex) ? t.switchIndex : 0;
        if (t.switchLabel) { v.altLabel = t.switchLabel; }
    }
    return v;
}

// ---------------------------------------------------------------------------------------------------- Export-Spec v4
const uiOf = c => PG.clamp(c.w / (c.base || 1280), 0.6, 3.2);
const CHIP_H = 30;
/** Zonen wie MockupKitchen zones() (app.js: chromeEff, zonesFull) */
export function mockupZones(state) {
    const S = state, k = uiOf(S.canvas), f = k / PG.clamp(S.canvas.w / 1280, 0.6, 3.2);
    const chipsOn = (S.views ?? []).length > 0 && !(S.chrome.chips && S.chrome.chips.on === false);
    const c = S.chrome, h = c.header;
    const hd = chipsOn ? { ...h, on: true, h: (h.on ? h.h : 0) + CHIP_H } : h;
    const eff = { ...c, header: { ...hd, h: hd.h * f }, nav: { ...c.nav, w: c.nav.w * f }, filter: { ...c.filter, w: c.filter.w * f, topH: (c.filter.topH || 56) * f }, footer: { ...c.footer, h: c.footer.h * f } };
    const z = PG.zones(S.canvas, eff, { n: S.pixel.n || 12, margin: (S.pixel.margin == null ? 18 : S.pixel.margin) * f, gutter: S.spacing.gutter * f });
    if (chipsOn && z.header) {
        const full = z.header, hh = c.header.on ? Math.round(c.header.h * k) : 0;
        z.chips = { x: full.x, y: full.y + hh, w: full.w, h: full.h - hh };
        if (hh) { z.header = { x: full.x, y: full.y, w: full.w, h: hh }; } else { delete z.header; }
    }
    return z;
}
const zonesOnly = z => Object.fromEntries(["nav", "header", "chips", "footer", "filter", "content"].filter(key => z[key]).map(key => [key, { ...z[key] }]));
const slugOf = s => String(s || "seite").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "Seite";
const leavesOf = (node, out = []) => { if (node.type === "leaf") { out.push(node); } else { node.children.forEach(c => leavesOf(c.node, out)); } return out; };
const fieldRef = f => `${f.table}.${f.name}`;
const fieldOut = f => ({ table: f.table, name: f.name, kind: f.kind, ref: fieldRef(f), isNew: false });

function customBuckets(def, v) {
    const b = {}; const push = (bucket, f) => { (b[bucket] ??= []).push({ ref: fieldRef(f), kind: f.kind, isNew: false }); };
    for (const [roleKey, bucket] of Object.entries(def.customVisual.map)) {
        const l = v.roles?.[roleKey] ?? []; if (!l.length) { continue; }
        if (bucket !== "PNL_REF") { l.forEach(f => push(bucket, f)); continue; }
        const keys = Object.keys(PNL_REF);
        l.forEach(f => { const named = keys.find(k => PNL_REF[k].test(f.name)); push(named || keys.find(k => !b[k]) || keys[keys.length - 1], f); });
    }
    return b;
}
function nativeBuckets(def, v) {
    const b = {};
    for (const [roleKey, bucket] of Object.entries(def.native.map)) {
        const l = v.roles?.[roleKey] ?? []; if (!l.length) { continue; }
        b[bucket] = [...(b[bucket] ?? []), ...l.map(f => ({ ref: fieldRef(f), kind: f.kind, isNew: false }))];
    }
    return b;
}
const ANALYSIS = { polarity: null, polarityAuto: false, deltaBasis: null, deltaBasisAuto: false, deltaBasisSource: null, deltaBasisRequested: null, deltaKind: [],
    unit: null, displayUnits: null, decimals: null, sort: null, topN: null, timeGrain: null, cumulative: false, scaleGroup: null, message: null, smallMultiples: null, fieldParam: null };
function analysisOf(v, def) {
    const hasRef = def.roles.some(x => x.key === "ref" || x.key === "goal"), hasMeasure = def.roles.some(x => x.kind === "measure");
    const a = { ...ANALYSIS };
    if (hasMeasure) { a.polarity = "higher"; a.polarityAuto = true; }
    if (hasRef) { a.deltaKind = ["abs", "rel"]; }
    if (v.analysis?.smallMultiples) { a.smallMultiples = { field: v.roles?.multiples?.[0] ? fieldRef(v.roles.multiples[0]) : null }; }
    if (v.analysis?.columnFormats?.length) { a.columnFormats = v.analysis.columnFormats; }
    return a;
}
// FNV-1a über die kanonische Form (export.js fnv/canon, mockup_spec.spec_hash)
function fnv(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return ("0000000" + h.toString(16)).slice(-8); }
export function canon(o) { if (Array.isArray(o)) { return "[" + o.map(x => (x === undefined ? "null" : canon(x))).join(",") + "]"; } if (o && typeof o === "object") { return "{" + Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + canon(o[k])).join(",") + "}"; } return JSON.stringify(o); }
const HASH_DOC_KEYS = ["confirmed", "owner", "source", "target", "note", "daxComment", "openQuestion"];

/**
 * Arbeitsdatei → Export-Spec specVersion 4, wie MockupKitchen buildSpec() sie schreibt (die Felder, die der Konverter
 * und `dwg mockup import` lesen, dazu was das Schema verlangt). exportedAt fest, damit die Ausgabe reproduzierbar ist.
 */
export function specOf(state, { exportedAt = "2026-01-01T00:00:00.000Z" } = {}) {
    const S = state, c = S.chrome, d = S.design, k = uiOf(S.canvas), L = S.lang;
    const zfull = mockupZones(S), z = zonesOnly(zfull);
    const lat = { ...zfull };
    const issues = [];
    const pagesById = new Map(S.pages.map(p => [p.id, p]));
    // Verknüpfungen wie MockupKitchen buildSpec (export.js): je Kachel mit Ziel ein Eintrag, Drill-Feld = Kategorie bzw. Zeilen
    const links = [];
    const altOut = v => {
        const alts = v.alts ?? []; if (!alts.length) { return {}; }
        const lab = a => a.altLabel || LABELS[a.kind] || a.kind;
        return { switchLabel: lab(v), switchIndex: v.altIx || 0, alternatives: alts.map(a => ({ label: lab(a), kind: a.kind, engine: a.engine, chartKitchenMode: a.engine === "ck" ? KINDS[a.kind]?.ckMode ?? null : null,
            title: a.title || "", roles: Object.fromEntries(Object.entries(a.roles ?? {}).map(([key, l]) => [key, l.map(fieldRef)])) })) };
    };
    // Kachel-Schrift (MockupKitchen ab 0.15): bei Schrift automatisch ein Faktor aus der Kachelgröße
    const tileTypo = rect => { const f = mkTileScale(d, k, rect); return f !== 1 ? { scale: f, auto: true } : null; };
    const pages = S.pages.map((p, pi) => {
        const all = PG.layout(p.layout, lat);
        const visuals = all.leaves.filter(l => l.node.visual).map(l => {
            const v = l.node.visual, def = KINDS[v.kind] ?? { engine: v.engine, roles: rolesFor(v.kind, v), ckMode: null, native: null }, id = `mk_${l.node.id}`;
            const roles = {};
            for (const rd of rolesFor(v.kind, v)) { const li = v.roles?.[rd.key] ?? []; if (li.length) { roles[rd.key] = li.map(fieldOut); } }
            const titleShown = !!v.title, title = v.title || LABELS[v.kind] || v.kind;
            const ckProps = ckPropsOf(v), cvProps = cvPropsOf(v);
            const target = v.link ? pagesById.get(v.link) : null;
            const cat = (v.roles?.category ?? v.roles?.rows ?? [])[0] ?? null;
            if (target) { links.push({ fromVisual: id, fromPage: p.name, toPage: target.name, toPageId: target.id, kind: "drillthrough", drillField: cat ? fieldRef(cat) : null }); }
            return {
                id, stableId: l.node.id, slug: slugOf(title), page: p.name, kind: v.kind, label: LABELS[v.kind] || v.kind, engine: v.engine,
                chartKitchenType: v.engine === "ck" ? v.kind : null, chartKitchenMode: v.engine === "ck" ? def.ckMode ?? null : null,
                ...(ckProps ? { chartKitchenProps: ckProps } : {}), ...(cvProps ? { customVisualProps: cvProps } : {}),
                native: def.native && (v.engine === "ck" || v.engine === "native") ? { type: def.native.type, buckets: nativeBuckets(def, v) } : null,
                customVisual: v.engine === "custom" && def.customVisual ? { name: def.customVisual.name, guid: def.customVisual.guid, buckets: customBuckets(def, v) } : null,
                title: titleShown ? title : "", titleShown, displayName: title, subtitle: v.sub || "", content: v.content || "",
                scenario: def.roles.some(x => x.key === "ref") ? v.scenario : null,
                analysis: analysisOf(v, def), display: null,
                workshop: { priority: null, status: "open", openQuestion: false }, typography: tileTypo(l.rect), samples: null,
                interaction: { drillDown: false, crossFilter: true, drillThrough: target ? { pageId: target.id, pageName: target.name, field: cat ? fieldRef(cat) : null } : null },
                rect: l.rect, cell: l.cell, ...(l.node.pixelFree ? { pixelFree: true } : {}), roles, ...altOut(v), notes: v.notes || "", link: target ? { pageId: target.id, pageName: target.name } : null, warnings: [],
            };
        });
        const role = ["nav", "detail", "drill"].includes(p.role) ? p.role : "nav";
        const root = p.viewOf && pagesById.get(p.viewOf) && !pagesById.get(p.viewOf).viewOf ? pagesById.get(p.viewOf) : p;
        const members = [root, ...S.pages.filter(x => x.viewOf === root.id && x.id !== root.id)];
        const vOut = members.length > 1 ? { viewGroup: root.id, viewLabel: p.viewLabel || p.name, views: members.map(m => ({ id: m.id, name: m.name, label: m.viewLabel || m.name })) } : {};
        // framedFrom wie MockupKitchen (export.js framedOf): Originalseite { name, page? }, zählt nicht zum specHash
        const ff = framedFromOf(p);
        return { ...vOut, id: p.id, index: pi + 1, name: p.name, role, hidden: role !== "nav", ...(p.pixelFree ? { pixelFree: true } : {}), pixelExact: !!lat.exact && !p.pixelFree,
            ...(ff ? { framedFrom: ff } : {}), question: p.question || "", notes: p.notes || "", contentRect: z.content, visuals, layoutTree: stripTree(p.layout) };
    });
    const navPos = c.navPos || "header";
    const navList = S.pages.filter(p => (["nav", "detail", "drill"].includes(p.role) ? p.role : "nav") === "nav").map(p => p.name);
    const zonesOut = z;
    if (z.header) {
        Object.assign(zonesOut.header, { style: d.header, logoPos: c.header.logoPos, title: c.header.title, subtitle: c.header.sub, nav: navPos === "header" ? navList : [], navOn: navPos === "header",
            navPosition: navPos, navAuto: !!c.header.navAuto, burger: c.filter.on && c.filter.side === "burger" }, navPos === "burger" ? { burgerNav: true, burgerPages: navList } : {});
    }
    if (z.footer) { Object.assign(zonesOut.footer, { text: c.footer.text, nav: navPos === "footer" || navPos === "tabs" ? navList.slice(0, navPos === "tabs" ? 5 : navList.length) : [], navPosition: navPos }, navPos === "tabs" ? { tabBar: true } : {}); }
    const slicers = (c.filter.fields ?? []).map(f => ({ ...fieldOut(f), default: f.default || null, type: f.type || "dropdown" }));
    if (c.filter.on) {
        const mode = c.filter.side, fl = zonesOut.filter ?? {};
        Object.assign(fl, { mode, side: mode, collapsible: mode === "burger" ? true : !!c.filter.collapsible, heading: slicers.length ? null : (L === "en" ? "Filters" : "Filter"), text: null, slicers });
        if (mode === "burger") { Object.assign(fl, { x: S.canvas.w - Math.round(c.filter.w * k), y: z.header ? z.header.h : 0, w: Math.round(c.filter.w * k), h: S.canvas.h - (z.header ? z.header.h : 0) - (z.footer ? z.footer.h : 0), overlay: true, note: "" }); }
        if (mode === "burger" || c.filter.collapsible) { fl.bookmarks = [{ name: L === "en" ? "Open filters" : "Filter öffnen", showsPanel: true }, { name: L === "en" ? "Close filters" : "Filter schließen", showsPanel: false }]; }
        zonesOut.filter = fl;
    }
    const views = (S.views ?? []).map(v => ({ id: v.id, name: v.name || "", filters: v.filters || "",
        parsed: String(v.filters || "").split(/;|\n/).map(x => x.trim()).filter(Boolean).map(x => { const i = x.indexOf("="); return i < 0 ? { field: x, values: [] } : { field: x.slice(0, i).trim(), values: x.slice(i + 1).split(",").map(y => y.trim()).filter(Boolean) }; }) }));
    const chipsHidden = views.length > 0 && !zonesOut.chips;
    if (chipsHidden) { zonesOut.chips = { on: false }; }
    if (zonesOut.chips) { zonesOut.chips.views = views; }
    const resolution = S.canvas.base && S.canvas.base < 1280 ? "phone" : S.canvas.w === 1920 && S.canvas.h === 1080 ? "fullhd" : S.canvas.w === 1280 && S.canvas.h === 720 ? "hd" : "custom";
    const app = { shell: { navigation: navPos, filterPanel: c.filter.on ? c.filter.side : "off", savedFilters: views, ...(chipsHidden ? { chipRow: false } : {}), crossFilter: true, resolution }, notBuildable: [] };
    const used = new Map();
    pages.forEach(p => p.visuals.forEach(v => Object.values(v.roles).forEach(l => l.forEach(f => used.set(f.ref, f)))));
    slicers.forEach(f => used.set(f.ref, f));
    const tableOf = new Map((S.model.tables ?? []).map(t => [t.name, t]));
    const fields = [...used.values()].map(f => {
        const t = tableOf.get(f.table), info = t ? [...t.measures, ...t.columns].find(x => x.name === f.name) : null, m = S.fieldMeta[f.ref] ?? {};
        return { table: f.table, name: f.name, kind: f.kind, ref: f.ref, isNew: false, description: "", formatString: info?.format ?? "", dataType: info?.type ?? (f.kind === "measure" ? "measure" : ""),
            alias: m.alias || "", renameInModel: false, confirmed: false, owner: "", source: "", target: "", unit: "", note: "", expression: "", formatExpression: "", formatDynamic: false,
            displayFolder: "", formatDescription: "", formatSample: "", formatWish: "", formatWishString: "", daxComment: "" };
    });
    const varianceColors = (d.palette || "teal") === "ibcs" ? { good: "#3A9A5B", bad: "#C8412F" } : { good: "#1E8F9E", bad: "#D64541" };
    const pageBg = pageBgOf(d);
    const spec = {
        // addOnly (Vertrag 4.x, nur wenn wahr): wie MockupKitchen nach stateAddOnly; zählt nicht zum specHash
        meta: { tool: TOOL, version: MK_VERSION, specVersion: SPEC_VERSION, specHash: "", name: S.name, lang: L, exportedAt, skill: "dwg mockup import", target: "app",
            ...(stateAddOnly(S) ? { addOnly: true } : {}) },
        report: { name: S.name, ...S.report },
        canvas: { width: S.canvas.w, height: S.canvas.h, preset: S.canvas.preset, uiScale: +k.toFixed(3), ...(S.canvas.base && S.canvas.base !== 1280 ? { base: S.canvas.base, form: "phone" } : {}), pixel: PG.pixelBlock(lat) },
        spacing: { margin: Math.round(S.spacing.margin * k), gutter: Math.round(S.spacing.gutter * k), tilePadding: Math.round(S.spacing.pad * k), base: { margin: S.spacing.margin, gutter: S.spacing.gutter, tilePadding: S.spacing.pad } },
        design: { nativePalette: d.nativePalette || "neutral", cornerRadius: Math.round(d.radius * k), tileStyle: d.tile, pageBackground: pageBg, tileBackground: d.tileBg || "#FFFFFF", headerStyle: d.header, accent: d.accent,
            variancePalette: d.palette || "teal", varianceColors,
            colors: { pageBackground: pageBg, tileBackground: d.tileBg || "#FFFFFF", ink: tileInkOf(d),
                headerBackground: d.header === "custom" ? d.headerBg : d.header === "dark" ? "#0F1E2E" : d.header === "accent" ? d.accent : "#FFFFFF",
                headerInk: d.header === "custom" ? d.headerInk : d.header === "light" ? "#0F1E2E" : "#FFFFFF", ...mkZoneColors(d) },
            ...mkSurfaceOut(d), darkMode: isDarkHex(d.tileBg), fontScale: +k.toFixed(3), typography: { basis: "1280px", ...mkTypo(d, k) } },
        zones: zonesOut, pages, links, app,
        model: { source: S.model.source || null, tables: (S.model.tables ?? []).map(t => t.name), usedFields: fields },
        fields, newFields: [], issues, warnings: [],
    };
    const core = JSON.parse(JSON.stringify({ canvas: { width: spec.canvas.width, height: spec.canvas.height }, design: spec.design, zones: spec.zones,
        pages: spec.pages.map(p => Object.assign(p.role && p.role !== "nav" ? { role: p.role } : {}, { name: p.name, question: p.question, viewGroup: p.viewGroup, viewLabel: p.viewLabel, views: p.views,
            visuals: p.visuals.map(v => ({ id: v.id, kind: v.kind, engine: v.engine, title: v.title, content: v.content, rect: v.rect, roles: v.roles, analysis: v.analysis, link: v.link,
                chartKitchenProps: v.chartKitchenProps, customVisualProps: v.customVisualProps, visualTemplate: v.visualTemplate, switchLabel: v.switchLabel, switchIndex: v.switchIndex, alternatives: v.alternatives })) })),
        fields: spec.fields.map(f => { const o = { ...f }; HASH_DOC_KEYS.forEach(key => delete o[key]); return o; }), newFields: [], links: spec.links }));
    spec.meta.specHash = fnv(canon(core));
    return spec;
}
function stripTree(n) {
    if (n.type === "leaf") { return { leaf: n.visual ? (n.visual.title || n.visual.kind) : null, stableId: n.id }; }
    if (n.type === "grid") { return { grid: { cols: n.cols.map(x => +x.toFixed(3)), rows: n.rows.map(x => +x.toFixed(3)) }, cells: n.children.map(c => ({ row: c.r, col: c.c, rowSpan: c.rs, colSpan: c.cs, node: stripTree(c.node) })) }; }
    return { split: n.dir, children: n.children.map(c => ({ size: +c.size.toFixed(3), node: stripTree(c.node) })) };
}

// ---------------------------------------------------------------------------------------------------- Vergleich für --base
/** Kennung dessen, was MockupKitchen an einer Kachel trägt: Art, Rollen (Tabelle.Feld), Optionen, Visual-Wechsel */
export function signature(v) {
    const roles = o => Object.fromEntries(Object.entries(o ?? {}).filter(([, l]) => (l ?? []).length).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, l]) => [key, l.map(f => (typeof f === "string" ? f : f.ref ?? fieldRef(f)))]));
    return JSON.stringify({ kind: v.kind, engine: v.engine, roles: roles(v.roles),
        alts: (v.alts ?? v.alternatives ?? []).map(a => ({ kind: a.kind, roles: roles(a.roles) })), ix: v.altIx ?? v.switchIndex ?? 0 });
}
/** Brüche gleich (gekürzt verglichen) */
export const sameFrac = (a, b) => !!a && !!b && ["x", "y"].every(ax => [0, 1].every(i => a[ax][i][0] * b[ax][i][1] === b[ax][i][0] * a[ax][i][1]));

// ---------------------------------------------------------------------------------------------------- Dateien
/** Minimales ZIP (unkomprimiert, wie MK_ZIP in MockupKitchen), damit readZip() im Import es liest */
export function zipFiles(files) {
    const table = new Uint32Array(256).map((_, n) => { let cc = n; for (let j = 0; j < 8; j++) { cc = cc & 1 ? 0xEDB88320 ^ (cc >>> 1) : cc >>> 1; } return cc >>> 0; });
    const crc = buf => { let cc = 0xFFFFFFFF; for (const b of buf) { cc = table[(cc ^ b) & 0xFF] ^ (cc >>> 8); } return (cc ^ 0xFFFFFFFF) >>> 0; };
    const parts = [], central = []; let off = 0;
    for (const f of files) {
        const name = Buffer.from(f.name, "utf8"), data = Buffer.from(f.data, "utf8"), c32 = crc(data);
        const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt32LE(c32, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
        parts.push(lh, name, data);
        const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt32LE(c32, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
        central.push(ch, name);
        off += 30 + name.length + data.length;
    }
    const cd = Buffer.concat(central), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
    return Buffer.concat([...parts, cd, end]);
}

/** Dateiname der Arbeitsdatei wie MockupKitchen („Speichern“: <slug>.mockup.json) */
export const workFileName = name => `${slugOf(name || "mockup")}.mockup.json`;

/** Art der Ausgabe aus dem Dateinamen: zip, spec (…mockup-spec.json) oder work (Arbeitsdatei) */
export const outputKind = file => (/\.zip$/i.test(file) ? "zip" : /mockup-spec\.json$/i.test(file) ? "spec" : "work");

/** CLI-Einstieg: liest die App-Spec, schreibt Arbeitsdatei, Export-Spec oder beides als ZIP; liefert { state, spec, hints, files } */
export function exportMockup({ input, output, modelDir, appDir, appName, specOut }) {
    // --app: App-Spec aus einer von dwg gebauten Rayfin-App (mockup/lib/fromapp.mjs), sonst aus --in
    const read = appDir ? readAppSpec(appDir, { app: appName }) : null;
    const app = read ? read.spec : readJsonFile(input, "App-Spec");
    if (!Array.isArray(app.pages)) { throw new Error(`${input} ist keine App-Spec (pages fehlt).`); }
    if (read && specOut) { fs.writeFileSync(specOut, JSON.stringify(app, null, 2) + "\n"); }
    const model = modelDir ? readModel(modelDir) : undefined;
    const { state, hints: h0 } = stateOf(app, { model, modelName: modelDir ? path.basename(modelDir).replace(/\.SemanticModel$/i, "") : null });
    const hints = [...(read ? read.hints : []), ...h0];
    const spec = specOf(state);
    // --out -: Arbeitsdatei auf stdout (MockupKitchen in der Claude-App liest sie, ohne eine Datei in die App zu schreiben)
    const kind = output && output !== "-" ? outputKind(output) : "work";
    const files = [];
    if (output && output !== "-") {
        const json = o => JSON.stringify(o, null, 2) + "\n";
        if (kind === "zip") { fs.writeFileSync(output, zipFiles([{ name: "mockup-spec.json", data: json(spec) }, { name: workFileName(state.name), data: json(state) }])); }
        else { fs.writeFileSync(output, json(kind === "spec" ? spec : state)); }
        files.push(output);
    }
    if (read && specOut) { files.push(specOut); }
    return { state, spec, hints, kind, files, app: read ? read.app : null, appSpec: read ? app : null };
}
