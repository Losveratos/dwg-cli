// Browser-Harness für Paritätstest und Skalen-Snapshot: rendert Kacheln (Abfragetabelle, Rollen, Objekte, Viewport)
// mit dem gebauten Adapter (visuals/dist) in Chromium und gibt je Kachel Texte, Fehler und die Skalenmarken
// `<g data-icd="scale">` (Kitchen-Punkt K3) zurück. Eine Seite, beliebig viele Runden: jede Runde ersetzt alle
// Kacheln (der Snapshot misst mehrmals, docs/notation.md 4.3).
//
//   const h = await openHarness();
//   const seen = await h.render(jobs);   // jobs: [{ page, tile, visual, table, bindings, objects, displayNames, formats, width, height }]
//   await h.close();
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DWG = path.resolve(HERE, "../..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".map": "application/json" };

// Seite des Harness: mountet die Kacheln nacheinander und wartet je Kachel auf onRendered (wie bisher parity.mjs)
const PAGE = `<!doctype html><html lang="de"><head><meta charset="utf-8">
<style>body{margin:0;font-family:"Segoe UI",system-ui,sans-serif;background:#fff}.v{position:relative;margin:0 0 8px}</style></head>
<body><div id="root"></div><script type="module">
import { mountVisual } from "/visuals/dist/dwg-visuals.js";
let handles = [];
window.dwgRender = async jobs => {
  for (const h of handles) { try { h?.destroy?.(); } catch { /* Kachel schon weg */ } }
  handles = [];
  const root = document.getElementById("root");
  root.replaceChildren();
  for (const j of jobs) {
    const el = document.createElement("div");
    el.className = "v"; el.dataset.key = j.page + "/" + j.tile;
    el.style.width = j.width + "px"; el.style.height = j.height + "px";
    root.appendChild(el);
    await new Promise(res => {
      mountVisual(el, { visual: j.visual, table: j.table, bindings: j.bindings, objects: j.objects,
        displayNames: j.displayNames, formats: j.formats, onRendered: res, onError: e => { el.dataset.error = String(e); res(); } })
        .then(h => handles.push(h), e => { el.dataset.error = String(e); res(); });
    });
  }
  return jobs.length;
};
window.dwgReady = true;
</script></body></html>`;

/** Was je Kachel aus dem DOM gelesen wird: Blatt-Texte, P&L-Lupe, Skalenmarken als Attributlisten */
function collect(els) {
    return els.map(el => ({
        key: el.dataset.key, error: el.dataset.error ?? null,
        texts: [...el.querySelectorAll("text, div, span, td, th")].filter(n => !n.children.length).map(n => n.textContent.trim()).filter(Boolean),
        scaleMag: el.querySelectorAll("[data-pnl='scale-mag']").length,
        marks: [...el.querySelectorAll('[data-icd="scale"]')].map(m => Object.fromEntries([...m.attributes].map(a => [a.name, a.value]))),
    }));
}

/** Skalenmarke (Attributliste aus collect) als Element für readScale/parseScale aus scale/src/measure.ts */
export const markElement = attrs => ({ getAttribute: name => (name in attrs ? attrs[name] : null) });

/**
 * Startet Server und Browser. `settle`: Wartezeit nach der letzten Kachel (ms), damit Mehrfach-Renderläufe
 * (P&L Fit-Modus) abgeschlossen sind, bevor gelesen wird.
 */
export async function openHarness({ settle = 500 } = {}) {
    const server = http.createServer((req, res) => {
        const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
        if (url === "/__harness/index.html") { res.writeHead(200, { "content-type": "text/html" }).end(PAGE); return; }
        const p = path.join(DWG, url);
        if (!p.startsWith(DWG) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
        res.writeHead(200, { "content-type": TYPES[path.extname(p)] ?? "application/octet-stream" });
        fs.createReadStream(p).pipe(res);
    });
    await new Promise(r => server.listen(0, r));
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1920, height: 1200 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(`http://localhost:${server.address().port}/__harness/index.html`);
    await page.waitForFunction(() => window.dwgReady === true, null, { timeout: 60000 });
    return {
        errors,
        async render(jobs) {
            await page.evaluate(list => window.dwgRender(list), jobs);
            await page.waitForTimeout(settle);
            return page.$$eval("div.v", collect);
        },
        screenshot: file => page.screenshot({ path: file, fullPage: true }),
        async close() {
            await browser.close();
            server.close();
        },
    };
}
