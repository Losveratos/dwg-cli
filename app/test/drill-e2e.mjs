// Browser-Test (Playwright/Chromium) des Drill-through in der App: Kachel mit `link`, Zielseite mit `drillthrough`.
// Rechtsklick auf einen Balken (Kontextmenü von ChartKitchen über showContextMenu) öffnet ein Menü mit der Zielseite;
// sie zeigt Chip und „Zurück“, ihre Abfragen tragen TREATAS auf das Drill-Feld und den Slicer. Zurück führt auf die
// Ausgangsseite ohne Drill-Filter. Ein Klick (Querfilter) bietet den Drill zusätzlich am Filter-Chip an. Die Zielseite
// steht nicht im Seitenmenü. Erzeugt die Seiten mit `dwg app page` (Minimal-App) und beantwortet die Abfragen per
// Mini-DAX auf den Daten des Rahmen-Tests (datasets/rahmen.mjs).
//
//   node app/test/drill-e2e.mjs        Screenshots unter app/test/out/drill/
import esbuild from "esbuild";
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { minimalApp } from "./minimal-app.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(HERE, "out", "drill");
const MODEL = path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "harness"), { recursive: true });

export const DRILL_SPEC = {
    name: "dwg Drill Test",
    resolution: "fullhd",
    slicers: [{ column: "'Calender'[Year]", label: "Jahr", default: [2026] }],
    pages: [
        {
            name: "Übersicht", id: "uebersicht",
            tiles: [
                { id: "land", visual: "chartkitchen", rect: [327, 123, 774, 894], link: { page: "Landdetail" },
                    bindings: { category: "'Sales Demo'[Country]", actual: "'Sales Demo'[AC]", plan: "'Sales Demo'[PL]" },
                    objects: { chart: { orientation: "bars", comparisonMode: "plan" }, ibcsTitle: { kpi: "Umsatz nach Land" } } },
                { id: "pnl", visual: "pnl", rect: [1119, 123, 774, 894], link: { page: "landdetail" },
                    bindings: { levels: ["'Sales Demo'[Country]"], ac: "'Sales Demo'[AC]", py: "'Sales Demo'[PY]" } },
            ],
        },
        {
            name: "Landdetail", id: "landdetail", drillthrough: { fields: ["'Sales Demo'[Country]"] },
            tiles: [
                { id: "verlauf", visual: "chartkitchen", rect: [327, 123, 1566, 894],
                    bindings: { category: "'Calender'[Month Name Short]", actual: "'Sales Demo'[AC]", previousYear: "'Sales Demo'[PY]" },
                    sortBy: { "'Calender'[Month Name Short]": "'Calender'[Month]" },
                    objects: { chart: { orientation: "columns", comparisonMode: "py" }, ibcsTitle: { kpi: "Umsatz des Landes" } } },
            ],
        },
    ],
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { await run(); }

async function run() {
    const { src, gen } = await minimalApp(path.join(OUT, "app"), DRILL_SPEC, { model: MODEL });
    const withExt = p => [".tsx", ".ts", ""].map(e => p + e).find(f => fs.existsSync(f)) ?? p;
    const harnessResolve = {
        name: "harness-resolve",
        setup(build) {
            build.onResolve({ filter: /^@\/hooks\/use-semantic-model-query$/ }, () => ({ path: path.join(HERE, "harness", "mock-minidax.ts") }));
            build.onResolve({ filter: /^@app\// }, a => ({ path: withExt(path.join(src, a.path.slice(5))) }));
            build.onResolve({ filter: /^@shell$/ }, () => ({ path: withExt(path.join(src, "dwg", "apps", gen.app)) }));
            build.onResolve({ filter: /^@dataset$/ }, () => ({ path: path.join(HERE, "datasets", "rahmen.mjs") }));
        },
    };
    const reactFrom = createRequire(path.join(ROOT, "node_modules", "x.js"));
    const singleReact = { name: "single-react", setup(build) { build.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, a => ({ path: reactFrom.resolve(a.path) })); } };
    await esbuild.build({
        entryPoints: [path.join(HERE, "harness", "shell-main.tsx")],
        bundle: true, format: "esm", splitting: true, outdir: path.join(OUT, "harness"),
        jsx: "automatic", plugins: [singleReact, harnessResolve],
        define: { "process.env.NODE_ENV": '"production"' }, logLevel: "warning",
    });
    fs.writeFileSync(path.join(OUT, "harness", "index.html"),
        '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>dwg Drill · Test</title>' +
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
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") { errors.push(m.text()); } });
    const checks = [];
    const check = (name, ok, detail = "") => { checks.push(ok); console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` · ${detail}` : ""}`); };
    let seen = 0;
    const fresh = async () => { const all = await page.evaluate(() => window.__dwgQueries.slice()); const out = all.slice(seen); seen = all.length; return out; };
    const settle = async () => {
        await page.waitForTimeout(300);
        await page.waitForFunction(() => [...document.querySelectorAll("[data-dwg-tile]")].length > 0
            && [...document.querySelectorAll("[data-dwg-tile]")].every(t => t.querySelector("svg") || t.querySelector("[role=alert]") || t.querySelector("[data-dwg-empty]")), null, { timeout: 30000 });
        await page.waitForTimeout(600);
    };
    const title = () => page.$eval("[data-dwg-title]", el => el.textContent.trim());
    /** Mitte des größten sichtbaren Rechtecks der n-ten Kategorie einer Kachel (ChartKitchen: g.icd-cat) */
    const barPoint = (tile, n) => page.$$eval(`[data-dwg-tile="${tile}"] g.icd-cat`, (els, i) => {
        const g = els[i];
        if (!g) { return null; }
        for (const r of [...g.querySelectorAll("rect")].sort((a, b) => b.getBBox().height * b.getBBox().width - a.getBBox().height * a.getBBox().width)) {
            const b = r.getBoundingClientRect();
            const x = b.x + b.width / 2, y = b.y + b.height / 2;
            if (b.width > 2 && b.height > 2 && g.contains(document.elementFromPoint(x, y))) { return { x, y, label: g.textContent }; }
        }
        return null;
    }, n);

    try {
        await page.goto(`http://localhost:${server.address().port}/index.html#uebersicht`);
        await settle();
        await fresh();

        // 1. Zielseite nicht im Seitenmenü
        await page.click("[data-dwg-menu-toggle]");
        await page.waitForSelector("[data-dwg-menu]");
        const nav = await page.$$eval("nav[aria-label=Seiten] a", els => els.map(e => e.textContent.trim()));
        check("Drill-through-Seite steht nicht im Seitenmenü", nav.length === 1 && nav[0].includes("Übersicht"), nav.join(" | "));
        await page.keyboard.press("Escape");

        // 2. Rechtsklick auf einen Balken: Menü mit der Zielseite
        const pt = await barPoint("land", 1);
        check("Balken in der Kachel mit link gefunden", pt !== null);
        await page.mouse.click(pt.x, pt.y, { button: "right" });
        const menu = await page.waitForSelector("[data-dwg-drill-menu=land]", { timeout: 5000 }).then(() => true).catch(() => false);
        check("Rechtsklick öffnet das Drill-Menü", menu);
        const item = menu ? await page.$eval("[data-dwg-drill-menu] [role=menuitem]", el => ({ text: el.textContent, disabled: el.disabled })) : {};
        check("Eintrag nennt die Zielseite und ist aktiv", item.text?.includes("Landdetail") && item.disabled === false, item.text);
        await page.screenshot({ path: path.join(OUT, "1-menue.png") });
        const before = await fresh();
        check("Rechtsklick filtert nicht quer (keine neue Abfrage)", before.length === 0, `${before.length} Abfragen`);

        // 3. Sprung: Zielseite, Chip, Abfrage mit TREATAS auf Land und Jahr
        await page.click("[data-dwg-drill-menu] [role=menuitem]");
        await settle();
        const hash = await page.evaluate(() => window.location.hash);
        check("Zielseite offen (#landdetail, Titel)", hash === "#landdetail" && (await title()) === "Landdetail", `${hash} · ${await title()}`);
        const chip = await page.$eval("[data-dwg-drill-filter]", el => el.textContent.trim()).catch(() => "");
        const country = (/Country: (\w+)/.exec(chip) ?? [])[1];
        check("Chip zeigt das Drill-Feld mit Wert", Boolean(country), chip);
        let q = await fresh();
        check("Abfrage der Zielseite mit Drill-Filter und Slicer", q.length > 0 && q.every(x => x.includes(`TREATAS({"${country}"}, 'Sales Demo'[Country])`) && x.includes("TREATAS({2026}, 'Calender'[Year])")),
            `${q.length} Abfragen`);
        check("Zurück-Knopf nennt die Ausgangsseite", (await page.$eval("[data-dwg-drill-back]", el => el.getAttribute("aria-label")).catch(() => "")) === "Zurück zu Übersicht");
        await page.screenshot({ path: path.join(OUT, "2-ziel.png") });

        // 4. Zurück: Ausgangsseite ohne Drill-Filter
        await page.click("[data-dwg-drill-back]");
        await settle();
        q = await fresh();
        check("Zurück auf der Ausgangsseite", (await page.evaluate(() => window.location.hash)) === "#uebersicht" && (await title()) === "Übersicht");
        check("Ausgangsseite ohne Drill-Filter", q.length > 0 && q.every(x => !x.includes(`TREATAS({"${country}"}`)), `${q.length} Abfragen`);

        // 5. Klick (Querfilter): Knopf am Filter-Chip springt ebenso
        const pt2 = await barPoint("land", 3);
        await page.mouse.click(pt2.x, pt2.y);
        await settle();
        const drillChip = await page.waitForSelector("[data-dwg-drill-chip=land]", { timeout: 5000 }).then(() => true).catch(() => false);
        check("Auswahl in der Kachel bietet den Drill am Chip an", drillChip);
        if (drillChip) {
            await page.click("[data-dwg-drill-chip=land]");
            await settle();
            const chip2 = await page.$eval("[data-dwg-drill-filter]", el => el.textContent.trim()).catch(() => "");
            check("Knopf am Chip öffnet die Zielseite gefiltert", (await title()) === "Landdetail" && chip2.startsWith("Country:") && chip2 !== chip && !chip2.includes("(leer)"), chip2);
        }
        // 6. P&L: Rechtsklick auf eine Zeile (erste Ebene ist die Auswahlspalte des Visuals)
        await page.evaluate(() => { window.location.hash = "#uebersicht"; });
        await settle();
        // Zeilenbeschriftung „Germany“ (Blatt mit genau diesem Text); das Kontextmenü hängt an der Zeile darum
        const row = await page.$$eval('[data-dwg-tile="pnl"] *', els => {
            const el = els.find(x => x.children.length === 0 && x.textContent.trim() === "Germany");
            if (!el) { return null; }
            const b = el.getBoundingClientRect();
            return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        });
        check("P&L-Zeile Germany gefunden", row !== null);
        if (row) {
            await page.mouse.click(row.x, row.y, { button: "right" });
            const pmenu = await page.waitForSelector("[data-dwg-drill-menu=pnl] [role=menuitem]:not([disabled])", { timeout: 5000 }).then(() => true).catch(() => false);
            check("P&L: Rechtsklick öffnet das Drill-Menü", pmenu);
            if (pmenu) {
                await page.click("[data-dwg-drill-menu=pnl] [role=menuitem]");
                await settle();
                const chip3 = await page.$eval("[data-dwg-drill-filter]", el => el.textContent.trim()).catch(() => "");
                check("P&L: Zielseite auf Germany gefiltert", (await title()) === "Landdetail" && chip3 === "Country: Germany", chip3);
                await page.screenshot({ path: path.join(OUT, "3-pnl-ziel.png") });
            }
        }
        // 7. Seitenwechsel über das Menü hebt den Drill auf
        await page.evaluate(() => { window.location.hash = "#uebersicht"; });
        await settle();
        await page.evaluate(() => { window.location.hash = "#landdetail"; });
        await settle();
        check("direkt aufgerufene Zielseite ohne Drill-Chip", !(await page.$("[data-dwg-drill-filter]")));
        check("keine Fehler in der Konsole", errors.length === 0, errors.slice(0, 3).join(" | "));
    } finally {
        await browser.close();
        server.close();
    }
    const failed = checks.filter(c => !c).length;
    console.log(failed ? `\ndrill-e2e: ${failed} Prüfung(en) fehlgeschlagen` : `\ndrill-e2e: alle ${checks.length} Prüfungen grün`);
    process.exit(failed ? 1 : 0);
}
