// Browser-Test (Playwright/Chromium) des App-Rahmens DwgShell: Filter-Panel (Slicer mit Werten per DAX),
// Navigation (Gruppen, Seiten mit Template-Kennung), Erklärtext, Slicer und Querfilter gemeinsam per TREATAS,
// Abfragen nur bei Filterwechsel bzw. für die neue Seite, Zurücksetzen, Dark Mode, schmales Fenster.
// Auflösungsmodus: Seite in Full HD bzw. HD als Ganzes skaliert, Visuals rechnen in Seitenpixeln; Zonen nach dem
// Pixelraster (layout/pixelgrid.mjs); Kopfleiste bleibt beim Scrollen stehen; Kopfzeilen der Visuals per Schalter ohne Abfrage.
// Erzeugt die Test-Spec (rahmen-spec.json) mit `dwg app page` in eine Minimal-App unter out/shell/app und
// beantwortet die Abfragen per Mini-DAX auf synthetischen Daten (datasets/rahmen.mjs).
//
//   node app/test/shell.mjs        Screenshots unter app/test/out/shell/
import esbuild from "esbuild";
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateAppPages } from "../lib/app.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(HERE, "out", "shell");
const APP = path.join(OUT, "app");
const SRC = path.join(APP, "packages", "frontend", "src");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "harness"), { recursive: true });

// Minimal-App und Seiten aus der Test-Spec, Felder gegen das TMDL des Demo-Modells
fs.mkdirSync(path.join(APP, "rayfin"), { recursive: true });
fs.mkdirSync(path.join(SRC, "hooks"), { recursive: true });
fs.writeFileSync(path.join(SRC, "hooks", "use-semantic-model-query.ts"), "");
fs.writeFileSync(path.join(APP, "rayfin", "rayfin.yml"), "connectors:\n  - name: test\n    type: fabric-semanticmodel\n");
const spec = JSON.parse(fs.readFileSync(path.join(HERE, "rahmen-spec.json"), "utf8"));
const gen = await generateAppPages({ appDir: APP, spec, connector: "test", model: path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel") });

const withExt = p => [".tsx", ".ts", ""].map(e => p + e).find(f => fs.existsSync(f)) ?? p;
const harnessResolve = {
    name: "harness-resolve",
    setup(build) {
        build.onResolve({ filter: /^@\/hooks\/use-semantic-model-query$/ }, () => ({ path: path.join(HERE, "harness", "mock-minidax.ts") }));
        build.onResolve({ filter: /^@app\// }, a => ({ path: withExt(path.join(SRC, a.path.slice(5))) }));
        build.onResolve({ filter: /^@shell$/ }, () => ({ path: withExt(path.join(SRC, "dwg", "apps", gen.app)) }));
        build.onResolve({ filter: /^@dataset$/ }, () => ({ path: path.join(HERE, "datasets", "rahmen.mjs") }));
    },
};
const reactFrom = createRequire(path.join(HERE, "..", "..", "node_modules", "x.js"));
const singleReact = {
    name: "single-react",
    setup(build) { build.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, a => ({ path: reactFrom.resolve(a.path) })); },
};
await esbuild.build({
    entryPoints: [path.join(HERE, "harness", "shell-main.tsx")],
    bundle: true, format: "esm", splitting: true, outdir: path.join(OUT, "harness"),
    jsx: "automatic", plugins: [singleReact, harnessResolve],
    define: { "process.env.NODE_ENV": '"production"' }, logLevel: "warning",
});
fs.writeFileSync(path.join(OUT, "harness", "index.html"),
    '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>dwg Rahmen · Test</title>' +
    '<style>html,body,#root{margin:0;height:100%}body{font-family:Geist,"Segoe UI",system-ui,sans-serif}</style></head>' +
    '<body><div id="root"></div><script type="module" src="shell-main.js"></script></body></html>');

let chromium;
try { ({ chromium } = await import("playwright")); } catch {
    ({ chromium } = createRequire(path.join(execSync("npm root -g").toString().trim(), "x.js"))("playwright"));
}
const DIR = path.join(OUT, "harness");
const server = http.createServer((req, res) => {
    const p = path.join(DIR, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!p.startsWith(DIR) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" });
    fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, r));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error") { errors.push(m.text()); } });
const checks = [];
const check = (name, ok, detail = "") => { checks.push(ok); console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` · ${detail}` : ""}`); };

const queries = () => page.evaluate(() => window.__dwgQueries.slice());
const isTile = q => q.includes('"actual"');
let seen = 0;
/** neue Abfragen seit dem letzten Aufruf */
const fresh = async () => { const all = await queries(); const out = all.slice(seen); seen = all.length; return out; };
const settle = async () => {
    await page.waitForTimeout(300);
    await page.waitForFunction(() => [...document.querySelectorAll("[data-dwg-tile]")].length > 0
        && [...document.querySelectorAll("[data-dwg-tile]")].every(t => t.querySelector("svg") || t.querySelector("[role=alert]") || t.querySelector("[data-dwg-empty]")), null, { timeout: 30000 });
    await page.waitForTimeout(600);
};
const tileIds = () => page.$$eval("[data-dwg-tile]", els => els.map(e => e.dataset.dwgTile));
const tileTexts = () => page.$$eval("[data-dwg-tile]", els => Object.fromEntries(els.map(e => [e.dataset.dwgTile, e.textContent])));
const pressed = label => page.$$eval(`[data-dwg-slicer="${label}"] button[aria-pressed=true]`, els => els.map(e => e.textContent.trim()));
const slicerButton = (label, value) => `[data-dwg-slicer="${label}"] button[data-value="${value}"]`;
const noAlerts = async () => !(await page.$("[data-dwg-tile] [role=alert], [data-dwg-slicer] [role=alert]"));

await page.goto(`http://localhost:${server.address().port}/index.html`);
await page.waitForSelector(slicerButton("Jahr", "2026"), { timeout: 30000 });
await settle();

// 1. Aufbau: Kopfleiste in einer Zeile, Seitenmenü (☰) als Popup mit allen Seiten nach Gruppen
const bar = await page.evaluate(() => ({ h: document.querySelector("[data-dwg-topbar]").offsetHeight,
    current: document.querySelector("[data-dwg-current]").textContent, menu: !!document.querySelector("[data-dwg-menu]"),
    toggle: (b => ({ expanded: b.getAttribute("aria-expanded"), controls: b.getAttribute("aria-controls"), label: b.getAttribute("aria-label") }))(document.querySelector("[data-dwg-menu-toggle]")) }));
check("Kopfleiste einzeilig, aktuelle Seite mit Gruppe und Position", bar.h < 70 && bar.current.includes("ChartKitchen · Zeitverlauf") && bar.current.includes("C03") && bar.current.includes("1/3") && !bar.menu,
    `${bar.h} px · ${bar.current}`);
check("☰ mit ARIA (aria-expanded, aria-controls, Beschriftung)", bar.toggle.expanded === "false" && bar.toggle.controls === "dwg-page-menu" && /öffnen/.test(bar.toggle.label), JSON.stringify(bar.toggle));
await page.focus("[data-dwg-menu-toggle]");
await page.keyboard.press("Enter");
await page.waitForSelector("[data-dwg-menu]");
const groups = await page.$$eval("[data-dwg-nav-group]", els => els.map(e => e.textContent.trim()));
check("Seitenmenü zeigt die Gruppen", groups.join("|") === "ChartKitchen · Zeitverlauf|ChartKitchen · Struktur", groups.join(" | "));
const pagesNav = await page.$$eval("nav[aria-label=Seiten] section:first-of-type a", els => els.map(e => e.textContent.trim()));
check("Seiten der Gruppe mit Template-Kennung", pagesNav.length === 2 && pagesNav[0].startsWith("C03") && pagesNav[1].startsWith("C05"), pagesNav.join(" | "));
const menuState = await page.evaluate(() => ({ focus: document.activeElement?.getAttribute("aria-label"), expanded: document.querySelector("[data-dwg-menu-toggle]").getAttribute("aria-expanded"),
    current: document.querySelector("nav[aria-label=Seiten] [aria-current=page]")?.textContent }));
check("Menü offen: Fokus im Suchfeld, aktuelle Seite markiert", menuState.focus === "Seite suchen" && menuState.expanded === "true" && menuState.current?.startsWith("C03"), JSON.stringify(menuState));
await page.keyboard.type("brück");
const found = await page.$$eval("nav[aria-label=Seiten] a", els => els.map(e => e.textContent.trim()));
check("Suche filtert die Seiten", found.length === 1 && found[0].startsWith("C05"), found.join(" | "));
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
check("Esc schließt das Menü, Fokus zurück auf ☰",
    !(await page.$("[data-dwg-menu]")) && (await page.evaluate(() => document.activeElement?.hasAttribute("data-dwg-menu-toggle"))));
await page.click("[data-dwg-current]");
await page.waitForSelector("[data-dwg-menu]");
await page.mouse.click(800, 700);
await page.waitForTimeout(200);
check("Klick neben das Menü schließt es", !(await page.$("[data-dwg-menu]")));
const heading = await page.$eval("[data-dwg-title]", e => e.textContent);
check("Seitentitel mit Kennung", heading === "C03 Säulen im Zeitverlauf", heading);
const desc = await page.$eval("[data-dwg-description]", e => e.textContent).catch(() => "");
check("Erklärtext sichtbar", desc.startsWith("Wie entwickelt sich der Umsatz"));
check("Seite ohne feste Filter zeigt keine Filter-Chips", (await page.$$("[data-dwg-fixed-filter]")).length === 0);
const years = await page.$$eval('[data-dwg-slicer="Jahr"] button[data-value]', els => els.map(e => e.textContent.trim()));
const countries = await page.$$eval('[data-dwg-slicer="Land"] button[data-value]', els => els.map(e => e.textContent.trim()));
check("Slicer-Werte kommen aus dem Modell", years.join(",") === "2025,2026" && countries.length === 6, `Jahr ${years.join(", ")} · Land ${countries.length} Werte`);
check("leere Werte im Slicer ausgeblendet", !(await page.$(slicerButton("Land", "null"))));
await page.click("[data-dwg-toggle=empty]");
await page.waitForTimeout(200);
check("„Leere Werte zeigen“ blendet (leer) ein", (await page.$eval(slicerButton("Land", "null"), e => e.textContent).catch(() => "")) === "(leer)");
await page.click("[data-dwg-toggle=empty]");
check("Startauswahl Jahr 2026, Land alle", (await pressed("Jahr")).join() === "2026" && (await pressed("Land")).join() === "Alle");
const q0 = await fresh();
const ids = await tileIds();
check("eine Abfrage je Kachel plus eine je Slicer", q0.filter(isTile).length === ids.length && q0.filter(q => !isTile(q)).length === 2,
    `${q0.filter(isTile).length} Kacheln, ${q0.filter(q => !isTile(q)).length} Slicer`);
check("Kachelabfragen tragen den Jahres-Slicer", q0.filter(isTile).every(q => q.includes("TREATAS({2026}, 'Calender'[Year])")));
const box = await page.evaluate(() => {
    const aside = document.querySelector("aside[aria-label=Filter]").getBoundingClientRect();
    const tiles = [...document.querySelectorAll("[data-dwg-tile]")].map(t => t.closest("section").getBoundingClientRect());
    return { asideRight: aside.right, asideWidth: aside.width, tileLeft: Math.min(...tiles.map(t => t.left)) };
});
const stage = await page.evaluate(() => {
    const st = document.querySelector("[data-dwg-stage]");
    const sec = document.querySelector('[data-dwg-tile="monat"]').closest("section");
    const svg = document.querySelector('[data-dwg-tile="monat"] svg');
    return {
        mode: document.querySelector("[data-dwg-shell]").dataset.dwgMode, scale: Number(st?.dataset.dwgScale), stageW: st?.offsetWidth,
        tile: [sec.offsetLeft, sec.offsetTop, sec.offsetWidth, sec.offsetHeight], tileShown: sec.getBoundingClientRect().width,
        svgW: svg?.width.baseVal.value ?? 0,
    };
});
const s0 = 1600 / 1920;
check("Full HD: Bühne 1920 px, als Ganzes skaliert", stage.mode === "fullhd" && stage.stageW === 1920 && Math.abs(stage.scale - s0) < 0.002, `Faktor ${stage.scale}`);
check("Kachel liegt auf dem Raster (Spec-Rechteck in Seitenpixeln)", stage.tile.join() === "327,123,1566,438", stage.tile.join(", "));
check("Visual rechnet in Seitenpixeln, angezeigt skaliert", stage.svgW > 1500 && Math.abs(stage.tileShown / stage.tile[2] - s0) < 0.01, `SVG ${stage.svgW} px, angezeigt ${Math.round(stage.tileShown)} px`);
check("Filter-Panel links, Kacheln rechts davon", box.tileLeft > box.asideRight && Math.abs(box.asideWidth - 300 * s0) < 1, `Panel ${Math.round(box.asideWidth)} px, Kacheln ab ${Math.round(box.tileLeft)} px`);
const titleShown = await page.$eval('[data-dwg-tile="monat"]', el => el.textContent.includes("Umsatz"));
check("Kopfzeilen der Visuals sind aus (Spec-Standard)", (await page.$eval("[data-dwg-toggle=headers]", e => e.getAttribute("aria-pressed"))) === "false");
void titleShown;
check("keine Kachel und kein Slicer meldet einen Fehler", await noAlerts());
await page.screenshot({ path: path.join(OUT, "1-shell.png"), fullPage: true });

// 2. Slicer: Land Germany, dann Jahr 2025
let before = await tileTexts();
await page.click(slicerButton("Land", "Germany"));
await settle();
let q = await fresh();
check("Slicer-Wechsel fragt jede Kachel genau einmal neu ab, Slicer-Werte nicht", q.length === ids.length && q.every(isTile), `${q.length} neue Abfragen`);
check("neue Abfragen tragen beide Slicer", q.every(x => x.includes(`TREATAS({"Germany"}, 'Sales Demo'[Country])`) && x.includes("TREATAS({2026}, 'Calender'[Year])")));
let after = await tileTexts();
check("Kacheln zeigen gefilterte Werte", ids.every(id => after[id] !== before[id]));
await page.click(slicerButton("Land", "Austria"));
await settle();
q = await fresh();
check("Mehrfachauswahl: zwei Länder in einer TREATAS-Liste", q.length === ids.length && q.every(x => x.includes(`TREATAS({"Germany", "Austria"}, 'Sales Demo'[Country])`)));
await page.click(slicerButton("Jahr", "2025"));
await settle();
q = await fresh();
check("Einfachauswahl: Jahr 2025 ersetzt 2026", q.length === ids.length && q.every(x => x.includes("TREATAS({2025}, 'Calender'[Year])") && !x.includes("{2026}")));
check("Slicer zeigen die Auswahl", (await pressed("Jahr")).join() === "2025" && (await pressed("Land")).length === 2);

// 3. Querfilter per Klick zusammen mit den Slicern
const pt = await page.$$eval('[data-dwg-tile="monat"] g.icd-cat', (els) => {
    const g = els[2];
    if (!g) { return null; }
    for (const r of [...g.querySelectorAll("rect")].sort((a, b) => b.getBBox().height * b.getBBox().width - a.getBBox().height * a.getBBox().width)) {
        const b = r.getBoundingClientRect();
        const x = b.x + b.width / 2, y = b.y + b.height / 2;
        if (b.width > 2 && b.height > 2 && g.contains(document.elementFromPoint(x, y))) { return { x, y }; }
    }
    return null;
}, null);
check("Monat in der Kachel ist klickbar", pt !== null);
if (pt) { await page.mouse.click(pt.x, pt.y); }
await settle();
q = await fresh();
check("Querfilter fragt nur die anderen Kacheln neu ab", q.length === ids.length - 1, `${q.length} neue Abfragen`);
check("Querfilter und Slicer gelten gemeinsam", q.length > 0 && q.every(x => x.includes(`TREATAS({"Mär"}, 'Calender'[Month Name Short])`)
    && x.includes("TREATAS({2025}, 'Calender'[Year])") && x.includes(`'Sales Demo'[Country]`)));
const chip = await page.$eval("button[title='Filter aufheben']", el => el.textContent).catch(() => "");
check("Filter-Chip erscheint", chip.includes("Mär"), chip.trim());
check("keine Fehler nach dem Filtern", await noAlerts());
await page.screenshot({ path: path.join(OUT, "2-filter.png"), fullPage: true });

// 4. Zurücksetzen
if (chip) { await page.click("button[title='Filter aufheben']"); }
await settle();
await fresh();
await page.click("aside[aria-label=Filter] >> text=Zurücksetzen");
await settle();
q = await fresh();
check("Zurücksetzen: Startauswahl, jede Kachel einmal neu", q.length === ids.length && q.every(x => x.includes("TREATAS({2026}, 'Calender'[Year])") && !x.includes("'Sales Demo'[Country])")),
    `${q.length} neue Abfragen`);
check("Zurücksetzen ist danach inaktiv",
    await page.$$eval("aside[aria-label=Filter] button", els => els.some(e => e.textContent === "Zurücksetzen" && e.disabled)));

// 4b. Leerzustand: Jahr 2026 und Land Poland (Poland hat nur 2025) ergibt null Zeilen. Die Kachel zeichnet das Visual
// nicht (keine Landing Page „noch keine Daten, Felder im Bearbeitungsmodus“), sondern einen Satz für Leser und
// „Filter zurücksetzen“ (Slicer auf die Vorgabe, Querfilter weg)
await page.click(slicerButton("Land", "Poland"));
await settle();
await fresh();
const empty = await page.evaluate(() => [...document.querySelectorAll("[data-dwg-tile]")].map(t => ({ id: t.dataset.dwgTile,
    text: t.querySelector("[data-dwg-empty]")?.textContent ?? "", all: t.textContent, svg: !!t.querySelector("svg"), reset: !!t.querySelector("[data-dwg-empty] button") })));
check("null Zeilen: jede Kachel zeigt „Keine Daten für die aktuelle Auswahl“ und „Filter zurücksetzen“",
    empty.length === ids.length && empty.every(e => e.text.includes("Keine Daten für die aktuelle Auswahl") && e.text.includes("Filter zurücksetzen") && e.reset), JSON.stringify(empty.map(e => e.text)));
check("null Zeilen: kein Visual, kein Text der Landing Page im DOM",
    empty.every(e => !e.svg && !/no data yet|noch keine Daten|Bearbeitungsmodus|edit mode/i.test(e.all)), JSON.stringify(empty.map(e => ({ id: e.id, svg: e.svg }))));
check("Leerzustand ist kein Fehler", await noAlerts());
await page.screenshot({ path: path.join(OUT, "4c-leer.png"), fullPage: true });
await page.click("[data-dwg-tile] [data-dwg-empty] button");
await settle();
q = await fresh();
check("„Filter zurücksetzen“ in der Kachel: Vorgabe Jahr 2026, ohne Land, Visuals wieder da",
    q.length === ids.length && q.every(x => x.includes("TREATAS({2026}, 'Calender'[Year])") && !x.includes("'Sales Demo'[Country])"))
    && (await pressed("Land")).join() === "Alle" && !(await page.$("[data-dwg-empty]")) && (await page.$$eval("[data-dwg-tile] svg", els => els.length)) > 0,
    `${q.length} neue Abfragen`);

// 5. Seitenwechsel: nur die neue Seite fragt ab, Slicer bleiben
await page.click(slicerButton("Land", "Germany"));
await settle();
await fresh();
await page.click("[data-dwg-menu-toggle]");
await page.click("nav[aria-label=Seiten] >> text=Abweichung nach Land");
await settle();
check("Auswahl im Menü schließt es", !(await page.$("[data-dwg-menu]")));
q = await fresh();
const ids2 = await tileIds();
check("Seitenwechsel fragt nur die Kacheln der neuen Seite ab", ids2.join() === "laender" && q.length === 1, `${q.length} Abfragen, Kacheln ${ids2.join(", ")}`);
check("Slicer gelten auch auf der neuen Seite", q.every(x => x.includes(`TREATAS({"Germany"}, 'Sales Demo'[Country])`)));
check("Link und Titel der neuen Seite", (await page.evaluate(() => location.hash)) === "#c07" && (await page.$eval("[data-dwg-title]", e => e.textContent)) === "C07 Abweichung nach Land");
// fester Seitenfilter (Spec) als Chip im Seitenkopf, nicht über den Kacheln; Seite 1 ohne feste Filter hat keinen
const chips = await page.$$eval("[data-dwg-fixed-filter]", els => els.map(e => ({ text: e.textContent.trim(), head: !!e.parentElement.parentElement.querySelector("[data-dwg-title]"),tile: !!e.closest("section") })));
check("fester Filter als Chip im Seitenkopf", chips.length === 1 && chips[0].text === "Year: 2025, 2026" && chips[0].head && !chips[0].tile, JSON.stringify(chips));
check("fester Filter und Slicer gelten zusammen (Schnittmenge)", q.every(x => x.includes("TREATAS({2026}, 'Calender'[Year])")));
await page.screenshot({ path: path.join(OUT, "3-seite.png"), fullPage: true });
const steps = await page.evaluate(() => ({ prev: document.querySelector("[data-dwg-step=prev]")?.getAttribute("aria-label"), next: document.querySelector("[data-dwg-step=next]")?.getAttribute("aria-label") }));
check("Pfeile vorige/nächste Seite mit Beschriftung", steps.prev === "Vorige Seite: C05 Brücke über die Monate" && steps.next === undefined, JSON.stringify(steps));
await page.click("[data-dwg-step=prev]");
await settle();
await fresh();
check("‹ geht zur vorigen Seite", (await page.$eval("[data-dwg-title]", e => e.textContent)) === "C05 Brücke über die Monate");
await page.click("[data-dwg-menu-toggle]");
await page.waitForSelector("[data-dwg-menu]");
await page.screenshot({ path: path.join(OUT, "3b-seitenmenue.png") });
await page.keyboard.press("Escape");
await page.goto(`http://localhost:${server.address().port}/index.html#c05`);
await page.waitForSelector(slicerButton("Jahr", "2026"), { timeout: 30000 });
await settle();
check("Link #c05 öffnet die Seite", (await page.$eval("[data-dwg-title]", e => e.textContent)) === "C05 Brücke über die Monate");
seen = (await queries()).length;

// 6. Auflösung, Kopfzeilen, sticky Kopf: keine neuen Abfragen
const textOf = () => page.$eval('[data-dwg-tile="bruecke"]', el => el.textContent);
const withoutHeader = await textOf();
await page.click("[data-dwg-toggle=headers]");
await page.waitForTimeout(600);
const withHeader = await textOf();
check("Kopfzeilen an: Titelblock erscheint im Visual", withHeader.length > withoutHeader.length && withHeader.includes("Umsatz"), `${withoutHeader.length} → ${withHeader.length} Zeichen`);
await page.click("[data-dwg-toggle=headers]");
await page.waitForTimeout(400);
await page.click("[data-dwg-resolution=hd]");
await page.waitForTimeout(800);
const hd = await page.evaluate(() => {
    const st = document.querySelector("[data-dwg-stage]");
    const sec = document.querySelector('[data-dwg-tile="bruecke"]').closest("section");
    return { mode: document.querySelector("[data-dwg-shell]").dataset.dwgMode, stageW: st?.offsetWidth, tileW: sec.offsetWidth, scale: Number(st?.dataset.dwgScale) };
});
check("HD: Bühne 1280 px, Kachel 2/3 so breit, größer skaliert", hd.mode === "hd" && hd.stageW === 1280 && hd.tileW === 1044 && Math.abs(hd.scale - 1600 / 1280) < 0.002, `Kachel ${hd.tileW} px, Faktor ${hd.scale}`);
await page.screenshot({ path: path.join(OUT, "4a-hd.png"), fullPage: true });
await page.click("[data-dwg-resolution=responsive]");
await page.waitForTimeout(800);
check("Fließend: keine Bühne, Kacheln skalieren", (await page.$("[data-dwg-stage]")) === null && (await page.$eval("[data-dwg-shell]", e => e.dataset.dwgMode)) === "responsive");
await page.screenshot({ path: path.join(OUT, "4b-fliessend.png"), fullPage: true });
await page.click("[data-dwg-resolution=fullhd]");
await page.waitForTimeout(800);
await page.setViewportSize({ width: 1600, height: 450 }); // niedriger als die kleinste eingepasste Bühne: die Seite scrollt
await page.mouse.wheel(0, 400);
await page.waitForTimeout(300);
const sticky = await page.$eval("[data-dwg-topbar]", e => Math.round(e.getBoundingClientRect().top));
check("Kopfleiste bleibt beim Scrollen stehen", sticky === 0 && (await page.evaluate(() => window.scrollY)) > 0, `top ${sticky} px`);
await page.evaluate(() => window.scrollTo(0, 0));
await page.setViewportSize({ width: 1000, height: 900 });
await page.waitForTimeout(800);
const minScale = await page.evaluate(() => ({ scale: Number(document.querySelector("[data-dwg-stage]")?.dataset.dwgScale), scroll: document.querySelector("[data-dwg-body]").scrollWidth }));
check("unter 1152 px: Mindestfaktor, waagerecht scrollen", Math.abs(minScale.scale - 0.6) < 0.001 && minScale.scroll >= 1152, `Faktor ${minScale.scale}, Breite ${minScale.scroll} px`);
await page.setViewportSize({ width: 1600, height: 1100 });
await page.waitForTimeout(600);
q = await fresh();
check("Auflösung, Kopfzeilen und Fenstergröße lösen keine Abfragen aus", q.length === 0, `${q.length} Abfragen`);

// 6b. Ganze Seite im Fenster: die Bühne passt sich der Höhe unter der Kopfleiste an (Kacheln über das Raster gestaucht)
await page.setViewportSize({ width: 1920, height: 1080 });
await page.waitForTimeout(800);
const fit = await page.evaluate(() => {
    const st = document.querySelector("[data-dwg-stage]");
    const foot = st.querySelector("footer")?.getBoundingClientRect();
    return { stageH: st.offsetHeight, bottom: Math.round(st.getBoundingClientRect().bottom), foot: Math.round(foot?.bottom ?? 0),
        scrollH: document.documentElement.scrollHeight, top: Math.round(document.querySelector("[data-dwg-topbar]").offsetHeight) };
});
check("1920 × 1080: ganze Seite sichtbar, ohne senkrecht zu scrollen", fit.bottom <= 1080 && fit.foot <= 1080 && fit.scrollH <= 1080 && fit.stageH < 1080,
    `Kopfleiste ${fit.top} px, Bühne ${fit.stageH} px, unten ${fit.bottom} px, Seite ${fit.scrollH} px`);
await page.setViewportSize({ width: 1366, height: 768 });
await page.waitForTimeout(800);
const fit2 = await page.evaluate(() => ({ bottom: Math.round(document.querySelector("[data-dwg-stage]").getBoundingClientRect().bottom), scrollH: document.documentElement.scrollHeight }));
check("1366 × 768: ganze Seite sichtbar", fit2.bottom <= 768 && fit2.scrollH <= 768, `unten ${fit2.bottom} px, Seite ${fit2.scrollH} px`);
await page.setViewportSize({ width: 1600, height: 1100 });
await page.waitForTimeout(600);
q = await fresh();
check("Einpassen in die Fensterhöhe löst keine Abfragen aus", q.length === 0, `${q.length} Abfragen`);

// 6c. Filter-Panel einklappen: Knopf (Tastatur), Filterleiste mit Chips, × hebt einen Filter auf, Taste F, Zustand bleibt
// Land Germany ist seit Abschnitt 5 gewählt (der Sprung auf #c05 lädt die Seite nicht neu)
if (!(await pressed("Land")).includes("Germany")) { await page.click(slicerButton("Land", "Germany")); await settle(); }
await fresh();
const toggle = await page.$eval("[data-dwg-toggle=panel]", e => ({ expanded: e.getAttribute("aria-expanded"), controls: e.getAttribute("aria-controls"), label: e.getAttribute("aria-label"), keys: e.getAttribute("aria-keyshortcuts") }));
check("Einklappknopf mit ARIA (aria-expanded, aria-controls, Beschriftung, Tastenkürzel)",
    toggle.expanded === "true" && toggle.controls === "dwg-filter-panel" && /einklappen/.test(toggle.label) && toggle.keys === "F", JSON.stringify(toggle));
const wideBefore = await page.$eval('[data-dwg-tile="bruecke"]', e => e.closest("section").offsetWidth);
await page.focus("[data-dwg-toggle=panel]");
await page.keyboard.press("Enter");
await page.waitForTimeout(600);
const closed = await page.evaluate(() => {
    const aside = document.querySelector("#dwg-filter-panel");
    const sec = document.querySelector('[data-dwg-tile="bruecke"]').closest("section");
    return { mode: document.querySelector("[data-dwg-shell]").dataset.dwgPanel, hidden: getComputedStyle(aside).display === "none",
        focus: document.activeElement?.dataset?.dwgToggle ?? document.activeElement?.tagName, expanded: document.querySelector("[data-dwg-toggle=filter]")?.getAttribute("aria-expanded"),
        tileX: sec.offsetLeft, tileW: sec.offsetWidth, chips: [...document.querySelectorAll("[data-dwg-filter-chip]")].map(e => e.textContent.replace("×", "").trim()),
        removeLabels: [...document.querySelectorAll("[data-dwg-chip-remove]")].map(e => e.getAttribute("aria-label")),
        barTop: Math.round(document.querySelector("[data-dwg-filterbar]").getBoundingClientRect().top), titleTop: Math.round(document.querySelector("[data-dwg-title]").getBoundingClientRect().top) };
});
check("eingeklappt: Panel weg, Kacheln über die ganze Breite", closed.mode === "closed" && closed.hidden && closed.tileX === 27 && closed.tileW > wideBefore + 250,
    `Kachel ab ${closed.tileX} px, ${wideBefore} → ${closed.tileW} px`);
check("eingeklappt: Fokus auf „Filter“, aria-expanded=false", closed.focus === "filter" && closed.expanded === "false", `Fokus ${closed.focus}`);
check("Filterleiste unter dem Seitenkopf mit den aktiven Filtern", closed.barTop > closed.titleTop && closed.chips.join("|") === "Jahr: 2026|Land: Germany", closed.chips.join(" | "));
check("× je Chip mit aria-label", closed.removeLabels.join("|") === "Filter Jahr: 2026 entfernen|Filter Land: Germany entfernen", closed.removeLabels.join(" | "));
q = await fresh();
check("Einklappen löst keine Abfragen aus", q.length === 0, `${q.length} Abfragen`);
await page.screenshot({ path: path.join(OUT, "6-eingeklappt.png") });
const tilesHere = (await tileIds()).length;
await page.focus(`[data-dwg-chip-remove="'Sales Demo'[Country]"]`);
await page.keyboard.press("Enter");
await settle();
q = await fresh();
const afterRemove = await page.evaluate(() => ({ chips: [...document.querySelectorAll("[data-dwg-filter-chip]")].map(e => e.textContent.replace("×", "").trim()),
    focus: document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.dataset?.dwgToggle }));
check("× hebt den Filter auf (Alle): jede Kachel einmal neu, ohne Land",
    q.length === tilesHere && q.every(x => !x.includes("'Sales Demo'[Country]")) && afterRemove.chips.join() === "Jahr: 2026",
    `${q.length} Abfragen, Chips ${afterRemove.chips.join(", ")}`);
check("Fokus wandert nach dem Entfernen zum nächsten Chip", afterRemove.focus === "Filter Jahr: 2026 entfernen", String(afterRemove.focus));
await page.click(`[data-dwg-chip-remove="'Calender'[Year]"]`);
await settle();
await fresh();
const allOff = await page.evaluate(() => ({ chips: document.querySelectorAll("[data-dwg-filter-chip]").length, text: document.querySelector("[data-dwg-filterbar]").textContent, reset: !!document.querySelector("[data-dwg-reset]") }));
check("ohne Auswahl: Hinweis statt Chips, Zurücksetzen in der Leiste", allOff.chips === 0 && allOff.text.includes("kein Filter gewählt") && allOff.reset);
await page.click("[data-dwg-reset]");
await settle();
q = await fresh();
check("Zurücksetzen in der Leiste: Vorgabe Jahr 2026", q.length === tilesHere && q.every(x => x.includes("TREATAS({2026}, 'Calender'[Year])"))
    && (await page.$$eval("[data-dwg-filter-chip]", els => els.map(e => e.textContent.replace("×", "").trim()).join())) === "Jahr: 2026");
await page.evaluate(() => { window.location.hash = "#c07"; });
await settle();
await fresh();
const fixedInBar = await page.$$eval("[data-dwg-filterbar] [data-dwg-fixed-filter]", els => els.map(e => ({ text: e.textContent.trim(), button: !!e.querySelector("button") })));
check("feste Filter der Spec in der Leiste, ohne ×", fixedInBar.length === 1 && fixedInBar[0].text === "Year: 2025, 2026" && !fixedInBar[0].button, JSON.stringify(fixedInBar));
await page.reload();
await page.waitForSelector("[data-dwg-filterbar]", { timeout: 30000 });
await settle();
seen = (await queries()).length;
check("eingeklappt bleibt nach dem Neuladen eingeklappt (localStorage)", (await page.$eval("[data-dwg-shell]", e => e.dataset.dwgPanel)) === "closed");
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press("f");
await page.waitForTimeout(500);
check("Taste F klappt das Panel auf", (await page.$eval("[data-dwg-shell]", e => e.dataset.dwgPanel)) === "open");
await page.keyboard.press("f");
await page.waitForTimeout(500);
check("Taste F klappt es wieder ein", (await page.$eval("[data-dwg-shell]", e => e.dataset.dwgPanel)) === "closed");
await page.click("[data-dwg-toggle=filter]");
await page.waitForTimeout(500);
const reopened = await page.evaluate(() => ({ panel: document.querySelector("[data-dwg-shell]").dataset.dwgPanel, focus: document.activeElement?.dataset?.dwgToggle,
    bar: !!document.querySelector("[data-dwg-filterbar]"), chipsInHead: !!document.querySelector("[data-dwg-title]").parentElement.querySelector("[data-dwg-fixed-filter]") }));
check("„Filter“ öffnet das Panel, Fokus auf den Einklappknopf, feste Filter wieder neben dem Titel",
    reopened.panel === "open" && reopened.focus === "panel" && !reopened.bar && reopened.chipsInHead, JSON.stringify(reopened));
q = await fresh();
check("Ein- und Ausklappen und Taste F lösen keine Abfragen aus", q.length === 0, `${q.length} Abfragen`);
await page.evaluate(() => { window.location.hash = "#c05"; });
await settle();
await fresh();

// 7. Dark Mode und schmales Fenster ohne neue Abfragen
await page.click("#theme");
await page.waitForTimeout(600);
await page.screenshot({ path: path.join(OUT, "4-dunkel.png"), fullPage: true });
await page.click("[data-dwg-toggle=panel]");
await page.waitForTimeout(600);
await page.screenshot({ path: path.join(OUT, "6-eingeklappt-dunkel.png"), fullPage: true });
await page.click("[data-dwg-toggle=filter]");
await page.waitForTimeout(400);
await page.setViewportSize({ width: 760, height: 1300 });
await page.waitForTimeout(900);
const narrow = await page.evaluate(() => {
    const aside = document.querySelector("aside[aria-label=Filter]").getBoundingClientRect();
    const tile = document.querySelector("[data-dwg-tile]").closest("section").getBoundingClientRect();
    return { asideBottom: aside.bottom, asideWidth: aside.width, tileTop: tile.top, scroll: document.documentElement.scrollWidth };
});
check("schmal: Filter-Panel über den Kacheln, volle Breite", narrow.asideBottom <= narrow.tileTop && narrow.asideWidth > 700, `Panel ${Math.round(narrow.asideWidth)} px`);
check("schmal: kein seitliches Scrollen", narrow.scroll <= 760, `${narrow.scroll} px`);
await page.screenshot({ path: path.join(OUT, "5-schmal.png"), fullPage: true });
q = await fresh();
check("Theme und Fenstergröße lösen keine Abfragen aus", q.length === 0, `${q.length} Abfragen`);
check("keine Fehler in der Konsole", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
server.close();
const failed = checks.filter(c => !c).length;
console.log(failed ? `\nshell: ${failed} Prüfung(en) fehlgeschlagen` : `\nshell: alle ${checks.length} Prüfungen grün`);
process.exit(failed ? 1 : 0);
