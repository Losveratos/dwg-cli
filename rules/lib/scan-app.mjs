// Scan für CHART_TYPE: React-Code einer App, der Kreis, Ring, Tacho, Trichter oder Radar zeichnet.
// Durchsucht .ts/.tsx/.js/.jsx/.mjs/.cjs der App-Quellen (Rayfin: packages/frontend/src, sonst src) ohne node_modules,
// dist, build und ohne src/dwg/ und src/vendor/ (das erzeugt dwg selbst). Kommentare zählen nicht, Dateien über 1 MB
// werden übersprungen. Die Bibliothek wird aus dem Import bestimmt: ein eigenes <Pie> ohne Import aus einer
// Chart-Bibliothek ist kein Treffer.
//
// Abgedeckte Bibliotheken:
//   recharts          PieChart, Pie, RadialBarChart, Funnel, FunnelChart, RadarChart, Radar
//   react-chartjs-2   Pie, Doughnut, Radar, PolarArea, <Chart type="pie">; chart.js: type: 'pie'|'doughnut'|'radar'|'polarArea'
//   echarts           type: 'pie'|'gauge'|'funnel'|'radar' (auch echarts-for-react)
//   nivo (@nivo/*)    Pie, ResponsivePie, Radar, ResponsiveRadar, Funnel, ResponsiveFunnel, RadialBar (@nivo/radial-bar)
//   MUI X Charts      @mui/x-charts, -pro, -premium: PieChart, PieChartPro, Gauge, GaugeContainer, RadarChart, FunnelChart
//   react-apexcharts  <Chart type="pie|donut|radialBar|radar|polarArea">, type: '...' in den Optionen
//   victory           VictoryPie
//   @tremor/react     DonutChart
// Erfasst werden JSX, Re-Exporte (`export { PieChart } from`, `export * from`), require und dynamischer Import sowie
// die Nutzung eines importierten Namens außerhalb von JSX (Alias, createElement, Map-Werte, Destrukturierung).
//
// Grenzen: `type: 'pie'` trifft in Dateien mit ECharts-, Chart.js- oder ApexCharts-Import jedes Objekt mit diesem Wert
// (auch ein Redux-`{ type: 'pie' }`). Komponenten über eigene Barrel-Dateien oder Typ-Variablen (`type: T`) sind nicht
// erkennbar; ein Wort im JSX-Text, das wie ein importierter Name aussieht, zählt als Nutzung.
import fs from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".git"]);
const SKIP_AT_ROOT = new Set(["dwg", "vendor"]);
const FILE_RX = /\.(tsx?|jsx?|mjs|cjs)$/i;
const MAX_BYTES = 1024 * 1024;
/** Vorfilter: Dateien ohne eines dieser Wörter im Rohtext können keinen Treffer haben */
const MODULE_HINT = /recharts|react-chartjs-2|chart\.js|echarts|@nivo\/|@mui\/x-charts|apexcharts|victory|@tremor\/react/;

/** JSX-Komponenten je Bibliothek: Exportname → Art */
const COMPONENTS = {
    "recharts": { PieChart: "pie", Pie: "pie", RadialBarChart: "gauge", Funnel: "funnel", FunnelChart: "funnel", RadarChart: "radar", Radar: "radar" },
    "react-chartjs-2": { Pie: "pie", Doughnut: "donut", Radar: "radar", PolarArea: "pie" },
    "nivo": { Pie: "pie", ResponsivePie: "pie", PieCanvas: "pie", ResponsivePieCanvas: "pie", Radar: "radar", ResponsiveRadar: "radar",
        Funnel: "funnel", ResponsiveFunnel: "funnel", RadialBar: "gauge", ResponsiveRadialBar: "gauge" },
    "mui-x-charts": { PieChart: "pie", PieChartPro: "pie", Gauge: "gauge", GaugeContainer: "gauge", RadarChart: "radar", RadarChartPro: "radar",
        FunnelChart: "funnel", FunnelChartPro: "funnel" },
    "victory": { VictoryPie: "pie" },
    "tremor": { DonutChart: "donut" },
};
/** Kind → Elternelement derselben Bibliothek: wird das Elternelement in der Datei genutzt, zählt nur dieses */
const PARENT = { "recharts": { Pie: "PieChart", Funnel: "FunnelChart", Radar: "RadarChart" } };
/** Wert von `type` in Optionen und im Attribut `type=` (Chart.js, ECharts, ApexCharts), je Familie */
const TYPE_KINDS = {
    "chart.js": { pie: "pie", doughnut: "donut", radar: "radar", polarArea: "pie" },
    "echarts": { pie: "pie", gauge: "gauge", funnel: "funnel", radar: "radar" },
    "apexcharts": { pie: "pie", donut: "donut", radialBar: "gauge", radar: "radar", polarArea: "pie" },
};
const FAMILY = { "chart.js": "chart.js", "react-chartjs-2": "chart.js", "echarts": "echarts", "apexcharts": "apexcharts", "react-apexcharts": "apexcharts" };

function libraryOf(mod) {
    if (mod === "recharts") { return "recharts"; }
    if (mod === "react-chartjs-2") { return "react-chartjs-2"; }
    if (mod === "chart.js" || mod.startsWith("chart.js/")) { return "chart.js"; }
    if (mod === "echarts" || mod.startsWith("echarts/") || mod.startsWith("echarts-for-react")) { return "echarts"; }
    if (mod === "react-apexcharts") { return "react-apexcharts"; }
    if (mod === "apexcharts" || mod.startsWith("apexcharts/")) { return "apexcharts"; }
    if (mod.startsWith("@nivo/")) { return "nivo"; }
    if (/^@mui\/x-charts(-pro|-premium)?(\/|$)/.test(mod)) { return "mui-x-charts"; }
    if (mod === "victory" || mod.startsWith("victory-")) { return "victory"; }
    if (mod === "@tremor/react") { return "tremor"; }
    return null;
}

/**
 * Zerlegt Quelltext in zwei gleich lange Fassungen (Zeilen und Positionen bleiben erhalten): `a` ohne Kommentare, `b`
 * zusätzlich ohne Inhalt von Strings, Templates und Regex-Literalen. Verschachtelte `${ ... }` zählen als Code.
 * `//` direkt nach `:` (URL in JSX-Text) ist kein Kommentar, ein Apostroph hinter einem Wortzeichen kein String-Anfang,
 * einfache und doppelte Anführungszeichen enden spätestens am Zeilenende, `/` vor `>` ist nie ein Regex.
 */
export function tokenize(src) {
    const A = [];
    const B = [];
    const blank = s => s.replace(/[^\r\n]/g, " ");
    const tpl = [];   // Klammerzähler je offenem `${`
    const n = src.length;
    let i = 0;
    let run = 0;      // Beginn des noch nicht ausgegebenen gewöhnlichen Textes
    let last = "";    // letztes bedeutsames Zeichen, für die Regex-Erkennung
    /** gewöhnlichen Text bis i ausgeben, dann das Token; der Aufrufer setzt i und danach run = i */
    const put = (a, b = a) => {
        if (run < i) { const t = src.slice(run, i); A.push(t); B.push(t); }
        A.push(a); B.push(b);
    };
    const template = () => {   // i steht hinter dem öffnenden ` bzw. dem schließenden } eines `${`
        let j = i;
        while (j < n) {
            if (src[j] === "\\") { j += 2; continue; }
            if (src[j] === "`" || (src[j] === "$" && src[j + 1] === "{")) { break; }
            j++;
        }
        j = Math.min(j, n);
        const lit = src.slice(i, j);
        run = i;
        put(lit, blank(lit));
        i = j; run = j;
        if (j >= n) { return; }
        if (src[j] === "`") { put("`"); i = j + 1; last = "`"; }
        else { put("${"); tpl.push(0); i = j + 2; last = "{"; }
        run = i;
    };
    while (i < n) {
        const c = src[i];
        const nx = src[i + 1];
        if (c === "/" && nx === "/" && src[i - 1] !== ":") {
            let j = i;
            while (j < n && src[j] !== "\n" && src[j] !== "\r") { j++; }
            put(blank(src.slice(i, j))); i = j; run = i; continue;
        }
        if (c === "/" && nx === "*") {
            const j = src.indexOf("*/", i + 2);
            const end = j < 0 ? n : j + 2;
            put(blank(src.slice(i, end))); i = end; run = i; continue;
        }
        if ((c === "'" && !/[\w$]/.test(src[i - 1] ?? "")) || c === '"') {
            let j = i + 1;
            while (j < n && src[j] !== c && src[j] !== "\n" && src[j] !== "\r") { j += src[j] === "\\" ? 2 : 1; }
            j = Math.min(j, n);
            const closed = src[j] === c;
            const inner = src.slice(i + 1, j);
            put(c + inner + (closed ? c : ""), c + blank(inner) + (closed ? c : ""));
            i = closed ? j + 1 : j; run = i; last = c; continue;
        }
        if (c === "`") { put("`"); i++; run = i; template(); continue; }
        if (c === "{" && tpl.length) { tpl[tpl.length - 1]++; }
        if (c === "}" && tpl.length) {
            if (tpl[tpl.length - 1] === 0) { tpl.pop(); put("}"); i++; run = i; last = "}"; template(); continue; }
            tpl[tpl.length - 1]--;
        }
        if (c === "/" && nx !== "/" && nx !== "*" && nx !== ">" && src[i - 1] !== "<" && (last === "" || "(,=:[!&|?{;".includes(last))) {
            let j = i + 1;
            let cls = false;
            let closed = false;
            while (j < n && src[j] !== "\n" && src[j] !== "\r") {
                if (src[j] === "\\") { j += 2; continue; }
                if (src[j] === "[") { cls = true; } else if (src[j] === "]") { cls = false; } else if (src[j] === "/" && !cls) { closed = true; j++; break; }
                j++;
            }
            if (closed) { const lit = src.slice(i, j); put(lit, blank(lit)); i = j; run = i; last = "/"; continue; }
        }
        i++;
        if (c !== " " && c !== "\n" && c !== "\r" && c !== "\t") { last = c; }
    }
    put("");
    return { a: A.join(""), b: B.join("") };
}

/** Nur Kommentare entfernen (Strings bleiben); Länge und Zeilen bleiben erhalten */
export const stripComments = src => tokenize(src).a;

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Namen aus `{ A, B as C, type D }` bzw. Destrukturierung `{ A, B: C }` → [{ imported, local, offset }] */
function braceNames(text, destructure = false) {
    const out = [];
    let pos = 0;
    for (const part of text.split(",")) {
        const off = pos + (part.length - part.trimStart().length);
        pos += part.length + 1;
        const t = part.trim();
        if (!destructure && /^type\s+[\w$]/.test(t)) { continue; }
        const m = destructure ? t.match(/^([\w$]+)(?:\s*:\s*([\w$]+))?/) : t.match(/^([\w$]+)(?:\s+as\s+([\w$]+))?$/);
        if (m) { out.push({ imported: m[1], local: m[2] ?? m[1], offset: off }); }
    }
    return out;
}

/** Importe, Re-Exporte, require und dynamische Importe der Datei */
export function parseModules(code) {
    const bindings = [];   // { local, imported, lib, dyn? }; imported "*" Namensraum, "default" Standardexport
    const ranges = [];     // Bereiche, in denen Namen keine Nutzung sind (Importzeilen, Destrukturierungen)
    const reexports = [];  // { lib, mod, names: [{ imported, pos }] | null (= export *), pos }
    const covered = [];
    const addClause = (clause, mod, nsOnlyIdent = false) => {
        const lib = libraryOf(mod);
        if (!lib) { return; }
        const sub = mod.split("/").pop();
        let rest = clause.trim();
        const ns = rest.match(/\*\s+as\s+([\w$]+)/);
        if (ns) { bindings.push({ local: ns[1], imported: "*", lib }); rest = rest.replace(ns[0], ""); }
        const named = rest.match(/\{([^}]*)\}/);
        if (named) {
            for (const e of braceNames(named[1], nsOnlyIdent)) { bindings.push({ local: e.local, imported: e.imported, lib }); }
            rest = rest.replace(named[0], "");
        }
        const def = rest.replace(/,/g, " ").trim().match(/^([\w$]+)$/);
        if (def) {
            if (nsOnlyIdent) { bindings.push({ local: def[1], imported: "*", lib }); }
            else { bindings.push({ local: def[1], imported: lib === "mui-x-charts" ? sub : "default", lib }); }
        }
    };
    for (const m of code.matchAll(/\bimport\s+(type\s+)?([^;'"()]+?)\s+from\s*(['"])([^'"]+)\3/g)) {
        ranges.push([m.index, m.index + m[0].length]);
        if (!m[1]) { addClause(m[2], m[4]); }
    }
    for (const m of code.matchAll(/\bexport\s+(type\s+)?(\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"]+)\3/g)) {
        ranges.push([m.index, m.index + m[0].length]);
        const lib = libraryOf(m[4]);
        if (m[1] || !lib) { continue; }
        if (m[2].startsWith("*")) { reexports.push({ lib, mod: m[4], names: null, pos: m.index }); continue; }
        const open = m.index + m[0].indexOf("{") + 1;
        const names = braceNames(m[2].slice(1, -1)).map(e => ({ imported: e.imported, pos: open + e.offset }));
        reexports.push({ lib, mod: m[4], names, pos: m.index });
    }
    for (const m of code.matchAll(/\b(?:const|let|var)\s+(\{[^}]*\}|[\w$]+)\s*(?::[^=]+)?=\s*(?:await\s+)?(?:require\(\s*(['"])([^'"]+)\2\s*\)|import\(\s*(['"])([^'"]+)\4\s*\))/g)) {
        ranges.push([m.index, m.index + m[0].length]);
        covered.push([m.index, m.index + m[0].length]);
        addClause(m[1], m[3] ?? m[5], true);
    }
    // übrige require("x") und import("x"): jede Nutzung eines kritischen Namens in der Datei zählt (z. B. lazy + then)
    for (const m of code.matchAll(/\b(?:require|import)\s*\(\s*(['"])([^'"]+)\1\s*\)/g)) {
        const lib = libraryOf(m[2]);
        if (!lib || covered.some(([s, e]) => m.index >= s && m.index < e)) { continue; }
        for (const name of Object.keys(COMPONENTS[lib] ?? {})) { bindings.push({ local: name, imported: name, lib, dyn: true }); }
    }
    // const { PieChart } = R;  (R ist ein Namensraum)
    for (const b of [...bindings].filter(x => x.imported === "*")) {
        for (const m of code.matchAll(new RegExp(`\\b(?:const|let|var)\\s*\\{([^}]*)\\}\\s*=\\s*${esc(b.local)}(?![\\w$.])`, "g"))) {
            ranges.push([m.index, m.index + m[0].length]);
            for (const e of braceNames(m[1], true)) { bindings.push({ local: e.local, imported: e.imported, lib: b.lib }); }
        }
    }
    return { bindings, ranges, reexports };
}

/** Attributtext eines JSX-Tags ab `from` bis zum schließenden `>` (Klammern und Strings beachtet) */
function tagAttrs(code, from) {
    let depth = 0;
    let quote = "";
    const end = Math.min(code.length, from + 2000);
    for (let j = from; j < end; j++) {
        const c = code[j];
        if (quote) { if (c === "\\") { j++; } else if (c === quote) { quote = ""; } continue; }
        if (c === '"' || c === "'" || c === "`") { quote = c; }
        else if (c === "{" || c === "(" || c === "[") { depth++; }
        else if (c === "}" || c === ")" || c === "]") { depth--; }
        else if (c === ">" && depth <= 0 && code[j - 1] !== "=") { return code.slice(from, j); }
    }
    return code.slice(from, end);
}

/** Treffer einer Datei: Quelltext → [{ kind, component, library, line }] */
export function scanSource(src) {
    if (!MODULE_HINT.test(src)) { return []; }
    const { a: code, b: plain } = tokenize(src);
    const starts = [0];
    for (let i = 0; i < code.length; i++) { if (code.charCodeAt(i) === 10) { starts.push(i + 1); } }
    const lineOf = pos => { let lo = 0; let hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) { lo = mid; } else { hi = mid - 1; } } return lo + 1; };
    const { bindings, ranges, reexports } = parseModules(code);
    const inRange = pos => ranges.some(([s, e]) => pos >= s && pos < e);
    const hits = [];   // { kind, component, library, pos, comp, lib }
    const add = (kind, component, library, pos, comp = null) => hits.push({ kind, component, library, pos, comp, lib: library });
    const afterJsxLt = pos => /<\s*\/?\s*$/.test(plain.slice(Math.max(0, pos - 20), pos));
    const isDeclaration = pos => /\b(?:const|let|var|function|class|interface|type|enum)\s+$/.test(plain.slice(Math.max(0, pos - 20), pos));
    const isKey = (pos, len) => /[{,]\s*$/.test(plain.slice(Math.max(0, pos - 20), pos)) && /^\s*:(?!:)/.test(plain.slice(pos + len, pos + len + 10));

    // Re-Exporte
    for (const r of reexports) {
        const table = COMPONENTS[r.lib];
        if (!table) { continue; }
        if (!r.names) { add(Object.values(table)[0], `export * from "${r.mod}"`, r.lib, r.pos); continue; }
        for (const e of r.names) { if (Object.hasOwn(table, e.imported)) { add(table[e.imported], e.imported, r.lib, e.pos, e.imported); } }
    }
    for (const b of bindings) {
        const table = COMPONENTS[b.lib];
        const nsMode = b.imported === "*";
        const names = nsMode ? Object.keys(table ?? {}) : [b.imported];
        for (const name of names) {
            if (!table || !Object.hasOwn(table, name)) { continue; }
            const label = nsMode ? `${b.local}.${name}` : b.local;
            const pat = nsMode ? `${esc(b.local)}\\.${esc(name)}` : esc(b.local);
            // JSX: <Name ...>; ein `<` direkt hinter Wortzeichen, `)` oder `]` ist ein Generic, kein JSX
            for (const m of plain.matchAll(new RegExp(`<\\s*${pat}(?![\\w$.])(?=[\\s/><])`, "g"))) {
                if (/[\w$)\]]/.test(plain[m.index - 1] ?? "")) { continue; }
                add(table[name], label, b.lib, m.index, name);
            }
            // Nutzung außerhalb von JSX: Alias, createElement, Map-Werte
            const behind = b.dyn ? "(?<![\\w$])" : "(?<![\\w$.])";
            for (const m of plain.matchAll(new RegExp(`${behind}${pat}(?![\\w$])`, "g"))) {
                if (inRange(m.index) || afterJsxLt(m.index) || isDeclaration(m.index) || isKey(m.index, m[0].length)) { continue; }
                add(table[name], label, b.lib, m.index, name);
            }
        }
        // <Chart type="pie"> (react-chartjs-2, react-apexcharts)
        const typed = (b.lib === "react-chartjs-2" && b.imported === "Chart") || (b.lib === "react-apexcharts" && b.imported === "default");
        if (typed) {
            const fam = TYPE_KINDS[FAMILY[b.lib]];
            for (const m of plain.matchAll(new RegExp(`<\\s*${esc(b.local)}(?![\\w$.])(?=[\\s/>])`, "g"))) {
                if (/[\w$)\]]/.test(plain[m.index - 1] ?? "")) { continue; }
                const attrs = tagAttrs(code, m.index + m[0].length);
                const t = attrs.match(/(?:^|\s)type\s*=\s*(?:"(\w+)"|'(\w+)'|\{\s*["'`](\w+)["'`]\s*(?:as\s+const\s*)?\})/);
                const word = t && (t[1] ?? t[2] ?? t[3]);
                if (word && Object.hasOwn(fam, word)) { add(fam[word], `<${b.local} type="${word}">`, FAMILY[b.lib], m.index, null); }
            }
        }
    }
    // type: 'pie' in Optionen, nur in Dateien, die die Bibliothek importieren
    const libs = new Set([...bindings.map(b => FAMILY[b.lib]), ...reexports.map(r => FAMILY[r.lib])].filter(Boolean));
    for (const m of code.matchAll(/\btype\s*:\s*(['"`])([A-Za-z]+)\1/g)) {
        const fam = Object.keys(TYPE_KINDS).find(f => libs.has(f) && Object.hasOwn(TYPE_KINDS[f], m[2]));
        if (fam) { add(TYPE_KINDS[fam][m[2]], `type: '${m[2]}'`, fam, m.index); }
    }
    // Kind in Hilfskomponente: nur melden, wenn die Datei das Elternelement nicht nutzt
    const used = new Set(hits.filter(h => h.comp).map(h => `${h.lib}:${h.comp}`));
    return hits
        .filter(h => !(h.comp && PARENT[h.lib]?.[h.comp] && used.has(`${h.lib}:${PARENT[h.lib][h.comp]}`)))
        .sort((x, y) => x.pos - y.pos)
        .map(h => ({ kind: h.kind, component: h.component, library: h.library, line: lineOf(h.pos) }));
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
        if (fs.statSync(f).size > MAX_BYTES) { continue; }
        const text = fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "");
        const found = scanSource(text);
        if (!found.length) { continue; }
        const lines = text.split(/\r?\n/);
        for (const h of found) {
            out.push({ kind: h.kind, component: h.component, library: h.library, file: path.relative(appDir, f).split(path.sep).join("/"),
                line: h.line, text: (lines[h.line - 1] ?? "").trim().slice(0, 160) });
        }
    }
    return out;
}
