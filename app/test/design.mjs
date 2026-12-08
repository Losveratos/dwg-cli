// Browser-Test (Playwright/Chromium) der Zonentöne (App-Spec `design`, MockupKitchen-Oberflächen-Stile ab 0.15):
// dieselbe App-Seite (rahmen-spec.json) ohne Gestaltung, im Stil „Ruhig grau“ (calm) und „Dunkler Kopf“ (dark).
// Geprüft werden die berechneten Farben der Zonen: Kopfleiste mit Seitenmenü (Navigation), Kopfband mit Kante bzw.
// Schatten, Filterbereich mit Slicer-Kästen, Kacheln, Fuß und Seitengrund. Ohne design bleiben die Shell-Farben.
//
//   node app/test/design.mjs        Screenshots unter app/test/out/design/<stil>.png
import esbuild from "esbuild";
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateAppPages } from "../lib/app.mjs";
import { surfacePreset, resolveDesign } from "../lib/design.mjs";
import { minimalApp } from "./minimal-app.mjs";
import { importMockup } from "../../mockup/lib/import.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(HERE, "out", "design");
fs.rmSync(OUT, { recursive: true, force: true });

const STYLES = [
    { id: "ohne", label: "ohne design (Shell)", design: undefined },
    { id: "calm", label: "Ruhig grau", design: surfacePreset("calm") },
    { id: "dark", label: "Dunkler Kopf", design: surfacePreset("dark") },
];
const reactFrom = createRequire(path.join(ROOT, "node_modules", "x.js"));
const singleReact = { name: "single-react", setup(build) { build.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, a => ({ path: reactFrom.resolve(a.path) })); } };
const withExt = p => [".tsx", ".ts", ""].map(e => p + e).find(f => fs.existsSync(f)) ?? p;

// je Stil eine Minimal-App (echter Code aus `dwg app page`) und ein Harness wie in shell.mjs; dazu das Handy-Mockup
// (wie phone.mjs) im Stil „Dunkler Kopf“
const PHONE_MODEL = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const hasPython = ["python", "python3", "py"].some(c => { try { execSync(`${c} --version`, { stdio: "ignore" }); return true; } catch { return false; } });
if (hasPython) { STYLES.push({ id: "dark-handy", label: "Dunkler Kopf, Handy", design: surfacePreset("dark"), phone: true }); }
for (const st of STYLES) {
    const APP = path.join(OUT, st.id, "app");
    let SRC, appFile;
    if (st.phone) {
        const { spec } = importMockup({ input: path.join(ROOT, "mockup", "test", "beispiel", "mockup-spec-handy.json"), modelDir: PHONE_MODEL });
        spec.design = st.design;
        ({ src: SRC } = await minimalApp(APP, spec, { connector: "showcase", model: PHONE_MODEL }));
        appFile = fs.readdirSync(path.join(SRC, "dwg", "apps")).find(f => f.endsWith(".ts")).replace(/\.ts$/, "");
    } else {
        SRC = path.join(APP, "packages", "frontend", "src");
        fs.mkdirSync(path.join(APP, "rayfin"), { recursive: true });
        fs.mkdirSync(path.join(SRC, "hooks"), { recursive: true });
        fs.writeFileSync(path.join(SRC, "hooks", "use-semantic-model-query.ts"), "");
        fs.writeFileSync(path.join(APP, "rayfin", "rayfin.yml"), "connectors:\n  - name: test\n    type: fabric-semanticmodel\n");
        const spec = JSON.parse(fs.readFileSync(path.join(HERE, "rahmen-spec.json"), "utf8"));
        if (st.design) { spec.design = st.design; }
        appFile = (await generateAppPages({ appDir: APP, spec, connector: "test", model: path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel") })).app;
    }
    await esbuild.build({
        entryPoints: [path.join(HERE, "harness", "shell-main.tsx")],
        bundle: true, format: "esm", splitting: true, outdir: path.join(OUT, st.id, "harness"),
        jsx: "automatic", logLevel: "warning", define: { "process.env.NODE_ENV": '"production"' },
        plugins: [singleReact, { name: "harness-resolve", setup(build) {
            build.onResolve({ filter: /^@\/hooks\/use-semantic-model-query$/ }, () => ({ path: path.join(HERE, "harness", "mock-minidax.ts") }));
            build.onResolve({ filter: /^@app\// }, a => ({ path: withExt(path.join(SRC, a.path.slice(5))) }));
            build.onResolve({ filter: /^@shell$/ }, () => ({ path: withExt(path.join(SRC, "dwg", "apps", appFile)) }));
            build.onResolve({ filter: /^@dataset$/ }, () => ({ path: path.join(HERE, "datasets", st.phone ? "showcase.mjs" : "rahmen.mjs") }));
        } }],
    });
    fs.writeFileSync(path.join(OUT, st.id, "harness", "index.html"),
        '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>dwg Zonentöne · Test</title>' +
        '<style>html,body,#root{margin:0;height:100%}body{font-family:Geist,"Segoe UI",system-ui,sans-serif}</style></head>' +
        '<body><div id="root"></div><script type="module" src="shell-main.js"></script></body></html>');
}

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
const hex = rgb => { const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(rgb ?? ""); if (!m) { return rgb; } if (m[4] === "0") { return "transparent"; } return "#" + [m[1], m[2], m[3]].map(x => (+x).toString(16).padStart(2, "0")).join("").toUpperCase(); };

const seen = {};
for (const st of STYLES.filter(x => x.phone)) {
    const page = await browser.newPage({ viewport: { width: 400, height: 900 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(`http://localhost:${server.address().port}/${st.id}/harness/index.html`);
    await page.waitForSelector("[data-dwg-phone-header]", { timeout: 30000 });
    await page.waitForFunction(() => [...document.querySelectorAll("[data-dwg-tile]")].length > 0
        && [...document.querySelectorAll("[data-dwg-tile]")].every(t => t.querySelector("svg") || t.querySelector(".pnl-root") || t.querySelector("[role=alert]") || t.querySelector("[data-dwg-empty]")), null, { timeout: 45000 });
    await page.waitForTimeout(700);
    const g = await page.evaluate(() => {
        const s = el => getComputedStyle(el);
        const h = document.querySelector("[data-dwg-phone-header]"), tb = document.querySelector("[data-dwg-tabbar]");
        const off = [...tb.querySelectorAll("a")].find(a => !a.getAttribute("aria-current"));
        return { head: s(h).backgroundColor, title: s(document.querySelector("[data-dwg-title]")).color, burger: s(document.querySelector("[data-dwg-burger-toggle]")).borderTopColor,
            stage: s(document.querySelector("[data-dwg-stage]")).backgroundColor, tabs: s(tb).backgroundColor, tabsLine: s(tb).borderTopColor, tabOff: s(off).color };
    });
    await page.screenshot({ path: path.join(OUT, `${st.id}.png`), fullPage: true });
    const r = resolveDesign(st.design), H = Object.fromEntries(Object.entries(g).map(([k, v]) => [k, hex(v)]));
    check(`${st.label}: Kopf ${r.header.bg} mit Schrift ${r.header.ink}, Seitengrund ${r.page}, Tab-Leiste mit Kante ${r.line} und Seitennamen ${r.footer.navInk}`,
        errors.length === 0 && H.head === r.header.bg && H.title === r.header.ink && H.burger === r.header.line && H.stage === r.page
        && H.tabs === r.tile.bg && H.tabsLine === r.line && H.tabOff === r.footer.navInk, JSON.stringify(H) + (errors.length ? ` · ${errors.join(" | ")}` : ""));
    await page.close();
}
for (const st of STYLES.filter(x => !x.phone)) {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") { errors.push(m.text()); } });
    await page.addInitScript(() => { localStorage.clear(); });
    await page.goto(`http://localhost:${server.address().port}/${st.id}/harness/index.html`);
    await page.waitForSelector('[data-dwg-slicer="Jahr"] button[data-value="2026"]', { timeout: 30000 });
    await page.waitForFunction(() => [...document.querySelectorAll("[data-dwg-tile]")].length > 0
        && [...document.querySelectorAll("[data-dwg-tile]")].every(t => t.querySelector("svg") || t.querySelector("[role=alert]") || t.querySelector("[data-dwg-empty]")), null, { timeout: 30000 });
    await page.waitForTimeout(800);
    const got = await page.evaluate(() => {
        const cs = (el, ...props) => { if (!el) { return null; } const s = getComputedStyle(el); return Object.fromEntries(props.map(p => [p, s[p]])); };
        const title = document.querySelector("[data-dwg-title]");
        const head = title?.parentElement?.parentElement;
        const panel = document.querySelector("[data-dwg-filter-panel]");
        const tile = document.querySelector("[data-dwg-tile]");
        let tileBox = tile; while (tileBox && getComputedStyle(tileBox).borderTopWidth === "0px") { tileBox = tileBox.parentElement; }
        const slicerBtn = document.querySelector('[data-dwg-slicer="Land"] button[data-value]');
        return {
            topbar: cs(document.querySelector("[data-dwg-topbar]"), "backgroundColor", "color", "borderBottomColor"),
            stage: cs(document.querySelector("[data-dwg-stage]"), "backgroundColor"),
            head: cs(head, "backgroundColor", "borderBottomStyle", "borderBottomColor", "boxShadow"),
            title: cs(title, "color"),
            panel: cs(panel, "backgroundColor", "borderRightColor"),
            panelHead: cs(panel?.querySelector("h2"), "color"),
            slicer: cs(slicerBtn, "backgroundColor", "borderTopColor", "color"),
            tile: cs(tileBox, "backgroundColor", "borderTopColor", "borderTopLeftRadius", "boxShadow"),
            footer: cs(document.querySelector("footer"), "backgroundColor", "color", "borderTopColor"),
        };
    });
    const flat = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v && Object.fromEntries(Object.entries(v).map(([p, x]) => [p, /Color$/.test(p) || p === "color" ? hex(x) : x]))]));
    seen[st.id] = flat(got);
    await page.screenshot({ path: path.join(OUT, `${st.id}.png`) });
    check(`${st.label}: keine Konsolen- oder Seitenfehler`, errors.length === 0, errors.join(" | "));
    // Menü: Navigationstöne im Seitenmenü
    await page.click("[data-dwg-menu-toggle]");
    await page.waitForSelector("[data-dwg-menu]");
    seen[st.id].menu = flat({ m: await page.evaluate(() => { const m = document.querySelector("[data-dwg-menu]"), a = m.querySelector("[aria-current=page]"); const s = getComputedStyle(m), sa = getComputedStyle(a); return { backgroundColor: s.backgroundColor, color: sa.color, activeColor: sa.backgroundColor }; }) }).m;
    await page.screenshot({ path: path.join(OUT, `${st.id}-menu.png`) });
    await page.close();
}
server.close();
await browser.close();

// ohne design: Farben der Shell (palette() hell)
const S = seen.ohne;
check("ohne design: Kopfleiste weiß, Seitengrund und Filterbereich Shell-Grau, Kopfband mit Linie",
    S.topbar.backgroundColor === "#FFFFFF" && S.stage.backgroundColor === "#EDECE7" && S.panel.backgroundColor === "#EDECE7"
    && S.head.backgroundColor === "transparent" && S.head.borderBottomColor === "#D9D6CC" && S.head.boxShadow === "none",
    JSON.stringify({ top: S.topbar, stage: S.stage, panel: S.panel, head: S.head }));
check("ohne design: Kacheln weiß mit Rahmen und Schatten, Fuß in Shell-Grau", S.tile.backgroundColor === "#FFFFFF" && S.tile.borderTopColor === "#D9D6CC"
    && S.tile.boxShadow !== "none" && S.footer.color === "#5F6368" && S.footer.backgroundColor === "transparent", JSON.stringify({ tile: S.tile, footer: S.footer }));

for (const id of ["calm", "dark"]) {
    const r = resolveDesign(surfacePreset(id)), g = seen[id], st = STYLES.find(x => x.id === id).label;
    check(`${st}: Navigation (Kopfleiste, Seitenmenü) in navBackground/navInk`,
        g.topbar.backgroundColor === r.nav.bg && g.topbar.color === r.nav.ink && g.menu.backgroundColor === r.nav.bg,
        JSON.stringify({ top: g.topbar, menu: g.menu }));
    check(`${st}: Kopfband ${r.header.bg}, Kante ${r.header.rule}`,
        g.head.backgroundColor === r.header.bg && g.title.color === r.header.ink
        && (r.header.rule === "shadow" ? g.head.boxShadow !== "none" && g.head.borderBottomStyle === "none"
            : r.header.rule === "line" ? g.head.borderBottomColor === r.line : g.head.borderBottomStyle === "none" && g.head.boxShadow === "none"),
        JSON.stringify({ head: g.head, title: g.title }));
    check(`${st}: Filterbereich ${r.filter.bg} mit Schrift ${r.filter.ink}, Slicer-Kästen, Kante ${r.line}`,
        g.panel.backgroundColor === r.filter.bg && g.panel.borderRightColor === r.line && g.panelHead.color === r.filter.ink
        && g.slicer.borderTopColor === r.filter.slicerLine, JSON.stringify({ panel: g.panel, head: g.panelHead, slicer: g.slicer }));
    check(`${st}: Kacheln ${r.tile.style}, Radius ${r.tile.radius} Basis-px, Seitengrund ${r.page}`,
        g.stage.backgroundColor === r.page && g.tile.backgroundColor === r.tile.bg
        && (r.tile.style === "shadow" ? g.tile.boxShadow !== "none" : g.tile.borderTopColor === r.tile.line && g.tile.boxShadow === "none")
        && g.tile.borderTopLeftRadius === `${Math.round(r.tile.radius * 1.5)}px`, JSON.stringify({ stage: g.stage, tile: g.tile }));
    check(`${st}: Fuß ${r.footer.bg} mit Schrift ${r.footer.ink}, Kante ${r.line}`,
        g.footer.backgroundColor === r.footer.bg && g.footer.color === r.footer.ink && g.footer.borderTopColor === r.line, JSON.stringify(g.footer));
}
check("Dunkler Kopf: aktive Seite im dunklen Menü weiß getönt, Schrift navInk", seen.dark.menu.color === "#FFFFFF" && seen.dark.menu.activeColor === "#FFFFFF",
    JSON.stringify(seen.dark.menu));

const failed = checks.filter(x => !x).length;
console.log(`Zonentöne: ${checks.length - failed} von ${checks.length} Prüfungen grün · Screenshots unter ${path.relative(ROOT, OUT)}`);
process.exit(failed ? 1 : 0);
