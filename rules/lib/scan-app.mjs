// Scan für CHART_TYPE: React-Code einer App, der Kreis, Ring, Tacho, Trichter oder Radar zeichnet.
// Durchsucht .ts/.tsx/.js/.jsx der App-Quellen (Rayfin: packages/frontend/src, sonst src) ohne node_modules, dist,
// build und ohne src/dwg/ und src/vendor/ (das erzeugt dwg selbst). Kommentare zählen nicht. Die Bibliothek wird aus
// dem Import bestimmt: ein eigenes <Pie> ohne Import aus einer Chart-Bibliothek ist kein Treffer.
import fs from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".git"]);
const SKIP_AT_ROOT = new Set(["dwg", "vendor"]);
const FILE_RX = /\.(tsx?|jsx?|mjs|cjs)$/i;

/** JSX-Komponenten je Bibliothek: Exportname → Art */
const COMPONENTS = {
    "recharts": { PieChart: "pie", Pie: "pie", RadialBarChart: "gauge", Funnel: "funnel", FunnelChart: "funnel", RadarChart: "radar", Radar: "radar" },
    "react-chartjs-2": { Pie: "pie", Doughnut: "donut", Radar: "radar", PolarArea: "pie" },
    "nivo": { Pie: "pie", ResponsivePie: "pie", PieCanvas: "pie", ResponsivePieCanvas: "pie", Radar: "radar", ResponsiveRadar: "radar", Funnel: "funnel", ResponsiveFunnel: "funnel" },
    "mui-x-charts": { PieChart: "pie", Gauge: "gauge" },
};
/** Kind → Elternelement derselben Bibliothek: steht das Kind im Elternelement, zählt nur das Elternelement */
const PARENT = { "recharts": { Pie: "PieChart", Funnel: "FunnelChart", Radar: "RadarChart" } };
/** Wert von `type:` in Optionen: Chart.js und ECharts */
const TYPE_KINDS = {
    "chart.js": { pie: "pie", doughnut: "donut", radar: "radar", polarArea: "pie" },
    "echarts": { pie: "pie", gauge: "gauge", funnel: "funnel", radar: "radar" },
};

function libraryOf(mod) {
    if (mod === "recharts") { return "recharts"; }
    if (mod === "react-chartjs-2") { return "react-chartjs-2"; }
    if (mod === "chart.js" || mod.startsWith("chart.js/")) { return "chart.js"; }
    if (mod === "echarts" || mod.startsWith("echarts/") || mod.startsWith("echarts-for-react")) { return "echarts"; }
    if (mod.startsWith("@nivo/")) { return "nivo"; }
    if (mod === "@mui/x-charts" || mod.startsWith("@mui/x-charts/")) { return "mui-x-charts"; }
    return null;
}

/**
 * Kommentare durch Leerzeichen ersetzen, Zeilen und Zeichenpositionen bleiben erhalten. Strings und Regex-Literale
 * bleiben stehen. Einfache und doppelte Anführungszeichen enden spätestens am Zeilenende (Apostroph in JSX-Text).
 */
export function stripComments(src) {
    let out = "";
    let i = 0;
    let last = "";   // letztes bedeutsames Zeichen vor i, für die Regex-Erkennung
    const blank = s => s.replace(/[^\r\n]/g, " ");
    while (i < src.length) {
        const c = src[i];
        const n = src[i + 1];
        if (c === "/" && n === "/") {
            let j = i;
            while (j < src.length && src[j] !== "\n" && src[j] !== "\r") { j++; }
            out += blank(src.slice(i, j)); i = j; continue;
        }
        if (c === "/" && n === "*") {
            const j = src.indexOf("*/", i + 2);
            const end = j < 0 ? src.length : j + 2;
            out += blank(src.slice(i, end)); i = end; continue;
        }
        if (c === "'" || c === '"' || c === "`") {
            let j = i + 1;
            while (j < src.length) {
                if (src[j] === "\\") { j += 2; continue; }
                if (src[j] === c) { j++; break; }
                if (c !== "`" && (src[j] === "\n" || src[j] === "\r")) { break; }
                j++;
            }
            out += src.slice(i, j); i = j; last = c; continue;
        }
        if (c === "/" && (last === "" || "(,=:[!&|?{};>".includes(last))) {
            let j = i + 1;
            let cls = false;
            while (j < src.length && src[j] !== "\n") {
                if (src[j] === "\\") { j += 2; continue; }
                if (src[j] === "[") { cls = true; } else if (src[j] === "]") { cls = false; } else if (src[j] === "/" && !cls) { j++; break; }
                j++;
            }
            out += src.slice(i, j); i = j; last = "/"; continue;
        }
        out += c; i++;
        if (!/\s/.test(c)) { last = c; }
    }
    return out;
}

/** Importe und einfache require-Zuweisungen → [{ local, imported, lib }]; imported "*" = Namensraum, "default" = Standardexport */
export function parseImports(code) {
    const out = [];
    const add = (clause, mod) => {
        const lib = libraryOf(mod);
        if (!lib) { return; }
        const sub = mod.split("/").pop();
        let rest = clause.trim().replace(/^type\s+/, "");
        const ns = rest.match(/\*\s+as\s+([\w$]+)/);
        if (ns) { out.push({ local: ns[1], imported: "*", lib }); rest = rest.replace(ns[0], ""); }
        const named = rest.match(/\{([^}]*)\}/);
        if (named) {
            for (const part of named[1].split(",")) {
                const m = part.trim().replace(/^type\s+/, "").match(/^([\w$]+)(?:\s+as\s+([\w$]+))?$/);
                if (m) { out.push({ local: m[2] ?? m[1], imported: m[1], lib }); }
            }
            rest = rest.replace(named[0], "");
        }
        const def = rest.replace(/,/g, " ").trim().match(/^([\w$]+)$/);
        if (def) { out.push({ local: def[1], imported: lib === "mui-x-charts" ? sub : "default", lib }); }
    };
    for (const m of code.matchAll(/\bimport\s+([^;'"]+?)\s+from\s*['"]([^'"]+)['"]/g)) { add(m[1], m[2]); }
    for (const m of code.matchAll(/\b(?:const|let|var)\s+(\{[^}]*\}|[\w$]+)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        add(m[1].replace(/([\w$]+)\s*:\s*([\w$]+)/g, "$1 as $2"), m[2]);
    }
    for (const m of code.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        if (libraryOf(m[1])) { out.push({ local: "", imported: "dyn", lib: libraryOf(m[1]) }); }
    }
    return out;
}

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const lineOf = (code, pos) => { let n = 1; for (let i = 0; i < pos; i++) { if (code.charCodeAt(i) === 10) { n++; } } return n; };

/** Treffer einer Datei: Quelltext → [{ kind, component, library, line }] */
export function scanSource(src) {
    const code = stripComments(src);
    const imports = parseImports(code);
    if (!imports.length) { return []; }
    const opens = [];    // { lib, comp, kind, pos, local }
    const closes = [];   // { lib, comp, pos }
    // 1. JSX-Komponenten: <Lokal ...> bzw. <Namensraum.Name ...>
    for (const b of imports) {
        const table = COMPONENTS[b.lib];
        if (!table || !b.local) { continue; }
        if (b.imported === "*") {
            for (const m of code.matchAll(new RegExp(`<(/?)\\s*${esc(b.local)}\\.([\\w$]+)(?![\\w$.])`, "g"))) {
                if (Object.hasOwn(table, m[2])) { (m[1] ? closes : opens).push({ lib: b.lib, comp: m[2], kind: table[m[2]], pos: m.index, local: `${b.local}.${m[2]}` }); }
            }
        } else if (Object.hasOwn(table, b.imported)) {
            for (const m of code.matchAll(new RegExp(`<(/?)\\s*${esc(b.local)}(?![\\w$.])`, "g"))) {
                (m[1] ? closes : opens).push({ lib: b.lib, comp: b.imported, kind: table[b.imported], pos: m.index, local: b.local });
            }
        }
    }
    const hits = [];
    for (const o of opens) {
        const parent = PARENT[o.lib]?.[o.comp];
        if (parent) {
            const pOpen = opens.filter(p => p.lib === o.lib && p.comp === parent && p.pos < o.pos).at(-1);
            const pClose = pOpen && closes.find(c => c.lib === o.lib && c.comp === parent && c.pos > pOpen.pos);
            if (pClose && pClose.pos > o.pos) { continue; }   // Kind im Elternelement zählt nicht doppelt
        }
        hits.push({ kind: o.kind, component: o.local, library: o.lib, line: lineOf(code, o.pos), pos: o.pos });
    }
    // 2. Optionen mit type: 'pie' (Chart.js, ECharts), nur in Dateien, die diese Bibliothek importieren
    const libs = new Set(imports.map(b => (b.lib === "react-chartjs-2" ? "chart.js" : b.lib)));
    const typeLibs = Object.keys(TYPE_KINDS).filter(l => libs.has(l));
    if (typeLibs.length) {
        for (const m of code.matchAll(/\btype\s*:\s*(['"`])([A-Za-z]+)\1/g)) {
            const lib = typeLibs.find(l => Object.hasOwn(TYPE_KINDS[l], m[2]));
            if (lib) { hits.push({ kind: TYPE_KINDS[lib][m[2]], component: `type: '${m[2]}'`, library: lib, line: lineOf(code, m.index), pos: m.index }); }
        }
    }
    return hits.sort((a, b) => a.pos - b.pos).map(({ pos, ...h }) => h);
}

function* sourceFiles(root, dir = root) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (SKIP_DIRS.has(e.name) || (dir === root && SKIP_AT_ROOT.has(e.name))) { continue; }
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { yield* sourceFiles(root, p); }
        else if (FILE_RX.test(e.name)) { yield p; }
    }
}

/**
 * Sucht in den Quellen einer App nach Kreis, Ring, Tacho, Trichter und Radar.
 * @param {string} appDir Wurzel der App (Rayfin: mit packages/frontend/src, sonst mit src/)
 * @returns {{ kind: string, component: string, library: string, file: string, line: number, text: string }[]}
 */
export function scanApp(appDir) {
    if (!fs.existsSync(appDir) || !fs.statSync(appDir).isDirectory()) { throw new Error(`App-Ordner nicht gefunden: ${appDir}`); }
    const src = [path.join(appDir, "packages", "frontend", "src"), path.join(appDir, "src")].find(d => fs.existsSync(d));
    if (!src) { throw new Error(`${appDir} enthält keine App-Quellen (packages/frontend/src oder src fehlt).`); }
    const out = [];
    for (const f of sourceFiles(src)) {
        const text = fs.readFileSync(f, "utf8").replace(/^﻿/, "");
        const lines = text.split(/\r?\n/);
        for (const h of scanSource(text)) {
            out.push({ kind: h.kind, component: h.component, library: h.library, file: path.relative(appDir, f).split(path.sep).join("/"),
                line: h.line, text: (lines[h.line - 1] ?? "").trim().slice(0, 160) });
        }
    }
    return out;
}
