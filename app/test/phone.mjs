// Browser-Test (Playwright/Chromium) des Handy-Formats: MockupKitchen-Vorlage „Handy · Übersicht“
// (mockup/test/beispiel/mockup-spec-handy.json, mit MockupKitchen 0.9.0 erzeugt) über `dwg mockup import` und
// `dwg app page` in eine Minimal-App, Abfragen per Mini-DAX auf dem Showcase-Datensatz.
// Geprüft: Seite 1080 × 1920 auf die Gerätebreite skaliert (400 px: Faktor 0,37; 1920 px: höchstens 540 px breit),
// Kacheln an den Rechtecken des Mockups, Tab-Leiste unten (aktive Seite in Akzentfarbe), Burger-Menü über der Seite
// (Seiten, gespeicherte Filter, Slicer), gespeicherte Filter als Chips (setzen den Slicer, erneuter Klick hebt auf),
// Ansichten einer Seite (Umschalter, Filter bleiben), Visual-Wechsel je Kachel, Schriftfaktor 2,7 der Visuals.
// Dazu eine Messseite: ChartKitchen-Karte, Balken und P&L in 472 × 261 Seitenpixeln, gemessene Schriftgrößen.
//
//   node app/test/phone.mjs [--out <ordner>]     Screenshots unter app/test/out/phone/ (bzw. --out)
import esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { minimalApp } from "./minimal-app.mjs";
import { importMockup } from "../../mockup/lib/import.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const argOf = k => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : null; };
const OUT = argOf("out") ? path.resolve(argOf("out")) : path.join(HERE, "out", "phone");
const MODEL = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");

if (!["python", "python3", "py"].some(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0)) {
    console.log("  --  Handy-Test übersprungen: Python 3 fehlt (Import nutzt den Konverter des Skills)");
    process.exit(0);
}
const work = path.join(OUT, "work");
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, "harness"), { recursive: true });

// App-Spec aus dem Mockup, dazu eine Messseite (nicht in der Tab-Leiste) mit Kacheln in Kartengröße 472 × 261
const { spec, hints } = importMockup({ input: path.join(ROOT, "mockup", "test", "beispiel", "mockup-spec-handy.json"), modelDir: MODEL });
const card = (id, y, x = 52) => [x, y, 472, 261];
// P&L-Kacheln wie im Showcase (Bindungen und Formatbereich der Templates T01A und T02A)
const SHOWCASE = JSON.parse(fs.readFileSync(path.join(ROOT, "specs", "showcase.json"), "utf8"));
const pnlTile = tpl => { const { id: _id, rect: _rect, ...t } = SHOWCASE.pages.find(p => p.template === tpl).tiles.find(x => x.visual === "pnl"); return t; };
spec.pages.push({
    name: "Messkacheln", width: 1080, height: 1920, tab: false, description: "ChartKitchen und P&L in Kartengröße 472 × 261 mit Faktor 2,7",
    tiles: [
        { id: "mkarte", visual: "chartkitchen", rect: card("mkarte", 284), title: "Umsatz", bindings: { actual: "'Fakten'[Umsatz AC]", plan: "'Fakten'[Umsatz PL bis Ist]" }, objects: { chart: { orientation: "cards" } } },
        { id: "mbalken", visual: "chartkitchen", rect: card("mbalken", 284, 556), title: "Umsatz je Sorte", bindings: { category: "'Produkt'[Sorte]", actual: "'Fakten'[Umsatz AC]", plan: "'Fakten'[Umsatz PL bis Ist]" }, sortBy: { "'Produkt'[Sorte]": "'Produkt'[Sorte Sort]" }, objects: { chart: { orientation: "bars" } } },
        { ...pnlTile("T01A"), id: "mpnl", rect: card("mpnl", 577) },
        { ...pnlTile("T02A"), id: "mpnlbreit", rect: [52, 870, 976, 846] },
    ],
});
fs.writeFileSync(path.join(OUT, "app-spec-handy.json"), JSON.stringify(spec, null, 2) + "\n");
const { app: APP, src: SRC } = await minimalApp(path.join(work, "app"), spec, { connector: "showcase", model: MODEL });
const appFile = fs.readdirSync(path.join(SRC, "dwg", "apps")).find(f => f.endsWith(".ts"));
const withExt = p => [".tsx", ".ts", ""].map(e => p + e).find(f => fs.existsSync(f)) ?? p;
const harnessResolve = {
    name: "harness-resolve",
    setup(build) {
        build.onResolve({ filter: /^@\/hooks\/use-semantic-model-query$/ }, () => ({ path: path.join(HERE, "harness", "mock-minidax.ts") }));
        build.onResolve({ filter: /^@app\// }, a => ({ path: withExt(path.join(SRC, a.path.slice(5))) }));
        build.onResolve({ filter: /^@shell$/ }, () => ({ path: path.join(SRC, "dwg", "apps", appFile) }));
        build.onResolve({ filter: /^@dataset$/ }, () => ({ path: path.join(HERE, "datasets", "showcase.mjs") }));
    },
};
const reactFrom = createRequire(path.join(ROOT, "node_modules", "x.js"));
const singleReact = { name: "single-react", setup(build) { build.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, a => ({ path: reactFrom.resolve(a.path) })); } };
await esbuild.build({
    entryPoints: [path.join(HERE, "harness", "shell-main.tsx")], bundle: true, format: "esm", splitting: true, outdir: path.join(work, "harness"),
    jsx: "automatic", plugins: [singleReact, harnessResolve], define: { "process.env.NODE_ENV": '"production"' }, logLevel: "warning",
});
fs.writeFileSync(path.join(work, "harness", "index.html"),
    '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>dwg Handy · Test</title>' +
    '<style>html,body,#root{margin:0;min-height:100%}body{font-family:Geist,"Segoe UI",system-ui,sans-serif}</style></head>' +
    '<body><div id="root"></div><script type="module" src="shell-main.js"></script></body></html>');

const { chromium } = await import("playwright");
const DIR = path.join(work, "harness");
const server = http.createServer((req, res) => {
    const p = path.join(DIR, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!p.startsWith(DIR) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" });
    fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, r));
const base = `http://localhost:${server.address().port}/index.html`;

const checks = [];
const check = (name, ok, detail = "") => { checks.push(ok); console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` · ${detail}` : ""}`); };
const browser = await chromium.launch();
try {
    const page = await browser.newPage({ viewport: { width: 400, height: 860 }, deviceScaleFactor: 2 });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") { errors.push(m.text()); } });
    const settle = async () => {
        await page.waitForTimeout(250);
        await page.waitForFunction(() => [...document.querySelectorAll("[data-dwg-tile]")].length > 0
            && [...document.querySelectorAll("[data-dwg-tile]")].every(t => t.querySelector("svg") || t.querySelector(".pnl-root") || t.querySelector("[role=alert]") || t.querySelector("[data-dwg-empty]")), null, { timeout: 45000 });
        await page.waitForTimeout(700);
    };
    const shot = name => page.screenshot({ path: path.join(OUT, name), fullPage: true });
    const queries = () => page.evaluate(() => window.__dwgQueries.slice());

    await page.goto(base);
    await settle();
    const info = await page.evaluate(() => {
        const st = document.querySelector("[data-dwg-stage]"), r = st.getBoundingClientRect();
        const tile = id => { const b = document.querySelector(`[data-dwg-tile="${id}"]`).parentElement; return [b.offsetLeft, b.offsetTop, b.offsetWidth, b.offsetHeight]; };
        return { mode: document.querySelector("[data-dwg-shell]").dataset.dwgMode, scale: Number(st.dataset.dwgScale), w: r.width, h: r.height,
            kpi: tile("aleo22j"), bars: tile("ukvth3o"), topbar: !!document.querySelector("[data-dwg-topbar]"), title: document.querySelector("[data-dwg-title]").textContent };
    });
    check("Handy-Modus, Seite 1080 Seitenpixel auf 400 px skaliert", info.mode === "phone" && Math.abs(info.scale - 400 / 1080) < 0.002 && Math.round(info.w) === 400 && Math.round(info.h) === Math.round(1920 * 400 / 1080),
        `Faktor ${info.scale}, ${Math.round(info.w)} × ${Math.round(info.h)} px`);
    check("Kacheln an den Rechtecken des Mockups (Karte 472 × 245 mit Chip-Zeile)", info.kpi.join() === "52,284,472,245" && info.bars.join() === "52,1313,976,403", `Karte ${info.kpi.join(", ")}`);
    check("keine Kopfleiste des Querformats, Seitentitel im Handy-Kopf", !info.topbar && info.title === "Übersicht");
    const tabs = await page.$$eval("[data-dwg-tabbar] a", els => els.map(a => ({ id: a.dataset.dwgTab, on: a.getAttribute("aria-current") === "page", color: getComputedStyle(a).color })));
    check("Tab-Leiste mit drei Seiten, Messseite nur im Menü, aktive Seite in der dunklen Akzentstufe (#A14720)", tabs.map(t => t.id).join() === "ubersicht,verlauf,produkte" && tabs[0].on && tabs[0].color === "rgb(161, 71, 32)",
        tabs.map(t => `${t.id}${t.on ? "*" : ""}`).join(" "));
    await shot("phone-400-uebersicht.png");

    // gespeicherter Filter: setzt den Slicer Sorte, Abfragen mit Helles Lager, erneuter Klick hebt auf
    let before = (await queries()).length;
    await page.click('[data-dwg-saved-filters] [data-dwg-saved="Helles Lager"]');
    await settle();
    let q = (await queries()).slice(before);
    const pressed = await page.$eval('[data-dwg-saved-filters] [data-dwg-saved="Helles Lager"]', b => b.getAttribute("aria-pressed"));
    check("gespeicherter Filter „Helles Lager“ wirkt auf alle Kacheln", pressed === "true" && q.length >= 6 && q.every(x => x.includes('"Helles Lager"')), `${q.length} Abfragen`);
    await shot("phone-400-gespeicherter-filter.png");
    await page.click('[data-dwg-saved-filters] [data-dwg-saved="Helles Lager"]');
    await settle();
    check("erneuter Klick hebt ihn auf", await page.$eval('[data-dwg-saved-filters] [data-dwg-saved="Helles Lager"]', b => b.getAttribute("aria-pressed")) === "false");

    // Burger: Seiten (ohne Ansichten), gespeicherte Filter, Slicer; Esc schließt, Fokus zurück auf den Knopf
    await page.click("[data-dwg-burger-toggle]");
    await page.waitForSelector('[data-dwg-burger="open"]');
    const burger = await page.evaluate(() => ({
        pages: [...document.querySelectorAll("[data-dwg-burger-pages] a")].map(a => a.textContent.trim()),
        saved: [...document.querySelectorAll('[data-dwg-burger] [data-dwg-saved]')].map(b => b.textContent.trim()),
        slicers: [...document.querySelectorAll("[data-dwg-burger] [data-dwg-slicer]")].map(f => f.dataset.dwgSlicer),
        w: document.getElementById("dwg-burger").getBoundingClientRect().width,
    }));
    check("Burger-Menü über der Seite: alle Seiten, gespeicherte Filter, Slicer", burger.pages.join("|") === "Übersicht|Verlauf|Produkte|Messkacheln" && burger.saved.length === 2 && burger.slicers.join() === "Jahr,Sorte",
        `${burger.pages.length} Seiten, ${Math.round(burger.w)} px breit`);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, "phone-400-burger.png") });
    await page.keyboard.press("Escape");
    check("Esc schließt das Menü, Fokus auf dem Burger-Knopf", await page.evaluate(() => document.querySelector("[data-dwg-burger]").dataset.dwgBurger === "closed" && document.activeElement?.hasAttribute("data-dwg-burger-toggle")));

    // Filterzustand auf der Seite: Slicer im Burger wählen und schließen. Zähler am Burger-Knopf (Slicer, die von der
    // Vorgabe abweichen) mit zugänglichem Namen, aktive Slicer als Chips mit × in der Chip-Zeile, bleibt beim Tabwechsel
    const phoneFilters = () => page.evaluate(() => ({
        count: document.querySelector("[data-dwg-burger-toggle] [data-dwg-burger-count]")?.textContent ?? "",
        label: document.querySelector("[data-dwg-burger-toggle]").getAttribute("aria-label"),
        chips: [...document.querySelectorAll("[data-dwg-phone-chips] [data-dwg-filter-chip]")].map(e => e.textContent.replace("×", "").trim()),
        remove: [...document.querySelectorAll("[data-dwg-phone-chips] [data-dwg-chip-remove]")].map(e => e.getAttribute("aria-label")),
    }));
    const start = await phoneFilters();
    check("ohne Abweichung: kein Zähler am Burger, Vorgabe Jahr 2026 als Chip", start.count === "" && !/aktiv/.test(start.label) && start.chips.join("|") === "Jahr: 2026", JSON.stringify(start));
    await page.click("[data-dwg-burger-toggle]");
    await page.waitForSelector('[data-dwg-burger="open"]');
    await page.click('[data-dwg-burger] [data-dwg-slicer="Sorte"] button[data-value="Dunkles Lager"]');
    await page.keyboard.press("Escape");
    await settle();
    const picked = await phoneFilters();
    check("nach Slicer-Wahl im Burger: Zähler 1 mit Namen „Filter, 1 aktiv“", picked.count === "1" && picked.label.includes("Filter, 1 aktiv"), `${picked.count} · ${picked.label}`);
    check("aktive Slicer als Chips mit × in der Chip-Zeile", picked.chips.join("|") === "Jahr: 2026|Sorte: Dunkles Lager" && picked.remove.join("|") === "Filter Jahr: 2026 entfernen|Filter Sorte: Dunkles Lager entfernen",
        picked.chips.join(" | "));
    await shot("phone-400-filterzustand.png");
    await page.click('[data-dwg-tab="produkte"]');
    await settle();
    const moved = await phoneFilters();
    check("nach Tabwechsel bleiben Zähler und Chips", moved.count === "1" && moved.chips.join("|") === "Jahr: 2026|Sorte: Dunkles Lager", JSON.stringify(moved));
    before = (await queries()).length;
    await page.click(`[data-dwg-phone-chips] [data-dwg-chip-remove="'Produkt'[Sorte]"]`);
    await settle();
    q = (await queries()).slice(before);
    const cleared = await phoneFilters();
    check("× am Chip hebt den Filter auf: Abfragen ohne Sorte, Zähler weg", q.length > 0 && q.every(x => !x.includes('"Dunkles Lager"')) && cleared.count === "" && cleared.chips.join("|") === "Jahr: 2026",
        `${q.length} Abfragen, ${JSON.stringify(cleared)}`);
    await page.click('[data-dwg-tab="ubersicht"]');
    await settle();

    // Visual-Wechsel an „Top 5“: Balken → Tabelle, neue Abfrage nur für diese Kachel
    before = (await queries()).length;
    await page.click('[data-dwg-variants="ukvth3o"] [data-dwg-variant="Tabelle"]');
    await settle();
    q = (await queries()).slice(before);
    const vix = await page.$eval('[data-dwg-tile="ukvth3o"]', el => el.parentElement.dataset.dwgVariantIndex);
    check("Visual-Wechsel: Kachel zeigt die Tabelle, eine Abfrage", vix === "1" && q.length === 1, `${q.length} Abfrage(n)`);
    await shot("phone-400-visualwechsel.png");

    // Ansichten: Verlauf → Tabelle, Slicer-Auswahl bleibt (gespeicherter Filter vorher setzen)
    await page.click('[data-dwg-tab="verlauf"]');
    await settle();
    await page.click('[data-dwg-saved-filters] [data-dwg-saved="Lager"]');
    await settle();
    before = (await queries()).length;
    await page.click('[data-dwg-views] [data-dwg-view="Tabelle"]');
    await settle();
    q = (await queries()).slice(before);
    const view = await page.evaluate(() => ({ hash: location.hash, tabOn: document.querySelector('[data-dwg-tab="verlauf"]').getAttribute("aria-current"),
        lager: document.querySelector('[data-dwg-saved-filters] [data-dwg-saved="Lager"]').getAttribute("aria-pressed") }));
    check("Ansicht „Tabelle“: eigene Seite, Tab „Verlauf“ bleibt aktiv, Filter bleibt", view.tabOn === "page" && view.lager === "true" && q.length === 2 && q.every(x => x.includes('"Dunkles Lager"')),
        `${view.hash}, ${q.length} Abfragen`);
    await shot("phone-400-ansicht-tabelle.png");
    await page.click('[data-dwg-saved-filters] [data-dwg-saved="Lager"]');

    // Messseite: Schriftfaktor 2,7 und gemessene Schriftgrößen in Bildschirmpixeln
    await page.evaluate(() => { location.hash = "#messkacheln"; });
    await settle();
    await page.waitForTimeout(800);
    const fonts = await page.evaluate(() => {
        const out = {};
        for (const el of document.querySelectorAll("[data-dwg-tile]")) {
            const sizes = [];
            for (const n of el.querySelectorAll("text, tspan, td, th, span, div")) {
                if (!n.textContent.trim() || n.children.length && n.tagName !== "text") { continue; }
                const r = n.getBoundingClientRect();
                if (!r.width || !r.height) { continue; }
                const page = parseFloat(getComputedStyle(n).fontSize);
                const scale = el.getBoundingClientRect().width / el.offsetWidth;
                sizes.push(Math.round(page * scale * 10) / 10);
            }
            sizes.sort((a, b) => a - b);
            const tile = el.parentElement;
            out[el.dataset.dwgTile] = { n: sizes.length, min: sizes[0], median: sizes[Math.floor(sizes.length / 2)], max: sizes[sizes.length - 1],
                rect: [tile.offsetWidth, tile.offsetHeight], overflow: el.querySelector(".pnl-root") ? el.querySelector(".pnl-root").scrollHeight - el.querySelector(".pnl-root").clientHeight : null,
                alert: el.querySelector("[role=alert]")?.textContent ?? "" };
        }
        return out;
    });
    fs.writeFileSync(path.join(OUT, "schriftgroessen-400.json"), JSON.stringify(fonts, null, 2) + "\n");
    for (const [id, f] of Object.entries(fonts)) {
        console.log(`       ${id}: ${f.rect.join(" × ")} Seitenpixel, Schrift auf dem Gerät ${f.min} bis ${f.max} px (Median ${f.median}, ${f.n} Texte)${f.overflow ? `, P&L läuft ${f.overflow} px über` : ""}${f.alert ? `, Meldung: ${f.alert}` : ""}`);
    }
    check("Messseite: alle vier Visuals zeichnen", Object.values(fonts).every(f => f.n > 0 && !f.alert));
    check("P&L im Handy-Format ohne maximize: Text auf dem Gerät ≥ 7 px (Median)", fonts.mpnl.median >= 7 && fonts.mpnlbreit.median >= 7, `klein ${fonts.mpnl.median} px, breit ${fonts.mpnlbreit.median} px`);
    check("ChartKitchen mit Faktor 2,7: Beschriftung auf dem Gerät um 10 px (Median ≥ 9, kleinste ≥ 7,5)", fonts.mkarte.median >= 9 && fonts.mbalken.median >= 9 && fonts.mkarte.min >= 7.5 && fonts.mbalken.min >= 7.5, `Karte ab ${fonts.mkarte.min} px, Balken Median ${fonts.mbalken.median} px`);
    await shot("phone-400-messkacheln.png");

    // 1920 px: Handy-Seite mittig, höchstens 540 px breit
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => { location.hash = "#ubersicht"; });
    await settle();
    const wide = await page.evaluate(() => { const r = document.querySelector("[data-dwg-stage]").getBoundingClientRect(); return { w: r.width, left: r.left, scale: Number(document.querySelector("[data-dwg-stage]").dataset.dwgScale) }; });
    check("1920 px: Seite mittig, 540 px breit", Math.round(wide.w) === 540 && Math.abs(wide.left - (1920 - 540) / 2) < 2, `Faktor ${wide.scale}, links ${Math.round(wide.left)}`);
    await page.screenshot({ path: path.join(OUT, "phone-1920-uebersicht.png") });

    check("keine Seitenfehler", errors.length === 0, errors.slice(0, 3).join(" | "));
    console.log(`  Hinweise aus dem Import: ${hints.length}`);
} finally {
    await browser.close();
    server.close();
}
const failed = checks.filter(x => !x).length;
console.log(`phone: ${checks.length - failed} von ${checks.length} grün${failed ? `, ${failed} FEHLER` : ""} · Screenshots: ${path.relative(ROOT, OUT)}`);
process.exit(failed ? 1 : 0);
