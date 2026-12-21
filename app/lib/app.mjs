// dwg app: schreibt Seiten aus einer App-Spec in eine Rayfin-App (React + Vite).
// Ziel in der App (alles unter packages/frontend/src, bei jedem Lauf ersetzt):
//   vendor/dwg-visuals/   Adapter-Build (@visuals, ChartKitchen + P&L)
//   dwg/                  DwgVisual.tsx, DwgPage.tsx, DwgShell.tsx, dwg-page.ts (+ Test), dwg-scale.ts (Skala je Seite)
//   dwg/pages/<slug>.ts   Seiten-Spec als TypeScript, <slug>.dax alle Abfragen zum Prüfen
//   dwg/apps/<slug>.ts    ganze Spec für DwgShell: Slicer (Filter-Panel), Seiten in Navigationsreihenfolge
//   vendor/dwg-pixelgrid/ Pixelraster (layout/pixelgrid.mjs) für die Shell
//   vendor/dwg-fonts/     Geist und JetBrains Mono (woff2 + OFL), in packages/frontend/index.html eingebunden;
//                         Links zu Schrift-Diensten (aus der Rayfin-Vorlage) fliegen dort raus
// <App>/fabscan.json für den Governance-Scanner fabscan: mit --model Konnektor → Modell, dazu die festen Filter der
// Spec, die die App als Chip zeigt (visibleFilters).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readModel, resolveField, parseRef } from "../../pbip/lib/tmdl.mjs";
import { valueProblem } from "../../pbip/lib/pbir.mjs";
import { zones as gridZones, inside, DWG_CHROME } from "../../layout/pixelgrid.mjs";
import { installFonts, FONT_CSS_HREF } from "./fonts.mjs";
import { PAGES_DAX, visibleFiltersOf, writeFabscanConfig } from "./fabscan.mjs";
import { isNotationSpec, notationProblems } from "../../notation/lib/source.mjs";
import { applyNotation } from "../../notation/lib/apply.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";
import { designProblems, resolveDesign, resolveColors } from "./design.mjs";
import { NATIVE_VISUALS, TABLE_ROLES, IMAGE_TYPES, isNativeVisual, isStaticVisual, nativeProblems, staticFields, tableQuery, valueColumn, extOf } from "./native.mjs";
import { drillProblems, appLink, drillFieldsOf } from "./drill.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, "../../visuals/dist");
const TEMPLATES = path.resolve(HERE, "../templates");
const PIXELGRID = path.resolve(HERE, "../../layout");

export function slug(name) {
    return name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
        .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "seite";
}

function copyDir(src, dst, skip = () => false) {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, e.name);
        if (skip(s)) { continue; }
        if (e.isDirectory()) { copyDir(s, path.join(dst, e.name), skip); } else { fs.copyFileSync(s, path.join(dst, e.name)); }
    }
}

/** Konnektoren aus rayfin/rayfin.yml (nur Name und Typ, ohne YAML-Bibliothek) */
export function connectorsOf(appDir) {
    const yml = fs.readFileSync(path.join(appDir, "rayfin", "rayfin.yml"), "utf8");
    const block = yml.split(/^connectors:\s*$/m)[1] ?? "";
    const out = [];
    for (const m of block.matchAll(/^\s*-\s*name:\s*(\S+)\s*\n\s*type:\s*(\S+)/gm)) { out.push({ name: m[1], type: m[2] }); }
    return out;
}

/**
 * Auflösungsmodi der Shell: Seite in Full HD bzw. HD aufbauen und als Ganzes skalieren, nur Kacheln skalieren, oder
 * Handy im Hochformat (phone: Seite 1080 × 1920 auf 400 logische Pixel, Faktor 2,7, auf Gerätebreite skaliert).
 */
export const RESOLUTIONS = ["fullhd", "hd", "responsive", "phone"];
/** Navigation der Shell: Seitenmenü oben (menu) oder Tab-Leiste unten (tabs, bis zu TAB_MAX Seiten) */
export const NAVIGATIONS = ["menu", "tabs"];
export const TAB_MAX = 5;
/** Handy-Format wie MockupKitchen (canvas.base 400): Seite 1080 × 1920 */
export const PHONE = { width: 1080, height: 1920, base: 400 };
/** Rahmen im Handy-Format (Basismaße bei 400): Kopf 56, Tab-Leiste 56, kein festes Filter-Panel (Burger) */
export const PHONE_CHROME = { header: { on: true, h: 56 }, nav: { on: false, w: 64 }, filter: { on: false, side: "burger", w: 200 }, footer: { on: true, h: 56 } };
/** Chip-Zeile der gespeicherten Filter unter dem Kopf, Basis-px wie MockupKitchen (CHIP_H) */
export const CHIP_H = 30;
/** Chip-Zeile sichtbar: gespeicherte Filter vorhanden und nicht ausgeblendet (chipRow: false wie MockupKitchen ab 0.13) */
export const hasChipRow = spec => (spec.savedFilters ?? []).length > 0 && spec.chipRow !== false;
/** Tab-Leiste im Querformat: Fußleiste so hoch wie im Handy-Format (Basis 56 statt 24) */
const TAB_BAR_H = 56;

/** Spec mit App-Rahmen (DwgShell): Slicer oder Auflösungsmodus gesetzt. Dann gilt der Layout-Vertrag (layout/pixelgrid.mjs). */
export const isShellSpec = spec => (spec.slicers ?? []).length > 0 || spec.resolution != null;
export const isPhone = spec => spec.resolution === "phone";
/** Navigation: ausdrücklich, sonst tabs im Handy-Format, sonst menu */
export const navigationOf = spec => spec.navigation ?? (isPhone(spec) ? "tabs" : "menu");
/** Basisbreite des Pixelrasters (pixelgrid opts.base): 400 im Handy-Format, sonst 1280 */
export const gridBase = spec => (isPhone(spec) ? PHONE.base : undefined);
/**
 * Stand aus einem bestehenden Projekt (MockupKitchen „Bestehendes Projekt“, meta.addOnly → deploy.addOnly): Bericht und
 * App bekommen nur neue Seiten, vorhandene Seiten, Theme und Code bleiben. Gilt in pbip pages, deploy und app page
 * auch ohne --add-only.
 */
export const addOnlyOf = spec => spec?.deploy?.addOnly === true;

/**
 * Zonen einer Seite (Kopf, Filter, Fuß, Inhalt) nach dem Pixelraster. Querformat: Filter-Panel links nur mit Slicern;
 * Handy: Kopf und Tab-Leiste, Slicer im Burger-Menü. Gespeicherte Filter machen den Kopf um die Chip-Zeile höher (wie
 * MockupKitchen; mit chipRow: false nicht), Tab-Navigation im Querformat die Fußleiste zur Tab-Leiste.
 */
export function chromeOf(spec) {
    const base = isPhone(spec) ? PHONE_CHROME : { ...DWG_CHROME, filter: { ...DWG_CHROME.filter, on: (spec.slicers ?? []).length > 0 } };
    const c = { ...base, header: { ...base.header }, footer: { ...base.footer } };
    if (hasChipRow(spec)) { c.header.h += CHIP_H; }
    if (!isPhone(spec) && navigationOf(spec) === "tabs") { c.footer.h = TAB_BAR_H; }
    return c;
}
export const layoutOf = (spec, page) => {
    const w = page.width ?? (isPhone(spec) ? PHONE.width : 1920), h = page.height ?? (isPhone(spec) ? PHONE.height : 1080);
    return gridZones({ w, h }, chromeOf(spec), { base: gridBase(spec) });
};
/** Zonen für die Seiten-Spec der App (Seitenpixel); mit gespeicherten Filtern die Chip-Zeile als eigene Zone unter dem Kopf */
export function zonesOf(z, spec = {}) {
    const out = Object.fromEntries(["header", "filter", "footer", "content"].filter(k => z[k]).map(k => [k, { ...z[k] }]));
    if (hasChipRow(spec) && out.header) {
        const ch = Math.round(CHIP_H * z.k);
        out.chips = { x: out.header.x, y: out.header.y + out.header.h - ch, w: out.header.w, h: ch };
        out.header.h -= ch;
    }
    return out;
}

const COLUMN_RX = /^\s*'(?:[^']|'')+'\s*\[(?:[^\]]|\]\])+\]\s*$/;

/** Wertelisten-Abfrage eines Slicers, wie slicerQuery() in dwg-page.ts */
export function slicerQuery(slicer) {
    const sort = slicer.sortBy && slicer.sortBy !== slicer.column ? slicer.sortBy : null;
    return `EVALUATE\nSUMMARIZECOLUMNS(${slicer.column}${sort ? `, ${sort}` : ""})\nORDER BY ${sort ? `${sort}, ` : ""}${slicer.column}`;
}

/** Custom Visuals (eigene Abfrage über den Adapter) */
export const CUSTOM_VISUALS = ["chartkitchen", "pnl"];
/** Gültige Werte für tile.visual (genau so geschrieben): Custom Visuals und Kacheln ohne Custom Visual (app/lib/native.mjs) */
export const VISUALS = [...CUSTOM_VISUALS, ...NATIVE_VISUALS];
/** Visuals mit Abfrage, auch als Fassung im Visual-Wechsel */
export const DATA_VISUALS = [...CUSTOM_VISUALS, "table"];
/** Rollen einer Kachel: ROLES des Adapters, für die Tabelle TABLE_ROLES; ohne Abfrage null */
export const rolesOf = (ROLES, visual) => (visual === "table" ? TABLE_ROLES : ROLES[visual] ?? null);

const isObject = v => v != null && typeof v === "object" && !Array.isArray(v);

/** Filterliste einer Seite oder Kachel: Liste von { column: "'T'[Spalte]", values: [mindestens ein Wert], label?: Beschriftung } */
export function filterProblems(filters, where) {
    if (filters == null) { return []; }
    if (!Array.isArray(filters)) { return [`${where}: filters muss eine Liste sein ([{ "column": "'T'[Spalte]", "values": [...] }]).`]; }
    const problems = [];
    filters.forEach((f, i) => {
        const at = `${where}, Filter ${i + 1}`;
        if (!isObject(f)) { problems.push(`${at}: erwartet { "column": "'T'[Spalte]", "values": [...] }.`); return; }
        if (typeof f.column !== "string" || !COLUMN_RX.test(f.column)) { problems.push(`${at}: column muss eine Spalte mit Tabelle sein ('Tabelle'[Spalte]).`); }
        if (!Array.isArray(f.values)) { problems.push(`${at}: values fehlt oder ist keine Liste (mindestens ein Wert, z. B. [2026]).`); }
        else if (!f.values.length) { problems.push(`${at}: values ist leer (mindestens ein Wert, sonst ergibt sich ungültiges DAX).`); }
        if (f.label != null && (typeof f.label !== "string" || !f.label.trim())) { problems.push(`${at}: label muss ein Text sein (Beschriftung im Filter-Chip bzw. auf der Filterkarte).`); }
    });
    return problems;
}

/** Sprachen der Bedienelemente in der App (Standard de) */
export const LANGS = ["de", "en"];
const LOCALE_RX = /^[a-z]{2,3}(-[A-Z][a-z]{3})?-[A-Z]{2}$/;

/** Live-Optionen einer Kachel: [{ id, label, choices: [{ label, set: { objekt: { eigenschaft: wert } } }] }] */
export function optionProblems(options, where) {
    if (options == null) { return []; }
    if (!Array.isArray(options)) { return [`${where}: options muss eine Liste sein ([{ "id", "label", "choices": [{ "label", "set" }] }]).`]; }
    const problems = [];
    const ids = new Set();
    options.forEach((o, i) => {
        const at = `${where}, Option ${o?.id ?? i + 1}`;
        if (!isObject(o) || typeof o.id !== "string" || !o.id || typeof o.label !== "string" || !o.label) {
            problems.push(`${at}: braucht id und label (Text) und choices [{ label, set }].`);
            return;
        }
        if (ids.has(o.id)) { problems.push(`${at}: id kommt mehrfach vor.`); }
        ids.add(o.id);
        if (!Array.isArray(o.choices) || !o.choices.length) { problems.push(`${at}: choices fehlt oder ist leer.`); return; }
        const labels = new Set();
        o.choices.forEach((c, j) => {
            const ok = isObject(c) && typeof c.label === "string" && c.label && isObject(c.set) && Object.values(c.set).every(isObject);
            if (!ok) { problems.push(`${at}, Wahl ${j + 1}: braucht label und set { "objekt": { "eigenschaft": wert } }.`); return; }
            // ein leeres set passte zu allem und setzte nichts
            if (!Object.values(c.set).some(p => Object.keys(p).length)) { problems.push(`${at}, Wahl „${c.label}“: set setzt keine Eigenschaft.`); }
            if (labels.has(c.label)) { problems.push(`${at}: Wahl „${c.label}“ kommt mehrfach vor.`); }
            labels.add(c.label);
        });
    });
    return problems;
}

/** Gespeicherte Filter (Chip-Zeile): [{ name, filters: [{ column, values }] }] */
export function savedFilterProblems(saved) {
    if (saved == null) { return []; }
    if (!Array.isArray(saved)) { return ['savedFilters muss eine Liste sein ([{ "name", "filters": [{ "column", "values" }] }]).']; }
    const problems = [], names = new Set();
    saved.forEach((v, i) => {
        const at = `Gespeicherter Filter ${v?.name ? `„${v.name}“` : i + 1}`;
        if (!isObject(v) || typeof v.name !== "string" || !v.name) { problems.push(`${at}: braucht name (Text) und filters.`); return; }
        if (names.has(v.name)) { problems.push(`${at}: name kommt mehrfach vor.`); }
        names.add(v.name);
        if (!Array.isArray(v.filters) || !v.filters.length) { problems.push(`${at}: filters fehlt oder ist leer.`); return; }
        problems.push(...filterProblems(v.filters, at));
    });
    return problems;
}

/** Visual-Wechsel einer Kachel: weitere Fassungen am selben Platz [{ label, visual, bindings, objects?, title? }] */
export function alternativeProblems(alts, where) {
    if (alts == null) { return []; }
    if (!Array.isArray(alts)) { return [`${where}: alternatives muss eine Liste sein ([{ "label", "visual", "bindings" }]).`]; }
    const problems = [];
    alts.forEach((a, i) => {
        const at = `${where}, Fassung ${a?.label ? `„${a.label}“` : i + 2}`;
        if (!isObject(a) || typeof a.label !== "string" || !a.label) { problems.push(`${at}: braucht label (Text).`); return; }
        if (!DATA_VISUALS.includes(a.visual)) { problems.push(`${at}: visual ${a.visual == null ? "fehlt" : `„${a.visual}“ geht hier nicht`} (${DATA_VISUALS.join(", ")}).`); }
        if (!isObject(a.bindings)) { problems.push(`${at}: bindings fehlt oder ist kein Objekt.`); }
        else if (a.visual === "table") { problems.push(...nativeProblems({ ...a, label: undefined }, at).filter(p => !/gibt es bei visual/.test(p))); }
        problems.push(...filterProblems(a.filters, at));
    });
    return problems;
}

/** Prüft die Spec-Felder für App-Rahmen, Seiten, Kacheln und Layout (gemeinsam mit dwg pbip). Liefert alle Probleme als Liste. */
export function specProblems(spec) {
    const problems = [];
    if (!isObject(spec)) { return ["Die Spec muss ein JSON-Objekt sein."]; }
    const slicers = spec.slicers ?? [];
    if (!Array.isArray(slicers)) { problems.push("slicers muss eine Liste sein."); }
    const seen = new Set();
    for (const [i, s] of (Array.isArray(slicers) ? slicers : []).entries()) {
        const where = `Slicer ${i + 1}${s?.label ? ` („${s.label}“)` : ""}`;
        if (!s || typeof s.column !== "string" || !COLUMN_RX.test(s.column)) { problems.push(`${where}: column muss eine Spalte mit Tabelle sein ('Tabelle'[Spalte]).`); continue; }
        if (!s.label) { problems.push(`${where}: label fehlt.`); }
        if (seen.has(s.column)) { problems.push(`${where}: Spalte ${s.column} gibt es schon als Slicer.`); }
        seen.add(s.column);
        if (s.sortBy != null && !COLUMN_RX.test(s.sortBy)) { problems.push(`${where}: sortBy muss eine Spalte mit Tabelle sein.`); }
        if (s.default != null && !Array.isArray(s.default)) { problems.push(`${where}: default muss eine Liste sein, z. B. [2026].`); }
        if (!s.multi && (s.default ?? []).length > 1) { problems.push(`${where}: Einfachauswahl mit ${s.default.length} Startwerten (multi: true setzen).`); }
    }
    if (spec.resolution != null && !RESOLUTIONS.includes(spec.resolution)) {
        problems.push(`resolution „${spec.resolution}“ gibt es nicht (${RESOLUTIONS.join(", ")}).`);
    }
    if (spec.navigation != null && !NAVIGATIONS.includes(spec.navigation)) {
        problems.push(`navigation „${spec.navigation}“ gibt es nicht (${NAVIGATIONS.join(", ")}).`);
    }
    if (spec.crossFilter != null && typeof spec.crossFilter !== "boolean") { problems.push("crossFilter muss true oder false sein."); }
    if (spec.chipRow != null && spec.chipRow !== false) { problems.push("chipRow kennt nur false (Chip-Zeile der gespeicherten Filter ausblenden); ohne Angabe ist sie sichtbar."); }
    // Deploy-Angaben: addOnly (Stand aus einem bestehenden Projekt, MockupKitchen meta.addOnly)
    if (spec.deploy != null) {
        if (!isObject(spec.deploy)) { problems.push("deploy muss ein Objekt sein, z. B. { \"addOnly\": true }."); }
        else if (spec.deploy.addOnly != null && typeof spec.deploy.addOnly !== "boolean") { problems.push("deploy.addOnly muss true oder false sein."); }
    }
    problems.push(...savedFilterProblems(spec.savedFilters));
    problems.push(...designProblems(spec.design));
    if (spec.lang != null && !LANGS.includes(spec.lang)) { problems.push(`lang „${spec.lang}“ gibt es nicht (${LANGS.join(", ")}).`); }
    if (spec.locale != null && (typeof spec.locale !== "string" || !LOCALE_RX.test(spec.locale))) {
        problems.push(`locale „${spec.locale}“ ist kein Gebietsschema wie de-DE oder en-US.`);
    }
    // Notation (docs/notation.md, 2.3 und 2.4): specVersion, notation, pages[].notation, tiles[].measure
    problems.push(...notationProblems(spec));
    if (!Array.isArray(spec.pages)) { problems.push("pages fehlt oder ist keine Liste."); return problems; }
    const shell = isShellSpec(spec);
    const ids = new Map();
    for (const [pi, page] of spec.pages.entries()) {
        if (!isObject(page)) { problems.push(`Seite ${pi + 1}: erwartet ein Objekt mit name und tiles.`); continue; }
        const named = typeof page.name === "string" && page.name !== "";
        const at = named ? `Seite „${page.name}“` : `Seite ${pi + 1}`;
        if (!named) { problems.push(`${at}: name fehlt (Text).`); }
        const key = [page.id, page.template, page.name].find(v => typeof v === "string" && v !== "");
        if (key != null) {
            const id = slug(key);
            if (ids.has(id)) { problems.push(`${at}: Kennung „${id}“ hat schon „${ids.get(id)}“ (id oder template ändern).`); }
            ids.set(id, page.name ?? at);
        }
        problems.push(...filterProblems(page.filters, at));
        if (page.viewGroup != null && (typeof page.viewGroup !== "string" || !page.viewGroup)) { problems.push(`${at}: viewGroup muss ein Text sein (Kennung der Ansichtsgruppe).`); }
        if (page.viewLabel != null && typeof page.viewLabel !== "string") { problems.push(`${at}: viewLabel muss ein Text sein.`); }
        if (page.tab != null && typeof page.tab !== "boolean") { problems.push(`${at}: tab muss true oder false sein.`); }
        // Herkunft einer gerahmten Seite (MockupKitchen „In DatenWG-Standards bringen“): Name der alten Seite, page = ihre Kennung
        if (page.framedFrom != null && (!isObject(page.framedFrom) || typeof page.framedFrom.name !== "string" || !page.framedFrom.name
            || (page.framedFrom.page != null && typeof page.framedFrom.page !== "string"))) {
            problems.push(`${at}: framedFrom braucht name (Name der alten Seite) und optional page (Text).`);
        }
        if (isPhone(spec) && (page.width ?? PHONE.width) !== PHONE.width) { problems.push(`${at}: Handy-Seiten sind ${PHONE.width} px breit (width), Höhe frei (Standard ${PHONE.height}).`); }
        if (!Array.isArray(page.tiles)) { problems.push(`${at}: tiles fehlt oder ist keine Liste.`); continue; }
        const layout = shell ? layoutOf(spec, { ...page, name: page.name ?? "" }) : null;
        const tileIds = new Set();
        for (const [ti, t] of page.tiles.entries()) {
            if (!isObject(t)) { problems.push(`${at}, Kachel ${ti + 1}: erwartet ein Objekt mit id, visual, rect und bindings.`); continue; }
            const hasId = typeof t.id === "string" && t.id !== "";
            const tat = `${at}, Kachel ${hasId ? t.id : ti + 1}`;
            if (!hasId) { problems.push(`${tat}: id fehlt (Text, je Seite eindeutig).`); }
            else if (tileIds.has(t.id)) { problems.push(`${tat}: id kommt auf der Seite mehrfach vor (Querfilter und React-Keys brauchen eindeutige ids).`); }
            else { tileIds.add(t.id); }
            if (!VISUALS.includes(t.visual)) {
                problems.push(`${tat}: visual ${t.visual == null ? "fehlt" : `„${t.visual}“ gibt es nicht`} (gültig: ${VISUALS.join(", ")}, genau so klein geschrieben).`);
            }
            if (isNativeVisual(t.visual)) {
                problems.push(...nativeProblems(t, tat));
                if (isStaticVisual(t.visual) && t.alternatives != null) { problems.push(`${tat}: Visual-Wechsel (alternatives) gibt es nur für Kacheln mit Daten (${DATA_VISUALS.join(", ")}).`); }
            }
            else if (!isObject(t.bindings)) { problems.push(`${tat}: bindings fehlt oder ist kein Objekt ({ "rolle": "'Tabelle'[Feld]" }).`); }
            problems.push(...filterProblems(t.filters, tat));
            problems.push(...optionProblems(t.options, tat));
            if (t.sortBy != null) {
                if (!isObject(t.sortBy)) { problems.push(`${tat}: sortBy muss ein Objekt sein ({ "'T'[Spalte]": "'T'[Sortierspalte]" }).`); }
                else {
                    const byMeasure = Object.values(t.sortBy).filter(isObject).length;
                    if (byMeasure > 1) { problems.push(`${tat}: sortBy nach Measure geht nur für die innerste gruppierende Spalte, nicht für ${byMeasure} Spalten (für äußere Ebenen die Visual-Optionen nutzen: chart.sortMode, columns.sort).`); }
                    for (const [c, v] of Object.entries(t.sortBy)) {
                        if (!COLUMN_RX.test(c)) { problems.push(`${tat}: sortBy-Schlüssel ${c} muss eine Spalte mit Tabelle sein.`); }
                        else if (isObject(v)) {
                            if (typeof v.measure !== "string" || !v.measure.trim()) { problems.push(`${tat}: sortBy für ${c}: measure fehlt (Rolle wie "actual" oder Measure wie "[Umsatz AC]").`); }
                            if (v.desc != null && typeof v.desc !== "boolean") { problems.push(`${tat}: sortBy für ${c}: desc muss true oder false sein.`); }
                            const extra = Object.keys(v).filter(k => k !== "measure" && k !== "desc");
                            if (extra.length) { problems.push(`${tat}: sortBy für ${c}: „${extra.join(", ")}“ gibt es nicht (measure, desc).`); }
                        }
                        else if (typeof v !== "string" || !COLUMN_RX.test(v)) { problems.push(`${tat}: sortBy für ${c} muss eine Sortierspalte mit Tabelle sein oder { "measure": …, "desc": true }.`); }
                    }
                }
            }
            problems.push(...alternativeProblems(t.alternatives, tat));
            if (t.switchIndex != null && (!Number.isInteger(t.switchIndex) || t.switchIndex < 0 || t.switchIndex > (t.alternatives ?? []).length)) {
                problems.push(`${tat}: switchIndex muss eine ganze Zahl von 0 bis ${(t.alternatives ?? []).length} sein (Platz der Kachel selbst im Schalter).`);
            }
            const [x, y, tw, th] = t.rect ?? [];
            if (![x, y, tw, th].every(Number.isFinite)) { problems.push(`${tat}: rect braucht [x, y, Breite, Höhe].`); continue; }
            if (layout && !inside(layout, t.rect)) {
                const c = layout.content;
                problems.push(`${tat}: [${t.rect.join(", ")}] liegt nicht im Inhaltsbereich ` +
                    `(x ${c.x} bis ${c.x + c.w}, y ${c.y} bis ${c.y + c.h}; Kopf, Filter-Panel und Fußleiste gehören dem Rahmen).`);
            }
        }
    }
    // Drill-through: drillthrough an der Zielseite, link an der Kachel (app/lib/drill.mjs)
    problems.push(...drillProblems(spec));
    return problems;
}

/** Wie specProblems, wirft aber mit allen Problemen */
export function checkSpec(spec) {
    const problems = specProblems(spec);
    if (problems.length) { throw new Error(`Spec passt nicht:\n  ${problems.join("\n  ")}`); }
}

/**
 * Filterwerte gegen den Datentyp der Spalte prüfen (Text auf einer Zahlenspalte träfe still nichts). Gemeinsam für
 * dwg check, dwg app page und dwg pbip pages. Probleme mit Code: FIELD (Spalte fehlt im Modell) oder VALUE_TYPE.
 * @returns {{ code: "FIELD" | "VALUE_TYPE", text: string }[]}
 */
export function checkValues(where, model, column, values) {
    let col;
    try { col = resolveField(model, column, "Grouping"); } catch (e) { return [{ code: "FIELD", text: `${where}: ${e.message}` }]; }
    return (values ?? []).map(v => valueProblem(v, col.dataType)).filter(Boolean).map(p => ({ code: "VALUE_TYPE", text: `${where}, ${column}: ${p}` }));
}

const texts = problems => problems.map(p => p.text);

/** `'Tabelle'[Spalte]`, wie normColumn() in dwg-page.ts (Schlüssel für columnTypes) */
const columnKey = (table, name) => `'${table.replace(/'/g, "''")}'[${name.replace(/]/g, "]]")}]`;

/**
 * Datentyp je Spalte aus dem TMDL für die App: Abfrageergebnisse des Konnektors tragen keine Typen (nur Namen,
 * Datum als ISO-Text). Mit dem Typ wird nur eine dateTime-Spalte zum Datum, eine Textspalte bleibt Text.
 */
function columnTypesOf(model, refs) {
    const out = {};
    for (const ref of refs) {
        try {
            const c = resolveField(model, ref, "Grouping");
            if (c.dataType) { out[columnKey(c.table, c.name)] = c.dataType; }
        } catch { /* fehlende Spalten meldet checkFields */ }
    }
    return out;
}

/**
 * Zahlenformate einer Kachel für die App: Formatstring je Measure-Rolle aus dem TMDL (`[actual]` → `#,##0`), wie
 * Power BI ihn dem Visual als source.format mitgibt. Ohne Format formatiert das Visual ohne Tausendertrennzeichen
 * (8978 statt 8.978). Das Kachelfeld `formats` geht vor: Rollen mit eigenem Eintrag (`[actual]` oder das Measure in
 * jeder Schreibweise: `'T'[M]`, `T[M]`, `[M]`) bekommen kein Modellformat, die Einträge der Kachel stehen vorn. Ein
 * Eintrag unter dem Measure kommt zusätzlich unter den Rollenschlüssel, denn nur den findet das Visual für Measures.
 * Freie DAX-Ausdrücke und Measures ohne formatString bleiben ohne Format. Dynamische Formatstrings
 * (formatStringDefinition) kann die App nicht auswerten: ohne Format, Hinweis in `notes`, Ausweg ist `formats`.
 * Das Gebietsschema (Punkt oder Komma) setzt das Visual, wie in Power BI.
 * @param {string[]} [notes] nimmt Hinweise auf (dynamischer Formatstring)
 * @returns {Record<string, string> | undefined}
 */
export function tileFormats(tile, model, roles, notes) {
    const own = tile.formats ?? {};
    if (!model || !roles) { return tile.formats; }
    const parse = k => { try { return parseRef(k); } catch { return null; } };
    // qualifiziert und unqualifiziert gelten gleich, nur zwei verschiedene Tabellen schließen sich aus
    const sameField = (a, b) => Boolean(a && b && a.name === b.name && (!a.table || !b.table || a.table === b.table));
    const ownList = Object.entries(own).map(([k, v]) => ({ ref: parse(k), v }));
    const fromModel = {};
    for (const [role, refs] of Object.entries(tile.bindings ?? {})) {
        if (roles.kind[role] !== "Measure") { continue; }
        const ref = [].concat(refs)[0];
        if (typeof ref !== "string" || ownList.some(o => o.ref && !o.ref.table && o.ref.name === role)) { continue; }
        let m = null;
        try { m = resolveField(model, ref, "Measure"); } catch { /* freier Ausdruck oder fehlt (meldet checkFields) */ }
        // Eintrag der Kachel unter dem Measure: gilt, auch unter dem Rollenschlüssel (so findet ihn das Visual)
        const hit = ownList.find(o => sameField(o.ref, m ?? parse(ref)));
        if (hit) { fromModel[`[${role}]`] = hit.v; continue; }
        if (!m) { continue; }
        const t = model.tables.get(m.table);
        if (t?.dynamicFormats?.has(m.name)) {
            notes?.push(`Kachel ${tile.id}, Rolle ${role}: '${m.table}'[${m.name}] hat einen dynamischen Formatstring ` +
                `(formatStringDefinition), die App zeigt die Werte ohne Format. Ausweg: formats der Kachel, z. B. "[${role}]": "#,##0".`);
            continue;
        }
        const fmt = t?.formats.get(m.name);
        if (fmt) { fromModel[`[${role}]`] = fmt; }
    }
    const out = { ...own, ...fromModel };
    return Object.keys(out).length ? out : undefined;
}

/** Felder der Spec gegen ein TMDL-Modell prüfen (optional, wenn das Modell als PBIP vorliegt) */
export const checkFields = (tile, model, roles) => texts(fieldProblems(tile, model, roles));

/** wie checkFields, je Problem mit Code (FIELD oder VALUE_TYPE, siehe checkValues) */
export function fieldProblems(tile, model, roles) {
    const problems = [];
    const field = text => problems.push({ code: "FIELD", text });
    for (const [role, refs] of Object.entries(tile.bindings)) {
        for (const ref of [].concat(refs)) {
            const kind = roles.kind[role];
            if (kind === "Measure" && isDaxMeasure(ref)) { continue; }   // freier DAX-Ausdruck: nur in der App erlaubt
            try { resolveField(model, ref, kind === "Measure" ? "Measure" : "Grouping"); }
            catch (e) { field(`Kachel ${tile.id}, Rolle ${role}: ${e.message}`); }
        }
    }
    // sortBy nach Measure: Rolle (actual) gilt ohne Prüfung, sonst muss der Verweis ein Measure des Modells sein
    for (const [col, s] of Object.entries(tile.sortBy ?? {})) {
        const m = isObject(s) && typeof s.measure === "string" ? s.measure.trim() : "";
        if (!m || (roles.kind[m] === "Measure" && tile.bindings[m] != null)) { continue; }
        try { parseRef(m); } catch { field(`Kachel ${tile.id}, sortBy ${col}: „${m}“ ist weder eine gebundene Measure-Rolle noch ein Measure-Verweis.`); continue; }
        try { resolveField(model, m, "Measure"); }
        catch (e) {
            const role = /^\[(.+)\]$/.exec(m)?.[1];
            const hint = role && roles.kind[role] === "Measure" && tile.bindings[role] != null ? ` Die gebundene Rolle heißt ${role} (ohne Klammern).` : "";
            field(`Kachel ${tile.id}, sortBy ${col}: ${e.message}${hint}`);
        }
    }
    for (const f of tile.filters ?? []) { problems.push(...checkValues(`Kachel ${tile.id}, Filter`, model, f.column, f.values)); }
    return problems;
}

/** Bindung einer Measure-Rolle, die keine Feldreferenz ist (freier DAX-Ausdruck): die App rechnet sie, pbip pages lehnt ab */
export function isDaxMeasure(ref) {
    try { parseRef(ref); return false; } catch { return true; }
}

/**
 * Bild einer Kachel image: Datei relativ zur Spec (specDir) als Data-URL für die App und als Bytes für den Bericht.
 * Data-URLs in der Spec bleiben, wie sie sind. Wirft, wenn die Datei fehlt.
 * @returns {{ name: string, mime: string, data: Buffer, url: string }}
 */
export function readImage(src, specDir = process.cwd()) {
    const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(src);
    if (m) {
        const data = m[2] ? Buffer.from(m[3], "base64") : Buffer.from(decodeURIComponent(m[3]), "utf8");
        const ext = Object.entries(IMAGE_TYPES).find(([, t]) => t === m[1])?.[0] ?? "png";
        return { name: `bild.${ext}`, mime: m[1], data, url: src };
    }
    const file = path.resolve(specDir, src);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { throw new Error(`Bild ${src} nicht gefunden (gesucht: ${file}; Pfad gilt relativ zur Spec).`); }
    const mime = IMAGE_TYPES[extOf(src)];
    if (!mime) { throw new Error(`Bild ${src}: Format „${extOf(src)}“ geht nicht (${Object.keys(IMAGE_TYPES).join(", ")}).`); }
    const data = fs.readFileSync(file);
    return { name: path.basename(file), mime, data, url: `data:${mime};base64,${data.toString("base64")}` };
}

/** Größe, ab der ein Bild in der App spürbar lädt (Data-URL steckt im Seiten-Code) */
export const IMAGE_WARN_BYTES = 512 * 1024;

/** Felder einer Kachel ohne Abfrage (Text-Feld, Rollen des Platzhalters) gegen das Modell: Spalte oder Measure */
export function staticFieldProblems(tile, model) {
    const out = [];
    for (const { role, ref } of staticFields(tile)) {
        try { resolveField(model, ref, "Grouping"); continue; } catch { /* vielleicht ein Measure */ }
        try { resolveField(model, ref, "Measure"); } catch (e) { out.push({ code: "FIELD", text: `Kachel ${tile.id}, Rolle ${role}: ${e.message}` }); }
    }
    return out;
}

/**
 * Formate der Tabelle: je Wert ([v1], [v2] …) der Eintrag der Kachel (unter dem Measure oder [vN]) oder der
 * Formatstring aus dem Modell
 */
export function tableFormats(tile, model, notes) {
    const own = tile.formats ?? {};
    const out = {};
    [].concat(tile.bindings?.values ?? []).forEach((ref, i) => {
        const key = `[${valueColumn(i + 1)}]`;
        if (own[key] ?? own[ref]) { out[key] = own[key] ?? own[ref]; return; }
        if (!model) { return; }
        let m;
        try { m = resolveField(model, ref, "Measure"); } catch { return; }
        const t = model.tables.get(m.table);
        if (t?.dynamicFormats?.has(m.name)) { notes?.push(`Kachel ${tile.id}: '${m.table}'[${m.name}] hat einen dynamischen Formatstring, die Tabelle zeigt ihn ohne Format (Ausweg: formats).`); return; }
        const fmt = t?.formats.get(m.name);
        if (fmt) { out[key] = fmt; }
    });
    return Object.keys(out).length ? out : undefined;
}

export async function generateAppPages({ appDir, spec, connector, model: modelDir, specDir = process.cwd() }) {
    const front = path.join(appDir, "packages", "frontend");
    if (!fs.existsSync(path.join(front, "src"))) { throw new Error(`${appDir} ist keine Rayfin-App (packages/frontend/src fehlt).`); }
    if (!fs.existsSync(path.join(DIST, "dwg-visuals.js"))) { throw new Error("visuals/dist fehlt: erst `node dwg.mjs visuals build`."); }
    const con = connectorsOf(appDir).find(c => c.name === connector);
    if (!con) { throw new Error(`Konnektor "${connector}" fehlt in rayfin/rayfin.yml (rayfin connector add …).`); }
    if (con.type !== "fabric-semanticmodel") { throw new Error(`Konnektor "${connector}" ist ${con.type}, gebraucht wird fabric-semanticmodel.`); }
    if (!fs.existsSync(path.join(front, "src", "hooks", "use-semantic-model-query.ts"))) {
        throw new Error("Hook use-semantic-model-query fehlt: npm run pack:add -- analytics");
    }

    checkSpec(spec);
    // Notation (docs/notation.md, 2.5): Einheit, Titel und Skalengruppen kommen aus dem Modell; ohne Modell wären App
    // und Bericht (pbip pages liest das Modell immer) verschieden
    if (isNotationSpec(spec) && !modelDir) {
        throw new Error("Die Spec hat eine Notation (specVersion 2 oder notation-Block): dwg app page braucht dann --model <X.SemanticModel> " +
            "(Einheiten, Titel und Skalengruppen kommen aus den Formatstrings des Modells, wie im Power-BI-Bericht).");
    }
    const { daxQuery, daxLiteral, ROLES } = await import(pathToFileURL(path.join(DIST, "dwg-visuals.js")).href);
    const model = modelDir ? readModel(modelDir) : null;
    if (isNotationSpec(spec)) { spec = applyNotation(spec, loadCatalog(), model).spec; }
    const problems = [];
    const notes = [];               // Hinweise ohne Abbruch (dynamischer Formatstring)
    const written = [];
    const manual = [];              // was der Nutzer selbst einbinden muss (bestehende App)

    const src = path.join(front, "src");
    // Stand aus einem bestehenden Projekt (deploy.addOnly): nur neue Dateien. Seiten- und App-Dateien einer anderen
    // Spec ersetzt dwg nicht; ohne src/dwg ist es eine fremde App, dann bleiben index.html und fabscan.json unverändert
    const addOnly = addOnlyOf(spec);
    const foreign = addOnly && !fs.existsSync(path.join(src, "dwg"));
    if (addOnly) {
        const owner = file => (fs.readFileSync(file, "utf8").match(/^\/\/ erzeugt von `dwg app page` aus der App-Spec „(.*)“/) ?? [])[1] ?? null;
        const clash = [];
        const check = (file, what, mine) => { if (fs.existsSync(file) && owner(file) !== mine) { const o = owner(file); clash.push(`${what} gibt es in der App schon (${o != null ? `aus der App-Spec „${o}“` : "nicht von dwg"}).`); } };
        for (const page of spec.pages) { check(path.join(src, "dwg", "pages", `${slug(page.name)}.ts`), `Seite „${page.name}“`, spec.name ?? page.name); }
        check(path.join(src, "dwg", "apps", `${slug(spec.name ?? "app")}.ts`), `App „${spec.name ?? "app"}“`, spec.name ?? slug(spec.name ?? "app"));
        if (clash.length) { throw new Error(`Nur neue Seiten (Spec, deploy.addOnly), nichts geschrieben. ${clash.join(" ")} Andere Namen wählen.`); }
    }
    fs.rmSync(path.join(src, "vendor", "dwg-visuals"), { recursive: true, force: true });
    // templates.json ist der Katalog für die CLI (dwg templates, tile add), die App braucht ihn nicht
    copyDir(DIST, path.join(src, "vendor", "dwg-visuals"), f => f.endsWith(".map") || path.basename(f) === "templates.json");
    written.push("src/vendor/dwg-visuals/");
    // Pixelraster (eine Quelle für Generator, Shell und PBIP): als ES-Modul mit Typen
    const gridDir = path.join(src, "vendor", "dwg-pixelgrid");
    fs.rmSync(gridDir, { recursive: true, force: true });
    fs.mkdirSync(gridDir, { recursive: true });
    fs.copyFileSync(path.join(PIXELGRID, "pixelgrid.mjs"), path.join(gridDir, "pixelgrid.js"));
    fs.copyFileSync(path.join(PIXELGRID, "pixelgrid.d.ts"), path.join(gridDir, "pixelgrid.d.ts"));
    written.push("src/vendor/dwg-pixelgrid/");
    // Kacheln ohne Custom Visual (Tabelle, Text, Bild, Platzhalter): eine Quelle für CLI, App und Bericht
    const nativeDir = path.join(src, "vendor", "dwg-native");
    fs.rmSync(nativeDir, { recursive: true, force: true });
    fs.mkdirSync(nativeDir, { recursive: true });
    fs.copyFileSync(path.join(HERE, "native.mjs"), path.join(nativeDir, "native.js"));
    fs.copyFileSync(path.join(HERE, "native.d.ts"), path.join(nativeDir, "native.d.ts"));
    written.push("src/vendor/dwg-native/");
    // Schriften lokal statt fonts.googleapis.com (index.html der Rayfin-Vorlage); eine bestehende App behält ihr index.html
    written.push(...installFonts(front, { html: !addOnly }));
    const index = path.join(front, "index.html");
    if (addOnly && fs.existsSync(index) && !fs.readFileSync(index, "utf8").includes(FONT_CSS_HREF)) {
        manual.push(`Schriften: in packages/frontend/index.html <link rel="stylesheet" href="${FONT_CSS_HREF}" /> in den <head> (dwg ändert index.html einer bestehenden App nicht).`);
    }
    for (const f of fs.readdirSync(TEMPLATES)) {
        fs.mkdirSync(path.join(src, "dwg"), { recursive: true });
        fs.copyFileSync(path.join(TEMPLATES, f), path.join(src, "dwg", f));
        written.push(`src/dwg/${f}`);
    }

    const pageModules = [];
    for (const page of spec.pages) {
        // Datentyp je Spalte der Seite (gruppierende Rollen, Filter, Slicer), damit Datumswerte in der App stimmen
        const columnTypes = model ? columnTypesOf(model, [
            ...(page.filters ?? []).map(f => f.column),
            ...page.tiles.flatMap(t => [
                ...(isStaticVisual(t.visual) ? [] : Object.entries(t.bindings ?? {}).filter(([role]) => rolesOf(ROLES, t.visual)?.kind[role] !== "Measure").flatMap(([, refs]) => [].concat(refs))),
                ...(t.filters ?? []).map(f => f.column),
            ]),
            ...(spec.slicers ?? []).map(s => s.column),
        ]) : {};
        const typeOf = column => {
            try { const { table, name } = parseRef(column); return table ? columnTypes[columnKey(table, name)] : undefined; } catch { return undefined; }
        };
        const typed = filters => (filters ?? []).map(f => (typeOf(f.column) ? { ...f, type: typeOf(f.column) } : f));
        const daxParts = [];
        for (const tile of page.tiles) {
            // Kachel und ihre weiteren Fassungen (Visual-Wechsel) gleich prüfen
            if (isStaticVisual(tile.visual)) {
                if (model) { problems.push(...texts(staticFieldProblems(tile, model))); }
                continue;
            }
            for (const [n, v] of [tile, ...(tile.alternatives ?? []).map(a => ({ ...a, id: `${tile.id} · ${a.label}` }))].entries()) {
                const roles = rolesOf(ROLES, v.visual);
                if (!roles) { throw new Error(`Kachel ${v.id}: unbekanntes Visual "${v.visual}" (${DATA_VISUALS.join(", ")}).`); }
                // wirft bei unbekannten Rollen und ungültigen Spalten, wie später in der App
                const opts = { filters: [...typed(page.filters), ...typed(v.filters)], sortBy: v.sortBy, showItemsWithNoData: v.showItemsWithNoData };
                const q = v.visual === "table" ? tableQuery(v.bindings, opts, daxLiteral) : daxQuery(v.visual, v.bindings, opts);
                daxParts.push(`// Kachel ${v.id} (${v.visual}${n ? ", Visual-Wechsel" : ""})\n${q.query}\n`);
                if (model) { problems.push(...checkFields(v, model, roles)); }
            }
        }
        if (model) {
            for (const f of page.filters ?? []) { problems.push(...texts(checkValues(`Seite „${page.name}“, Filter`, model, f.column, f.values))); }
        }
        const name = slug(page.name);
        const pagesDir = path.join(src, "dwg", "pages");
        fs.mkdirSync(pagesDir, { recursive: true });
        const pageSpec = {
            name: page.name,
            ...Object.fromEntries(Object.entries({ id: page.id, template: page.template, group: page.group, description: page.description,
                viewGroup: page.viewGroup, viewLabel: page.viewLabel, tab: page.drillthrough ? false : page.tab })
                .filter(([, v]) => v !== undefined)),
            // Drill-through-Seite: Felder für den Chip; ohne Menü- und Tab-Eintrag
            ...(page.drillthrough ? { drillthrough: { fields: drillFieldsOf(page), ...(page.drillthrough.keepFilters === false ? { keepFilters: false } : {}) } } : {}),
            width: page.width ?? (isPhone(spec) ? PHONE.width : 1920), height: page.height ?? (isPhone(spec) ? PHONE.height : 1080),
            ...(page.background ? { background: page.background } : {}),
            ...(isShellSpec(spec) ? { zones: zonesOf(layoutOf(spec, page), spec) } : {}),
            filters: page.filters ?? [],
            ...(Object.keys(columnTypes).length ? { columnTypes } : {}),
            tiles: page.tiles.map(t => {
                const { id, visual, rect, title, subtitle, bindings, filters, objects, sortBy, showItemsWithNoData, displayNames, options, scale, switchLabel, switchIndex } = t;
                const pick = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
                // Kacheln ohne Abfrage: Inhalt wie in der Spec, Bild als Data-URL
                if (isStaticVisual(visual)) {
                    let src;
                    if (visual === "image" && t.src) {
                        const img = readImage(t.src, specDir);
                        if (img.data.length > IMAGE_WARN_BYTES) { notes.push(`Kachel ${id}: Bild ${t.src} ist ${Math.round(img.data.length / 1024)} KB groß und steckt als Data-URL im Seiten-Code; kleiner speichern.`); }
                        src = img.url;
                    }
                    // bindings leer: der Typ der Kachel (DwgTileSpec) verlangt sie
                    return pick({ id, visual, rect, title, subtitle, bindings: {}, text: t.text, field: t.field, src, alt: t.alt, fit: t.fit, kind: t.kind, engine: t.engine, roles: t.roles });
                }
                // Kachel-formats, ergänzt um die Formatstrings der Measures aus dem Modell (mit --model)
                const fmt = v => (v.visual === "table" ? tableFormats(v, model, notes) : tileFormats(v, model, ROLES[v.visual], notes));
                const formats = fmt(t);
                // Visual-Wechsel: weitere Fassungen am selben Platz, je mit eigenen Formaten aus dem Modell
                const alternatives = t.alternatives?.map(a => pick({ label: a.label, visual: a.visual, title: a.title, subtitle: a.subtitle, bindings: a.bindings,
                    filters: a.filters, objects: a.objects, sortBy: a.sortBy, showItemsWithNoData: a.showItemsWithNoData, displayNames: a.displayNames,
                    formats: fmt({ ...a, id: `${id} · ${a.label}` }), columnFormats: a.visual === "table" && a.columnFormats?.length ? a.columnFormats : undefined }));
                // scale: Skalengruppe aus applyNotation (nur mit Notation, nur App)
                // link: Kennung der Drill-through-Seite (Rechtsklick bzw. Knopf am Filter-Chip öffnet sie)
                const link = appLink(spec, t);
                // columnFormats: bedingte Formatierung je Spalte der Tabelle (MockupKitchen analysis.columnFormats)
                const columnFormats = visual === "table" && t.columnFormats?.length ? t.columnFormats : undefined;
                return pick({ id, visual, rect, title, subtitle, bindings, filters, objects, sortBy, showItemsWithNoData, displayNames, formats, options, scale, link, columnFormats,
                    ...(alternatives?.length ? { switchLabel: switchLabel ?? "", ...(switchIndex ? { switchIndex } : {}), alternatives } : {}) });
            }),
        };
        fs.writeFileSync(path.join(pagesDir, `${name}.ts`),
            `// erzeugt von \`dwg app page\` aus der App-Spec „${spec.name ?? page.name}“, nicht von Hand ändern.\n` +
            `import type { DwgPageSpec } from '../dwg-page';\n\n` +
            `export const page: DwgPageSpec = ${JSON.stringify(pageSpec, null, 2)};\n`);
        fs.writeFileSync(path.join(pagesDir, `${name}.dax`),
            `// Abfragen der Seite „${page.name}“ ohne Querfilter, zum Prüfen in der DAX-Abfrageansicht.\n` +
            `// erzeugt von \`dwg app page\`, nicht von Hand ändern.\n\n${daxParts.join("\n")}`);
        written.push(`src/dwg/pages/${name}.ts`, `src/dwg/pages/${name}.dax`);
        pageModules.push(name);
    }

    // ganze Spec für DwgShell (Navigation, Filter-Panel)
    const slicers = spec.slicers ?? [];
    if (model) {
        for (const s of slicers) {
            for (const ref of [s.column, s.sortBy].filter(Boolean)) {
                try { resolveField(model, ref, "Grouping"); } catch (e) { problems.push(`Slicer „${s.label}“: ${e.message}`); }
            }
            if (s.default?.length) { problems.push(...texts(checkValues(`Slicer „${s.label}“, default`, model, s.column, s.default))); }
        }
    }
    const appName = slug(spec.name ?? "app");
    const appsDir = path.join(src, "dwg", "apps");
    fs.mkdirSync(appsDir, { recursive: true });
    const imports = pageModules.map((m, i) => `import { page as p${i} } from '../pages/${m}';`).join("\n");
    const appSpec = {
        name: spec.name ?? appName, ...(spec.about ? { about: spec.about } : {}),
        ...(spec.lang ? { lang: spec.lang } : {}), ...(spec.locale ? { locale: spec.locale } : {}), ...(spec.footer ? { footer: spec.footer } : {}),
        resolution: spec.resolution ?? "fullhd", visualHeaders: spec.visualHeaders ?? false, chrome: chromeOf(spec),
        ...(gridBase(spec) ? { gridBase: gridBase(spec) } : {}), ...(navigationOf(spec) !== "menu" ? { navigation: navigationOf(spec) } : {}),
        ...((spec.savedFilters ?? []).length ? { savedFilters: spec.savedFilters, ...(spec.chipRow === false ? { chipRow: false } : {}) } : {}),
        ...(spec.crossFilter === false ? { crossFilter: false } : {}), slicers,
        // Zonentöne (MockupKitchen ab 0.15) und Farben (Akzent, Paletten, Schrift der Kacheln): fertig aufgelöst, die
        // Shell rechnet nichts nach
        ...(resolveDesign(spec.design) ? { design: resolveDesign(spec.design) } : {}),
        ...(resolveColors(spec.design) ? { colors: resolveColors(spec.design) } : {}),
    };
    if (model) {
        for (const v of spec.savedFilters ?? []) {
            for (const f of v.filters) { problems.push(...texts(checkValues(`Gespeicherter Filter „${v.name}“`, model, f.column, f.values))); }
        }
    }
    // Datentyp je Slicer-Spalte und je Spalte der gespeicherten Filter (Datumswerte)
    const slicerTypes = model ? columnTypesOf(model, [...slicers.map(s => s.column), ...(spec.savedFilters ?? []).flatMap(v => v.filters.map(f => f.column))]) : {};
    if (Object.keys(slicerTypes).length) { appSpec.columnTypes = slicerTypes; }
    const appJson = JSON.stringify(appSpec, null, 2)
        .replace(/\n}$/, `,\n  "pages": [${pageModules.map((_, i) => `p${i}`).join(", ")}]\n}`);
    fs.writeFileSync(path.join(appsDir, `${appName}.ts`),
        `// erzeugt von \`dwg app page\` aus der App-Spec „${spec.name ?? appName}“, nicht von Hand ändern.\n` +
        `// Einbinden: <DwgShell app={app} connection="${connector}" isDark={isDark} />\n` +
        `import type { DwgAppSpec } from '../dwg-page';\n${imports}\n\n` +
        `export const app: DwgAppSpec = ${appJson};\n`);
    written.push(`src/dwg/apps/${appName}.ts`);
    if (slicers.length) {
        fs.writeFileSync(path.join(appsDir, `${appName}.dax`),
            `// Wertelisten der Slicer im Filter-Panel, zum Prüfen in der DAX-Abfrageansicht.\n` +
            `// erzeugt von \`dwg app page\`, nicht von Hand ändern.\n\n` +
            slicers.map(s => `// Slicer ${s.label}\n${slicerQuery(s)}\n`).join("\n"));
        written.push(`src/dwg/apps/${appName}.dax`);
    }
    if (problems.length) {
        throw new Error(`Felder passen nicht zum Modell:\n  ${problems.join("\n  ")}`);
    }
    // für fabscan: Modell auffindbar (statt LIN-NO-MODEL), feste Filter als sichtbar gemeldet (Hinweis statt QRY-HARDCODED)
    const visible = visibleFiltersOf(spec, page => slug(page.name));
    const keepFabscan = foreign && fs.existsSync(path.join(appDir, "fabscan.json"));
    if (keepFabscan && (modelDir || visible.length)) { manual.push("fabscan.json der App nicht geändert (bestehende App): Konnektor, Modell und sichtbare Filter bei Bedarf von Hand eintragen (siehe Handbuch, fabscan.json)."); }
    const fabscan = keepFabscan ? null : writeFabscanConfig({ appDir, connector: con.name, modelDir, visibleFilters: visible,
        pageFiles: pageModules.map(m => `${PAGES_DAX}/${m}.dax`) });
    if (fabscan) {
        const what = [fabscan.model && `Konnektor ${con.name} → Modell „${fabscan.model}“`, `${visible.length} feste Filter sichtbar`].filter(Boolean);
        written.push(`../../fabscan.json (${what.join(", ")}, für fabscan)`);
    }
    if (foreign) { manual.push(`Neue App einbinden: App.tsx und Router der App hat dwg nicht geändert; <DwgShell app={app} connection="${con.name}" … /> mit app aus './dwg/apps/${appName}' auf einer eigenen Route.`); }
    return { written, connector: con.name, app: appName, slicers: slicers.length, fabscan: fabscan?.file ?? null, notes, addOnly, foreign, manual };
}
