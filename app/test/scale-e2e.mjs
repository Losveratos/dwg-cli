// Browser-Test der seitenweiten Skala in der App (Paket 2.5a, docs/notation.md 4.6): `specs/notation.json` in eine
// Minimal-App (dwg app page mit Modell, Feld `scale` aus applyNotation), Konnektor per Mini-DAX auf dem
// Showcase-Datensatz, echte Visuals (ChartKitchen ab 1.60, P&L ab 1.10 mit Skalenmarken K3).
// Je Seite und Gruppe: px je Einheit aus den Marken, jede Kachel höchstens 1 px über ihre Achse neben dem Gruppenmaßstab
// (checkGroup), Gegenprobe data-px; dann Slicer-Wechsel (neu gemessen, wieder gleich) und Klick-Auswahl (Maßstab
// eingefroren). Screenshots unter app/test/out/scale/.
//
//   node app/test/scale-e2e.mjs [--only "Skala je Einheit"]
import esbuild from "esbuild";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { minimalApp } from "./minimal-app.mjs";
import { applyNotation } from "../../notation/lib/apply.mjs";
import { loadCatalog } from "../../templates/lib/catalog.mjs";
import { readModel } from "../../pbip/lib/tmdl.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(HERE, "out", "scale");
const argOf = k => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : null; };
const ONLY = argOf("only");
const MODEL = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "harness"), { recursive: true });

const { readScale, tileAxes, checkGroup, explicitScale } = await import(pathToFileURL(path.join(ROOT, "visuals", "dist", "dwg-visuals.js")).href);
const spec = JSON.parse(fs.readFileSync(path.join(ROOT, "specs", "notation.json"), "utf8"));
const applied = applyNotation(spec, loadCatalog(), readModel(MODEL)).spec;

const { app: APP, src: SRC } = await minimalApp(path.join(OUT, "app"), spec, { connector: "showcase", model: MODEL });
const appFile = fs.readdirSync(path.join(SRC, "dwg", "apps")).find(f => f.endsWith(".ts"));
const withExt = p => [".tsx", ".ts", ""].map(e => p + e).find(f => fs.existsSync(f)) ?? p;
const reactBase = [path.join(APP, "node_modules"), path.join(HERE, "..", "..", "node_modules")]
    .find(d => fs.existsSync(path.join(d, "react", "package.json")));
const reactFrom = createRequire(path.join(reactBase, "x.js"));
await esbuild.build({
    entryPoints: [path.join(HERE, "harness", "shell-main.tsx")],
    bundle: true, format: "esm", splitting: true, outdir: path.join(OUT, "harness"), jsx: "automatic", logLevel: "warning",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
        { name: "single-react", setup(b) { b.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, a => ({ path: reactFrom.resolve(a.path) })); } },
        { name: "harness-resolve", setup(b) {
            b.onResolve({ filter: /^@\/hooks\/use-semantic-model-query$/ }, () => ({ path: path.join(HERE, "harness", "mock-minidax.ts") }));
            b.onResolve({ filter: /^@app\// }, a => ({ path: withExt(path.join(SRC, a.path.slice(5))) }));
            b.onResolve({ filter: /^@shell$/ }, () => ({ path: path.join(SRC, "dwg", "apps", appFile) }));
            b.onResolve({ filter: /^@dataset$/ }, () => ({ path: path.join(HERE, "datasets", "showcase.mjs") }));
        } },
    ],
});
fs.writeFileSync(path.join(OUT, "harness", "index.html"),
    '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Skala · Test</title>' +
    '<style>html,body,#root{margin:0;height:100%}body{font-family:Geist,"Segoe UI",system-ui,sans-serif}</style></head>' +
    '<body><div id="root"></div><script type="module" src="shell-main.js"></script></body></html>');

const DIR = path.join(OUT, "harness");
const server = http.createServer((req, res) => {
    const p = path.join(DIR, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!p.startsWith(DIR) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" });
    fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, r));
const { chromium } = await import("playwright");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1200 } });
let errors = [];
page.on("pageerror", e => errors.push(e.message));
const warnings = [];
page.on("console", m => { if (m.type() === "error") { errors.push(m.text()); } else if (m.type() === "warning" && m.text().startsWith("dwg Skala")) { warnings.push(m.text()); } });

/** Seiten, deren Gruppen beim Laden ohne jeden Befund sein müssen; die übrigen haben bekannte Grenzen der Visuals */
const CLEAN = ["Negative Werte"];
/** Seiten mit bekanntem Basis-Befund (Δ-Lupe springt zwischen ×2 und ×4) */
const BASE_KNOWN = ["Skala je Einheit"];
const fmt = r => r.problems.map(p => `${p.tile}: ${p.text}`).join(" | ");
let fails = 0, oks = 0;
const stats = { groups: 0, baseEqual: 0 };
const check = (name, ok, detail = "") => {
    if (ok) { oks++; } else { fails++; }
    console.log(`  ${ok ? "ok  " : "FEHL"} ${name}${detail ? ` · ${detail}` : ""}`);
};

/** Marken und Zustand je Kachel aus dem DOM */
const snapshot = () => page.$$eval("[data-dwg-tile]", els => els.map(e => ({
    id: e.dataset.dwgTile,
    state: e.querySelector("[data-dwg-scale]")?.getAttribute("data-dwg-scale") ?? null,
    detail: e.querySelector("[data-dwg-scale-state]")?.getAttribute("data-dwg-scale-state") ?? null,
    alert: e.querySelector("[role=alert]")?.textContent ?? "",
    marks: [...e.querySelectorAll('[data-icd="scale"]')].map(m => Object.fromEntries([...m.attributes].map(a => [a.name, a.value]))),
})));
const axesOf = marks => tileAxes(readScale({ querySelectorAll: () => marks.map(a => ({ getAttribute: n => a[n] ?? null })) }));
/** warten, bis keine Kachel mehr misst und die Marken zweimal hintereinander gleich sind */
async function settle() {
    await page.waitForFunction(() => {
        const t = [...document.querySelectorAll("[data-dwg-tile]")];
        return t.length > 0 && t.every(x => x.querySelector("svg") || x.querySelector("[role=alert]") || x.querySelector("[data-dwg-empty]"));
    }, null, { timeout: 45000 });
    let prev = "";
    for (let i = 0; i < 30; i++) {
        await page.waitForTimeout(400);
        const s = await snapshot();
        const key = JSON.stringify(s.map(t => [t.state, t.marks]));
        if (key === prev && s.every(t => t.state !== "measure")) { return s; }
        prev = key;
    }
    return snapshot();
}
/**
 * Prüfung einer Gruppe wie in DwgPage: je Kachel Abweichung über die eigene Achse vom Maßstab s(G). s(G) = kleinster
 * gemessener Maßstab, nach der Klick-Auswahl (`target`) der Zielmaßstab der Koordination (data-dwg-scale-state „s:“):
 * eingefroren hält ChartKitchen den Zielmaßstab fest, P&L nicht (Beschriftungsraum in der Domain). Liegt die P&L dann
 * knapp darunter (Linux-Schriften: 0,4 %, unter 1 px über ihre kurze Achse), wäre der kleinste Maßstab die falsche
 * Referenz: er schöbe die Abweichung auf die längste ChartKitchen-Achse, obwohl gleiche Werte höchstens über die
 * kürzere Achse vergleichbar sind.
 */
function groupCheck(tiles, snap, { target = false } = {}) {
    const members = tiles.map(t => {
        const a = axesOf(snap.find(x => x.id === t.id)?.marks ?? []);
        return { id: t.id, visual: t.visual, base: a.base, var: a.var, ...explicitScale(t.visual, t.objects) };
    }).filter(m => m.base);
    const sOf = id => Number(/ s:(\S+)/.exec(snap.find(x => x.id === id)?.detail ?? "")?.[1]);
    const coord = target ? members.map(m => sOf(m.id)).find(v => Number.isFinite(v) && v > 0) : undefined;
    const s = coord ?? Math.min(...members.map(m => m.base.len / (m.base.max - (m.base.min ?? 0))));
    return { s, members, problems: members.length > 1 ? checkGroup(members, s) : [] };
}
const groupsOf = p => {
    const g = new Map();
    for (const t of p.tiles) {
        const k = t.scale?.group;
        if (!k) { continue; }
        if (!g.has(k)) { g.set(k, []); }
        g.get(k).push(t);
    }
    return [...g].filter(([, list]) => list.length > 1);
};
/**
 * Bewertung einer Gruppe: jede Abweichung, die der Test misst, muss die Koordination für dieselbe Kachel und Achse
 * selbst melden (data-dwg-scale-state „problems:base,var,path“); dann ist sie eine bekannte Grenze der Visuals
 * (Lupensprung, schmales Δ-Panel), sonst ein Fehler. Ohne gemeldete Befunde gilt: alles ≤ 1 px.
 */
function judge(r, snap) {
    const flagged = id => (/problems:(\S+)/.exec(snap.find(t => t.id === id)?.detail ?? "")?.[1] ?? "").split(",").filter(Boolean);
    const unknown = r.problems.filter(p => !flagged(p.tile).includes(p.axis ?? "path"));
    const known = r.problems.filter(p => flagged(p.tile).includes(p.axis ?? "path"));
    return { ok: !unknown.length, unknown, known };
}
const note = j => [j.unknown.length ? `unerklärt: ${j.unknown.map(p => `${p.tile}: ${p.text}`).join(" | ")}` : "",
    j.known.length ? `bekannt (gemeldet): ${j.known.map(p => `${p.tile} ${p.axis ?? "Pfad"}`).join(", ")}` : ""].filter(Boolean).join(" · ");
const pxs = r => r.members.map(m => `${m.id} ${(m.base.len / (m.base.max - (m.base.min ?? 0)) * 1e6).toFixed(3)}`).join(", ");

if (process.argv.includes("--verbose")) { await page.addInitScript(() => { window.__dwgScaleLog = []; }); }
await page.goto(`http://localhost:${server.address().port}/index.html`);
await page.waitForSelector("[data-dwg-menu-toggle]", { timeout: 45000 });
await page.click("[data-dwg-menu-toggle]");
await page.waitForSelector("[data-dwg-menu]");
const links = await page.$$eval("nav[aria-label=Seiten] a", els => els.map(e => ({ href: e.getAttribute("href"), label: e.textContent.trim() })));
await page.keyboard.press("Escape");

let n = 0;
for (const p of applied.pages) {
    if (ONLY && p.name !== ONLY) { continue; }
    const link = links.find(l => l.label.includes(p.name));
    if (!link) { check(`${p.name}: Seite im Menü`, false); continue; }
    errors = [];
    console.log(`${p.name}`);
    await page.evaluate(h => { window.location.hash = h; }, link.href.replace(/^.*#/, "#"));
    warnings.length = 0;
    const snap = await settle();
    if (process.argv.includes("--verbose")) {
        for (const w of warnings) { console.log(`       ${w}`); }
        const log = await page.evaluate(() => window.__dwgScaleLog.splice(0));
        const ax = a => (a ? `[${a.min}, ${a.max}] len ${a.len?.toFixed(1)} z ${a.zoom}` : "-");
        for (const e of log) {
            console.log(e.injected
                ? `       ↳ ${e.group} r${e.round} s ${(e.s * 1e6).toFixed(3)} ${Object.entries(e.injected).map(([k, v]) => `${k}: max ${v.fixedMax?.toFixed?.(0) ?? "-"} var ${v.fixedVarMax?.toFixed?.(0) ?? "-"}`).join(", ")}`
                : `       · ${e.tile} r${e.round} ${e.phase} base ${ax(e.base)} var ${ax(e.var)}`);
        }
        for (const t of snap) { console.log(`       ${t.id} ${t.state} ${t.detail} ${t.marks.map(m => `${m["data-panel"]}/${m["data-axis"]} [${m["data-min"]}, ${m["data-max"]}] len ${m["data-len"]} fixed ${m["data-fixed"]} path ${m["data-path"]}`).join(" ; ")}`); }
    }
    await page.screenshot({ path: path.join(OUT, `${String(++n).padStart(2, "0")}-${p.name.replace(/[^\wäöü]+/gi, "-")}.png`) });
    check("Kacheln ohne Fehler", snap.every(t => !t.alert) && !errors.length, [...snap.filter(t => t.alert).map(t => `${t.id}: ${t.alert}`), ...errors].join(" | "));
    const groups = groupsOf(p);
    if (!groups.length) { check("ohne Skalengruppe: keine Messung, Kacheln sichtbar", snap.every(t => t.state == null)); continue; }
    check("jede Kachel einer Gruppe trägt Skalenmarken", groups.every(([, ts]) => ts.every(t => snap.find(x => x.id === t.id)?.marks.length)),
        groups.flatMap(([, ts]) => ts.filter(t => !snap.find(x => x.id === t.id)?.marks.length).map(t => t.id)).join(", "));
    for (const [key, ts] of groups) {
        const r = groupCheck(ts, snap);
        const j = judge(r, snap);
        // feste Erwartung (Stand ChartKitchen 1.60, P&L 1.10): CLEAN ohne jeden Befund, sonst Basis gleich außer BASE_KNOWN
        if (CLEAN.includes(p.name)) { check(`${p.name}: ohne Befund beim Laden`, !r.problems.length, fmt(r)); }
        if (!BASE_KNOWN.includes(p.name)) {
            const base = r.problems.filter(x => x.axis === "base");
            check(`${p.name}: Basis gleich beim Laden`, !base.length, base.map(x => `${x.tile}: ${x.text}`).join(" | "));
        }
        check(`Gruppe ${key}: gleicher Maßstab (≤ 1 px, sonst von der Koordination gemeldet)`, j.ok, `${pxs(r)} px/Mio.${note(j) ? ` · ${note(j)}` : ""}`);
        stats.groups++;
        if (!r.problems.some(p => p.axis === "base")) { stats.baseEqual++; }
    }

    // Slicer Region: neuer Grundkontext, neu gemessen, wieder gleich
    const region = '[data-dwg-slicer="Region"] button[data-value="Prag"]';
    if (await page.$(region)) {
        await page.click(region);
        const s2 = await settle();
        if (process.argv.includes("--verbose")) {
            for (const t of s2) { console.log(`       ${t.id} ${t.detail} ${t.marks.map(m => `${m["data-panel"]}/${m["data-axis"]} [${m["data-min"]}, ${m["data-max"]}] len ${m["data-len"]} px ${Number(m["data-px"]).toExponential(4)} z ${m["data-zoom"]} path ${m["data-path"]}`).join(" ; ")}`); }
        }
        for (const [key, ts] of groups) {
            const r = groupCheck(ts, s2);
            const j = judge(r, s2);
            check(`Slicer Region Prag: ${key} neu gemessen, gleich`, j.ok, `${pxs(r)}${note(j) ? ` · ${note(j)}` : ""}`);
        }
        // zurück auf „Alle“ (Knopf ohne Wert): gemerkte Lösung oder neu gemessen, wieder gleich (Review H1)
        await page.click('[data-dwg-slicer="Region"] button:not([data-value])');
        const s4 = await settle();
        for (const [key, ts] of groups) {
            const r = groupCheck(ts, s4);
            const j = judge(r, s4);
            check(`Slicer zurück auf Alle: ${key} gleich`, j.ok, `${pxs(r)}${note(j) ? ` · ${note(j)}` : ""}`);
        }
    }

    // Klick-Auswahl in einer ChartKitchen-Kachel: Maßstab eingefroren (px je Einheit bleiben), Aufheben stellt her
    const before = groupCheck(groups[0][1], await snapshot());
    const target = groups[0][1].find(t => t.visual === "chartkitchen");
    const cat = target ? await page.$(`[data-dwg-tile="${target.id}"] g.icd-cat`) : null;
    if (cat) {
        await cat.evaluate(e => e.dispatchEvent(new MouseEvent("click", { bubbles: true })));
        const s3 = await settle();
        if (process.argv.includes("--verbose")) {
            const log = await page.evaluate(() => window.__dwgScaleLog.splice(-40));
            for (const e of log) { console.log(`       ${JSON.stringify(e.injected ? { r: e.round, inj: e.injected } : { t: e.tile, r: e.round, ph: e.phase, max: e.base?.max, fixed: e.base?.fixed, len: e.base?.len })}`); }
            for (const t of s3) { console.log(`       ${t.id} ${t.detail}`); }
        }
        const after = groupCheck(groups[0][1], s3, { target: true });
        const j = judge(after, s3);
        const frozen = s3.filter(t => groups[0][1].some(x => x.id === t.id)).every(t => / frozen/.test(t.detail ?? ""));
        const kept = Math.abs(after.s - before.s) / before.s < 1e-3;
        check("Klick-Auswahl: eingefroren, Gruppe gleich (neu gemessen, wenn die Auswahl die Aufteilung verschiebt)",
            j.ok && frozen, `${kept ? "Maßstab gehalten" : "neu gemessen"} · vorher ${pxs(before)} · nachher ${pxs(after)} · Ziel ${(after.s * 1e6).toFixed(3)}${note(j) ? ` · ${note(j)}` : ""}`);
        await cat.evaluate(e => e.dispatchEvent(new MouseEvent("click", { bubbles: true }))).catch(() => {});
        await settle();
    }
}

// Mindestzahl der Gruppen mit gleicher Basis beim Laden (heute 3 von 4; der Lupensprung auf „Skala je Einheit“ fehlt)
if (!ONLY) { check("Basis gleich in mindestens 3 Gruppen beim Laden", stats.baseEqual >= 3, `${stats.baseEqual} von ${stats.groups}`); }
await browser.close();
server.close();
console.log(`\nSkala e2e: ${oks} ok, ${fails} Fehler; Basis ≤ 1 px in ${stats.baseEqual} von ${stats.groups} Gruppen beim Laden (Bilder unter ${path.relative(ROOT, OUT)})`);
process.exit(fails ? 1 : 0);
