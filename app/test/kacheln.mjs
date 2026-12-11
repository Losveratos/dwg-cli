// Browser-Test (Playwright/Chromium) der Kacheln ohne Custom Visual (App-Spec visual text, image, table, placeholder)
// und der Farben aus design (accent, variancePalette, colors.tileInk): kacheln-spec.json, echter Code aus
// `dwg app page`, Konnektor durch den Mini-DAX ersetzt (Datensatz rahmen.mjs). Geprüft: Text als Überschrift, Absatz
// und Liste, Bild als Data-URL mit Alternativtext, Tabelle mit Anzeigenamen, Formaten und Sortierung nach Ist absteigend,
// Querfilter von außen (Slicer), Platzhalter mit Art und Feldern, Akzent im Tabellenkopf und im Rahmen, Schrift der
// Kacheln, Visual-Wechsel ChartKitchen → Tabelle mit eigener Abfrage.
//
//   node app/test/kacheln.mjs        Screenshots unter app/test/out/kacheln/
import esbuild from "esbuild";
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveColors } from "../lib/design.mjs";
import { minimalApp } from "./minimal-app.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(HERE, "out", "kacheln");
fs.rmSync(OUT, { recursive: true, force: true });
const SPEC_FILE = path.join(HERE, "kacheln-spec.json");
const spec = JSON.parse(fs.readFileSync(SPEC_FILE, "utf8"));
const colors = resolveColors(spec.design);

const reactFrom = createRequire(path.join(ROOT, "node_modules", "x.js"));
const singleReact = { name: "single-react", setup(build) { build.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, a => ({ path: reactFrom.resolve(a.path) })); } };
const withExt = p => [".tsx", ".ts", ""].map(e => p + e).find(f => fs.existsSync(f)) ?? p;

// minimalApp ruft generateAppPages mit specDir = cwd; das Bild liegt relativ zur Spec
const cwd = process.cwd();
process.chdir(HERE);
let SRC, appFile;
try {
    const r = await minimalApp(path.join(OUT, "app"), spec, { model: path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel") });
    SRC = r.src; appFile = path.basename(r.gen.app, ".ts");
} finally { process.chdir(cwd); }
await esbuild.build({
    entryPoints: [path.join(HERE, "harness", "shell-main.tsx")],
    bundle: true, format: "esm", splitting: true, outdir: path.join(OUT, "harness"),
    jsx: "automatic", logLevel: "warning", define: { "process.env.NODE_ENV": '"production"' },
    plugins: [singleReact, { name: "harness-resolve", setup(build) {
        build.onResolve({ filter: /^@\/hooks\/use-semantic-model-query$/ }, () => ({ path: path.join(HERE, "harness", "mock-minidax.ts") }));
        build.onResolve({ filter: /^@app\// }, a => ({ path: withExt(path.join(SRC, a.path.slice(5))) }));
        build.onResolve({ filter: /^@shell$/ }, () => ({ path: withExt(path.join(SRC, "dwg", "apps", appFile)) }));
        build.onResolve({ filter: /^@dataset$/ }, () => ({ path: path.join(HERE, "datasets", "rahmen.mjs") }));
    } }],
});
fs.writeFileSync(path.join(OUT, "harness", "index.html"),
    '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>dwg Kacheln · Test</title>' +
    '<style>html,body,#root{margin:0;height:100%}body{font-family:Geist,"Segoe UI",system-ui,sans-serif}</style></head>' +
    '<body><div id="root"></div><script type="module" src="shell-main.js"></script></body></html>');

let chromium;
try { ({ chromium } = await import("playwright")); } catch {
    ({ chromium } = createRequire(path.join(execSync("npm root -g").toString().trim(), "x.js"))("playwright"));
}
const server = http.createServer((req, res) => {
    const p = path.join(OUT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!p.startsWith(OUT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" });
    fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, r));
const browser = await chromium.launch();
const checks = [];
const check = (name, ok, detail = "") => { checks.push(ok); console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` · ${detail}` : ""}`); };
const hex = rgb => { const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(rgb ?? ""); if (!m) { return rgb; } return "#" + [m[1], m[2], m[3]].map(x => (+x).toString(16).padStart(2, "0")).join("").toUpperCase(); };

const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error") { errors.push(m.text()); } });
await page.addInitScript(() => { localStorage.clear(); });
await page.goto(`http://localhost:${server.address().port}/harness/index.html`);
await page.waitForSelector('[data-dwg-table="tabelle"] tbody tr', { timeout: 30000 });
await page.waitForTimeout(500);
const tableQuery = () => page.evaluate(() => window.__dwgQueries.filter(q => /"v1"/.test(q)).at(-1) ?? "");

// Text
const text = await page.evaluate(() => {
    const t = document.querySelector('[data-dwg-native="text"] [data-dwg-text]');
    return { h1: t?.querySelector("h1")?.textContent, strong: t?.querySelector("p strong")?.textContent, em: t?.querySelector("p em")?.textContent,
        li: [...(t?.querySelectorAll("ul li") ?? [])].map(x => x.textContent), color: getComputedStyle(t).color };
});
check("Text: Überschrift, fett, kursiv, Liste aus Markdown light", text.h1 === "Umsatz 2026" && text.strong === "über Plan" && text.em === "zwei"
    && text.li.join("|") === "Deutschland wächst|Frankreich stabil", JSON.stringify(text));
check(`Text: Schrift der Kacheln ${colors.tileInk}`, hex(text.color) === colors.tileInk, text.color);

// Bild
const img = await page.evaluate(() => { const i = document.querySelector('[data-dwg-native="image"] img'); return i && { src: i.src.slice(0, 22), alt: i.alt, fit: getComputedStyle(i).objectFit, w: i.naturalWidth, h: i.naturalHeight }; });
check("Bild: Data-URL aus der Datei der Spec, Alternativtext, contain", img?.src === "data:image/png;base64," && img.alt === "Logo der Demo" && img.fit === "contain" && img.w === 96 && img.h === 48,
    JSON.stringify(img));

// Tabelle
const tab = () => page.evaluate(() => {
    const t = document.querySelector('[data-dwg-table="tabelle"]');
    const th = t.querySelector("th");
    return { head: [...t.querySelectorAll("th")].map(x => x.textContent), rows: [...t.querySelectorAll("tbody tr")].map(r => [...r.children].map(c => c.textContent)),
        headBg: getComputedStyle(th).backgroundColor, headLine: getComputedStyle(th).borderBottomColor, align: getComputedStyle(t.querySelectorAll("td")[1]).textAlign,
        title: document.querySelector('[data-dwg-tile="tabelle"] [data-dwg-native-title]')?.textContent ?? null };
});
const t1 = await tab();
const num = s => Number(String(s).replace(/\./g, "").replace(",", "."));
const ac = t1.rows.map(r => num(r[1]));
check("Tabelle: Kopf mit Anzeigenamen (Land, Ist, Vorjahr)", t1.head.join("|") === "Country|Ist|Vorjahr", t1.head.join("|"));
check("Tabelle: 2026 ohne Poland (Slicer-Vorgabe), nach Ist absteigend", t1.rows.length === 6 && !t1.rows.some(r => r[0] === "Poland")
    && ac.every((v, i) => i === 0 || ac[i - 1] >= v), JSON.stringify(t1.rows));
// Formatstring der Measures aus dem TMDL ist "0" (wie im Bericht: ohne Tausendertrennung)
check("Tabelle: Zahlen rechtsbündig im Format des Measures (0)", t1.align === "right" && /^\d+$/.test(t1.rows[0][1]), `${t1.align} ${t1.rows[0][1]}`);
check(`Tabelle: Kopf im Akzent (Grund ${colors.accent.soft}, Linie ${colors.accent.base})`, hex(t1.headBg) === colors.accent.soft && hex(t1.headLine) === colors.accent.base,
    `${t1.headBg} ${t1.headLine}`);
check("Tabelle: Abfrage mit TREATAS auf das Jahr und ORDER BY [v1] DESC", /TREATAS\(\{2026\}, 'Calender'\[Year\]\)/.test(await tableQuery()) && /ORDER BY \[v1\] DESC/.test(await tableQuery()),
    (await tableQuery()).replace(/\s+/g, " "));
check("Titel der Kacheln aus (visualHeaders: false)", t1.title === null);

// Bedingte Formatierung je Spalte (columnFormats aus MockupKitchen): Balken an Ist, Ampel an Vorjahr, Land fett
const cf = await page.evaluate(() => {
    const tr = document.querySelector('[data-dwg-table="tabelle"] tbody tr');
    const [land, ist, vj] = tr.children;
    return { rules: [...tr.children].map(c => c.dataset.dwgCf ?? ""), bar: getComputedStyle(ist).backgroundImage, icon: vj.querySelector("span")?.textContent ?? null,
        bold: getComputedStyle(land).fontWeight };
});
check("Spaltenformate: Datenbalken an Ist, Symbol an Vorjahr, Land fett", cf.rules.join("|") === "bold|dataBars|icons" && /linear-gradient/.test(cf.bar) && cf.icon === "●" && Number(cf.bold) >= 700,
    JSON.stringify(cf));

// Slicer 2025: Tabelle fragt neu ab, Poland erscheint
await page.click('[data-dwg-slicer="Jahr"] button[data-value="2025"]');
await page.waitForFunction(() => [...document.querySelectorAll('[data-dwg-table="tabelle"] tbody tr')].some(r => r.firstElementChild?.textContent === "Poland"), null, { timeout: 15000 }).catch(() => {});
const t2 = await tab();
check("Tabelle: Slicer filtert (2025 mit Poland)", t2.rows.some(r => r[0] === "Poland"), JSON.stringify(t2.rows.map(r => r[0])));

// Platzhalter
const ph = await page.evaluate(() => { const p = document.querySelector('[data-dwg-native="placeholder"]'); return p && { kind: p.querySelector("[data-dwg-placeholder]")?.dataset.dwgPlaceholder, text: p.textContent, title: p.querySelector("[data-dwg-native-title]")?.textContent }; });
check("Platzhalter: Art, Titel, Felder und Notiz", ph?.kind === "gantt" && ph.title === "Projektplan" && /Gantt · Custom Visual/.test(ph.text) && /Country/.test(ph.text) && /Date/.test(ph.text)
    && /in dwg nicht gebaut/.test(ph.text), JSON.stringify(ph));

// Rahmen: Akzent der Spec, CSS-Variablen
const shell = await page.evaluate(() => { const s = getComputedStyle(document.querySelector("[data-dwg-shell]")); return { accent: s.getPropertyValue("--dwg-accent"), good: s.getPropertyValue("--dwg-good"), data1: s.getPropertyValue("--dwg-data-1"), ink: s.getPropertyValue("--dwg-tile-ink") }; });
check("Rahmen: CSS-Variablen --dwg-accent, --dwg-good, --dwg-data-1, --dwg-tile-ink", shell.accent === colors.accent.base && shell.good === colors.variance.good
    && shell.data1 === colors.dataColors[0] && shell.ink === colors.tileInk, JSON.stringify(shell));
const activeYear = await page.evaluate(() => getComputedStyle(document.querySelector('[data-dwg-slicer="Jahr"] button[data-value="2025"]')).borderTopColor);
check(`Rahmen: aktiver Slicer-Wert im Akzent ${colors.accent.base}`, hex(activeYear) === colors.accent.base, activeYear);
await page.screenshot({ path: path.join(OUT, "kacheln.png") });

// Visual-Wechsel: ChartKitchen → Tabelle (eigene Abfrage), Abweichungsfarben der Palette am Visual
await page.evaluate(() => { location.hash = "#wechsel"; });
await page.waitForSelector('[data-dwg-variants="land"]', { timeout: 15000 });
await page.waitForFunction(() => document.querySelector('[data-dwg-tile="land"] svg'), null, { timeout: 30000 });
await page.click('[data-dwg-variants="land"] [data-dwg-variant="Tabelle"]');
await page.waitForSelector('[data-dwg-table="land"] tbody tr', { timeout: 15000 });
const sw = await page.evaluate(() => [...document.querySelectorAll('[data-dwg-table="land"] th')].map(x => x.textContent));
check("Visual-Wechsel: Fassung Tabelle mit eigener Abfrage (Country, AC, PL)", sw.join("|") === "Country|AC|PL", sw.join("|"));
await page.screenshot({ path: path.join(OUT, "wechsel-tabelle.png") });
check("keine Konsolen- oder Seitenfehler", errors.length === 0, errors.join(" | "));

server.close();
await browser.close();
const failed = checks.filter(x => !x).length;
console.log(`Kacheln: ${checks.length - failed} von ${checks.length} Prüfungen grün · Screenshots unter ${path.relative(ROOT, OUT)}`);
process.exit(failed ? 1 : 0);
