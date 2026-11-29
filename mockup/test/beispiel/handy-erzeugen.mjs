// Erzeugt mockup-spec-handy.json mit MockupKitchen (Playwright, Chromium): Vorlage „Handy · Übersicht“ (1080 × 1920,
// canvas.base 400, Tab-Leiste, Burger), dazu Showcase-Modell (TMDL), Felder der Vorlage auf das Modell gelegt, Slicer
// Jahr und Sorte im Burger, zwei gespeicherte Filter, eine Ansicht der Seite „Verlauf“ (Tabelle statt Linie) und ein
// Visual-Wechsel an der Kachel „Top 5“ (Balken oder Tabelle). Export über MockupKitchen selbst (MK_EXPORT.buildSpec).
//
//   node mockup/test/beispiel/handy-erzeugen.mjs [--kitchen <Kitchen-Checkout>]
//
// Kitchen-Pfad wie bei `dwg mockup build` (--kitchen, DWG_KITCHEN, Klon neben dem Repo, installierter Skill).
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findKitchen } from "../../build.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
const MODEL = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel", "definition");
const OUT = path.join(HERE, "mockup-spec-handy.json");
const kitchen = findKitchen(process.argv);
if (!kitchen) { console.error("Kitchen-Checkout nicht gefunden (--kitchen <Pfad> oder DWG_KITCHEN)."); process.exit(1); }

let chromium;
try { ({ chromium } = await import("playwright")); } catch {
    ({ chromium } = createRequire(path.join(execSync("npm root -g").toString().trim(), "x.js"))("playwright"));
}
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".json": "application/json" };
const server = http.createServer((req, res) => {
    const p = path.join(kitchen, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!p.startsWith(kitchen) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream" });
    fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, r));
const browser = await chromium.launch();
try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    page.setDefaultTimeout(20000);
    page.on("dialog", d => d.accept());
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(`http://localhost:${server.address().port}/mockup-kitchen.html`);
    await page.waitForFunction(() => window.MK && window.MK_EXPORT);
    const tmdl = ["Fakten", "Kalender", "Produkt", "Kunde"].map(t => ({ name: `${t}.tmdl`, text: fs.readFileSync(path.join(MODEL, "tables", `${t}.tmdl`), "utf8") }));
    const version = await page.evaluate(async files => {
        const MK = window.MK;
        MK.reset();
        await MK.ingestTmdlFiles(files.map(f => new File([f.text], f.name)), { source: "ZlatyLev Showcase.SemanticModel" });
        MK.state.name = "ZLATÝ LEV Handy";
        Object.assign(MK.state.report, { audience: "Vertriebsleitung unterwegs", purpose: "Monatsstand Vertrieb auf dem Handy: Umsatz, Absatz, Deckungsbeitrag gegen Plan." });
        return window.MK_VERSION;
    }, tmdl);
    // Felder der Vorlage auf das Showcase-Modell legen, bevor MockupKitchen sie auflöst (wie im Workshop gebunden)
    await page.evaluate(() => {
        const CAT = window.MK_CATALOG;
        const kpi = { Umsatz: "Umsatz", Revenue: "Umsatz", Marge: "DB", Margin: "DB", Kosten: "Kosten", Cost: "Kosten" };
        const col = { Month: "Kalender.Monatsname", Monat: "Kalender.Monatsname", Product: "Produkt.Sorte", Produkt: "Produkt.Sorte", Region: "Kunde.Region", Category: "Produkt.Sorte" };
        const scen = ref => (/\.PY$/.test(ref) ? "PY" : /\.PL$/.test(ref) ? "PL bis Ist" : "AC");
        const walk = (n, fn) => { if (!n) return; if (n.type === "leaf") fn(n); (n.children || []).forEach(c => walk(c.node || c, fn)); };
        const remap = leaf => {
            const v = leaf.visual; if (!v || !v.roleRefs) return;
            const r = v.roleRefs, key = Object.keys(kpi).find(k => (v.title || "").startsWith(k));
            const base = key ? kpi[key] : (v.kind === "kpi" ? "Absatz hl" : "Umsatz");
            if (v.kind === "kpi" && !key) v.title = "Absatz hl";
            const out = {};
            for (const [role, refs] of Object.entries(r)) {
                if (role === "fc") continue;   // Showcase hat keine Forecast-Spalte (Kalender[Ist] ist umgekehrt)
                out[role] = refs.map(ref => (ref.startsWith("_Measures.") ? `Fakten.${base} ${role === "indicator" ? "AC" : scen(ref)}` : col[ref.split(".")[1]] || "Produkt.Sorte"));
            }
            if (r.fc) v.scenario = "AC/PL";
            v.roleRefs = out;
        };
        CAT.templates.filter(t => t.id.startsWith("app-phone")).forEach(t => { const tree = t.tree; t.tree = () => { const n = tree(); walk(n, remap); return n; }; });
    });
    // Vorlage über die Oberfläche anwenden, wie im Workshop
    await page.click("#btnTemplates");
    await page.click('[data-tpl="app-phone"]');
    await page.evaluate(() => {
        const MK = window.MK, S = MK.state;
        const F = ref => { const i = ref.indexOf("."); const table = ref.slice(0, i), name = ref.slice(i + 1);
            const tb = S.model.tables.find(t => t.name === table);
            return { table, name, kind: tb && tb.measures.some(m => m.name === name) ? "measure" : "column" }; };
        // Slicer im Burger
        S.chrome.filter.fields = [{ table: "Kalender", name: "Jahr", kind: "column", default: "2026", type: "dropdown" }, { table: "Produkt", name: "Sorte", kind: "column", type: "list" }];
        // gespeicherte Filter (Chip-Zeile)
        S.views = [{ id: MK.uid(), name: "Helles Lager", filters: "Produkt.Sorte = Helles Lager" }, { id: MK.uid(), name: "Lager", filters: "Produkt.Sorte = Helles Lager, Dunkles Lager" }];
        // Ansicht „Tabelle“ der Seite Verlauf
        const trend = S.pages[1]; MK.gotoPage ? MK.gotoPage(trend.id) : (S.cur = trend.id);
        const view = MK.addView(); view.viewLabel = "Tabelle"; trend.viewLabel = "Diagramm"; view.name = `${trend.name} · Tabelle`;
        const first = MK.leaves(view.layout).find(l => l.visual); first.visual.kind = "table"; first.visual.roles = { rows: [F("Kalender.Monatsname")], ac: [F("Fakten.Umsatz AC")], ref: [F("Fakten.Umsatz PY")] };
        // Visual-Wechsel an „Top 5“: Balken (gezeigt) oder Tabelle
        const top = MK.leaves(S.pages[0].layout).find(l => l.visual && l.visual.kind === "bars").visual;
        top.altLabel = "Balken";
        top.alts = [{ kind: "table", engine: "ck", title: top.title, altLabel: "Tabelle", roles: { rows: top.roles.category, ac: top.roles.ac, ref: top.roles.ref } }];
        top.altIx = 0;
        S.cur = S.pages[0].id;
        MK.syncFieldFlags(); MK.commit();
    });
    const spec = await page.evaluate(() => window.MK_EXPORT.buildSpec());
    if (errors.length) { console.log(`  Seitenfehler: ${errors.join(" | ")}`); }
    spec.meta.exportedAt = "2026-11-29T12:00:00.000Z";
    fs.writeFileSync(OUT, JSON.stringify(spec, null, 2) + "\n");
    const missing = spec.fields.filter(f => f.missing).map(f => f.ref);
    console.log(`MockupKitchen ${version}: ${path.relative(ROOT, OUT)} (${spec.pages.length} Seiten, ${spec.canvas.width} × ${spec.canvas.height}, base ${spec.canvas.base})`);
    if (missing.length) { console.log(`  Felder nicht im Modell: ${missing.join(", ")}`); }
    if (errors.length) { console.log(`  Seitenfehler: ${errors.join(" | ")}`); }
} finally {
    await browser.close();
    server.close();
}
