// Kacheln ohne Custom Visual im Bericht: Tabelle (tableEx), Text (textbox), Bild (image aus RegisteredResources) und
// Platzhalter (Textfeld mit Art, Rollen und Notiz). Dazu das Theme-Fragment aus design (Akzent, Paletten, Schrift).
// Gebaut wird im Speicher wie in addPages: Bilder und Theme kommen als `resources` zurück und werden erst beim
// Schreiben abgelegt (writeResources).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveField } from "./tmdl.mjs";
import { SCHEMA, lit, objects, queryState, fieldExpr, categoricalFilter, visualContainer } from "./pbir.mjs";
import { markdownBlocks, placeholderLabel, valueColumn, bareName, columnFormatOf, thresholdOf } from "../../app/lib/native.mjs";
import { readImage } from "../../app/lib/app.mjs";

const solid = color => ({ solid: { color: lit(color) } });
const list = v => [].concat(v ?? []).filter(x => x != null);
/** Name des Theme-Fragments in RegisteredResources */
export const DWG_THEME = "dwg-theme.json";
const REGISTERED = "RegisteredResources";

/** Schriftgrößen (pt) je Block des Markdown light, wie die App (DwgNative) */
const TEXT_SIZES = { h1: 18, h2: 14, h3: 12, p: 11, li: 11 };

/** Absätze eines Textfelds aus Markdown light (fett, kursiv, Aufzählung mit „•“) */
export function textParagraphs(md, ink = "#1F2328") {
    return markdownBlocks(md).map(b => ({
        runs: [...(b.type === "li" ? [{ text: "• " }] : []), ...b.runs].map(r => ({
            text: r.text, size: TEXT_SIZES[b.type], color: ink, bold: r.bold || /^h/.test(b.type), italic: r.italic,
        })),
    }));
}

/** Textfeld wie pbir.textbox, mit kursiv und eigenem Rahmen (Platzhalter) */
function textVisual({ name, rect, z, tabOrder, paragraphs, container }) {
    const [x, y, width, height] = rect;
    return {
        $schema: SCHEMA.visual,
        name,
        position: { x, y, z, width, height, tabOrder },
        visual: {
            visualType: "textbox",
            objects: {
                general: [{
                    properties: {
                        paragraphs: paragraphs.map(p => ({
                            textRuns: p.runs.map(r => ({
                                value: r.text,
                                textStyle: { fontSize: `${r.size ?? 11}pt`, color: r.color ?? "#1F2328", ...(r.bold ? { fontWeight: "bold" } : {}), ...(r.italic ? { fontStyle: "italic" } : {}) },
                            })),
                        })),
                    },
                }],
            },
            visualContainerObjects: container ?? {
                background: [{ properties: { show: lit(false) } }],
                border: [{ properties: { show: lit(false) } }],
                dropShadow: [{ properties: { show: lit(false) } }],
            },
            drillFilterOtherVisuals: true,
        },
    };
}

/** Dateiname des Bilds in RegisteredResources: Name aus der Spec plus Prüfsumme (gleiches Bild, gleicher Name) */
export function imageItemName(img) {
    const ext = path.extname(img.name) || ".png";
    const base = path.basename(img.name, ext).replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 40) || "bild";
    return `${base}-${crypto.createHash("sha1").update(img.data).digest("hex").slice(0, 10)}${ext.toLowerCase()}`;
}

// ---------------------------------------------------------------------------------------------------- Spaltenformate
const COMPARE = { "<": 4, ">": 1 };
const litX = v => ({ Literal: { Value: typeof v === "number" ? `${v}D` : `'${v}'` } });
const colorRule = expr => ({ solid: { color: { expr } } });
const cases = list => ({ Conditional: { Cases: list.map(([kind, left, right, value]) => ({ Condition: { Comparison: { ComparisonKind: kind, Left: left, Right: litX(right) } }, Value: litX(value) })) } });

/**
 * Bedingte Formatierung der nativen Tabelle (tableEx) aus tile.columnFormats, wie Desktop sie speichert: Datenbalken in
 * columnFormatting (Selektor metadata), Farbskala, Vorzeichen, Schwellwert und Hintergrund in values (backColor,
 * fontColor; datenabhängig mit dataViewWildcard). Nur Kennzahlen bekommen Datenregeln; Symbole, Fett und Δ-Spalten
 * bleiben Handarbeit und kommen als Warnung. Farben: Abweichung gut/schlecht aus design, sonst IBCS-Grün/Rot.
 */
export function tableColumnFormats(tile, fields, colors, at, warnings) {
    const out = { values: [], columnFormatting: [] };
    const list = (tile.columnFormats ?? []).filter(f => f?.field && f?.rule);
    if (!list.length) { return out; }
    const good = colors?.variance?.good ?? "#2E7D32", bad = colors?.variance?.bad ?? "#C62828";
    const accent = colors?.accent?.base ?? "#1B9AA8", soft = colors?.accent?.soft ?? "#E3F1F3";
    const manual = [];
    const used = new Set();
    for (const f of fields) {
        const fmt = columnFormatOf(tile, f);
        if (!fmt) { continue; }
        used.add(fmt);
        const ref = `${f.table}.${f.name}`, input = fieldExpr(f);
        const data = { data: [{ dataViewWildcard: { matchingOption: 1 } }], metadata: ref };
        const isMeasure = f.kind === "Measure";
        if (fmt.rule === "background") { out.values.push({ properties: { backColor: solid(soft) }, selector: { metadata: ref } }); continue; }
        if (!isMeasure || fmt.rule === "bold" || fmt.rule === "icons") { manual.push(fmt); continue; }
        if (fmt.rule === "dataBars") {
            out.columnFormatting.push({ properties: { dataBars: { positiveColor: solid(accent), negativeColor: solid(bad), axisColor: solid("#FFFFFF"), reverseDirection: lit(false), hideText: lit(false) } }, selector: { metadata: ref } });
        } else if (fmt.rule === "colorScale") {
            out.values.push({ properties: { backColor: colorRule({ FillRule: { Input: input, FillRule: { linearGradient2: { min: { color: litX("#FFFFFF") }, max: { color: litX(accent) }, nullColoringStrategy: { strategy: litX("asZero") } } } } }) }, selector: data });
        } else if (fmt.rule === "signColor") {
            out.values.push({ properties: { fontColor: colorRule(cases([[4, input, 0, bad], [1, input, 0, good]])) }, selector: data });
        } else if (fmt.rule === "threshold") {
            const th = thresholdOf(fmt.note);
            if (!th) { manual.push(fmt); continue; }
            out.values.push({ properties: { backColor: colorRule(cases([[COMPARE[th.op], input, th.value, th.op === "<" ? bad : good]])) }, selector: data });
        }
    }
    for (const f of list) { if (!used.has(f) && !manual.includes(f)) { manual.push(f); } }
    if (manual.length) {
        warnings.push(`${at}: Spaltenformate ${manual.map(f => `${f.field} ${f.rule}${f.note ? ` (${f.note})` : ""}`).join("; ")} setzt dwg nicht (Symbole, Fett, Schwellwert ohne Zahl, Δ- oder nicht gebundene Spalten); in Power BI im Format-Bereich unter Zellelemente der Spalte von Hand setzen.`);
    }
    return out;
}

/**
 * Visual für eine Kachel table, text, image oder placeholder. ctx: { model, frame, colors (resolveColors), specDir,
 * page, warnings }. Gibt { json, resources } zurück (resources: [{ kind: "image", name, data }]).
 */
export function nativeVisual(tile, { name, z, tabOrder }, ctx) {
    const { model, frame, colors, specDir, warnings } = ctx;
    const ink = colors?.tileInk ?? "#1F2328";
    const at = `Kachel ${tile.id}`;
    if (tile.visual === "table") {
        const b = tile.bindings ?? {};
        const fields = [
            ...list(b.rows).map(ref => ({ ref, kind: "Grouping" })),
            ...list(b.values).map((ref, i) => ({ ref, kind: "Measure", key: `[${valueColumn(i + 1)}]` })),
        ].map(f => {
            try { return { ...resolveField(model, f.ref, f.kind), ref: f.ref, key: f.key, kind: f.kind }; }
            catch (e) { throw new Error(`${at} (Tabelle): ${e.message}`); }
        });
        // Anzeigenamen je Feld ('T'[F]) oder je Wert ([v1]) wie in der App
        const names = {};
        for (const f of fields) {
            const n = tile.displayNames?.[f.ref] ?? (f.key ? tile.displayNames?.[f.key] : undefined);
            if (n) { names[f.ref] = n; }
        }
        const state = queryState({ Values: { kind: "Grouping", fields } }, { showAll: Boolean(tile.showItemsWithNoData), displayNames: names });
        // showAll gilt in tableEx je Projektion der Gruppenspalten, nicht für die ganze Rolle
        if (state.Values.showAll) {
            delete state.Values.showAll;
            state.Values.projections.forEach((p, i) => { if (fields[i].kind === "Grouping") { p.showAll = true; } });
        }
        let sortDefinition;
        for (const [col, s] of Object.entries(tile.sortBy ?? {})) {
            if (s && typeof s === "object") {
                const m = String(s.measure ?? "").replace(/\s+/g, " ").trim();
                const f = fields.find(x => x.kind === "Measure" && (x.ref.replace(/\s+/g, " ").trim() === m || x.key === `[${m}]` || x.key === m));
                if (f) { sortDefinition = { sort: [{ field: fieldExpr(f), direction: s.desc ? "Descending" : "Ascending" }] }; }
            } else if (s) {
                const c = resolveField(model, col, "Grouping"), want = bareName(s);
                if (c.sortBy !== want) { warnings.push(`${at}: '${c.table}'[${c.name}] ist im Modell ${c.sortBy ? `nach [${c.sortBy}]` : "nicht"} sortiert, die App sortiert nach [${want}]. In Power BI „Nach Spalte sortieren“ setzen.`); }
            }
        }
        if (tile.formats && Object.keys(tile.formats).length) { warnings.push(`${at}: formats gilt nur in der App; die Tabelle in Power BI nimmt die Formatstrings des Modells.`); }
        const cf = tableColumnFormats(tile, fields, colors, at, warnings);
        const own = objects(tile.objects ?? {});
        const objs = {
            columnHeaders: [{ properties: { fontColor: solid(ink), bold: lit(true), ...(colors?.accent ? { backColor: solid(colors.accent.soft) } : {}) } }],
            values: [{ properties: { fontColorPrimary: solid(ink), fontColorSecondary: solid(ink) } }, ...cf.values],
            ...(cf.columnFormatting.length ? { columnFormatting: cf.columnFormatting } : {}),
            ...own,
        };
        return {
            json: visualContainer({
                name, rect: tile.rect, z, tabOrder, visualType: "tableEx", state, objs, title: tile.title, subtitle: tile.subtitle, sortDefinition, frame,
                filters: (tile.filters ?? []).map(f => categoricalFilter(resolveField(model, f.column, "Grouping"), f.values, f.label)),
            }),
            resources: [],
        };
    }
    if (tile.visual === "text") {
        if (tile.field) { warnings.push(`${at}: Text mit Feld (${tile.field}) zeigt in Power BI nur den Text; dynamischer Text (Wert im Textfeld) von Hand.`); }
        const paragraphs = textParagraphs(tile.text ?? "", ink);
        return { json: textVisual({ name, rect: tile.rect, z, tabOrder, paragraphs: paragraphs.length ? paragraphs : [{ runs: [{ text: "", size: 11 }] }] }), resources: [] };
    }
    if (tile.visual === "image") {
        if (!tile.src) {
            warnings.push(`${at}: Bild ohne src, im Bericht ein Platzhalter. Datei neben die Spec legen und src setzen.`);
            return placeholderVisual({ ...tile, kind: "image", engine: null, text: tile.alt }, { name, z, tabOrder }, ctx);
        }
        const img = readImage(tile.src, specDir);
        const item = imageItemName(img);
        const [x, y, width, height] = tile.rect;
        const json = {
            $schema: SCHEMA.visual,
            name,
            position: { x, y, z, width, height, tabOrder },
            visual: {
                visualType: "image",
                objects: {
                    general: [{ properties: { imageUrl: { expr: { ResourcePackageItem: { PackageName: REGISTERED, PackageType: 1, ItemName: item } } } } }],
                    imageScaling: [{ properties: { imageScalingType: lit(tile.fit === "cover" ? "Fill" : "Fit") } }],
                },
                visualContainerObjects: {
                    title: [{ properties: { show: lit(false), ...(tile.title ? { text: lit(tile.title) } : {}) } }],
                    background: [{ properties: { show: lit(false) } }],
                    border: [{ properties: { show: lit(false) } }],
                    dropShadow: [{ properties: { show: lit(false) } }],
                    ...(tile.alt ? { general: [{ properties: { altText: lit(tile.alt) } }] } : {}),
                },
                drillFilterOtherVisuals: true,
            },
        };
        return { json, resources: [{ kind: "image", name: item, data: img.data }] };
    }
    if (tile.visual === "placeholder") { return placeholderVisual(tile, { name, z, tabOrder }, ctx); }
    throw new Error(`${at}: „${tile.visual}“ ist keine Kachel ohne Custom Visual.`);
}

/** Platzhalter: Textfeld mit Art und Engine, Titel, Rollen und Notiz, gestrichelt wirkender Rahmen (grau) */
function placeholderVisual(tile, { name, z, tabOrder }, { colors, lang }) {
    const ink = colors?.tileInk ?? "#1F2328", muted = "#6B7280";
    const paragraphs = [{ runs: [{ text: placeholderLabel(tile, lang), size: 10, color: muted, bold: true }] }];
    if (tile.title) { paragraphs.push({ runs: [{ text: tile.title, size: 12, color: ink, bold: true }] }); }
    for (const [role, refs] of Object.entries(tile.roles ?? {})) {
        paragraphs.push({ runs: [{ text: `${role}: `, size: 9, color: muted }, { text: list(refs).join(", "), size: 9, color: ink }] });
    }
    if (tile.text) { paragraphs.push({ runs: [{ text: tile.text, size: 9, color: muted, italic: true }] }); }
    paragraphs.push({ runs: [{ text: lang === "en" ? "Not built by dwg, placeholder from MockupKitchen" : "Von dwg nicht gebaut, Platzhalter aus MockupKitchen", size: 8, color: muted, italic: true }] });
    const container = {
        title: [{ properties: { show: lit(false), ...(tile.title ? { text: lit(tile.title) } : {}) } }],
        background: [{ properties: { show: lit(true), color: solid("#F7F6F2"), transparency: lit(0) } }],
        border: [{ properties: { show: lit(true), color: solid("#B8B4A8"), width: lit(1), radius: lit(6) } }],
        dropShadow: [{ properties: { show: lit(false) } }],
        padding: [{ properties: { top: lit(10), bottom: lit(10), left: lit(12), right: lit(12) } }],
    };
    return { json: textVisual({ name, rect: tile.rect, z, tabOrder, paragraphs, container }), resources: [] };
}

/**
 * Abweichungsfarben (design.variancePalette) als objects für ChartKitchen (colors) und P&L (style), nur wo die
 * Kachel keine eigenen setzt. Gibt die Kachel-objects zurück (ohne die Spec zu ändern).
 */
export function varianceObjects(visual, tileObjects, colors) {
    const v = colors?.variance;
    if (!v) { return tileObjects; }
    const obj = visual === "pnl" ? "style" : visual === "chartkitchen" ? "colors" : null;
    if (!obj) { return tileObjects; }
    const own = tileObjects?.[obj] ?? {};
    const add = {};
    if (own.goodColor == null) { add.goodColor = v.good; }
    if (own.badColor == null) { add.badColor = v.bad; }
    return Object.keys(add).length ? { ...(tileObjects ?? {}), [obj]: { ...own, ...add } } : tileObjects;
}

/**
 * Theme-Fragment aus design: Grundlage ist das eigene Theme des Berichts (nicht das von dwg), darüber Datenfarben,
 * Abweichungsfarben (good, bad), Akzent (tableAccent) und Schrift (foreground). null: nichts zu tun.
 */
export function themeFragment(reportDir, report, colors) {
    const reg = (report.resourcePackages ?? []).find(p => p.type === REGISTERED);
    const baseItem = reg?.items.find(i => i.type === "CustomTheme" && i.name !== DWG_THEME);
    let base = {};
    if (baseItem) {
        const f = path.join(reportDir, "StaticResources", REGISTERED, baseItem.path);
        if (fs.existsSync(f)) { base = JSON.parse(fs.readFileSync(f, "utf8")); }
    }
    if (!colors) { return { theme: null, baseItem }; }
    const theme = { ...base, name: `${base.name ?? "Bericht"} · dwg` };
    if (colors.dataColors) { theme.dataColors = colors.dataColors; }
    if (colors.variance) { theme.good = colors.variance.good; theme.bad = colors.variance.bad; }
    if (colors.accent) { theme.tableAccent = colors.accent.base; }
    if (colors.tileInk) { theme.foreground = colors.tileInk; }
    return { theme, baseItem };
}

/**
 * Schreibt Bilder und Theme-Fragment in StaticResources/RegisteredResources und trägt sie in report.json ein. Ohne
 * Farben fällt ein früheres Fragment von dwg weg, das eigene Theme des Berichts gilt wieder.
 * `theme: false` (nur neue Seiten, --add-only): Theme und themeCollection bleiben, wie sie sind; report.json wird nur
 * geschrieben, wenn ein neues Bild dazukommt (nur dessen Eintrag).
 */
export function writeResources(reportDir, resources, colors, { theme: withTheme = true } = {}) {
    const rjPath = path.join(reportDir, "definition", "report.json");
    const report = JSON.parse(fs.readFileSync(rjPath, "utf8"));
    const dir = path.join(reportDir, "StaticResources", REGISTERED);
    report.resourcePackages ??= [];
    let reg = report.resourcePackages.find(p => p.type === REGISTERED);
    const ensure = () => { if (!reg) { reg = { name: REGISTERED, type: REGISTERED, items: [] }; report.resourcePackages.push(reg); } return reg; };
    let added = 0;
    for (const r of resources) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, r.name), r.data);
        const items = ensure().items;
        if (!items.some(i => i.name === r.name)) { items.push({ name: r.name, path: r.name, type: "Image" }); added++; }
    }
    const images = resources.filter(r => r.kind === "image").map(r => r.name);
    if (!withTheme) {
        if (added) { fs.writeFileSync(rjPath, JSON.stringify(report, null, 2) + "\n"); }
        return { images, theme: null };
    }
    const current = report.themeCollection?.customTheme;
    if (!resources.length && !colors && current?.name !== DWG_THEME) { return { images: [], theme: null }; }
    const { theme, baseItem } = themeFragment(reportDir, report, colors);
    if (theme) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, DWG_THEME), JSON.stringify(theme, null, 2) + "\n");
        const items = ensure().items;
        if (!items.some(i => i.name === DWG_THEME)) { items.push({ name: DWG_THEME, path: DWG_THEME, type: "CustomTheme" }); }
        report.themeCollection ??= {};
        report.themeCollection.customTheme = {
            name: DWG_THEME,
            reportVersionAtImport: current?.reportVersionAtImport ?? report.themeCollection.baseTheme?.reportVersionAtImport ?? { visual: "2.10.0", report: "3.3.0", page: "2.3.1" },
            type: REGISTERED,
        };
    } else if (current?.name === DWG_THEME) {
        // keine Farben mehr in der Spec: eigenes Theme zurück, Fragment weg
        if (baseItem) { report.themeCollection.customTheme = { ...current, name: baseItem.name }; } else { delete report.themeCollection.customTheme; }
        if (reg) { reg.items = reg.items.filter(i => i.name !== DWG_THEME); }
        fs.rmSync(path.join(dir, DWG_THEME), { force: true });
    }
    if (reg && !reg.items.length) { report.resourcePackages = report.resourcePackages.filter(p => p !== reg); }
    fs.writeFileSync(rjPath, JSON.stringify(report, null, 2) + "\n");
    return { images, theme: theme ? DWG_THEME : null };
}
