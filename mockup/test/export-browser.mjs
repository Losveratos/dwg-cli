// Browser-Test (Playwright/Chromium) für `dwg mockup export` gegen das echte MockupKitchen aus dem Kitchen-Repo:
// Arbeitsdatei über „Öffnen“ laden (wie ein Nutzer), dann
//   - keine Konsolen- und Seitenfehler
//   - gleiche Zahl Seiten und Kacheln wie die App-Spec
//   - MockupKitchens eigener Export (MK_EXPORT.buildSpec) stimmt mit dem von dwg überein: Seiten, Kacheln (stableId),
//     Art, Rollen, Visual-Wechsel, Brüche der Lage, Optionen
//   - dieser Export zurück mit `dwg mockup import --base` ergibt die Ausgangs-Spec unverändert
// Das Kitchen-Repo wird nur gelesen (eigener kleiner Webserver). Ohne Kitchen-Repo, Playwright oder Python übersprungen.
//   node mockup/test/export-browser.mjs [--kitchen <pfad>]     (sonst DWG_KITCHEN oder ../PowerBI-Kitchen-)
//   DWG_ONLY=<app-spec.json> nur diese Spec, DWG_DUMP=<ordner> legt beide Export-Specs (MockupKitchen, dwg) dort ab
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stateOf, specOf, signature, sameFrac, canon, MK_VERSION } from "../lib/export.mjs";
import { importMockup, buildSpec, runSkill, prepareBase, mergeBase, propsOf } from "../lib/import.mjs";
import { findKitchen } from "../build.mjs";
import { surfacePreset } from "../../app/lib/design.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const skip = why => { console.log(`  --  Browser-Test mockup export übersprungen: ${why}`); process.exit(0); };

const KITCHEN = findKitchen();
if (!KITCHEN || !fs.existsSync(path.join(KITCHEN, "mockup-kitchen.html"))) { skip("Kitchen-Repo mit mockup-kitchen.html nicht gefunden (DWG_KITCHEN setzen)"); }
if (!["python", "python3", "py"].some(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0)) { skip("Python 3 fehlt"); }
let chromium;
try { ({ chromium } = await import("playwright")); } catch { skip("Playwright fehlt"); }
const kitchenVersion = /MK_VERSION\s*=\s*'([\d.]+)'/.exec(fs.readFileSync(path.join(KITCHEN, "assets", "mockup", "app.js"), "utf8"))?.[1];

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mk-export-browser-"));
// Specs: Querformat mit vielen Seiten, Notation, Handy mit Tab-Leiste, Ansichten und Visual-Wechsel, freie Kacheln (Englisch), Rundweg-Cockpit (Arten mit festen Optionen)
const SPECS = process.env.DWG_ONLY ? [path.resolve(process.env.DWG_ONLY)] : [path.join(ROOT, "specs", "showcase.json"), path.join(ROOT, "specs", "notation.json"), path.join(ROOT, "specs", "budapest-demo.json"),
    path.join(ROOT, "app", "test", "rahmen-spec.json"), path.join(HERE, "rundweg", "cockpit.app.json")];
for (const g of process.env.DWG_ONLY ? [] : ["pbi-handy", "pbi-quer-ansichten-wechsel", "pbi-raster-frei-en", "app-quer-burger"]) {
    const out = path.join(TMP, `${g}.app.json`);
    importMockup({ input: path.join(HERE, "contract", `${g}.mockup-spec.json`), output: out });
    SPECS.push(out);
}
// Oberflächen-Stile (MockupKitchen ab 0.15): Ruhig grau, Dunkler Kopf und eine Teil-Gestaltung an der Rahmen-Spec
for (const [id, design] of process.env.DWG_ONLY ? [] : [["calm", surfacePreset("calm")], ["dark", surfacePreset("dark")], ["teil", { tileStyle: "flat", cornerRadius: 4, colors: { panel: "#0F1E2E" } }]]) {
    const out = path.join(TMP, `rahmen-${id}.app.json`);
    fs.writeFileSync(out, JSON.stringify({ ...readJson(path.join(ROOT, "app", "test", "rahmen-spec.json")), design }));
    SPECS.push(out);
}

// statischer Server auf das Kitchen-Repo (nur lesen)
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".ico": "image/x-icon" };
const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "");
    const file = path.resolve(KITCHEN, rel);
    if (!file.startsWith(path.resolve(KITCHEN)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

let n = 0, fails = 0;
const hashDiff = [];
const check = (name, ok, detail = "") => { n++; if (ok) { console.log(`  ok  ${name}`); } else { fails++; console.log(`  FAIL  ${name}${detail ? `  ::  ${String(detail).slice(0, 500)}` : ""}`); } };
const label = f => path.basename(f).replace(/\.json$/, "");

const browser = await chromium.launch();
try {
    if (kitchenVersion !== MK_VERSION) { console.log(`  --  Hinweis: Kitchen-Repo hat MockupKitchen ${kitchenVersion}, dwg schreibt für ${MK_VERSION}`); }
    for (const f of SPECS) {
        const app = readJson(f);
        const { state } = stateOf(app);
        const ours = specOf(state);
        const work = path.join(TMP, `${label(f)}.mockup.json`);
        fs.writeFileSync(work, JSON.stringify(state, null, 2));

        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "de-DE" });
        const page = await ctx.newPage();
        const errors = [];
        page.on("console", m => { if (m.type() === "error") { errors.push(`console.error: ${m.text()}`); } });
        page.on("pageerror", e => errors.push(`pageerror: ${e.message}`));
        page.on("dialog", d => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
        await page.goto(`${BASE}mockup-kitchen.html`, { waitUntil: "load" });
        await page.waitForFunction(() => window.MK && window.MK_EXPORT, null, { timeout: 15000 });
        await page.setInputFiles("#fileOpen", work);
        const loaded = await page.waitForFunction(n => window.MK.state && window.MK.state.name === n && window.MK.state.tool === "dwg mockup export", state.name, { timeout: 15000 }).then(() => true, () => false);
        check(`${label(f)}: Arbeitsdatei öffnet in MockupKitchen ${kitchenVersion}`, loaded);
        if (!loaded) { await ctx.close(); continue; }
        await page.waitForTimeout(400);   // Zeichnen der Bühne, Autosave
        const got = await page.evaluate(() => {
            const S = window.MK.state;
            return { pages: S.pages.length, tiles: S.pages.reduce((a, p) => a + window.MK.visuals(p).length, 0), spec: window.MK_EXPORT.buildSpec(),
                specOpen: !!document.getElementById("dlgSpecOpen")?.open, stageTiles: document.querySelectorAll("#stage [data-id], #stage .leaf, #stage .tile").length };
        });
        check(`${label(f)}: keine Konsolen- und Seitenfehler`, errors.length === 0, errors.join(" | "));
        const tiles = app.pages.reduce((a, p) => a + p.tiles.length, 0);
        const placed = ours.pages.reduce((a, p) => a + p.visuals.length, 0);
        check(`${label(f)}: ${app.pages.length} Seiten und ${placed} Kacheln wie die Spec`, got.pages === app.pages.length && got.tiles === placed,
            `MockupKitchen ${got.pages} Seiten, ${got.tiles} Kacheln; Spec ${app.pages.length} Seiten, ${tiles} Kacheln (${placed} im Raster)`);

        // MockupKitchens eigener Export gegen den von dwg
        const mk = got.spec, diffs = [];
        if (process.env.DWG_DUMP) { fs.writeFileSync(path.join(process.env.DWG_DUMP, `${label(f)}.mk.json`), JSON.stringify(mk, null, 2)); fs.writeFileSync(path.join(process.env.DWG_DUMP, `${label(f)}.dwg.json`), JSON.stringify(ours, null, 2)); }
        if (mk.meta.specVersion !== ours.meta.specVersion) { diffs.push(`specVersion ${mk.meta.specVersion}`); }
        if (mk.pages.length !== ours.pages.length) { diffs.push(`${mk.pages.length} Seiten`); }
        ours.pages.forEach((op, i) => {
            const mp = mk.pages[i];
            if (!mp) { return; }
            for (const k of ["id", "name", "role", "viewGroup", "viewLabel", "question", "pixelFree"]) { if (!Object.is(mp[k] ?? null, op[k] ?? null)) { diffs.push(`${op.name}: ${k} ${JSON.stringify(mp[k])} statt ${JSON.stringify(op[k])}`); } }
            const mv = new Map(mp.visuals.map(v => [v.stableId, v]));
            for (const ov of op.visuals) {
                const v = mv.get(ov.stableId), w = `${op.name}/${ov.stableId}`;
                if (!v) { diffs.push(`${w}: fehlt`); continue; }
                if (signature(v) !== signature(ov)) { diffs.push(`${w}: Art/Rollen ${signature(v)} statt ${signature(ov)}`); }
                if (!sameFrac(v.cell, ov.cell)) { diffs.push(`${w}: Lage ${JSON.stringify(v.cell)} statt ${JSON.stringify(ov.cell)}`); }
                if (canon(propsOf(v)) !== canon(propsOf(ov))) { diffs.push(`${w}: Optionen ${canon(propsOf(v))} statt ${canon(propsOf(ov))}`); }
                if (v.title !== ov.title) { diffs.push(`${w}: Titel „${v.title}“ statt „${ov.title}“`); }
                for (const k of ["rect", "typography"]) { if (canon(v[k]) !== canon(ov[k])) { diffs.push(`${w}: ${k} ${canon(v[k])} statt ${canon(ov[k])}`); } }
            }
        });
        for (const z of ["header", "footer", "filter", "chips"]) { if (canon(mk.zones[z]) !== canon(ours.zones[z])) { diffs.push(`zones.${z}: ${canon(mk.zones[z]).slice(0, 200)} statt ${canon(ours.zones[z]).slice(0, 200)}`); } }
        if (canon(mk.app.shell) !== canon(ours.app.shell)) { diffs.push(`app.shell ${canon(mk.app.shell)} statt ${canon(ours.app.shell)}`); }
        if (canon(mk.design) !== canon(ours.design)) { diffs.push(`design ${canon(mk.design).slice(0, 200)} statt ${canon(ours.design).slice(0, 200)}`); }
        if (canon(mk.canvas) !== canon(ours.canvas)) { diffs.push(`canvas ${canon(mk.canvas)} statt ${canon(ours.canvas)}`); }
        check(`${label(f)}: Export aus MockupKitchen gleich dem von dwg (Seiten, Kacheln, Art, Rollen, Lage, Rahmen, Gestaltung)`, diffs.length === 0, diffs.slice(0, 6).join(" | "));
        // specHash: MockupKitchen rechnet analysis.deltaBasis automatisch und legt Template-Schalter ab, dwg nicht (nur Hinweis)
        if (mk.meta.specHash !== ours.meta.specHash) { hashDiff.push(label(f)); }

        // Rundlauf über den echten Export
        const prep = prepareBase(app);
        const back = mergeBase(buildSpec(mk, runSkill(mk), { pageSize: prep.pageSize }).spec, mk, prep);
        let same = true, why = "";
        try { assert.deepStrictEqual(back.spec, JSON.parse(JSON.stringify(app))); } catch (e) { same = false; why = e.message.split("\n").slice(0, 12).join(" "); }
        check(`${label(f)}: MockupKitchen-Export mit --base zurück ergibt die Spec unverändert`, same, why);
        await ctx.close();
    }
} finally {
    await browser.close();
    server.close();
    fs.rmSync(TMP, { recursive: true, force: true });
}
if (hashDiff.length) { console.log(`  --  specHash weicht ab (automatische Analyse in MockupKitchen, nur Hinweis): ${hashDiff.join(", ")}`); }
console.log(`mockup export im Browser: ${n - fails} von ${n} ok`);
process.exit(fails ? 1 : 0);
