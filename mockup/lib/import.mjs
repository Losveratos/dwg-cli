// dwg mockup import: aus einem MockupKitchen-Export (mockup-spec.json) wird eine dwg App-Spec.
//
//   node dwg.mjs mockup import --in <mockup-spec.json | Name-fabric-app-export.zip> --out <app-spec.json>
//                                  [--model <X.SemanticModel>] [--width 1920 --height 1080] [--base <app-spec.json>] [--json]
//
// --base: die App-Spec, aus der `dwg mockup export` den MockupKitchen-Stand gemacht hat. Was MockupKitchen nicht trägt
// (Formatbereich, sortBy, displayNames, Filter, Formate, IDs, Seitengrößen, Fußtext, Notation), kommt von dort zurück,
// für jede Kachel, deren Art, Rollen und Optionen in MockupKitchen gleich blieben (mergeBase).
//
// MockupKitchen 0.7 bis 0.9: Handy-Format (canvas.base 400, form phone → resolution phone, Seite 1080 × 1920, ohne Umrechnen),
// app.shell (Navigation tabs, Burger, gespeicherte Filter, Querfilter), zones.chips.views, Ansichten (viewGroup) und
// Visual-Wechsel (alternatives, switchIndex); customVisualProps und chartKitchenProps rechnet der Konverter in den Formatbereich.
// MockupKitchen 0.10 bis 0.13: Chip-Zeile aus (app.shell.chipRow false, zones.chips.on false → chipRow: false), Pixelraster
// je Seite und Kachel (pages[].pixelFree, visuals[].pixelFree → Lage aus rect statt aus dem Raster, pixelFree in der
// App-Spec, dwg lint prüft dort kein Raster), meta.skill, Warnungen SAVED_FILTER_*, Export als ZIP (liest mockup-spec.json darin).
// specVersion 4 (MockupKitchen 1.0, Vertrag mit Golden-Specs in mockup/test/contract): dwg prüft die Version selbst
// (3 und 4 lesen, ab 5 abbrechen); Felder wie in 3, dazu Ansichten und Visual-Wechsel im Hash, x-* wird ignoriert.
// Sprache: meta.lang "en" → spec.lang "en" (Rahmen und Visuals englisch, Zahlen en-US); Deutsch ist Vorgabe.
// Slicer-Etikett: Alias des Felds aus fields[] („Heißt beim Fachbereich“), sonst der Spaltenname aus dem Modell.
//
// Die Zuordnung Mockup → ChartKitchen/P&L (Rollen, Szenario aus dem Feldnamen, Modus, Formatbereich) rechnet NICHT dwg,
// sondern der Konverter des Skills mockup-to-powerbi (mockup_to_pbir.py, mit `dwg mockup build` geholt). Er schreibt
// je Seite chartkitchen-slots.json und custom-visuals.json; daraus baut dwg die Kacheln. So gibt es die Zuordnung nur
// einmal, und Power-BI-Weg (Skill) und App-Weg (dwg) bekommen dieselben Rollen.
//
// Lage: Kacheln werden im Pixelraster übertragen (layout/pixelgrid.mjs). Mit Rastermodus im Mockup (canvas.pixel,
// visuals[].cell) exakt über die Brüche, sonst über die Lage im Mockup-Inhalt, gerundet auf 1/24.
// Native Tabelle, Text und Bild werden Kacheln table, text, image; andere Arten (Gantt, Deneb, native Karte …) placeholder.
// Was dwg nicht abbilden kann (Bilddatei, Seitenwechsel per Knopf, Slicer-Arten), steht als Hinweis da.
// Drill-through (links[] kind drillthrough bzw. visuals[].link): Quellkachel bekommt link { page }, die Zielseite
// drillthrough.fields mit dem Drill-Feld (links[].drillField, sonst Kategorie bzw. Zeilen der Quellkachel).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { PG, SKILL_SCRIPTS } from "./shared.mjs";
import { readJsonFile } from "../../templates/lib/readspec.mjs";
import { checkSpec, layoutOf, PHONE, LANGS, staticFieldProblems } from "../../app/lib/app.mjs";
import { isStaticVisual, normRef } from "../../app/lib/native.mjs";
import { VISUAL_DEFAULTS } from "../../notation/lib/apply.mjs";
import { readModel, resolveField } from "../../pbip/lib/tmdl.mjs";
import { stateOf, specOf, signature, sameFrac, canon, mockupKindOf, framedFromOf } from "./export.mjs";
import { DESIGN_COLORS, HEADER_RULES, TILE_STYLES, VARIANCE_PALETTES, NATIVE_PALETTES, KITCHEN_DEFAULTS, SHELL_LIGHT, tileInkOf } from "../../app/lib/design.mjs";

/** ChartKitchen-Formatbereich, den dwg nicht aus dem Mockup übernimmt (App: Hell/Dunkel per Schalter, Schrift skaliert anders) */
const CK_DROP = new Set(["colors.appearance", "labels.fontScale", "labels.fontSize", "categoryAxis.fontSize", "ibcsTitle.show", "ibcsTitle.kpi", "chart.chartButtons"]);
/** ChartKitchen-Version, die dwg mitbringt (visuals/dist/BUILD.json); Konverter-Hinweise „erst ab ChartKitchen x.y“ darunter entfallen */
const CK_VERSION = (() => {
    try { return JSON.parse(fs.readFileSync(new URL("../../visuals/dist/BUILD.json", import.meta.url), "utf8")).versions.chartkitchen; }
    catch { return null; }
})();
const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) { if ((x[i] ?? 0) !== (y[i] ?? 0)) { return (x[i] ?? 0) > (y[i] ?? 0); } } return false; };
/** Hinweis des Konverters, der für die ChartKitchen-Version in dwg nicht gilt (Rollen „erst ab ChartKitchen **1.47**“) */
// Konverter (ck_contract_warnings) meldet „Szenario nennt FC, aber weder fcFlag noch forecast gebunden“, prüft aber nur
// fcFlag: mit gebundener forecast-Kennzahl (Bezug FC im Feldnamen bzw. Szenario) ist der Hinweis falsch
const fcFalseAlarm = (w, ckRoles) => /weder eine `fcFlag`-Spalte/.test(w) && (ckRoles?.forecast ?? []).length > 0;
const ckOutdated = w => { const m = /erst ab\s+ChartKitchen\s+\**(\d+\.\d+(?:\.\d+)?)/.exec(w); return Boolean(m && CK_VERSION && !newer(m[1], CK_VERSION)); };
/**
 * Abweichungsfarben, die der Konverter aus design.varianceColors als Hex-Text schreibt. Der Import lässt sie weg:
 * in der App geht der Text unverändert ans Visual, das eine Füllform erwartet und dann alle Abweichungen schwarz
 * zeichnet; die Füllform in der Spec bricht dafür `dwg pbip pages` (dort wird Hex-Text selbst umgeformt). Die Vorgabe
 * von MockupKitchen (Palette teal) ist die Vorgabe des Visuals, es geht also nichts verloren; andere Paletten
 * stehen als Hinweis da.
 */
const CK_VARIANCE = { "colors.goodColor": VISUAL_DEFAULTS.chartkitchen.colors.goodColor, "colors.badColor": VISUAL_DEFAULTS.chartkitchen.colors.badColor };
/** Bucket-Namen der KPI-Karte (ibcsKpiCard) → ChartKitchen-Rollen; dwg zeigt KPI-Kacheln als ChartKitchen-Karten */
const KPI_TO_CK = { ac: "actual", pl: "plan", py: "previousYear", fc: "forecast", trend: "trend", category: "trend" };

/** "Tabelle.Feld" (MockupKitchen) → 'Tabelle'[Feld] (dwg/DAX) */
export function daxRef(ref) {
    const i = String(ref).indexOf(".");
    if (i < 0) { return `[${ref}]`; }
    return `'${ref.slice(0, i).replace(/'/g, "''")}'[${ref.slice(i + 1).replace(/\]/g, "]]")}]`;
}

/** Sprache der App aus meta.lang des Mockups ("en", "en-US" → "en"); Deutsch ist Vorgabe, auch bei unbekannter Sprache */
export function langOf(mockup) {
    const l = String(mockup?.meta?.lang ?? "").trim().toLowerCase().slice(0, 2);
    return LANGS.includes(l) ? l : "de";
}

function findPython() {
    const cands = [process.env.DWG_PYTHON ? [process.env.DWG_PYTHON] : null, ["python"], ["python3"], ["py", "-3"]].filter(Boolean);
    for (const [cmd, ...pre] of cands) {
        const r = spawnSync(cmd, [...pre, "--version"], { encoding: "utf8" });
        if (r.status === 0 && /Python 3/.test(`${r.stdout}${r.stderr}`)) { return [cmd, ...pre]; }
    }
    return null;
}

// Herkunft einer gerahmten Seite: framedFromOf steht in export.mjs (beide Richtungen), hier für bisherige Aufrufer
export { framedFromOf };

/** Kennung der Fassung n (ab 1) einer Kachel mit Visual-Wechsel im Eingang des Konverters */
const altId = (id, n) => `${id}__alt${n}`;

/**
 * Herkunftsfelder, die das Schema des mitgebrachten Konverters kennt (references/mockup-spec.schema.json, mit
 * `dwg mockup build` geholt; ab Kitchen 0.16.0 meta.addOnly und pages[].framedFrom). Eine ältere Schema-Kopie lehnt
 * unbekannte Felder ab (additionalProperties: false); nur dann nimmt skillInput sie heraus.
 */
export function skillKnows(schemaFile = path.join(SKILL_SCRIPTS, "..", "references", "mockup-spec.schema.json")) {
    try {
        const s = JSON.parse(fs.readFileSync(schemaFile, "utf8"));
        const has = (o, k) => Object.prototype.hasOwnProperty.call(o?.properties ?? {}, k);
        return { addOnly: has(s.properties?.meta, "addOnly"), pageFramedFrom: has(s.$defs?.page, "framedFrom"), visualFramedFrom: has(s.$defs?.visual, "framedFrom") };
    } catch { return { addOnly: false, pageFramedFrom: false, visualFramedFrom: false }; }
}
const SKILL_KNOWS = skillKnows();

/**
 * Eingang für den Konverter des Skills: die Mockup-Spec unverändert (Tabs, Burger, gespeicherte Filter und Handy kennt
 * der Skill seit MockupKitchen 0.13.0 selbst), dazu weitere Fassungen einer Kachel (alternatives, ab 0.8.1) als eigene
 * Kacheln, denn der Konverter baut nur die gezeigte Fassung; so rechnet er auch ihre Rollen und ihren Formatbereich.
 * Herkunft (meta.addOnly, framedFrom) geht mit, soweit das Schema des Konverters sie kennt (knows, siehe skillKnows).
 */
export function skillInput(mockup, knows = SKILL_KNOWS) {
    const m = JSON.parse(JSON.stringify(mockup));
    if (m.meta && !knows.addOnly) { delete m.meta.addOnly; }
    const fields = new Map((m.fields ?? []).map(f => [f.ref, f]));
    const field = ref => fields.get(ref) ?? (() => { const i = ref.indexOf("."); return { table: ref.slice(0, i), name: ref.slice(i + 1), kind: "column", ref }; })();
    for (const p of m.pages ?? []) {
        if (!knows.pageFramedFrom) { delete p.framedFrom; }
        if (!knows.visualFramedFrom) { for (const v of p.visuals ?? []) { delete v.framedFrom; } }
        const extra = [];
        for (const v of p.visuals ?? []) {
            (v.alternatives ?? []).forEach((a, i) => {
                const roles = Object.fromEntries(Object.entries(a.roles ?? {}).map(([k, refs]) => [k, refs.map(field)]));
                extra.push({ ...v, id: altId(v.id, i + 1), stableId: altId(v.stableId ?? v.id, i + 1), kind: a.kind, engine: a.engine, chartKitchenMode: a.chartKitchenMode,
                    chartKitchenType: a.chartKitchenMode ?? v.chartKitchenType, title: a.title || v.title, roles, alternatives: undefined, chartKitchenProps: undefined,
                    customVisualProps: undefined, customVisual: a.engine === "custom" ? v.customVisual : null, link: null });
            });
        }
        p.visuals = [...(p.visuals ?? []), ...extra];
    }
    return m;
}

/** Aufruf des Konverters (ohne Python): Eingang, Zielordner, Sprache der erzeugten Texte */
export const skillArgs = (input, plan, lang) => ["-B", path.join(SKILL_SCRIPTS, "mockup_to_pbir.py"), input, "--out", plan, "--lang", lang];

/**
 * Konverter des Skills auf die Mockup-Spec anwenden (Objekt oder Pfad einer JSON-Datei; Texte in der Sprache des
 * Mockups); liefert je Mockup-Visual-ID den Slot
 */
export function runSkill(src, { lang } = {}) {
    const py = findPython();
    if (!py) { throw new Error("Python 3 nicht gefunden (python, python3, py -3 oder DWG_PYTHON). Der Import nutzt den Konverter des Skills mockup-to-powerbi."); }
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mockup-"));
    try {
        const input = path.join(out, "mockup-spec.json");
        const mockup = typeof src === "string" ? readJsonFile(src, "Mockup") : src;
        fs.writeFileSync(input, JSON.stringify(skillInput(mockup)));
        const r = spawnSync(py[0], [...py.slice(1), ...skillArgs(input, path.join(out, "plan"), lang ?? langOf(mockup))],
            { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
        if (r.status !== 0) { throw new Error(`Konverter des Skills meldet einen Fehler:\n${(r.stderr || r.stdout).trim().split("\n").slice(-8).join("\n")}`); }
        const read = (dir, f) => { const p = path.join(dir, f); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : []; };
        const byId = new Map();
        for (const e of fs.readdirSync(path.join(out, "plan"), { withFileTypes: true })) {
            if (!e.isDirectory()) { continue; }
            const dir = path.join(out, "plan", e.name);
            for (const s of read(dir, "chartkitchen-slots.json")) { byId.set(s.id, { type: "ck", slot: s }); }
            for (const s of read(dir, "custom-visuals.json")) { byId.set(s.id, { type: "custom", slot: s }); }
            for (const s of read(dir, "deneb-slots.json")) { byId.set(s.id, { type: "deneb", slot: s }); }
            for (const s of read(dir, "text-visuals.json")) { byId.set(s.name, { type: "text", slot: s }); }
            for (const s of read(dir, "pbir-visuals.json")) { if (!byId.has(s.name)) { byId.set(s.name, { type: "native", slot: s }); } }
        }
        return byId;
    } finally {
        fs.rmSync(out, { recursive: true, force: true });
    }
}

/** "a.b": v → { a: { b: v } } */
function nest(flat, drop = new Set()) {
    const out = {};
    for (const [k, v] of Object.entries(flat ?? {})) {
        if (drop.has(k) || v == null) { continue; }
        const i = k.indexOf(".");
        if (i < 0) { continue; }
        (out[k.slice(0, i)] ??= {})[k.slice(i + 1)] = v;
    }
    return out;
}

const bindingsOf = roles => Object.fromEntries(Object.entries(roles ?? {}).filter(([, refs]) => refs?.length)
    .map(([role, refs]) => [role, refs.length === 1 ? daxRef(refs[0]) : refs.map(daxRef)]));

/**
 * Frei liegende Kachel ohne cell (pixelFree an Seite oder Kachel, MockupKitchen ab 0.12.1): Rechteck aus rect, nur vom
 * Mockup-Inhalt auf den dwg-Inhalt übertragen (bei gleichem Inhaltsbereich unverändert), nicht ins Raster gerückt
 */
function freeRect(v, page, to) {
    const c = page.contentRect ?? to.content, d = to.content, r = v.rect;
    const fx = d.w / c.w, fy = d.h / c.h;
    const x0 = Math.round(d.x + (r.x - c.x) * fx), y0 = Math.round(d.y + (r.y - c.y) * fy);
    const x1 = Math.round(d.x + (r.x + r.w - c.x) * fx), y1 = Math.round(d.y + (r.y + r.h - c.y) * fy);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Mockup-Rechteck → Brüche im Mockup-Raster: cell (Rastermodus) oder Lage im Inhalt, gerundet auf 1/24 */
function fractionsOf(v, page, spec, hints) {
    if (v.cell?.x && v.cell?.y) { return { x: v.cell.x, y: v.cell.y }; }
    const c = page.contentRect, g = spec.spacing?.gutter ?? 0, r = v.rect;
    const Px = c.w + g, Py = c.h + g, den = 24;
    const snap = (pos, P) => { const j = Math.round(pos / P * den); return { j, err: Math.abs(pos - j * P / den) }; };
    const e = [snap(r.x - c.x, Px), snap(r.x + r.w + g - c.x, Px), snap(r.y - c.y, Py), snap(r.y + r.h + g - c.y, Py)];
    const worst = Math.max(...e.map(s => s.err));
    if (worst > 3) { hints.push(`Seite „${page.name}“, ${v.title || v.id}: lag im Mockup nicht im Raster (bis ${Math.round(worst)} px), Lage auf 1/24 gerundet. Mit Pixelraster im Mockup wird es exakt.`); }
    return { x: [[e[0].j, den], [e[1].j, den]], y: [[e[2].j, den], [e[3].j, den]] };
}

/** Mockup-Warnungen, die dwg selbst genauer meldet (was mit dem Filter bzw. der Kachel geschieht) oder die nur Power BI betreffen */
const ISSUE_OWN = /^(SAVED_FILTER_EMPTY|SAVED_FILTER_NO_FILTER|SAVED_FILTER_NO_NAME|APP_NOT_BUILDABLE|BOOKMARKS_.*)$/;
/** meta.skill: wer die Spec weiterverarbeiten soll (MockupKitchen ab 0.13 je Ziel) */
const SKILLS = ["dwg mockup import", "mockup-to-powerbi"];

/**
 * Spec-Versionen, die dwg liest (Vertrag MockupKitchen 1.0: Leser nehmen 3 und 4, ab 5 abbrechen). 1 und 2 (MockupKitchen
 * vor 0.6) liest der Konverter noch, dwg nimmt sie mit Hinweis an.
 */
export const SPEC_VERSIONS = { min: 1, current: [3, 4], max: 4 };

/** meta.specVersion selbst prüfen, bevor der Konverter läuft; liefert einen Hinweis oder null, wirft ab Version 5 */
export function checkSpecVersion(mockup, where = "Mockup") {
    const v = mockup?.meta?.specVersion;
    if (!Number.isInteger(v) || v < SPEC_VERSIONS.min) {
        throw new Error(`${where}: meta.specVersion ${v == null ? "fehlt" : `„${v}“ ist keine gültige Version`}; dwg liest MockupKitchen-Exporte mit specVersion 3 und 4.`);
    }
    if (v > SPEC_VERSIONS.max) {
        throw new Error(`${where}: specVersion ${v} kennt dwg noch nicht (bis ${SPEC_VERSIONS.max}). MockupKitchen ist neuer als dwg: \`node dwg.mjs update\` bzw. im Repo \`node dwg.mjs mockup build --kitchen <Kitchen main>\`, nicht raten.`);
    }
    return SPEC_VERSIONS.current.includes(v) ? null : `specVersion ${v} ist alt (MockupKitchen vor 0.6); gelesen, aber neu exportieren lohnt (heute 4).`;
}

/** Mockup im Handy-Format (MockupKitchen ab 0.7.1): canvas.form/base bzw. app.shell.resolution */
export const isPhoneMockup = m => m.canvas?.form === "phone" || (m.canvas?.base > 0 && m.canvas.base < 1280) || m.app?.shell?.resolution === "phone";

/**
 * Slot des Konverters → dwg-Kachel (ohne Lage und id); null, wenn dwg sie nicht bauen kann (Grund in hints).
 * custom sammelt Abweichungsfarben, die nicht die Vorgabe des Visuals sind (ein Hinweis für das ganze Mockup).
 */
function tileOf(v, found, label, hints, what = "Kachel", custom = new Set()) {
    const tile = tileOfRaw(v, found, label, hints, what, custom);
    columnFormatHint(v, tile, label, hints);
    return tile;
}
function tileOfRaw(v, found, label, hints, what = "Kachel", custom = new Set()) {
    if (found?.type === "ck") {
        const s = found.slot;
        const flat = { ...(s.ckSettings ?? { "chart.orientation": s.orientation }) };
        const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
        if (Object.entries(CK_VARIANCE).some(([k, dflt]) => flat[k] != null && !same(flat[k], dflt))) {
            custom.add(Object.keys(CK_VARIANCE).map(k => flat[k] ?? CK_VARIANCE[k]).join(" "));
        }
        for (const k of Object.keys(CK_VARIANCE)) { delete flat[k]; }
        const tile = { visual: "chartkitchen", bindings: bindingsOf(s.chartKitchenRoles), objects: nest(flat, CK_DROP) };
        if (v.title && s.titleShown !== false) { tile.title = v.title; }
        for (const w of s.warnings ?? []) { if (!ckOutdated(w) && !fcFalseAlarm(w, s.chartKitchenRoles)) { hints.push(`${label}: ${w}`); } }
        return tile;
    }
    if (found?.type === "custom" && found.slot.visualName === "pnlByDatenWG") {
        const s = found.slot;
        for (const w of s.warnings ?? []) { hints.push(`${label}: ${w}`); }
        // customVisualProps (Template, Ansicht, Kartenart) bringt der Konverter in settings mit
        return { visual: "pnl", ...(v.title ? { title: v.title } : {}), bindings: bindingsOf(s.buckets), objects: nest(s.settings),
            ...(s.buckets?.rowType || s.buckets?.formulaDef ? { showItemsWithNoData: true } : {}) };
    }
    if (found?.type === "custom" && found.slot.visualName === "ibcsKpiCard") {
        const s = found.slot, b = {};
        for (const [bucket, refs] of Object.entries(s.buckets ?? {})) {
            const role = KPI_TO_CK[bucket];
            if (role && refs?.length) { b[role] = refs.length === 1 ? daxRef(refs[0]) : refs.map(daxRef); }
            else if (refs?.length) { hints.push(`${label}: KPI-Feld „${bucket}“ hat in der ChartKitchen-Karte keine Rolle, weggelassen.`); }
        }
        const cmp = s.settings?.["display.comparisonMode"];
        hints.push(`${label}: KPI-Kachel ist in Power BI das Visual ibcsKpiCard, in dwg eine ChartKitchen-Karte (cards).`);
        return { visual: "chartkitchen", ...(v.title ? { title: v.title } : {}), bindings: b, displayNames: b.actual ? { "[actual]": v.title || s.title } : undefined,
            objects: { chart: { orientation: "cards", ...(cmp ? { comparisonMode: cmp } : {}) }, labels: { fontPreset: "compact" } } };
    }
    return nativeTileOf(v, label, hints);
}

/** Spaltenformate des Mockups (analysis.columnFormats, field „Tabelle[Feld]“) als columnFormats der Tabelle; Δ-Spalten hat sie nicht */
const mkRefToDax = f => { const m = /^'?(.+?)'?\[(.+)\]$/.exec(String(f).trim()); return m ? daxRef(`${m[1]}.${m[2]}`) : null; };
function tableColumnFormats(v, refs, label, hints) {
    const out = [];
    for (const f of v.analysis?.columnFormats ?? []) {
        const dax = mkRefToDax(f.field);
        if (!dax || !refs.some(r => normRef(r) === normRef(dax))) { hints.push(`${label}: Spaltenformat ${f.field} (${f.rule}) hat in der Tabelle keine Spalte, weggelassen (Δ-Spalten zeigt die dwg-Tabelle nicht).`); continue; }
        out.push({ field: dax, rule: f.rule, ...(f.note ? { note: f.note } : {}) });
    }
    return out;
}
/** Spaltenformate, die eine Kachel mit Custom Visual nicht trägt: als Hinweis, damit nichts still verloren geht */
function columnFormatHint(v, tile, label, hints) {
    const cf = v.analysis?.columnFormats ?? [];
    if (!cf.length || tile.visual === "table") { return; }
    const list = cf.map(f => `${f.field} ${f.rule}${f.note ? ` (${f.note})` : ""}`).join("; ");
    hints.push(`${label}: Spaltenformate (${list}) zeichnet dwg nur in der nativen Tabelle; bei ${tile.visual} im Visual bzw. Bericht von Hand setzen.`);
}

/** Felder einer Rolle aus dem Mockup (Export-Spec: { ref: "T.F" } bzw. im Visual-Wechsel "T.F") als DAX-Verweise */
const mockRefs = l => (l ?? []).map(f => (typeof f === "string" ? f : f.ref ?? `${f.table}.${f.name}`)).filter(Boolean).map(daxRef);

/**
 * Kachel ohne Custom Visual (app/lib/native.mjs): Text, Bild, Tabelle (Engine native) und alles übrige als Platzhalter
 * mit Art, Engine und Rollen, damit der Rundweg sie zurückbringt. Titel nur, wenn MockupKitchen ihn zeigt.
 */
function nativeTileOf(v, label, hints) {
    const roles = v.roles ?? {};
    const title = v.title ? { title: v.title } : {};
    if (v.kind === "text") {
        const field = mockRefs(roles.text)[0];
        return { visual: "text", ...title, text: v.content ?? "", ...(field ? { field } : {}) };
    }
    if (v.kind === "image") {
        hints.push(`${label}: Bild, MockupKitchen kennt nur die Beschreibung. Die Datei (src, relativ zur Spec) kommt mit --base aus der Ausgangs-Spec, sonst von Hand setzen.`);
        return { visual: "image", ...title, ...(v.content ? { alt: v.content } : {}) };
    }
    if (v.kind === "table" && v.engine === "native") {
        const rows = mockRefs(roles.rows), values = [...mockRefs(roles.ac), ...mockRefs(roles.ref)];
        const columnFormats = tableColumnFormats(v, [...rows, ...values], label, hints);
        return { visual: "table", ...title, bindings: { ...(rows.length ? { rows } : {}), ...(values.length ? { values } : {}) }, ...(columnFormats.length ? { columnFormats } : {}) };
    }
    const r = Object.fromEntries(Object.entries(roles).map(([k, l]) => [k, mockRefs(l)]).filter(([, l]) => l.length));
    if (v.engine === "deneb") {
        // Deneb-Kachel (MockupKitchen ab 0.17): dwg hat keinen Deneb-Baustein; Einstellungen stehen nur im Mockup
        const set = Object.keys(v.deneb?.settings ?? {});
        hints.push(`${label}: ${v.kind} als Deneb-Chart baut dwg nicht, als Platzhalter übernommen (App und Bericht zeigen ein beschriftetes Feld). In Power BI baut es der Skill mockup-to-powerbi; für dwg im Mockup ChartKitchen wählen.`
            + (set.length ? ` Deneb-Einstellungen nicht übernommen: ${set.join(", ")}.` : ""));
    }
    else { hints.push(`${label}: ${v.kind}${v.engine ? ` (${v.engine})` : ""} baut dwg nicht, als Platzhalter übernommen (App und Bericht zeigen ein beschriftetes Feld).`); }
    return { visual: "placeholder", ...title, kind: v.kind, ...(v.engine ? { engine: v.engine } : {}), ...(Object.keys(r).length ? { roles: r } : {}), ...(v.content ? { text: v.content } : {}) };
}

/** Gespeicherte Filter aus MockupKitchen („Feld = Wert, Wert“, parsed) → dwg-Filter; Zahlen auf Zahlenspalten als Zahl */
function savedFiltersOf(views, columnInfo, hints) {
    const out = [];
    for (const v of views ?? []) {
        const name = v.name || "";
        const filters = [];
        for (const p of v.parsed ?? []) {
            if (!p.field?.includes(".") || !p.values?.length) { hints.push(`Gespeicherter Filter „${name || v.filters}“: „${p.field}“ ohne Feld oder Werte (Feld = Wert, Wert), weggelassen.`); continue; }
            const info = columnInfo(p.field);
            const numeric = info ? /^(int64|double|decimal)$/i.test(info.dataType ?? "") : false;
            filters.push({ column: daxRef(p.field), values: p.values.map(x => (numeric && /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : x)) });
        }
        if (!name) { hints.push(`Gespeicherter Filter ohne Namen${v.filters ? ` (${v.filters})` : ""}, weggelassen.`); continue; }
        if (!filters.length) { hints.push(`Gespeicherter Filter „${name}“: keine lesbaren Filter (${v.filters || "leer"}), weggelassen.`); continue; }
        out.push({ name, filters });
    }
    return out;
}

/**
 * Verknüpfungen des Mockups (links[], ältere Exporte nur visuals[].link): Drill-through → tiles[].link und
 * pages[].drillthrough.fields der Zielseite; Seitenwechsel per Knopf gibt es in dwg nicht (Hinweis).
 */
export function linksOf(mockup) {
    if ((mockup.links ?? []).length) { return mockup.links; }
    const out = [];
    for (const p of mockup.pages ?? []) {
        for (const v of p.visuals ?? []) {
            if (!v.link?.pageName) { continue; }
            const cat = (v.roles?.category ?? v.roles?.rows ?? [])[0];
            const button = v.kind === "button";
            out.push({ fromVisual: v.id, fromPage: p.name, toPage: v.link.pageName, toPageId: v.link.pageId ?? null, kind: button ? "navigation" : "drillthrough",
                drillField: button ? null : (typeof cat === "string" ? cat : cat?.ref ?? null) });
        }
    }
    return out;
}

function applyLinks(mockup, spec, hints, pageAt = pi => spec.pages[pi], kept = () => false) {
    const visualOf = new Map((mockup.pages ?? []).flatMap((p, pi) => (p.visuals ?? []).map(v => [v.id, { v, pi }])));
    for (const l of linksOf(mockup)) {
        const src = visualOf.get(l.fromVisual);
        if (!src) { hints.push(`Verknüpfung ${l.fromPage} → ${l.toPage}: Quellkachel ${l.fromVisual} fehlt im Mockup, weggelassen.`); continue; }
        // Altbestand (add-only): die Seite bleibt im Bericht, wie sie ist, samt ihren Verknüpfungen
        if (kept(src.pi)) { continue; }
        const label = `Seite „${l.fromPage}“, ${src.v.title || src.v.label || src.v.kind}`;
        if (l.kind !== "drillthrough") { hints.push(`${label}: Seitenwechsel per Knopf nach „${l.toPage}“ gibt es in dwg nicht (keine Knopf-Kacheln), weggelassen.`); continue; }
        const tile = pageAt(src.pi)?.tiles.find(t => t.id === (src.v.stableId || src.v.id.replace(/^mk_/, "")));
        const target = spec.pages.find(p => p.name === l.toPage);
        if (!tile) { hints.push(`${label}: Drill-through nach „${l.toPage}“ ohne Kachel in dwg, weggelassen.`); continue; }
        if (!target || target === pageAt(src.pi)) { hints.push(`${label}: Drill-through-Ziel „${l.toPage}“ gibt es nicht, weggelassen.`); continue; }
        if (!l.drillField) { hints.push(`${label}: Drill-through nach „${l.toPage}“ ohne Drill-Feld (Kachel ohne Kategorie), weggelassen. In MockupKitchen eine Kategorie binden.`); continue; }
        const field = daxRef(l.drillField);
        tile.link = { page: target.name };
        const fields = target.drillthrough?.fields ?? [];
        if (!fields.includes(field)) { target.drillthrough = { ...target.drillthrough, fields: [...fields, field] }; }
        target.tab = false;
    }
    for (const p of spec.pages) {
        if (p.drillthrough?.fields.length > 1) {
            hints.push(`Seite „${p.name}“: Drill-through mit ${p.drillthrough.fields.length} Feldern (${p.drillthrough.fields.join(", ")}); jede Quellkachel muss alle binden (dwg check meldet DRILL_FIELD).`);
        }
    }
}

/** Rollen ohne Measure (gruppierend); alle anderen werden als Measure geprüft */
const GROUPING_ROLE = /^(category|series|colgroup|multiples|rowType|trend|fcFlag|levels|account|accountName|parent|period|colCategory|formulaDef|signConvention|displayInvert|varianceInvert|sortOrder|comment)$/;

/**
 * @param {object} mockup  mockup-spec.json (specVersion 3 oder 4, MockupKitchen bis 1.0)
 * @param {Map} slots       Ergebnis von runSkill()
 * @param {{ model?: object, width?: number, height?: number }} opts  model = readModel(...) für Prüfung, Sortierspalten, Datentypen
 * @returns {{ spec: object, hints: string[] }}
 */
/**
 * Gestaltung der App-Spec aus der Mockup-Spec (MockupKitchen ab 0.15, nur mit Oberflächen-Stil `design.surface`): Stil,
 * Kante unter dem Kopfband, Kachel-Stil und Radius (Basis-px), Schrift nur „manual“ (automatisch ist die Vorgabe) und die
 * Zonenfarben, die MockupKitchen speichert. Abgeleitete Töne (slicer*, footerNavInk, muted) rechnet dwg selbst nach.
 */
export function designFrom(mockup) {
    const d = mockup?.design;
    const own = colorsFrom(d);
    if (!d?.surface) { return Object.keys(own).length ? own : undefined; }
    const c = d.colors ?? {};
    const k = +mockup.canvas?.uiScale || 1;
    const colors = {};
    for (const key of DESIGN_COLORS) {
        const v = c[key] ?? (key === "pageBackground" ? d.pageBackground : key === "tileBackground" ? d.tileBackground : undefined);
        if (/^#[0-9a-fA-F]{6}$/.test(v ?? "")) { colors[key] = v.toUpperCase(); }
    }
    const r = Number.isFinite(+d.cornerRadius) ? Math.max(0, Math.min(40, Math.round(+d.cornerRadius / k))) : undefined;
    if (own.colors) { Object.assign(colors, own.colors); }
    return { surface: d.surface, ...(HEADER_RULES.includes(d.headerRule) ? { headerRule: d.headerRule } : {}),
        ...(TILE_STYLES.includes(d.tileStyle) ? { tileStyle: d.tileStyle } : {}), ...(r !== undefined ? { cornerRadius: r } : {}),
        ...(d.typography?.mode === "manual" ? { typography: { mode: "manual" } } : {}), ...(Object.keys(colors).length ? { colors } : {}),
        ...Object.fromEntries(Object.entries(own).filter(([k]) => k !== "colors")) };
}

const HEX6 = /^#[0-9a-fA-F]{6}$/;
/**
 * Farben ohne Zonen (auch ohne Oberflächen-Stil): Akzent, Abweichungs- und Datenpalette, Markenfarben, Schrift der
 * Kacheln. Werte gleich der Vorgabe von MockupKitchen bzw. der dwg-Shell bleiben weg, damit ein Rundweg ohne Änderung
 * die Spec nicht verändert.
 */
export function colorsFrom(d) {
    if (!d || typeof d !== "object") { return {}; }
    const out = {}, up = x => String(x).toUpperCase();
    if (HEX6.test(d.accent ?? "") && ![KITCHEN_DEFAULTS.accent, SHELL_LIGHT.accent].includes(up(d.accent))) { out.accent = up(d.accent); }
    if (VARIANCE_PALETTES[d.variancePalette] && d.variancePalette !== KITCHEN_DEFAULTS.variancePalette) { out.variancePalette = d.variancePalette; }
    const brand = d.colors?.brand;
    const brandColors = (brand?.palette ?? []).filter(x => HEX6.test(x ?? "")).slice(0, 8).map(up);
    if (d.nativePalette in NATIVE_PALETTES && d.nativePalette !== KITCHEN_DEFAULTS.nativePalette && (d.nativePalette !== "brand" || brandColors.length)) { out.nativePalette = d.nativePalette; }
    if (brandColors.length) { out.brand = { ...(brand.name ? { name: brand.name } : {}), colors: brandColors }; }
    const ink = d.colors?.ink, bg = d.colors?.tileBackground ?? d.tileBackground ?? "#FFFFFF";
    if (HEX6.test(ink ?? "") && ![tileInkOf({ tileBg: bg, ink: KITCHEN_DEFAULTS.ink }), tileInkOf({ tileBg: bg, ink: SHELL_LIGHT.text })].map(up).includes(up(ink))) {
        out.colors = { tileInk: up(ink) };
    }
    return out;
}

export function buildSpec(mockup, slots, { model, width, height, pageSize } = {}) {
    const hints = [];
    const old = checkSpecVersion(mockup);
    if (old) { hints.push(old); }
    const phone = isPhoneMockup(mockup);
    const shell = mockup.app?.shell ?? {};
    // Handy: Seite so groß wie im Mockup (1080 × 1920), Rechtecke nicht ins Querformat umrechnen
    if (phone && (width || height)) { hints.push(`Handy-Format: --width und --height gelten nicht, die Seite bleibt ${PHONE.width} px breit.`); }
    if (phone && mockup.canvas?.width && mockup.canvas.width !== PHONE.width) { hints.push(`Handy-Mockup ist ${mockup.canvas.width} px breit, dwg baut Handy-Seiten mit ${PHONE.width} px.`); }
    const W = phone ? PHONE.width : width ?? mockup.canvas?.width ?? 1920;
    const H = phone ? mockup.canvas?.height ?? PHONE.height : height ?? mockup.canvas?.height ?? 1080;
    const columnInfo = ref => { const i = ref.indexOf("."); return model?.tables.get(ref.slice(0, i))?.columns.get(ref.slice(i + 1)); };
    const name = mockup.report?.name || mockup.meta?.name || "Mockup";
    const lang = langOf(mockup);   // andere Sprachen als de und en lehnt schon der Konverter ab (Schema der Mockup-Spec)
    const target = mockup.meta?.target;
    if (target && target !== "app") { hints.push(`Mockup ist für ${{ pbi: "Power BI", wire: "ein Wireframe", wireframe: "ein Wireframe" }[target] ?? target} gedacht (meta.target), dwg baut daraus eine Fabric App.`); }
    const skill = mockup.meta?.skill;
    if (skill && !SKILLS.includes(skill)) { hints.push(`meta.skill „${skill}“ kennt dwg nicht (erwartet „dwg mockup import“), gelesen wird trotzdem.`); }
    else if (skill === "mockup-to-powerbi" && target === "app") { hints.push("meta.skill nennt mockup-to-powerbi, das Ziel ist aber eine Fabric App; MockupKitchen ab 0.13 schreibt dafür „dwg mockup import“."); }

    // Slicer: Filterbereich des Mockups → Filter-Panel der App (Handy: im Burger-Menü; Power BI: Slicer links)
    // Etikett: der Export hat je Slicer kein eigenes Feld dafür; der Alias aus dem Feld-Steckbrief (fields[].alias) ist
    // das Einzige, was er mitbringt. Ohne Alias bleibt der Spaltenname, dwg übersetzt ihn nicht.
    const aliasOf = new Map((mockup.fields ?? []).filter(f => f?.ref && f.alias).map(f => [f.ref, f.alias]));
    const slicers = [], plainLabels = [];
    for (const s of mockup.zones?.filter?.slicers ?? []) {
        const info = columnInfo(s.ref);
        const numeric = info ? /^(int64|double|decimal)$/i.test(info.dataType ?? "") : /^-?\d+(\.\d+)?$/.test(String(s.default ?? ""));
        const alias = s.alias || aliasOf.get(s.ref);
        const out = { column: daxRef(s.ref), label: alias || s.name, multi: ["list", "tile", "search"].includes(s.type) };
        if (!alias) { plainLabels.push(out.label); }
        if (s.default != null && s.default !== "") {
            out.default = String(s.default).split(/\s*[;,|]\s*/).filter(Boolean).map(x => (numeric && /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : x));
            if (!out.multi && out.default.length > 1) { out.multi = true; }
        }
        if (info?.sortBy) { out.sortBy = daxRef(`${s.ref.slice(0, s.ref.indexOf("."))}.${info.sortBy}`); }
        if (!["dropdown", "list", "tile", undefined].includes(s.type)) {
            hints.push(`Slicer „${out.label}“: Art „${s.type}“ gibt es im Filter-Panel der App nicht, dort als Liste; in Power BI ein Dropdown.`);
        }
        slicers.push(out);
    }
    if (lang !== "de" && plainLabels.length) {
        hints.push(`Slicer ${plainLabels.map(l => `„${l}“`).join(", ")}: Etikett ist der Spaltenname aus dem Modell, dwg übersetzt ihn nicht. `
            + "Anderes Etikett: in MockupKitchen beim Feld einen Alias eintragen (Feld-Steckbrief, „Called by the business“) oder slicers[].label in der Spec setzen.");
    }
    const filterMode = shell.filterPanel ?? mockup.zones?.filter?.mode;
    if (!phone && ["top", "right", "burger"].includes(filterMode)) {
        hints.push(`Filterbereich im Mockup ${{ top: "oben", right: "rechts", burger: "als Burger-Menü" }[filterMode]}; die dwg-Shell hat das Filter-Panel im Querformat links (einklappbar).`);
    }

    // Navigation: Tab-Leiste (tabs) oder Seitenmenü; im Handy-Format stehen im Burger-Menü immer alle Seiten
    const navPos = shell.navigation ?? mockup.zones?.footer?.navPosition ?? mockup.zones?.header?.navPosition;
    const navigation = navPos === "tabs" ? "tabs" : "menu";
    if (navPos === "footer") { hints.push("Seitennavigation im Mockup in der Fußleiste; die dwg-Shell zeigt sie als Seitenmenü oben (Tab-Leiste mit navigation: tabs)."); }
    const tabNames = navigation === "tabs" ? mockup.zones?.footer?.nav ?? [] : [];
    // gespeicherte Filter: app.shell.savedFilters (Ziel App), sonst die Chip-Zeile
    const savedFilters = savedFiltersOf(shell.savedFilters ?? mockup.zones?.chips?.views, columnInfo, hints);
    // Chip-Zeile ausgeblendet (ab 0.13): Filter nur im Menü bzw. Filter-Panel, keine Zeile über den Kacheln
    const chipRow = !(shell.chipRow === false || mockup.zones?.chips?.on === false);

    const spec = { name, about: [mockup.report?.purpose, mockup.report?.audience && `Zielgruppe: ${mockup.report.audience}`].filter(Boolean).join(" ") || undefined };
    if (lang !== "de") { spec.lang = lang; }
    if (slicers.length) { spec.slicers = slicers; }
    spec.resolution = phone ? "phone" : "fullhd";
    if (navigation !== (phone ? "tabs" : "menu")) { spec.navigation = navigation; }
    if (savedFilters.length) { spec.savedFilters = savedFilters; if (!chipRow) { spec.chipRow = false; } }
    if (shell.crossFilter === false) { spec.crossFilter = false; }
    const design = designFrom(mockup);
    if (design) { spec.design = design; }
    // Stand aus einem bestehenden Projekt (MockupKitchen „Bestehendes Projekt“): pbip pages, deploy und app page legen
    // nur neue Seiten an, auch ohne --add-only
    if (mockup.meta?.addOnly === true) { spec.deploy = { addOnly: true }; }
    spec.pages = [];
    const to0 = layoutOf({ ...spec, navigation }, { width: W, height: H });

    const customColors = new Set();
    // Altbestand (meta.addOnly): Seiten, die MockupKitchen aus dem Bericht eingelesen und nicht gerahmt hat (pbir ohne
    // framedFrom), stehen schon im Bericht und bleiben dort unverändert. dwg legt sie nicht an; sonst hieße jede wie eine
    // fremde Seite im Bericht und der Deploy bräche ab (H3). Wie kept_page() im Skill-Konverter.
    const keptPage = page => mockup.meta?.addOnly === true && !!page?.pbir && !framedFromOf(page);
    const pageOut = new Map(), keptIdx = new Set();
    for (const [pi, page] of (mockup.pages ?? []).entries()) {
        if (keptPage(page)) { keptIdx.add(pi); continue; }
        const tiles = [];
        // --base: jede Seite in ihrer Größe aus der Ausgangs-Spec (MockupKitchen hat eine Größe für alle Seiten)
        const size = pageSize?.(page);
        const to = size ? layoutOf({ ...spec, navigation }, size) : to0;
        for (const v of page.visuals ?? []) {
            const label = `Seite „${page.name}“, ${v.title || v.label || v.kind}`;
            // Kachel-Schrift: der automatische Faktor (auto: true) folgt aus der Größe, einen eigenen trägt dwg nicht
            if (v.typography?.scale && v.typography.scale !== 1 && !v.typography.auto) { hints.push(`${label}: eigene Schriftgröße (Faktor ${v.typography.scale}) hat in dwg keinen Platz, nicht übernommen.`); }
            const free = page.pixelFree === true || v.pixelFree === true;
            // freie Kachel: Brüche aus cell wie jede andere (MockupKitchen rechnet sie aus den Pixeln, Nachbarn bleiben bündig),
            // ohne cell das Rechteck selbst statt der Rundung auf 1/24
            let r;
            if (free && !(v.cell?.x && v.cell?.y) && v.rect) { r = freeRect(v, page, to); }
            else {
                const f = fractionsOf(v, page, mockup, hints);
                const [x0, x1] = f.x, [y0, y1] = f.y;
                r = PG.placeFrac(to, x0, x1, y0, y1);
            }
            // Visual-Wechsel (ab 0.8.1): alle Fassungen in der Reihenfolge des Schalters, die gezeigte auf switchIndex;
            // Rollen und Formatbereich je Fassung vom Konverter
            const switching = (v.alternatives ?? []).length > 0;
            const shownLabel = v.switchLabel || v.label || v.kind;
            const variants = [];
            // Visual-Wechsel nur mit Daten-Kacheln: Text, Bild und Platzhalter als Fassung fallen mit Hinweis weg
            const dataOnly = (t, what) => {
                if (!switching || !t || !isStaticVisual(t.visual)) { return t; }
                hints.push(`${what}: ${t.visual === "placeholder" ? `${t.kind} (Platzhalter)` : t.visual} geht im Visual-Wechsel nicht (nur ChartKitchen, P&L, Tabelle), weggelassen.`);
                return null;
            };
            (v.alternatives ?? []).forEach((a, i) => {
                const at = `${label}, Fassung „${a.label}“`;
                const alt = dataOnly(tileOf({ ...a, title: a.title || v.title }, slots.get(altId(v.id, i + 1)), at, hints, "Fassung", customColors), at);
                variants.push(alt ? { label: a.label, ...alt } : null);
            });
            const own = Math.min(Math.max(Number.isInteger(v.switchIndex) ? v.switchIndex : 0, 0), variants.length);
            const shownAt = switching ? `${label}, Fassung „${shownLabel}“` : label;
            let tile = dataOnly(tileOf(v, slots.get(v.id), shownAt, hints, switching ? "Fassung" : "Kachel", customColors), shownAt);
            const shownVariant = tile ? { label: shownLabel, ...tile } : null;
            variants.splice(own, 0, shownVariant);
            const built = variants.filter(Boolean);
            // gezeigte Fassung nicht baubar, andere schon: die erste baubare wird die Kachel (die App startet mit ihr)
            if (!tile && built.length) {
                const { label: first, ...rest } = built[0];
                tile = rest;
                hints.push(`${label}: die App startet mit der Fassung „${first}“, weil es die gezeigte Fassung „${shownLabel}“ in dwg nicht gibt.`);
            }
            if (tile) {
                const out = { id: v.stableId || v.id.replace(/^mk_/, ""), rect: [r.x, r.y, r.w, r.h], ...tile };
                if (free) { out.pixelFree = true; }
                if (built.length > 1) {
                    const shown = shownVariant ? built.indexOf(shownVariant) : 0;
                    out.switchLabel = built[shown].label;
                    if (shown > 0) { out.switchIndex = shown; }
                    out.alternatives = built.filter((_, i) => i !== shown);
                }
                tiles.push(out);
            }
        }
        // Sortierspalten aus dem Modell (App: ORDER BY; Power BI: „Nach Spalte sortieren“ muss im Modell stehen)
        for (const t of tiles.flatMap(t => [t, ...(t.alternatives ?? [])])) {
            for (const ref of Object.values(t.bindings ?? {}).flat()) {
                const m = /^'((?:[^']|'')+)'\[(.+)\]$/.exec(ref);
                const info = m && model?.tables.get(m[1].replace(/''/g, "'"))?.columns.get(m[2].replace(/\]\]/g, "]"));
                if (info?.sortBy) { (t.sortBy ??= {})[ref] = `'${m[1]}'[${info.sortBy}]`; }
            }
        }
        const out = { name: page.name, width: size?.width ?? W, height: size?.height ?? H, ...(page.pixelFree === true ? { pixelFree: true } : {}), tiles };
        // Herkunft einer gerahmten Seite (Name der alten Seite, Kennung im Bericht)
        const ff = framedFromOf(page);
        if (ff) { out.framedFrom = ff; }
        if (page.question) { out.description = page.question; }
        // Ansichten (ab 0.8.0): Seiten mit gleicher viewGroup sind eine Seite mit Umschalter, die Filter bleiben
        if (page.viewGroup) { out.viewGroup = page.viewGroup; out.viewLabel = page.viewLabel || page.name; }
        // Tab-Leiste: nur die Seiten aus zones.footer.nav; Seiten ohne Navigationsrolle (Detail, Drill) nur im Menü
        const isView = page.viewGroup && page.viewGroup !== page.id;
        if (!isView && ((page.role && page.role !== "nav") || (tabNames.length && !tabNames.includes(page.name)))) { out.tab = false; }
        spec.pages.push(out);
        pageOut.set(pi, out);
    }
    if (keptIdx.size) {
        const names = [...keptIdx].map(i => `„${mockup.pages[i].name}“`).join(", ");
        hints.push(`Nur neue Seiten (meta.addOnly): ${names} ${keptIdx.size === 1 ? "stammt" : "stammen"} aus dem Bericht und ${keptIdx.size === 1 ? "bleibt" : "bleiben"} dort unverändert; dwg legt ${keptIdx.size === 1 ? "sie" : "sie"} nicht neu an.`);
    }
    // Abweichungsfarben der Palette (teal, ibcs) trägt design.variancePalette; nur eigene Farben bleiben ein Hinweis
    for (const pair of [...customColors].filter(x => !Object.values(VARIANCE_PALETTES).some(v => x.toUpperCase() === `${v.good} ${v.bad}`))) {
        const [good, bad] = pair.split(" ");
        hints.push(`Abweichungsfarben des Mockups (gut ${good}, schlecht ${bad}) nicht übernommen: als Text in der Spec zeichnet ChartKitchen in der App alle Abweichungen schwarz. `
            + `Die Kacheln zeigen die Vorgabe des Visuals (${CK_VARIANCE["colors.goodColor"]}, ${CK_VARIANCE["colors.badColor"]}).`);
    }
    applyLinks(mockup, spec, hints, pi => pageOut.get(pi), pi => keptIdx.has(pi));
    for (const i of mockup.issues ?? []) {
        if (i.level !== "info" && !ISSUE_OWN.test(i.code ?? "")) { hints.push(`Mockup${i.page ? ` „${i.page}“` : ""}: ${i.text}`); }
    }
    if (mockup.zones?.header?.title && mockup.zones.header.title !== name) { hints.push(`Kopfband-Titel „${mockup.zones.header.title}“: die Shell zeigt den App-Namen „${name}“.`); }

    // Felder gegen das Modell
    if (model) {
        for (const p of spec.pages) {
            for (const t of p.tiles) {
                if (isStaticVisual(t.visual)) {
                    for (const pr of staticFieldProblems(t, model)) { hints.push(`Seite „${p.name}“, ${pr.text}`); }
                    continue;
                }
                for (const v of [t, ...(t.alternatives ?? [])]) {
                    for (const [role, refs] of Object.entries(v.bindings)) {
                        for (const ref of [].concat(refs)) {
                            try { resolveField(model, ref, GROUPING_ROLE.test(role) || (v.visual === "table" && role === "rows") ? "Grouping" : "Measure"); }
                            catch (e) { hints.push(`Seite „${p.name}“, Kachel ${t.id}${v === t ? "" : ` (${v.label})`}, Rolle ${role}: ${e.message}`); }
                        }
                    }
                }
            }
        }
        for (const s of spec.slicers ?? []) { try { resolveField(model, s.column, "Grouping"); } catch (e) { hints.push(`Slicer „${s.label}“: ${e.message}`); } }
        for (const v of spec.savedFilters ?? []) {
            for (const f of v.filters) { try { resolveField(model, f.column, "Grouping"); } catch (e) { hints.push(`Gespeicherter Filter „${v.name}“: ${e.message}`); } }
        }
    }
    checkSpec(spec);   // Layout-Vertrag und Slicer wie in dwg app page / dwg pbip pages
    return { spec: JSON.parse(JSON.stringify(spec)), hints };
}

/**
 * Dateien eines ZIP-Archivs (MockupKitchen „Alles als ZIP herunterladen“ schreibt unkomprimiert, andere Packer mit
 * Deflate): Name → Buffer (null bei unbekanntem Verfahren), aus dem zentralen Verzeichnis gelesen
 */
export function readZip(buf) {
    const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) { throw new Error("kein ZIP-Archiv (Endsatz fehlt)."); }
    const count = buf.readUInt16LE(eocd + 10);
    let at = buf.readUInt32LE(eocd + 16);
    const out = new Map();
    for (let i = 0; i < count; i++) {
        if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) { throw new Error("ZIP-Verzeichnis beschädigt."); }
        const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28);
        const extraLen = buf.readUInt16LE(at + 30), commentLen = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
        const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(start, start + size);
        out.set(name, method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : null);
        at += 46 + nameLen + extraLen + commentLen;
    }
    return out;
}

/** Mockup-Spec aus der Eingabe: mockup-spec.json oder das Export-ZIP von MockupKitchen (`<Name>-fabric-app-export.zip`) */
export function readMockupInput(input) {
    if (!fs.existsSync(input) || fs.statSync(input).isDirectory()) { return readJsonFile(input, "Mockup"); }   // Meldung „nicht gefunden“ wie bei JSON
    const buf = fs.readFileSync(input);
    if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) { return readJsonFile(input, "Mockup"); }
    let files;
    try { files = readZip(buf); } catch (e) { throw new Error(`${input}: ${e.message}`); }
    const specs = [...files.keys()].filter(n => /(^|\/)mockup-spec\.json$/i.test(n)).sort((a, b) => a.split("/").length - b.split("/").length);
    if (!specs.length) { throw new Error(`${input}: im ZIP fehlt mockup-spec.json (Export aus MockupKitchen über „Alles als ZIP herunterladen“).`); }
    const data = files.get(specs[0]);
    if (!data) { throw new Error(`${input}: ${specs[0]} ist mit einem Verfahren gepackt, das dwg nicht liest (nur unkomprimiert oder Deflate).`); }
    try { return JSON.parse(data.toString("utf8").replace(/^﻿/, "")); }
    catch (e) { throw new Error(`${input}: ${specs[0]} ist kein gültiges JSON (${e.message}).`); }
}

// ---------------------------------------------------------------------------------------------------- --base
const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const same = (a, b) => canon(a ?? null) === canon(b ?? null);
const setOrDrop = (o, key, value) => { if (value === undefined) { delete o[key]; } else { o[key] = clone(value); } };
const isObj = o => o && typeof o === "object" && !Array.isArray(o);
function deepMerge(a, b) {
    if (!isObj(a) || !isObj(b)) { return clone(b ?? a); }
    const out = clone(a);
    for (const [k, v] of Object.entries(b)) { out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : clone(v); }
    return out;
}
// Optionen einer Kachel, wie MockupKitchen sie trägt. Ein P&L-Template legt MockupKitchen (ab 0.11) zusätzlich flach in
// customVisualProps („columns.showPY“ …) und als visualTemplate ab; das folgt aus dem Template und zählt nicht als Änderung.
export function propsOf(v) {
    const cv = { ...(v.customVisualProps ?? {}) };
    const vt = v.visualTemplate;
    const tpl = vt?.id ?? cv["columns.template"] ?? null;
    delete cv["columns.template"]; delete cv["columns.templateApplied"];
    if (vt?.objects) { for (const [o, props] of Object.entries(vt.objects)) { for (const k of Object.keys(props)) { delete cv[`${o}.${k}`]; } } }
    return { ck: v.chartKitchenProps ?? null, cv: Object.keys(cv).length ? cv : null, tpl };
}
/** Ziel einer Kachel in MockupKitchen und im Export der Ausgangs-Spec gleich: gleiche Zielseite unter gleichem Namen */
function sameLink(mv, bv, mockup, was) {
    const a = mv.link ?? null, b = bv.link ?? null;
    if (!a || !b) { return !a && !b; }
    const nameIn = (s, id) => (s.pages ?? []).find(p => p.id === id)?.name;
    return a.pageId === b.pageId && nameIn(mockup, a.pageId) === nameIn(was, b.pageId);
}
// Schlüssel von displayNames und sortBy: Feldverweis oder [Rolle]
const refsOf = t => new Set([...Object.values(t.bindings ?? {}).flat(), ...Object.keys(t.bindings ?? {}).map(r => `[${r}]`)]);
const keepFor = (map, refs) => { const o = Object.fromEntries(Object.entries(map ?? {}).filter(([k]) => refs.has(k))); return Object.keys(o).length ? o : undefined; };

/** Vorbereitung für --base: MockupKitchen-Stand der Ausgangs-Spec (wie `dwg mockup export` ihn schreibt) und Seitengrößen */
export function prepareBase(base, { model } = {}) {
    if (!Array.isArray(base?.pages)) { throw new Error("--base ist keine App-Spec (pages fehlt)."); }
    const { state, placed } = stateOf(base, { model });
    const was = specOf(state);
    const pageIndex = new Map(state.pages.map((p, i) => [p.id, i]));
    const phone = was.canvas.form === "phone";
    const pageSize = page => {
        const bp = base.pages[pageIndex.get(page.id)];
        if (!bp) { return undefined; }
        return { width: bp.width ?? (phone ? PHONE.width : 1920), height: bp.height ?? (phone ? PHONE.height : 1080) };
    };
    return { base, state, placed, was, pageIndex, pageSize };
}

/**
 * --base: Ausgangs-Spec und MockupKitchen-Stand zusammenführen. Was MockupKitchen gegenüber dem Export unverändert lässt
 * (gleicher Vergleich wie Export → Export), kommt aus der Ausgangs-Spec; was dort geändert wurde, aus dem Import.
 * Kachel: Art, Rollen, Optionen und Visual-Wechsel gleich → Kachel der Ausgangs-Spec (Formatbereich, sortBy, displayNames,
 * Filter, Formate); Lage gleich (gleiche Brüche) → Rechteck der Ausgangs-Spec. Seite und Spec: Schlüssel, die MockupKitchen
 * nicht kennt (id, group, template, background, filters, notation, footer, visualHeaders, …), bleiben immer.
 */
export function mergeBase(built, mockup, prep) {
    const { base, placed, was, pageIndex } = prep;
    const hints = [];
    const wasVisual = new Map(was.pages.flatMap(p => p.visuals.map(v => [v.stableId, v])));
    const wasPage = new Map(was.pages.map(p => [p.id, p]));
    const pages = [];
    const keptPages = new Set();
    // Seite des Imports je Mockup-Seite über den Namen (Altbestand unter meta.addOnly fehlt im Import, die Indizes
    // stimmen dann nicht mehr überein)
    const builtByName = new Map(built.pages.map(p => [p.name, p]));
    (mockup.pages ?? []).forEach(mp => {
        const bt = builtByName.get(mp.name);
        if (!bt) { return; }
        const bi = pageIndex.get(mp.id), bp = base.pages[bi], wp = wasPage.get(mp.id);
        if (!bp || !wp) { pages.push(bt); return; }
        keptPages.add(bi);
        const mvById = new Map((mp.visuals ?? []).map(v => [v.stableId || v.id.replace(/^mk_/, ""), v]));
        const tiles = bt.tiles.map(t => {
            const pl = placed.get(t.id), mv = mvById.get(t.id), bv = wasVisual.get(t.id);
            if (!pl || !mv || !bv) { return { order: Infinity, tile: t }; }
            const old = pl.tile;
            const kindSame = signature(mv) === signature(bv);
            const propsSame = same(propsOf(mv), propsOf(bv));
            let o;
            if (kindSame) {
                o = clone(old);
                if (!propsSame) { setOrDrop(o, "objects", deepMerge(old.objects, t.objects)); }
                // Inhalt von Text, Bild und Platzhalter (content in MockupKitchen) gehört nicht zur Kennung der Art
                if ((mv.content ?? "") !== (bv.content ?? "")) {
                    const key = { text: "text", image: "alt", placeholder: "text" }[old.visual];
                    if (key) { setOrDrop(o, key, t[key]); }
                }
            } else {
                o = clone(t);
                // Bild: die Datei kennt MockupKitchen nicht, sie bleibt aus der Ausgangs-Spec
                if (t.visual === "image" && old.visual === "image" && old.src && !o.src) { o.src = old.src; if (old.fit) { o.fit = old.fit; } }
                if (t.visual === old.visual && mv.kind === bv.kind && !isStaticVisual(t.visual)) {
                    setOrDrop(o, "objects", deepMerge(old.objects, t.objects));
                    for (const key of ["formats", "filters", "options", "showItemsWithNoData", "measure"]) { if (o[key] === undefined && old[key] !== undefined) { o[key] = clone(old[key]); } }
                    // Rollen ohne Platz in MockupKitchen (Karte je Kategorie, P&L-Kontenrollen, Forecast im Stapel …) bleiben,
                    // solange die Art gleich ist: MockupKitchen konnte sie weder zeigen noch ändern
                    const back = mockupKindOf(old).lostRoles.filter(role => o.bindings?.[role] === undefined);
                    if (back.length) {
                        o.bindings = { ...o.bindings };
                        for (const role of back) { o.bindings[role] = clone(old.bindings[role]); }
                        hints.push(`Seite „${bp.name}“, Kachel ${old.id}: Rollen in MockupKitchen geändert; ${back.join(", ")} (dort ohne Platz) aus --base behalten.`);
                    }
                }
                const refs = refsOf(o);
                setOrDrop(o, "displayNames", { ...keepFor(old.displayNames, refs), ...o.displayNames });
                if (!Object.keys(o.displayNames ?? {}).length) { delete o.displayNames; }
                setOrDrop(o, "sortBy", { ...keepFor(old.sortBy, refs), ...o.sortBy });
                if (!Object.keys(o.sortBy ?? {}).length) { delete o.sortBy; }
            }
            o.id = old.id;
            // Drill-through: Ziel in MockupKitchen unverändert (gleiche Seite, Name unverändert) → link der Ausgangs-Spec
            setOrDrop(o, "link", sameLink(mv, bv, mockup, was) ? old.link : t.link);
            setOrDrop(o, "title", mv.title === bv.title && mv.titleShown === bv.titleShown ? old.title : t.title);
            const posSame = mv.cell && bv.cell ? sameFrac(mv.cell, bv.cell) : same(mv.rect, bv.rect);
            setOrDrop(o, "rect", posSame ? old.rect : t.rect);
            setOrDrop(o, "pixelFree", same(mv.pixelFree, bv.pixelFree) ? old.pixelFree : t.pixelFree);
            return { order: base.pages[pl.page].tiles.indexOf(old), tile: o };
        });
        // Kacheln, die der Export nicht nach MockupKitchen bringen konnte (überdeckt), kommen aus der Ausgangs-Spec zurück
        const inMockup = new Set(tiles.map(x => x.tile.id));
        bp.tiles.forEach((t, ti) => {
            if (inMockup.has(t.id) || [...placed.values()].some(x => x.tile === t)) { return; }
            tiles.push({ order: ti, tile: clone(t) });
            hints.push(`Seite „${bp.name}“, Kachel ${t.id}: war in MockupKitchen nicht darstellbar, aus --base übernommen.`);
        });
        tiles.sort((a, b) => a.order - b.order);
        const o = { ...clone(bp), tiles: tiles.map(x => x.tile) };
        setOrDrop(o, "name", mp.name === wp.name ? bp.name : bt.name);
        setOrDrop(o, "description", (mp.question ?? "") === (wp.question ?? "") ? bp.description : bt.description);
        const navSame = (mp.role ?? "nav") === (wp.role ?? "nav") && same(mp.viewGroup, wp.viewGroup) && same(mp.viewLabel, wp.viewLabel) && same(mp.views, wp.views);
        for (const key of ["tab", "viewGroup", "viewLabel"]) { setOrDrop(o, key, navSame ? bp[key] : bt[key]); }
        // Drill-through-Seite: gleiche Rolle und gleiche Verknüpfungen auf die Seite → drillthrough der Ausgangs-Spec
        const into = s => canon(linksOf(s).filter(l => l.kind === "drillthrough" && (l.toPageId ? l.toPageId === mp.id : l.toPage === (s === was ? wp.name : mp.name)))
            .map(l => ({ from: l.fromVisual, field: l.drillField ?? null })).sort((a, b) => a.from.localeCompare(b.from)));
        setOrDrop(o, "drillthrough", (mp.role ?? "nav") === (wp.role ?? "nav") && into(mockup) === into(was) ? bp.drillthrough : bt.drillthrough);
        setOrDrop(o, "pixelFree", same(mp.pixelFree, wp.pixelFree) ? bp.pixelFree : bt.pixelFree);
        setOrDrop(o, "framedFrom", bt.framedFrom ?? bp.framedFrom);
        pages.push(o);
    });
    base.pages.forEach((p, i) => { if (!keptPages.has(i)) { hints.push(`Seite „${p.name}“ fehlt im Mockup und entfällt.`); } });

    const spec = clone(base);
    spec.pages = pages;
    const takeIf = (unchanged, key) => setOrDrop(spec, key, unchanged ? base[key] : built[key]);
    takeIf(mockup.report?.name === was.report.name, "name");
    takeIf((mockup.report?.purpose ?? "") === (was.report.purpose ?? "") && (mockup.report?.audience ?? "") === (was.report.audience ?? ""), "about");
    takeIf(mockup.meta?.lang === was.meta.lang, "lang");
    const aliasOf = s => Object.fromEntries((s.fields ?? []).filter(f => f?.alias).map(f => [f.ref, f.alias]));
    const slicersOf = s => { const a = aliasOf(s); return (s.zones?.filter?.slicers ?? []).map(x => ({ ref: x.ref, type: x.type ?? "dropdown", default: x.default || null, alias: x.alias || a[x.ref] || "" })); };
    takeIf(same(slicersOf(mockup), slicersOf(was)), "slicers");
    const viewsOf = s => (s.app?.shell?.savedFilters ?? s.zones?.chips?.views ?? []).map(v => ({ name: v.name, filters: v.filters }));
    const chipsOf = s => !(s.app?.shell?.chipRow === false || s.zones?.chips?.on === false);
    const viewsSame = same(viewsOf(mockup), viewsOf(was)) && chipsOf(mockup) === chipsOf(was);
    takeIf(viewsSame, "savedFilters"); takeIf(viewsSame, "chipRow");
    const frameOf = s => ({ nav: s.app?.shell?.navigation ?? s.zones?.footer?.navPosition ?? s.zones?.header?.navPosition, res: s.app?.shell?.resolution, w: s.canvas?.width, h: s.canvas?.height, base: s.canvas?.base ?? null });
    const frameSame = same(frameOf(mockup), frameOf(was));
    takeIf(frameSame, "navigation"); takeIf(frameSame, "resolution");
    if (mockup.app?.shell?.crossFilter === false) { spec.crossFilter = false; }
    // nur neue Seiten: einmal gesetzt (Ausgangs-Spec oder MockupKitchen), bleibt es
    if (built.deploy?.addOnly) { spec.deploy = { ...(spec.deploy ?? {}), addOnly: true }; }
    const footer = mockup.zones?.footer?.text ?? "";
    if (footer !== (was.zones.footer?.text ?? "")) { setOrDrop(spec, "footer", footer || undefined); }
    // Gestaltung mit Oberflächen-Stil (MockupKitchen ab 0.15): design wie Kacheln, unverändert → aus der Ausgangs-Spec
    const dNow = designFrom(mockup), dWas = designFrom(was);
    if (same(dNow, dWas)) { setOrDrop(spec, "design", base.design); }
    else if (dNow?.surface) {
        spec.design = dNow;
        hints.push(`Gestaltung aus MockupKitchen übernommen (Stil ${dNow.surface}).`);
        // der Seitengrund steht jetzt in design.colors; ein eigener Grund je Seite würde ihn verdecken
        const dropped = spec.pages.filter(p => p.background && p.background.toUpperCase() !== dNow.colors?.pageBackground);
        dropped.forEach(p => { delete p.background; });
        if (dropped.length) { hints.push(`Seitenhintergrund je Seite entfernt (${dropped.length} Seiten), es gilt der Grund des Stils.`); }
    } else if (dNow) {
        // nur Farben (Akzent, Paletten, Schrift der Kacheln), kein Oberflächen-Stil
        spec.design = dNow;
        hints.push(dWas?.surface ? "Oberflächen-Stil in MockupKitchen entfernt, Farben (Akzent, Paletten, Schrift) übernommen." : "Farben aus MockupKitchen übernommen (Akzent, Paletten, Schrift der Kacheln).");
    } else { delete spec.design; hints.push(dWas?.surface ? "Oberflächen-Stil in MockupKitchen entfernt: die App zeigt wieder die Shell-Farben." : "Farben in MockupKitchen auf die Vorgabe zurückgesetzt."); }
    // ohne Stil: nur der Seitenhintergrund hat in der Spec einen Platz (pages[].background)
    const bg = mockup.design?.colors?.pageBackground ?? mockup.design?.pageBackground;
    if (!dNow?.surface && bg && bg !== (was.design.colors?.pageBackground ?? was.design.pageBackground)) {
        for (const p of spec.pages) { p.background = bg; }
        hints.push(`Seitenhintergrund aus MockupKitchen (${bg}) für alle Seiten übernommen.`);
    }
    // was dwg nicht trägt: mit Stil Akzent, Abweichungsfarben, Palette und Kachelschrift; ohne Stil alles außer dem Seitengrund
    const designRest = d => {
        const o = clone(d ?? {});
        for (const key of ["pageBackground", "fontScale", "cornerRadius", "typography", "darkMode", "surface", "headerRule", "accent", "variancePalette", "varianceColors", "nativePalette"]) { delete o[key]; }
        for (const key of ["pageBackground", "ink", "brand"]) { delete o.colors?.[key]; }
        if (dNow?.surface || dWas?.surface) {
            for (const key of ["tileStyle", "tileBackground", "headerStyle"]) { delete o[key]; }
            for (const key of [...DESIGN_COLORS, "headerBackground", "slicerBackground", "slicerBorder", "slicerInk", "muted", "footerNavInk"]) { delete o.colors?.[key]; }
        }
        return o;
    };
    if (!same(designRest(mockup.design), designRest(was.design))) {
        hints.push(dNow?.surface || dWas?.surface ? "Gestaltung in MockupKitchen geändert, die dwg nicht trägt, nicht übernommen."
            : "Gestaltung in MockupKitchen geändert (Kopfband, Kacheln): die dwg-Shell hat feste Zonenfarben, nicht übernommen. Mit einem Oberflächen-Stil (ab MockupKitchen 0.15) kommen sie mit.");
    }
    checkSpec(spec);
    return { spec: JSON.parse(JSON.stringify(spec)), hints };
}

/** CLI-Einstieg: liest (JSON oder Export-ZIP), konvertiert, schreibt; liefert { spec, hints }. base: App-Spec, aus der
 * `dwg mockup export` den Stand gemacht hat (holt zurück, was MockupKitchen nicht trägt) */
export function importMockup({ input, output, modelDir, width, height, base }) {
    const mockup = readMockupInput(input);
    if (!mockup.pages || !mockup.meta) { throw new Error(`${input} ist kein MockupKitchen-Export (meta und pages fehlen).`); }
    checkSpecVersion(mockup, input);   // vor dem Konverter: ab Version 5 klare Meldung statt Fehler aus Python
    const model = modelDir ? readModel(modelDir) : undefined;
    const prep = base ? prepareBase(typeof base === "string" ? readJsonFile(base, "App-Spec (--base)") : base, { model }) : null;
    let result = buildSpec(mockup, runSkill(mockup, { lang: langOf(mockup) }), { model, width, height, pageSize: prep?.pageSize });
    if (prep) { const merged = mergeBase(result.spec, mockup, prep); result = { spec: merged.spec, hints: [...result.hints, ...merged.hints] }; }
    if (output) { fs.writeFileSync(output, JSON.stringify(result.spec, null, 2) + "\n"); }
    return result;
}
