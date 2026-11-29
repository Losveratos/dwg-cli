// Scan für CHART_TYPE: Visuals eines Power-BI-Berichts (PBIR), die Kreis, Ring, Tacho, Trichter oder Radar zeigen.
// Liest ausschließlich per JSON.parse (keine Muster auf PBIR-Dateien). Seiten und Visuals werden einzeln gelesen,
// ausgeblendete Seiten und Visuals in Gruppen zählen mit (jedes Visual liegt in PBIR in einem eigenen Ordner).
import fs from "node:fs";
import path from "node:path";

/** Eingebaute Visual-Typen, die nicht zur Notation passen */
const BUILTIN = { pieChart: "pie", donutChart: "donut", gauge: "gauge", funnel: "funnel" };
/** Radar-Visuals aus AppSource heißen etwa `RadarChart1446...` oder `radarChartByVendor...` */
const RADAR_RX = /^radar/i;

/** @returns {string|null} Art des Diagramms oder null, wenn das Visual unkritisch ist */
export function kindOfVisualType(visualType) {
    if (typeof visualType !== "string") { return null; }
    if (Object.hasOwn(BUILTIN, visualType)) { return BUILTIN[visualType]; }
    return RADAR_RX.test(visualType) ? "radar" : null;
}

/** JSON-Objekt lesen; ein anderer Inhalt (null, Liste, Zahl) oder ein Syntaxfehler nennt den Dateipfad */
function readJson(file) {
    let json;
    try { json = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
    catch (e) { throw new Error(`${file} ist kein gültiges JSON (${e.message}).`); }
    if (json === null || typeof json !== "object" || Array.isArray(json)) { throw new Error(`${file} enthält kein JSON-Objekt.`); }
    return json;
}
const str = (v, fallback) => (typeof v === "string" && v ? v : fallback);

const rel = (base, p) => path.relative(base, p).split(path.sep).join("/");
const dirs = d => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : []);

/**
 * Sucht in einem PBIR-Bericht nach Kreis, Ring, Tacho, Trichter und Radar.
 * @param {string} reportDir Ordner `<Name>.Report` (mit `definition/`)
 * @returns {{ kind: string, visualType: string, page: string, pageId: string, visual: string, file: string }[]}
 */
export function scanReport(reportDir) {
    if (!fs.existsSync(reportDir) || !fs.statSync(reportDir).isDirectory()) {
        throw new Error(`Berichtsordner nicht gefunden: ${reportDir}`);
    }
    const def = path.join(reportDir, "definition");
    const pagesDir = path.join(def, "pages");
    if (!fs.existsSync(path.join(def, "report.json")) || !fs.existsSync(pagesDir)) {
        throw new Error(`${reportDir} ist kein PBIR-Bericht (definition/report.json oder definition/pages/ fehlt).`);
    }
    const ids = dirs(pagesDir);
    const metaFile = path.join(pagesDir, "pages.json");
    const meta = fs.existsSync(metaFile) ? readJson(metaFile).pageOrder : null;
    const order = Array.isArray(meta) ? meta.filter(x => typeof x === "string") : [];
    const pageIds = [...order.filter(id => ids.includes(id)), ...ids.filter(id => !order.includes(id)).sort()];

    const out = [];
    for (const pageId of pageIds) {
        const pageFile = path.join(pagesDir, pageId, "page.json");
        const page = fs.existsSync(pageFile) ? str(readJson(pageFile).displayName, pageId) : pageId;
        const visualsDir = path.join(pagesDir, pageId, "visuals");
        for (const folder of dirs(visualsDir).sort()) {
            const file = path.join(visualsDir, folder, "visual.json");
            if (!fs.existsSync(file)) { continue; }
            const json = readJson(file);
            const visualType = json.visual?.visualType;
            const kind = kindOfVisualType(visualType);
            if (kind) { out.push({ kind, visualType, page, pageId, visual: str(json.name, folder), file: rel(reportDir, file) }); }
        }
    }
    return out;
}
