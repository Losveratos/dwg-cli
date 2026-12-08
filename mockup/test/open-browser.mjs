// Browser-Test (Playwright/Chromium) für `dwg mockup open` gegen das echte MockupKitchen aus dem Kitchen-Klon:
//   - Server nur auf 127.0.0.1, Token Pflicht, falscher Host und fremde Herkunft abgelehnt, keine Punktdateien
//   - MockupKitchen öffnet mit genau dem Stand der App-Spec, Token verschwindet aus der Adresszeile, kein Einstieg
//   - eine Kachel per Ziehen auf eine andere ziehen (tauscht), Neuladen behält die Änderung und die Verbindung
//   - „Zurück an dwg“ schreibt die App-Spec: die beiden Kacheln haben die Plätze getauscht, behalten ID, Format,
//     Filter und Titel; alles andere ist unverändert (Rundlauf mit --base)
//   - Adresse außerhalb von localhost: nichts geladen, kein Knopf, keine Anfrage nach außen
//   - live: Entwurf der Seite kommt per `mockup pull` als App-Spec (Tausch schon drin), `mockup push` einer geänderten
//     App-Spec erscheint in der offenen Seite, ifRev schützt vor Überschreiben, Sitzungsdatei da und danach weg
//   - Abbruch (wie Strg+C) ohne Rückgabe lässt die Spec unverändert
// Ohne Kitchen-Klon mit dwg-bridge.js, Playwright oder Python übersprungen.
//   node mockup/test/open-browser.mjs [--kitchen <pfad>]     (sonst DWG_KITCHEN oder ../PowerBI-Kitchen-)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openMockup, identityMap, applyIdentity, servable, fitToSchema, SCHEMA_FILE } from "../lib/open.mjs";
import { findKitchen } from "../build.mjs";
import { pull, push, listSessions, callSession } from "../lib/session.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
let n = 0, fails = 0;
const check = (name, ok, detail = "") => { n++; if (ok) { console.log(`  ok  ${name}`); } else { fails++; console.log(`  FAIL  ${name}${detail ? `  ::  ${String(detail).slice(0, 600)}` : ""}`); } };

// ------------------------------------------------------------------ ohne Browser: Identität und Pfadfilter
{
    const leaf = (id, dwgId) => ({ id, type: "leaf", visual: dwgId === undefined ? null : { kind: "kpi", ...(dwgId ? { dwgId } : {}) } });
    const st = l => ({ pages: [{ layout: { type: "grid", children: l.map(node => ({ node })) } }] });
    const m1 = identityMap(st([leaf("a", "b"), leaf("b", "a"), leaf("c", "c")]));
    check("Identität: getauschte Kacheln tauschen die IDs", m1.get("a") === "b" && m1.get("b") === "a" && m1.size === 2, JSON.stringify([...m1]));
    const m2 = identityMap(st([leaf("x", "a"), leaf("a", null), leaf("n1")]));
    check("Identität: auf freien Platz gezogen, neue Kachel am alten Platz bekommt freie ID", m2.get("x") === "a" && m2.get("a") === "a_2" && !m2.has("n1"), JSON.stringify([...m2]));
    const m3 = identityMap(st([leaf("a", "a"), leaf("k", "a")]));
    check("Identität: kopierte Kachel gilt als neu, das Original behält die ID", m3.size === 0, JSON.stringify([...m3]));
    const spec = { pages: [{ visuals: [{ id: "mk_a", stableId: "a", slug: "a" }], layoutTree: { cells: [{ node: { leaf: "A", stableId: "a" } }] } }], issues: [{ visual: "mk_a", node: "a" }] };
    const out = applyIdentity(spec, new Map([["a", "b"]]));
    check("applyIdentity: stableId, mk_-ID, layoutTree und node, slug bleibt", out.pages[0].visuals[0].stableId === "b" && out.pages[0].visuals[0].id === "mk_b" && out.pages[0].visuals[0].slug === "a"
        && out.pages[0].layoutTree.cells[0].node.stableId === "b" && out.issues[0].visual === "mk_b" && out.issues[0].node === "b", JSON.stringify(out));
    const ok = ["/", "/mockup-kitchen.html", "/assets/mockup/app.js", "/assets/fonts/geist/geist.css", "/datenschutz.html"].every(p => servable(p));
    const no = ["/.git/config", "/assets/../.git/config", "/assets/.env", "/README.md", "/scripts/x.js", "/assets/%2e%2e/x", "/assets", "/assets\\..\\x"].every(p => !servable(p));
    const schema = readJson(SCHEMA_FILE);
    const fit = fitToSchema({ meta: { tool: "x", "x-neu": 1 }, pages: [{ id: "p", visuals: [{ id: "mk_a", typography: { scale: 1.1, kuenftig: true, "x-k": 1 } }] }], zukunft: 1 }, schema);
    const ft = fit.spec.pages[0].visuals[0].typography;
    check("Schema-Anpassung: unbekannte Felder weg (mit Pfad), bekannte und x- bleiben", ft.scale === 1.1 && ft["x-k"] === 1 && !("kuenftig" in ft) && !("zukunft" in fit.spec)
        && fit.spec.meta["x-neu"] === 1 && fit.dropped.get("pages[].visuals[].typography.kuenftig") === 1 && fit.dropped.has("zukunft"), JSON.stringify([...fit.dropped]));
    check("Pfadfilter: Seite, Rechtsseiten und assets/, keine Punktdateien, nichts sonst", ok && no);
}

const skip = why => { console.log(`  --  Browser-Test mockup open übersprungen: ${why}`); console.log(`mockup open: ${n - fails} von ${n} ok`); process.exit(fails ? 1 : 0); };
const KITCHEN = findKitchen();
if (!KITCHEN || !fs.existsSync(path.join(KITCHEN, "mockup-kitchen.html"))) { skip("Kitchen-Klon mit mockup-kitchen.html nicht gefunden (DWG_KITCHEN setzen)"); }
if (!fs.existsSync(path.join(KITCHEN, "assets", "mockup", "dwg-bridge.js"))) { skip(`${KITCHEN} hat noch kein assets/mockup/dwg-bridge.js (MockupKitchen ab 0.15.1)`); }
if (!["python", "python3", "py"].some(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0)) { skip("Python 3 fehlt"); }
let chromium;
try { ({ chromium } = await import("playwright")); } catch { skip("Playwright fehlt"); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mk-open-"));
const SRC = path.join(ROOT, "specs", "notation.json");
const SPEC = path.join(TMP, "notation.json");
fs.copyFileSync(SRC, SPEC);
const before = readJson(SPEC);
const logs = [];

const browser = await chromium.launch();
try {
    // ------------------------------------------------------------------ Server
    let ready;
    const readyP = new Promise(r => { ready = r; });
    const run = openMockup({ spec: SPEC, kitchen: KITCHEN, browser: false, log: m => logs.push(m), onReady: ready });
    run.catch(() => {});
    const info = await Promise.race([readyP, run.then(() => null, e => { throw e; })]);
    const api = `http://127.0.0.1:${info.port}/__dwg/`;
    const get = (p, headers = {}) => new Promise((resolve, reject) => {
        const rq = http.request({ host: "127.0.0.1", port: info.port, path: p, headers }, res => { let b = ""; res.on("data", c => { b += c; }); res.on("end", () => resolve({ status: res.statusCode, body: b })); });
        rq.on("error", reject); rq.end();
    });
    check("Server hört nur auf 127.0.0.1 und nennt die Adresse mit Token", info.url.startsWith(`http://127.0.0.1:${info.port}/mockup-kitchen.html?dwg=`) && info.url.includes(`token=${info.token}`));
    check("Stand ohne Token: 401", (await get("/__dwg/state")).status === 401);
    check("Stand mit falschem Token: 401", (await get("/__dwg/state", { "x-dwg-token": "x".repeat(info.token.length) })).status === 401);
    check("falscher Host (DNS-Rebinding): 421", (await get("/__dwg/state", { host: `evil.example:${info.port}`, "x-dwg-token": info.token })).status === 421);
    check("fremde Herkunft: 403", (await get("/__dwg/state", { origin: "https://evil.example", "x-dwg-token": info.token })).status === 403);
    check("Punktdateien und Repo-Dateien: 404", (await get("/.git/HEAD")).status === 404 && (await get("/README.md")).status === 404);
    const st = await get("/__dwg/state", { "x-dwg-token": info.token });
    const served = JSON.parse(st.body);
    check("Stand mit Token: Arbeitsdatei mit dwgId an jeder Skizze", st.status === 200 && served.file === "notation.json"
        && served.state.pages.every(p => JSON.stringify(p.layout).includes("dwgId")), st.body.slice(0, 200));

    // ------------------------------------------------------------------ Browser: öffnen
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: "de-DE" });
    const page = await ctx.newPage();
    const errors = [], foreign = [];
    // Abgebrochene Abfragen beim Ende von dwg meldet Chromium als Konsolenfehler, die Brücke fängt sie ab
    page.on("console", m => { if (m.type() === "error" && !/^Failed to load resource: net::ERR_CONNECTION_(RESET|REFUSED|CLOSED)/.test(m.text())) { errors.push(`console.error: ${m.text()}`); } });
    page.on("pageerror", e => errors.push(`pageerror: ${e.message}`));
    page.on("dialog", d => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
    page.on("request", r => { if (!r.url().startsWith(`http://127.0.0.1:${info.port}/`) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) { foreign.push(r.url()); } });
    await page.goto(info.url, { waitUntil: "load" });
    const loaded = await page.waitForFunction(() => window.MK_DWG && window.MK_DWG.ready, null, { timeout: 15000 }).then(() => page.evaluate(() => window.MK_DWG.ready), () => false);
    check("MockupKitchen lädt den Stand von dwg", loaded === true, JSON.stringify(await page.evaluate(() => window.MK_DWG && window.MK_DWG.info())));
    const S0 = await page.evaluate(() => ({ name: window.MK.state.name, tool: window.MK.state.tool, pages: window.MK.state.pages.length, href: location.href,
        btn: document.getElementById("btnDwgBack")?.textContent, exportAccent: document.getElementById("btnExport").classList.contains("accent"),
        start: [...document.querySelectorAll("dialog[open]")].map(d => d.id) }));
    check("Stand wie die Spec (Name, Seiten, Werkzeug dwg)", S0.name === before.name && S0.pages === before.pages.length && S0.tool === "dwg mockup export", JSON.stringify(S0));
    check("Token und dwg-Adresse aus der Adresszeile entfernt", !S0.href.includes("token=") && !S0.href.includes("dwg="), S0.href);
    check("Knopf „Zurück an dwg“ da, Export ohne Akzent, kein Einstiegsdialog", S0.btn === "⇠ Zurück an dwg" && !S0.exportAccent && S0.start.length === 0, JSON.stringify(S0));

    // ------------------------------------------------------------------ Kachel ziehen (erste Seite: Anteile auf Deckungsbeitrag)
    const leafOf = id => page.evaluate(id => {
        const leaves = n => (n.type === "leaf" ? [n] : n.children.flatMap(c => leaves(c.node)));
        const l = leaves(window.MK.state.pages[0].layout).find(x => x.visual && x.visual.dwgId === id);
        return l ? l.id : null;
    }, id);
    const [la, lb] = [await leafOf("anteile"), await leafOf("deckungsbeitrag")];
    await page.dragAndDrop(`#stage [data-leaf="${la}"], .tile[data-leaf="${la}"]`, `#stage [data-leaf="${lb}"], .tile[data-leaf="${lb}"]`);
    const swapped = (await leafOf("anteile")) === lb && (await leafOf("deckungsbeitrag")) === la;
    check("Ziehen tauscht die beiden Kacheln in MockupKitchen", swapped, JSON.stringify({ la, lb, now: [await leafOf("anteile"), await leafOf("deckungsbeitrag")] }));

    // Neuladen: Stand bleibt (Autosave), Verbindung aus dem Tab, kein zweites Laden von dwg
    await page.waitForTimeout(500);
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => window.MK_DWG && window.MK_DWG.active && document.getElementById("btnDwgBack"), null, { timeout: 15000 }).catch(() => {});
    const keptSwap = (await leafOf("anteile")) === lb;
    check("Neuladen behält die Änderung und den Knopf", keptSwap && await page.evaluate(() => !!document.getElementById("btnDwgBack")));

    // ------------------------------------------------------------------ Adresse außerhalb von localhost (eigener Kontext, gleicher Server)
    {
        const c2 = await browser.newContext({ locale: "de-DE" });
        const p2 = await c2.newPage();
        const out = [];
        p2.on("request", r => { if (!r.url().startsWith(`http://127.0.0.1:${info.port}/`)) { out.push(r.url()); } });
        await p2.goto(`http://127.0.0.1:${info.port}/mockup-kitchen.html?dwg=${encodeURIComponent("https://evil.example/__dwg/")}&token=${info.token}`, { waitUntil: "load" });
        await p2.waitForTimeout(1200);
        const r2 = await p2.evaluate(() => ({ info: window.MK_DWG.info(), btn: !!document.getElementById("btnDwgBack"), toast: document.getElementById("toast").textContent, href: location.href }));
        check("fremde dwg-Adresse: nichts geladen, kein Knopf, keine Anfrage nach außen, Hinweis", !r2.info.active && !r2.btn && out.length === 0 && /nur 127\.0\.0\.1/.test(r2.toast) && !r2.href.includes("token="), JSON.stringify({ r2, out }));
        await c2.close();
    }

    // ------------------------------------------------------------------ live: Agent liest und schreibt die offene Seite
    const tile = (s, id) => s.pages[0].tiles.find(t => t.id === id);
    const swapBack = s => { const b = JSON.parse(JSON.stringify(s)); [tile(b, "anteile").rect, tile(b, "deckungsbeitrag").rect] = [tile(s, "deckungsbeitrag").rect, tile(s, "anteile").rect]; return b; };
    const sameAs = (a, b) => { try { assert.deepStrictEqual(a, b); return ""; } catch (e) { return e.message.split("\n").slice(0, 14).join(" ") || "anders"; } };
    const sess = listSessions().find(x => x.port === info.port);
    check("Sitzungsdatei für pull/push da (api, Token, Spec, pid)", !!sess && sess.token === info.token && sess.spec === SPEC && sess.pid === process.pid, JSON.stringify(sess ?? null).slice(0, 200));
    await page.evaluate(() => window.MK_DWG.sync());
    const st1 = info.getState();
    check("Entwurf der Seite liegt bei dwg (origin page, Export-Spec dabei)", st1.origin === "page" && !!st1.spec?.meta && st1.rev > 1, JSON.stringify({ rev: st1.rev, origin: st1.origin }));
    check("GET state?since=<aktuelle rev>: 204", (await get(`/__dwg/state?since=${st1.rev}`, { "x-dwg-token": info.token })).status === 204);
    const pulled = await pull({ port: info.port });
    check("mockup pull: App-Spec mit getauschten Kacheln, Rest wie die Ausgangs-Spec", pulled.rev === st1.rev && pulled.moved === 2
        && JSON.stringify(tile(pulled.appSpec, "anteile").rect) === JSON.stringify(tile(before, "deckungsbeitrag").rect) && !sameAs(swapBack(pulled.appSpec), before), sameAs(swapBack(pulled.appSpec), before));
    const agentSpec = JSON.parse(JSON.stringify(pulled.appSpec));
    agentSpec.pages[1].name = "Waagrecht (Agent)";
    let conflict = "";
    try { await push({ port: info.port, appSpec: agentSpec, ifRev: pulled.rev - 1 }); } catch (e) { conflict = `${e.status}`; }
    check("mockup push mit veralteter rev: 409, nichts geändert", conflict === "409" && info.getState().rev === st1.rev, conflict);
    const pushed = await push({ port: info.port, appSpec: agentSpec, ifRev: pulled.rev });
    const shown = await page.waitForFunction(n => window.MK.state.pages[1].name === n, "Waagrecht (Agent)", { timeout: 6000 }).then(() => true, () => false);
    check("mockup push: die offene Seite übernimmt den Stand des Agenten binnen 6 s", shown && pushed.rev === st1.rev + 1 && await page.evaluate(() => window.MK_DWG.info().pulled) === 1,
        JSON.stringify({ rev: pushed.rev, page: await page.evaluate(() => window.MK.state.pages.map(p => p.name)) }));
    const pulled2 = await callSession(sess, "app-spec");
    check("pull direkt nach push: genau die geschobene App-Spec", !sameAs(pulled2.appSpec, agentSpec), sameAs(pulled2.appSpec, agentSpec));

    // ------------------------------------------------------------------ Zurück an dwg
    await page.click("#btnDwgBack");
    const res = await Promise.race([run, new Promise((_, rej) => setTimeout(() => rej(new Error("keine Rückgabe binnen 60 s")), 60000))]).catch(async e => {
        const t = await page.evaluate(() => document.getElementById("toast").textContent).catch(() => "");
        throw new Error(`${e.message}; Toast: ${t}; Log: ${logs.slice(-6).join(" | ")}`);
    });
    const toast = await page.waitForFunction(() => /An dwg übergeben/.test(document.getElementById("toast").textContent), null, { timeout: 5000 }).then(() => page.evaluate(() => document.getElementById("toast").textContent), () => "");
    check("Toast nennt Datei, Seiten und Kacheln", /notation\.json mit 5 Seite\(n\) und 16 Kachel\(n\)/.test(toast), toast);
    check("keine Konsolen- und Seitenfehler", errors.length === 0, errors.join(" | "));
    check("keine Anfrage an fremde Server", foreign.length === 0, foreign.join(" "));
    check("dwg schreibt die App-Spec selbst (ohne --out)", res.file === SPEC && res.written && !res.unchanged && res.returns === 1, JSON.stringify({ file: res.file, written: res.written, moved: res.moved }));

    const after = readJson(SPEC);
    check("Anteile steht jetzt auf dem Platz von Deckungsbeitrag und umgekehrt",
        JSON.stringify(tile(after, "anteile").rect) === JSON.stringify(tile(before, "deckungsbeitrag").rect) && JSON.stringify(tile(after, "deckungsbeitrag").rect) === JSON.stringify(tile(before, "anteile").rect),
        JSON.stringify({ anteile: tile(after, "anteile").rect, db: tile(after, "deckungsbeitrag").rect }));
    // Rest unverändert: Plätze zurücktauschen und Seitenname des Agenten zurück, dann gleich der Ausgangs-Spec (ID, Format, Filter …)
    const back = swapBack(after); back.pages[1].name = before.pages[1].name;
    const why = sameAs(back, before);
    check("Übergabe = Stand des Agenten (Tausch und Seitenname), sonst unverändert (IDs, Formatbereich, Filter, Titel)", !why && !sameAs(after, agentSpec), why || sameAs(after, agentSpec));
    check("Sitzungsdatei nach dem Ende entfernt", !listSessions().some(x => x.port === info.port));
    check("Meldung nennt Rückgabe und lint", logs.some(l => /^Rückgabe 1: .*notation\.json geschrieben, 5 Seiten, 16 Kacheln/.test(l)) && logs.some(l => /dwg lint:/.test(l)), logs.join(" | "));
    const gone = await page.evaluate(() => window.MK_DWG.send().then(() => "ok", e => String(e)));
    check("nach dem Ende: Knopf meldet, dass dwg nicht mehr läuft", gone !== "ok" && await page.evaluate(() => window.MK_DWG.info().error === "gone"), gone);
    await ctx.close();

    // ------------------------------------------------------------------ Abbruch ohne Rückgabe, --out
    {
        const ac = new AbortController();
        const OUT = path.join(TMP, "neu.json");
        const snap = fs.readFileSync(SPEC, "utf8");
        let r2;
        const p = openMockup({ spec: SPEC, out: OUT, kitchen: KITCHEN, browser: false, log: () => {}, signal: ac.signal, onReady: () => setTimeout(() => ac.abort(), 50) });
        try { await p; r2 = "fertig"; } catch (e) { r2 = e.aborted ? "abgebrochen" : e.message; }
        check("Abbruch (Strg+C) ohne Rückgabe: Fehler „abgebrochen“, Spec unverändert, --out nicht angelegt", r2 === "abgebrochen" && fs.readFileSync(SPEC, "utf8") === snap && !fs.existsSync(OUT), r2);
    }
} finally {
    await browser.close();
    fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`mockup open: ${n - fails} von ${n} ok`);
process.exit(fails ? 1 : 0);
