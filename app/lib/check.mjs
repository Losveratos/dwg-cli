// dwg check: eine App-Spec ohne Rayfin-App und ohne Bericht prüfen.
// Struktur (specProblems), Rollen und Bindungen je Kachel (daxQuery wie in generateAppPages), mit Modell auch die Felder.
// Warnungen (Exit 1 nur mit --strict): feste Zeitfilter (Jahr, Monat, Datum) in pages[].filters und tiles[].filters, die still in
// jeder Abfrage stehen; mit --app fremde Schriften in der Rayfin-App (Links zu Schrift-Diensten); mit Modell
// skalierende Kommas im Formatstring gebundener Measures (`#,##0.0,`, die Visuals zeigen sie falsch).
// Alle Meldungen sind Befunde wie bei dwg lint und den Notationsregeln (docs/notation.md, 3.1):
// { level, code, page, tile, text, hint, patch, rule } mit den Codes SPEC, FIELD, VALUE_TYPE, DAX_MEASURE, TIME_FILTER, FONT,
// FORMAT, IMAGE, PLACEHOLDER und DRILL_* (Drill-through, app/lib/drill.mjs). VALUE_TYPE (mit Modell): Filter-, Slicer- und Vorgabewerte passen nicht zum Datentyp der Spalte, dieselbe
// Prüfung (checkValues) wie in dwg app page und dwg pbip pages. DAX_MEASURE (Hinweis): freier DAX-Ausdruck als Kennzahl,
// die App rechnet ihn, dwg pbip pages lehnt ihn ab. IMAGE: Bilddatei einer Kachel image fehlt (Fehler), ist groß oder
// fehlt als src (Warnung). PLACEHOLDER (Hinweis): Kachel placeholder, eine Art aus MockupKitchen, die dwg nicht baut.
// Die Regeln selbst (--notation, --fix, waive) führt rules/lib/engine.mjs.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readModel, resolveField, parseRef } from "../../pbip/lib/tmdl.mjs";
import { specProblems, filterProblems, fieldProblems, checkValues, isDaxMeasure, rolesOf, readImage, staticFieldProblems, IMAGE_WARN_BYTES } from "./app.mjs";
import { isStaticVisual, tableQuery } from "./native.mjs";
import { foreignFonts } from "./fonts.mjs";
import { drillFindings } from "./drill.mjs";
import { scalingCommaWarning } from "../../templates/lib/formats.mjs";

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../visuals/dist");

/** Befund im gemeinsamen Format; Meldungen von check haben keinen Patch und keinen Regelbezug */
export const finding = (level, code, page, tile, text, hint = null) => ({ level, code, page: page ?? null, tile: tile ?? null, text, hint, patch: null, rule: null });

const TIME_TABLE = /^(calendar|calender|kalender|date|dates|datum|zeit|time|periode|period)$/i;
/** Art eines Zeitfilters nach dem Spaltennamen (deutsche Komposita wie „Geschäftsjahr“ zählen mit), sonst null */
export function timeKind(table, name, dataType) {
    const n = name.toLowerCase();
    if (/(^|[^a-z])(year|fy)([^a-z]|$)|jahr/.test(n)) { return "Jahreswert"; }
    if (/(^|[^a-z])(quarter|qtr)([^a-z]|$)|quartal/.test(n)) { return "Quartalswert"; }
    if (/(^|[^a-z])month([^a-z]|$)|monat/.test(n)) { return "Monatswert"; }
    if (/(^|[^a-z])(week|kw)([^a-z]|$)|woche/.test(n)) { return "Wochenwert"; }
    if (dataType === "dateTime" || /(^|[^a-z])(date|day)([^a-z]|$)|datum/.test(n)) { return "Datumswert"; }
    if (TIME_TABLE.test(table ?? "") || /period|periode/.test(n)) { return "Zeitraumwert"; }
    return null;
}

const shortValues = values => (values.length > 4 ? `${values.slice(0, 3).map(v => JSON.stringify(v)).join(", ")} … (${values.length} Werte)` : values.map(v => JSON.stringify(v)).join(", "));
const pageLabel = (page, pi) => (typeof page?.name === "string" && page.name ? `Seite „${page.name}“` : `Seite ${pi + 1}`);
const pageName = page => (typeof page?.name === "string" && page.name ? page.name : null);
const tileId = tile => (typeof tile?.id === "string" && tile.id ? tile.id : null);

/**
 * Feste Zeitfilter: gelten immer, stehen still in jeder .dax-Abfrage und lassen sich in der App nicht ändern (dort nur
 * als Chip im Seitenkopf sichtbar). Für einen wählbaren Zeitraum: Slicer mit Vorgabe. Befunde mit Code TIME_FILTER.
 */
export function timeFilterFindings(spec, model = null) {
    const out = [];
    const slicerCols = new Set((Array.isArray(spec?.slicers) ? spec.slicers : []).map(s => s?.column).filter(c => typeof c === "string")
        .map(c => { try { const r = parseRef(c); return `${r.table}|${r.name}`.toLowerCase(); } catch { return c; } }));
    const look = (filters, at, page, tile) => {
        if (!Array.isArray(filters)) { return; }
        for (const f of filters) {
            if (!f || typeof f.column !== "string" || !Array.isArray(f.values) || !f.values.length) { continue; }
            let ref;
            try { ref = parseRef(f.column); } catch { continue; }
            let dataType;
            if (model) { try { dataType = resolveField(model, f.column, "Grouping").dataType; } catch { /* meldet die Feldprüfung */ } }
            // Flags wie 'Kalender'[Ist] = true wandern mit den Daten (das Modell setzt sie), sie sind kein fester Zeitraum
            if (dataType === "boolean" || f.values.every(v => typeof v === "boolean")) { continue; }
            const kind = timeKind(ref.table, ref.name, dataType);
            if (!kind) { continue; }
            const head = `${at}, Filter ${f.column} = ${shortValues(f.values)}: fester ${kind}`;
            let text;
            if (slicerCols.has(`${ref.table}|${ref.name}`.toLowerCase())) {
                text = `${head}, die Spalte ist auch Slicer. Beide gelten zusammen (Schnittmenge), der Slicer kann den festen Wert nicht verlassen. ` +
                    `Festen Filter streichen und den Wert als default des Slicers setzen.`;
            } else {
                const label = kind === "Jahreswert" ? "Jahr" : kind === "Monatswert" ? "Monat" : kind === "Quartalswert" ? "Quartal" : ref.name;
                text = `${head}. Er steht still in jeder Abfrage, in der App nur als Chip im Seitenkopf. Soll der Zeitraum wählbar sein: ` +
                    `Slicer mit Vorgabe, slicers: [{ "column": "${f.column}", "label": "${label}", "default": [${f.values.map(v => JSON.stringify(v)).join(", ")}]` +
                    `${f.values.length > 1 ? ', "multi": true' : ""} }].`;
            }
            out.push(finding("warn", "TIME_FILTER", page, tile, text));
        }
    };
    for (const [pi, page] of (Array.isArray(spec?.pages) ? spec.pages : []).entries()) {
        if (!page || typeof page !== "object") { continue; }
        const at = pageLabel(page, pi);
        look(page.filters, at, pageName(page), null);
        for (const t of Array.isArray(page.tiles) ? page.tiles : []) { if (t && typeof t === "object") { look(t.filters, `${at}, Kachel ${t.id}`, pageName(page), tileId(t)); } }
    }
    return out;
}

/** wie timeFilterFindings, nur die Sätze */
export const fixedTimeFilterWarnings = (spec, model = null) => timeFilterFindings(spec, model).map(f => f.text);

/** Fremde Schriften in einer Rayfin-App als Warnungen (dwg app page liefert die Schriften lokal mit), Code FONT */
export function fontFindings(appDir) {
    return foreignFonts(appDir).map(h => finding("warn", "FONT", null, null, `App ${h.file}:${h.line}: Schrift von einem fremden Server (${h.text}). ` +
        "Jeder Aufruf schickt die IP der Nutzer an den Dienst. `dwg app page` liefert Geist und JetBrains Mono lokal mit und entfernt die Links aus index.html; " +
        "andere Stellen von Hand auf lokale Dateien umstellen."));
}

/** wie fontFindings, nur die Sätze */
export const fontWarnings = appDir => fontFindings(appDir).map(f => f.text);

/**
 * Seite und Kachel einer Meldung aus specProblems: deren Sätze beginnen mit „Seite „Name““ bzw. „Seite n“ und
 * optional „, Kachel id“. Verglichen wird mit den Seiten der Spec, nicht mit einem Muster.
 */
function locate(spec, text) {
    const next = (s, at) => s.startsWith(at) && (s[at.length] === "," || s[at.length] === ":");
    let best = { page: null, tile: null, len: -1 };
    for (const [pi, page] of (Array.isArray(spec?.pages) ? spec.pages : []).entries()) {
        const at = pageLabel(page, pi);
        if (!next(text, at) || at.length <= best.len) { continue; }
        best = { page: pageName(page), tile: null, len: at.length };
        for (const [ti, t] of (Array.isArray(page?.tiles) ? page.tiles : []).entries()) {
            if (next(text, `${at}, Kachel ${tileId(t) ?? ti + 1}`)) { best.tile = tileId(t); break; }
        }
    }
    return best;
}

/** @returns {Promise<{ pages: number, tiles: number, findings: object[] }>} schreibt nichts */
/** specDir: Ordner der Spec (Bilder der Kacheln image liegen relativ dazu); ohne Angabe prüft check die Bilddateien nicht */
export async function checkSpecFile(spec, { modelDir, model: given, specDir = null } = {}) {
    if (!fs.existsSync(path.join(DIST, "dwg-visuals.js"))) { throw new Error("visuals/dist fehlt: erst `node dwg.mjs visuals build`."); }
    const { daxQuery, ROLES } = await import(pathToFileURL(path.join(DIST, "dwg-visuals.js")).href);
    const model = given ?? (modelDir ? readModel(modelDir) : null);
    const findings = specProblems(spec).map(text => { const at = locate(spec, text); return finding("error", "SPEC", at.page, at.tile, text); });
    const pages = Array.isArray(spec?.pages) ? spec.pages.filter(p => p && typeof p === "object") : [];
    let tiles = 0;

    for (const [pi, page] of pages.entries()) {
        const at = pageLabel(page, pi), pname = pageName(page);
        const pageFiltersOk = !filterProblems(page.filters, at).length;
        if (model && pageFiltersOk) {
            for (const f of page.filters ?? []) {
                findings.push(...checkValues(`${at}, Filter`, model, f.column, f.values).map(p => finding("error", p.code, pname, null, p.text)));
            }
        }
        for (const tile of Array.isArray(page.tiles) ? page.tiles : []) {
            tiles++;
            // Kacheln ohne Abfrage: Bilddatei da (mit specDir), Felder im Modell; ein Platzhalter ist ein Hinweis
            if (tile && isStaticVisual(tile.visual)) {
                const tat = `${at}, Kachel ${tile.id}`;
                if (tile.visual === "image" && typeof tile.src === "string" && tile.src && specDir) {
                    try {
                        const img = readImage(tile.src, specDir);
                        if (img.data.length > IMAGE_WARN_BYTES) { findings.push(finding("warn", "IMAGE", pname, tileId(tile), `${tat}: Bild ${tile.src} hat ${Math.round(img.data.length / 1024)} KB; die App lädt es mit dem Seiten-Code.`, "Bild kleiner speichern (Logo: PNG oder SVG unter 100 KB).")); }
                    } catch (e) { findings.push(finding("error", "IMAGE", pname, tileId(tile), `${tat}: ${e.message}`)); }
                } else if (tile.visual === "image" && !tile.src) {
                    findings.push(finding("warn", "IMAGE", pname, tileId(tile), `${tat}: Bild ohne src, App und Bericht zeigen einen beschrifteten Platzhalter.`, "src setzen, Datei relativ zur Spec, z. B. \"assets/logo.png\"."));
                }
                if (tile.visual === "placeholder") {
                    findings.push(finding("info", "PLACEHOLDER", pname, tileId(tile), `${tat}: Platzhalter für „${tile.kind}“${tile.engine ? ` (${tile.engine})` : ""} aus MockupKitchen; App und Bericht zeigen ein beschriftetes Feld.`,
                        "Bleibt für den nächsten Rundweg erhalten. Für eine echte Kachel die Art in MockupKitchen auf ChartKitchen, P&L, Tabelle, Text oder Bild ändern."));
                }
                if (model) { findings.push(...staticFieldProblems(tile, model).map(p => finding("error", p.code, pname, tileId(tile), `${at}, ${p.text}`))); }
                continue;
            }
            // Strukturfehler stehen schon in findings; hier nur Kacheln prüfen, die daxQuery nicht an einem TypeError scheitern lassen
            const roles = rolesOf(ROLES, tile?.visual);
            if (!tile || !roles || !tile.bindings || typeof tile.bindings !== "object" || Array.isArray(tile.bindings)) { continue; }
            const tat = `${at}, Kachel ${tile.id}`;
            if (!pageFiltersOk || filterProblems(tile.filters, tat).length) { continue; }
            try {
                const opts = { filters: [...(page.filters ?? []), ...(tile.filters ?? [])], sortBy: tile.sortBy, showItemsWithNoData: tile.showItemsWithNoData };
                if (tile.visual === "table") { tableQuery(tile.bindings, opts); } else { daxQuery(tile.visual, tile.bindings, opts); }
            } catch (e) { findings.push(finding("error", "SPEC", pname, tileId(tile), `${tat}: ${e.message}`)); continue; }
            for (const [role, refs] of Object.entries(tile.bindings)) {
                if (roles.kind?.[role] !== "Measure") { continue; }
                for (const ref of [].concat(refs).filter(r => typeof r === "string" && isDaxMeasure(r))) {
                    findings.push(finding("info", "DAX_MEASURE", pname, tileId(tile), `${tat}, Rolle ${role}: DAX-Ausdruck statt Feldreferenz, nur App, \`pbip pages\` lehnt ab.`,
                        "Für den Bericht ein Measure im Modell anlegen und als 'Tabelle'[Measure] binden."));
                }
            }
            if (model) {
                findings.push(...fieldProblems(tile, model, roles).map(p => finding("error", p.code, pname, tileId(tile), `${at}, ${p.text}`)));
                findings.push(...modelFormatWarnings(tile, model, roles).map(w => finding("warn", "FORMAT", pname, tileId(tile), `${tat}, ${w}`)));
            }
            // Visual-Wechsel (nur App): weitere Fassungen wie in dwg app page prüfen
            for (const a of Array.isArray(tile.alternatives) ? tile.alternatives : []) {
                const aroles = rolesOf(ROLES, a?.visual);
                if (!aroles || !a.bindings || typeof a.bindings !== "object" || Array.isArray(a.bindings) || filterProblems(a.filters, tat).length) { continue; }
                const alt = { ...a, id: `${tile.id} · ${a.label}` };
                try {
                    const opts = { filters: [...(page.filters ?? []), ...(a.filters ?? [])], sortBy: a.sortBy, showItemsWithNoData: a.showItemsWithNoData };
                    if (a.visual === "table") { tableQuery(a.bindings, opts); } else { daxQuery(a.visual, a.bindings, opts); }
                } catch (e) { findings.push(finding("error", "SPEC", pname, tileId(tile), `${at}, Kachel ${alt.id}: ${e.message}`)); continue; }
                if (model) { findings.push(...fieldProblems(alt, model, aroles).map(p => finding("error", p.code, pname, tileId(tile), `${at}, ${p.text}`))); }
            }
        }
    }
    const slicers = Array.isArray(spec?.slicers) ? spec.slicers : [];
    if (model) {
        for (const s of slicers) {
            for (const ref of [s?.column, s?.sortBy].filter(r => typeof r === "string")) {
                try { resolveField(model, ref, "Grouping"); } catch (e) { findings.push(finding("error", "FIELD", null, null, `Slicer „${s.label}“: ${e.message}`)); }
            }
            if (typeof s?.column === "string" && Array.isArray(s.default) && s.default.length) {
                findings.push(...checkValues(`Slicer „${s.label}“, default`, model, s.column, s.default)
                    .filter(p => p.code === "VALUE_TYPE").map(p => finding("error", p.code, null, null, p.text)));
            }
        }
        for (const v of Array.isArray(spec?.savedFilters) ? spec.savedFilters : []) {
            if (!v || typeof v.name !== "string" || !Array.isArray(v.filters) || filterProblems(v.filters, v.name).length) { continue; }
            for (const f of v.filters) {
                findings.push(...checkValues(`Gespeicherter Filter „${v.name}“`, model, f.column, f.values).map(p => finding("error", p.code, null, null, p.text)));
            }
        }
    }
    // Drill-through: Felder der Zielseite in der Kachel und in der Auswahl des Visuals (Aufbaufehler meldet schon SPEC)
    const drill = drillFindings(spec, finding, model);
    return { pages: pages.length, tiles, findings: [...findings, ...drill, ...timeFilterFindings(spec, model)] };
}

/** Formatstrings der gebundenen Measures im Modell mit skalierenden Kommas (`#,##0.0,`): das Visual zeigt sie falsch */
export function modelFormatWarnings(tile, model, roles) {
    const out = [];
    for (const [role, refs] of Object.entries(tile.bindings ?? {})) {
        if (roles.kind?.[role] !== "Measure") { continue; }
        for (const ref of [].concat(refs).filter(r => typeof r === "string")) {
            let m;
            try { m = resolveField(model, ref, "Measure"); } catch { continue; }
            const w = scalingCommaWarning(model.tables.get(m.table)?.formats?.get(m.name), tile.visual, "model");
            if (w) { out.push(`Rolle ${role}, '${m.table}'[${m.name}]: ${w}`); }
        }
    }
    return out;
}

/** Zählung ohne Befunde mit Ausnahme (waived), die zählen extra */
export function countFindings(findings) {
    const c = { error: 0, warn: 0, info: 0, waived: 0 };
    for (const f of findings) { if (f.waived) { c.waived++; } else { c[f.level] = (c[f.level] ?? 0) + 1; } }
    return c;
}

const LEVEL = { error: "Fehler", warn: "Warnung", info: "Hinweis" };

/** Textausgabe: je Befund Stufe, Code und Satz, darunter der Hinweis; am Ende die Zählung */
export function formatCheck(r, { notes = [] } = {}) {
    const counts = r.counts ?? countFindings(r.findings);
    const lines = [];
    for (const f of r.findings) {
        const waived = f.waived ? ` (Ausnahme: ${f.waived})` : "";
        lines.push(`  ${LEVEL[f.level] ?? f.level} ${f.code}${waived}: ${f.text}`);
        if (f.hint) { lines.push(`      → ${f.hint}`); }
    }
    if (r.fix) {
        lines.push(`--fix: ${r.fix.applied.length} Patches angewendet${r.fix.rounds > 1 ? ` in ${r.fix.rounds} Runden` : ""}${r.fix.written ? `, ${r.fix.written} geschrieben` : ""}, ${r.fix.skipped.length} übersprungen`);
        for (const s of r.fix.skipped) { lines.push(`  übersprungen ${s.code}${s.page ? `, Seite „${s.page}“` : ""}${s.tile ? `, Kachel ${s.tile}` : ""}: ${s.reason}`); }
    }
    for (const n of notes) { lines.push(n); }
    lines.push([r.pages != null && `${r.pages} Seiten, ${r.tiles} Kacheln`, `${counts.error} Fehler`, `${counts.warn} Warnungen`, `${counts.info} Hinweise`,
        counts.waived ? `${counts.waived} mit Ausnahme` : null].filter(Boolean).join(", "));
    return lines.join("\n");
}
