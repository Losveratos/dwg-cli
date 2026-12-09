// Browser-Test (Playwright/Chromium) mit echten Exporten aus MockupKitchen 0.13.2 (mockup/test/mk0132, erzeugt von
// erzeugen.mjs): je Export `dwg mockup import` (Handy ohne Chip-Zeile direkt aus dem Export-ZIP), `dwg lint` ohne Befund,
// `dwg app page` in eine Minimal-App, Abfragen per Mini-DAX auf dem Showcase-Datensatz.
// Geprüft: Handy-Kacheln pixelgleich zum Mockup (mit und ohne Chip-Zeile, alle Seiten), Chip-Zeile nur, wenn sie im
// Mockup sichtbar ist (sonst gespeicherte Filter im Burger bzw. Filter-Panel), Visual-Wechsel startet auf switchIndex,
// freie Seite und Kachel (pixelFree) zeichnen, keine Seitenfehler.
//
//   node app/test/mockup-0132.mjs [--out <ordner>]     Screenshots unter app/test/out/mockup-0132/ (bzw. --out)
import esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { minimalApp } from "./minimal-app.mjs";
import { importMockup } from "../../mockup/lib/import.mjs";
import { lintSpec, formatFindings } from "../../mockup/lib/lint.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const argOf = k => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : null; };
const OUT = argOf("out") ? path.resolve(argOf("out")) : path.join(HERE, "out", "mockup-0132");
const MODEL = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const FIX = path.join(ROOT, "mockup", "test", "mk0132");

if (!["python", "python3", "py"].some(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0)) {
    console.log("  --  MockupKitchen-0.13.2-Test übersprungen: Python 3 fehlt (Import nutzt den Konverter des Skills)");
    process.exit(0);
}
fs.mkdirSync(OUT, { recursive: true });

const checks = [];
const check = (name, ok, detail = "") => { checks.push(ok); console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` · ${detail}` : ""}`); };
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));

const reactFrom = createRequire(path.join(ROOT, "node_modules", "x.js"));
const singleReact = { name: "single-react", setup(build) { build.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, a => ({ path: reactFrom.resolve(a.path) })); } };
const withExt = p => [".tsx", ".ts", ""].map(e => p + e).find(f => fs.existsSync(f)) ?? p;

/** Import, Lint, Minimal-App und Testrahmen für einen Export; liefert { spec, mockup, dir } */
async function build(name, input) {
    const { spec, hints } = importMockup({ input, modelDir: MODEL });
    const lint = lintSpec(spec);
    check(`${name}: Import und dwg lint 0/0/0`, lint.counts.error + lint.counts.warn + lint.counts.info === 0,
        lint.counts.error + lint.counts.warn + lint.counts.info ? formatFindings(lint) : `${spec.pages.length} Seiten, ${hints.length} Hinweise`);
    const work = path.join(OUT, "work", name);
    fs.rmSync(work, { recursive: true, force: true });
    const { src } = await minimalApp(path.join(work, "app"), spec, { connector: "showcase", model: MODEL });
    const appFile = fs.readdirSync(path.join(src, "dwg", "apps")).find(f => f.endsWith(".ts"));
    const harness = {
        name: "harness-resolve",
        setup(b) {
            b.onResolve({ filter: /^@\/hooks\/use-semantic-model-query$/ }, () => ({ path: path.join(HERE, "harness", "mock-minidax.ts") }));
            b.onResolve({ filter: /^@app\// }, a => ({ path: withExt(path.join(src, a.path.slice(5))) }));
            b.onResolve({ filter: /^@shell$/ }, () => ({ path: path.join(src, "dwg", "apps", appFile) }));
            b.onResolve({ filter: /^@dataset$/ }, () => ({ path: path.join(HERE, "datasets", "showcase.mjs") }));
        },
    };
    const dir = path.join(work, "harness");
    await esbuild.build({
        entryPoints: [path.join(HERE, "harness", "shell-main.tsx")], bundle: true, format: "esm", splitting: true, outdir: dir,
        jsx: "automatic", plugins: [singleReact, harness], define: { "process.env.NODE_ENV": '"production"' }, logLevel: "warning",
    });
    fs.writeFileSync(path.join(dir, "index.html"),
        '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>dwg MockupKitchen 0.13.2 · Test</title>' +
        '<style>html,body,#root{margin:0;min-height:100%}body{font-family:Geist,"Segoe UI",system-ui,sans-serif}</style></head>' +
        '<body><div id="root"></div><script type="module" src="shell-main.js"></script></body></html>');
    return { spec, dir };
}

const sites = new Map();
const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x"), [, site, ...rest] = u.pathname.split("/");
    const DIR = sites.get(site), p = DIR && path.join(DIR, decodeURIComponent(rest.join("/")));
    if (!p || !p.startsWith(DIR) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" });
    fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, r));
const url = (site, hash = "") => `http://localhost:${server.address().port}/${site}/index.html${hash}`;

const browser = await chromium();
async function chromium() { const { chromium: c } = await import("playwright"); return c.launch(); }

/** Seite laden und warten, bis alle Kacheln gezeichnet haben */
async function open(site, viewport, hash = "") {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") { errors.push(m.text()); } });
    page.settle = async () => {
        await page.waitForTimeout(250);
        await page.waitForFunction(() => [...document.querySelectorAll("[data-dwg-tile]")].length > 0
            && [...document.querySelectorAll("[data-dwg-tile]")].every(t => t.querySelector("svg") || t.querySelector(".pnl-root") || t.querySelector("[role=alert]") || t.querySelector("[data-dwg-empty]")
                // Kacheln ohne Custom Visual: Text, Bild und Platzhalter sofort, Tabelle mit Zeilen
                || (t.matches("[data-dwg-native]") && (t.dataset.dwgNative !== "table" || t.querySelector("[data-dwg-table]")))), null, { timeout: 45000 });
        await page.waitForTimeout(500);
    };
    page.errors = errors;
    await page.goto(url(site, hash));
    await page.settle();
    return page;
}
/** Rechtecke der Kacheln in Seitenpixeln (Kachel-Box in der Bühne) */
const rectsOf = page => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-dwg-tile]")].map(el => {
    const b = el.parentElement;
    return [el.dataset.dwgTile, [b.offsetLeft, b.offsetTop, b.offsetWidth, b.offsetHeight]];
})));
const alerts = page => page.$$eval("[data-dwg-tile] [role=alert]", els => els.map(e => e.textContent));
const pageSlug = name => name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

try {
    // ---------------------------------------------------------------- Handy mit und ohne Chip-Zeile
    for (const [name, input, chips] of [["handy-chips", "handy-chips.json", true], ["handy-ohne-chips", "handy-ohne-chips-fabric-app-export.zip", false]]) {
        const mockup = readJson(path.join(FIX, input.endsWith(".zip") ? "handy-ohne-chips.json" : input));
        const { spec, dir } = await build(name, path.join(FIX, input));
        sites.set(name, dir);
        check(`${name}: App-Spec ${chips ? "mit" : "ohne"} Chip-Zeile`, chips ? spec.chipRow === undefined : spec.chipRow === false, `chipRow ${spec.chipRow}`);
        const page = await open(name, { width: 400, height: 860 });
        let same = 0, all = 0;
        const diff = [];
        for (const [i, mp] of mockup.pages.entries()) {
            if (i > 0) { await page.evaluate(h => { location.hash = h; }, `#${pageSlug(mp.name)}`); await page.settle(); }
            const got = await rectsOf(page);
            for (const v of mp.visuals) {
                const id = v.stableId || v.id.replace(/^mk_/, ""), want = [v.rect.x, v.rect.y, v.rect.w, v.rect.h];
                all++;
                if (got[id]?.join() === want.join()) { same++; } else { diff.push(`${mp.name}/${v.title}: ${got[id]?.join() ?? "fehlt"} statt ${want.join()}`); }
            }
            if (i === 0) { await page.screenshot({ path: path.join(OUT, `${name}-400.png`), fullPage: true }); }
        }
        check(`${name}: Kacheln pixelgleich zum Mockup (alle Seiten)`, same === all, diff.slice(0, 3).join(" | ") || `${same} von ${all}`);
        await page.evaluate(() => { location.hash = "#ubersicht"; });
        await page.settle();
        const row = await page.evaluate(() => ({ bar: !!document.querySelector("[data-dwg-stage] [data-dwg-saved-filters]") }));
        check(`${name}: Chip-Zeile ${chips ? "sichtbar" : "fehlt"}`, row.bar === chips);
        await page.click("[data-dwg-burger-toggle]");
        await page.waitForSelector('[data-dwg-burger="open"]');
        const saved = await page.$$eval("[data-dwg-burger] [data-dwg-saved]", els => els.map(b => b.textContent.trim()));
        check(`${name}: gespeicherte Filter im Burger-Menü`, saved.join("|") === "Helles Lager|Lager", saved.join("|"));
        await page.keyboard.press("Escape");
        // Visual-Wechsel: Schalter in der Reihenfolge des Mockups, gezeigte Fassung (switchIndex 1) beim Laden gewählt
        const sw = await page.evaluate(() => {
            const g = document.querySelector("[data-dwg-variants]");
            return g && { labels: [...g.querySelectorAll("[data-dwg-variant]")].map(b => b.dataset.dwgVariant),
                index: document.querySelector(`[data-dwg-tile="${g.dataset.dwgVariants}"]`).parentElement.dataset.dwgVariantIndex };
        });
        check(`${name}: Visual-Wechsel Tabelle | Balken | Linie, Balken (switchIndex 1) beim Laden`, sw?.labels.join("|") === "Tabelle|Balken|Linie" && sw.index === "1", JSON.stringify(sw));
        check(`${name}: Kacheln ohne Meldung, keine Seitenfehler`, !(await alerts(page)).length && !page.errors.length, [...await alerts(page), ...page.errors].slice(0, 3).join(" | "));
        await page.close();
    }

    // ---------------------------------------------------------------- Querformat: Chip-Zeile, gespeicherte Filter im Panel
    for (const [name, chips] of [["app-quer-burger", true], ["app-quer-ohne-chips", false]]) {
        const { spec, dir } = await build(name, path.join(FIX, `${name}.json`));
        sites.set(name, dir);
        check(`${name}: App-Spec ${chips ? "mit" : "ohne"} Chip-Zeile`, chips ? spec.chipRow === undefined : spec.chipRow === false);
        const page = await open(name, { width: 1920, height: 1080 });
        const st = await page.evaluate(() => ({
            bar: !!document.querySelector("[data-dwg-stage] > [data-dwg-saved-filters], [data-dwg-saved-filters]:not([data-dwg-saved-in-panel] *)"),
            panel: [...document.querySelectorAll("[data-dwg-saved-in-panel] [data-dwg-saved]")].map(b => b.textContent.trim()),
        }));
        check(`${name}: gespeicherte Filter ${chips ? "als Chip-Zeile" : "im Filter-Panel, keine Chip-Zeile"}`, chips ? st.bar && !st.panel.length : !st.bar && st.panel.join("|") === "Prag|2025", JSON.stringify(st));
        if (!chips) {
            await page.click('[data-dwg-saved-in-panel] [data-dwg-saved="Prag"]');
            await page.settle();
            const on = await page.$eval('[data-dwg-saved-in-panel] [data-dwg-saved="Prag"]', b => b.getAttribute("aria-pressed"));
            check(`${name}: gespeicherter Filter im Panel wirkt`, on === "true");
        }
        await page.screenshot({ path: path.join(OUT, `${name}-1920.png`) });
        check(`${name}: Kacheln ohne Meldung, keine Seitenfehler`, !(await alerts(page)).length && !page.errors.length, [...await alerts(page), ...page.errors].slice(0, 3).join(" | "));
        await page.close();
    }

    // ---------------------------------------------------------------- freie Seite und Kachel
    {
        const name = "frei";
        const mockup = readJson(path.join(FIX, "frei.json"));
        const { spec, dir } = await build(name, path.join(FIX, "frei.json"));
        sites.set(name, dir);
        const freeTiles = spec.pages.flatMap(p => p.tiles.filter(t => t.pixelFree).map(t => `${p.name}/${t.id}`));
        const mFree = mockup.pages.flatMap(p => p.visuals.filter(v => v.pixelFree || p.pixelFree).map(v => `${p.name}/${v.stableId || v.id.replace(/^mk_/, "")}`));
        check(`${name}: pixelFree je Seite und Kachel übernommen`, spec.pages.find(p => p.name === "Monat").pixelFree === true && freeTiles.join() === mFree.join(), freeTiles.join(", "));
        const page = await open(name, { width: 1920, height: 1080 });
        await page.screenshot({ path: path.join(OUT, `${name}-guv-1920.png`) });
        await page.evaluate(() => { location.hash = "#monat"; });
        await page.settle();
        await page.screenshot({ path: path.join(OUT, `${name}-monat-1920.png`) });
        check(`${name}: beide Seiten zeichnen, keine Seitenfehler`, !(await alerts(page)).length && !page.errors.length, [...await alerts(page), ...page.errors].slice(0, 3).join(" | "));
        await page.close();
    }
} finally {
    await browser.close();
    server.close();
}
const failed = checks.filter(x => !x).length;
console.log(`mockup 0.13.2: ${checks.length - failed} von ${checks.length} grün${failed ? `, ${failed} FEHLER` : ""} · Screenshots: ${path.relative(ROOT, OUT)}`);
process.exit(failed ? 1 : 0);
