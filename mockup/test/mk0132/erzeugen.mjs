// Erzeugt die Testspecs aus MockupKitchen 0.13.2 (Playwright, Chromium) auf dem Showcase-Modell (TMDL):
//   app-quer-burger.json         Ziel Fabric App, Full HD, Seiten und Filter im Burger, zwei gespeicherte Filter (Chip-Zeile)
//   app-quer-ohne-chips.json     dasselbe, Chip-Zeile aus
//   handy-chips.json             Vorlage „Handy · Übersicht“ mit Chip-Zeile, Visual-Wechsel an „Top 5“ (gezeigt an Platz 2)
//   handy-ohne-chips.json        dieselbe Vorlage, Chip-Zeile aus (Schalter unter Gespeicherte Filter)
//   frei.json                    Ziel Fabric App, Full HD: eine Kachel neben dem Raster (pixelFree), eine Seite frei
//   handy-ohne-chips-fabric-app-export.zip   „Alles als ZIP herunterladen“ im Exportdialog (Spec, Brief, Doku, Prompt, PNG)
// Export über MockupKitchen selbst (MK_EXPORT.buildSpec bzw. den Knopf im Dialog), Felder der Vorlagen aufs Modell gelegt.
//
//   node mockup/test/mk0132/erzeugen.mjs [--kitchen <Kitchen-Checkout auf 0.13.2>]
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
const kitchen = findKitchen(process.argv);
if (!kitchen) { console.error("Kitchen-Checkout nicht gefunden (--kitchen <Pfad> oder DWG_KITCHEN)."); process.exit(1); }

let chromium;
try { ({ chromium } = await import("playwright")); } catch {
    ({ chromium } = createRequire(path.join(execSync("npm root -g").toString().trim(), "x.js"))("playwright"));
}
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png" };
const server = http.createServer((req, res) => {
    const p = path.join(kitchen, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!p.startsWith(kitchen) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream" });
    fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, r));
const tmdl = ["Fakten", "Kalender", "Produkt", "Kunde", "Konto"].map(t => ({ name: `${t}.tmdl`, text: fs.readFileSync(path.join(MODEL, "tables", `${t}.tmdl`), "utf8") }));
const browser = await chromium.launch();

/** Frische Seite mit MockupKitchen, Modell geladen, Vorlagen-Felder aufs Showcase-Modell umgebogen */
async function fresh(name) {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
    page.setDefaultTimeout(30000);
    page.on("dialog", d => d.accept());
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(`http://localhost:${server.address().port}/mockup-kitchen.html`);
    await page.waitForFunction(() => window.MK && window.MK_EXPORT && window.MK_APPMODE);
    const version = await page.evaluate(async ({ files, name }) => {
        const MK = window.MK;
        MK.reset();
        await MK.ingestTmdlFiles(files.map(f => new File([f.text], f.name)), { source: "ZlatyLev Showcase.SemanticModel" });
        MK.state.name = name;
        Object.assign(MK.state.report, { audience: "Vertriebsleitung", purpose: "Monatsstand Vertrieb: Umsatz, Deckungsbeitrag und GuV gegen Plan." });
        // Felder der Vorlagen auf das Showcase-Modell legen, bevor MockupKitchen sie auflöst (wie im Workshop gebunden)
        const CAT = window.MK_CATALOG;
        const kpi = { Umsatz: "Umsatz", Revenue: "Umsatz", Marge: "DB", Margin: "DB", Deckungsbeitrag: "DB", Kosten: "Kosten", Cost: "Kosten" };
        const col = { "DimDate.Month": "Kalender.Monatsname", "DimProduct.Product": "Produkt.Sorte", "DimProduct.Category": "Produkt.Sorte",
            "DimRegion.Region": "Kunde.Region", "DimCustomer.Customer": "Kunde.Region", "DimAccount.AccountGroup": "Konto.L1", "DimAccount.Account": "Konto.L2" };
        const scen = ref => (/\.PY$/.test(ref) ? "PY bis Ist" : /\.PL$/.test(ref) ? "PL bis Ist" : "AC");
        const walk = (n, fn) => { if (!n) return; if (n.type === "leaf") fn(n); (n.children || []).forEach(c => walk(c.node || c, fn)); };
        const remap = leaf => {
            const v = leaf.visual; if (!v || !v.roleRefs) return;
            const r = v.roleRefs, key = Object.keys(kpi).find(k => (v.title || "").includes(k));
            const guv = Object.values(r).flat().some(ref => ref.startsWith("DimAccount."));
            const base = guv ? "GuV" : key ? kpi[key] : (v.kind === "kpi" ? "Absatz hl" : "Umsatz");
            const out = {};
            for (const [role, refs] of Object.entries(r)) {
                if (role === "fc") continue;   // Showcase hat keine Forecast-Spalte
                out[role] = refs.map(ref => (ref.startsWith("_Measures.") ? `Fakten.${base} ${role === "indicator" ? "AC" : scen(ref)}` : col[ref] || "Produkt.Sorte"));
            }
            if (v.kind === "pnl") { out.rowType = ["Konto.RowType"]; out.formulaDef = ["Konto.FormulaDef"]; }
            if (r.fc) v.scenario = (v.scenario || "AC/PL").replace(/\/FC$/, "");
            v.roleRefs = out;
        };
        CAT.templates.filter(t => t.id.startsWith("app-")).forEach(t => { const tree = t.tree; t.tree = () => { const n = tree(); walk(n, remap); return n; }; });
        window.__remap = n => walk(n, remap);
        return window.MK_VERSION;
    }, { files: tmdl, name });
    return { page, errors, version };
}

/** Spec exportieren und schreiben (Zeitstempel fest, damit die Datei nur bei echten Änderungen wechselt) */
async function save(page, errors, file) {
    const spec = await page.evaluate(() => window.MK_EXPORT.buildSpec());
    spec.meta.exportedAt = "2026-12-01T12:00:00.000Z";
    fs.writeFileSync(path.join(HERE, file), JSON.stringify(spec, null, 2) + "\n");
    const missing = spec.fields.filter(f => f.missing).map(f => f.ref);
    console.log(`  ${file}: ${spec.pages.length} Seiten, ${spec.canvas.width} × ${spec.canvas.height}, Ziel ${spec.meta.target}, skill „${spec.meta.skill}“` +
        `${missing.length ? `; Felder nicht im Modell: ${missing.join(", ")}` : ""}${errors.length ? `; Seitenfehler: ${errors.join(" | ")}` : ""}`);
    return spec;
}

/** Handy-Vorlage mit Slicern im Burger, zwei gespeicherten Filtern und Visual-Wechsel an „Top 5“ (Tabelle, Balken gezeigt, Linie) */
async function phone(page, chipsOn) {
    await page.evaluate(chips => {
        const MK = window.MK, S = MK.state;
        MK.applyTemplate("app-phone", { confirmed: true });
        S.chrome.filter.fields = [{ table: "Kalender", name: "Jahr", kind: "column", default: "2026", type: "dropdown" }, { table: "Produkt", name: "Sorte", kind: "column", type: "list" }];
        S.views = [{ id: MK.uid(), name: "Helles Lager", filters: "Produkt.Sorte = Helles Lager" }, { id: MK.uid(), name: "Lager", filters: "Produkt.Sorte = Helles Lager, Dunkles Lager" }];
        if (!chips) S.chrome.chips = Object.assign({}, S.chrome.chips, { on: false });
        const top = MK.leaves(S.pages[0].layout).find(l => l.visual && l.visual.kind === "bars").visual;
        top.altLabel = "Balken";
        top.alts = [{ kind: "table", engine: "ck", title: top.title, altLabel: "Tabelle", roles: { rows: top.roles.category, ac: top.roles.ac, ref: top.roles.ref } },
            { kind: "line", engine: "ck", title: top.title, altLabel: "Linie", roles: { category: top.roles.category, ac: top.roles.ac, ref: top.roles.ref } }];
        top.altIx = 1;
        S.cur = S.pages[0].id;
        MK.syncFieldFlags(); MK.commit();
    }, chipsOn);
}

/** Querformat Ziel App: GuV-Cockpit und Monatsgespräch, Seiten und Filter im Burger */
async function landscape(page) {
    await page.evaluate(() => {
        const MK = window.MK, S = MK.state;
        window.MK_APPMODE.applyTarget("app", { defaults: true });
        MK.applyTemplate("app-pnl", { confirmed: true });
        S.pages[0].name = "GuV";
        const tree = window.MK_CATALOG.templates.find(t => t.id === "app-monthly").tree();
        S.pages.push({ id: MK.uid(), name: "Monat", notes: "", layout: MK.layoutOf(tree) });
        S.chrome.filter.fields = [{ table: "Kalender", name: "Jahr", kind: "column", default: "2026", type: "dropdown" }, { table: "Kunde", name: "Region", kind: "column", type: "list" }];
        S.cur = S.pages[0].id;
        MK.syncFieldFlags(); MK.commit();
    });
}

try {
    // 1. App quer mit Burger, mit und ohne Chip-Zeile
    for (const [chips, file] of [[true, "app-quer-burger.json"], [false, "app-quer-ohne-chips.json"]]) {
        const { page, errors, version } = await fresh("ZLATÝ LEV App");
        if (chips) { console.log(`MockupKitchen ${version} aus ${kitchen}`); }
        await landscape(page);
        await page.evaluate(on => {
            const MK = window.MK, S = MK.state;
            S.views = [{ id: MK.uid(), name: "Prag", filters: "Kunde.Region = Prag" }, { id: MK.uid(), name: "2025", filters: "Kalender.Jahr = 2025" }];
            if (!on) S.chrome.chips = Object.assign({}, S.chrome.chips, { on: false });
            MK.commit();
        }, chips);
        await save(page, errors, file);
        await page.close();
    }
    // 2. und 3. Handy mit und ohne Chip-Zeile, dazu das ZIP aus dem Exportdialog
    for (const [chips, file] of [[true, "handy-chips.json"], [false, "handy-ohne-chips.json"]]) {
        const { page, errors } = await fresh("ZLATÝ LEV Handy");
        await phone(page, chips);
        if (!chips) {
            // Chip-Zeile über den Schalter im Abschnitt Gespeicherte Filter prüfen: derselbe Zustand wie gesetzt
            const on = await page.evaluate(() => window.MK.chipsOn ? window.MK.chipsOn() : null);
            if (on !== false && on !== null) { throw new Error(`Chip-Zeile ist noch an (chipsOn ${on})`); }
        }
        const spec = await save(page, errors, file);
        if (!chips) {
            await page.evaluate(() => { const d = document.querySelector("dialog[open]"); if (d) d.close(); });
            await page.click("#btnExport");
            await page.waitForSelector("#btnExpAll", { state: "visible" });
            const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.click("#btnExpAll")]);
            const name = download.suggestedFilename();
            const target = path.join(HERE, "handy-ohne-chips-fabric-app-export.zip");
            await download.saveAs(target);
            console.log(`  ${path.basename(target)} (im Browser „${name}“, ${fs.statSync(target).size} Byte, Spec-Hash ${spec.meta.specHash})`);
        }
        await page.close();
    }
    // 4. Seite und Kachel frei
    {
        const { page, errors } = await fresh("ZLATÝ LEV Frei");
        await landscape(page);
        await page.evaluate(() => {
            const MK = window.MK, S = MK.state;
            // Kachel „Ergebnisbrücke“ auf der GuV-Seite frei und 10 px tiefer gezogen (Teilung der rechten Spalte verschoben)
            const p0 = S.pages[0];
            const right = p0.layout.children[1].node;
            right.children[0].size *= 1.04;
            const bridge = MK.leaves(p0.layout).find(l => l.visual && l.visual.kind === "bridge");
            bridge.pixelFree = true;
            // Seite „Monat“ frei: Teilung der oberen Zeile neben dem Raster
            const p1 = S.pages[1];
            p1.pixelFree = true;
            p1.layout.children[0].size *= 1.13;
            S.cur = p0.id;
            MK.commit();
        });
        await save(page, errors, "frei.json");
        await page.close();
    }
} finally {
    await browser.close();
    server.close();
}
