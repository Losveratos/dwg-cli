// Test für `dwg mcp`: echter MCP-Client über stdio gegen `node dwg.mjs mcp`, mit der Showcase-Spec.
//   1. ohne Browser: initialize (mit und ohne MCP Apps), Werkzeuge, Patch, open → get_state → apply → Entwurf der Seite →
//      get_state → handover (--base), Schutz der Zieldatei, Sicherheit der Browser-Ansicht (Host, Origin, Token, CSP)
//   2. Browser (Playwright): MockupKitchen im Chat (Sandbox-iframe mit Mini-Host, postMessage wie MCP Apps) und als
//      Adresse auf 127.0.0.1: Stand laden, Änderung des Agenten live, Änderung in der Seite lesen, Knopf „Übergeben“
//   Ohne Kitchen-Klon, Python oder Playwright wird der jeweilige Teil übersprungen.
//   node mcp/test/mcp.mjs [--kitchen <pfad>] [--keep]
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyPatch, mergePatch } from "../lib/patch.mjs";
import { stateOf, specOf } from "../../mockup/lib/export.mjs";
import { tagState } from "../../mockup/lib/open.mjs";
import { rescueFile } from "../lib/session.mjs";
import { findKitchen } from "../../mockup/build.mjs";
import { UI_URI, UI_MIME, UI_EXT } from "../server.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const argv = process.argv.slice(2);
const KITCHEN = findKitchen(argv);
let n = 0, fails = 0;
const check = (name, ok, detail = "") => { n++; if (ok) { console.log(`  ok  ${name}`); } else { fails++; console.log(`  FAIL  ${name}${detail ? `  ::  ${String(detail).slice(0, 600)}` : ""}`); } };
const done = () => { console.log(`dwg mcp: ${n - fails} von ${n} ok`); process.exit(fails ? 1 : 0); };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-mcp-test-"));
process.on("exit", () => {
    // Entwurfssicherungen der Testziele (liegen im Temp-Ordner des Benutzers, nicht in TMP)
    for (const t of ["showcase.edit.json", "notation.edit.json", "inline.json", "url.json"]) { fs.rmSync(rescueFile(path.join(TMP, t)), { force: true }); }
    if (!argv.includes("--keep")) { fs.rmSync(TMP, { recursive: true, force: true }); }
});
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));

// ------------------------------------------------------------------ Patch (ohne Server)
{
    const d = { a: [1, 2, 3], b: { c: "x" } };
    const p = applyPatch(d, [{ op: "replace", path: "/b/c", value: "y" }, { op: "add", path: "/a/-", value: 4 }, { op: "remove", path: "/a/0" },
        { op: "move", from: "/b/c", path: "/z" }, { op: "copy", from: "/a", path: "/b/a" }, { op: "test", path: "/z", value: "y" }]);
    check("JSON Patch: alle Operationen, Eingabe unverändert", JSON.stringify(p) === JSON.stringify({ a: [2, 3, 4], b: { a: [2, 3, 4] }, z: "y" }) && d.b.c === "x", JSON.stringify(p));
    let err = "";
    try { applyPatch(d, [{ op: "replace", path: "/q/1", value: 1 }]); } catch (e) { err = e.message; }
    check("JSON Patch: falscher Pfad mit verständlicher Meldung", /Operation 1 \(replace\).*\/q\/1/.test(err), err);
    check("Merge Patch: null löscht, Listen ersetzen", JSON.stringify(mergePatch({ a: 1, b: { c: 1, d: 2 }, l: [1] }, { a: null, b: { d: 3 }, l: [2] })) === JSON.stringify({ b: { c: 1, d: 3 }, l: [2] }));
}

// ------------------------------------------------------------------ MCP-Client über stdio
class Client {
    constructor({ env = {}, cwd = ROOT } = {}) {
        this.p = spawn(process.execPath, [...ENTRY, ...(KITCHEN ? ["--kitchen", KITCHEN] : [])],
            { cwd, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, DWG_MCP_NO_BROWSER: "1", CLAUDE_CODE_ENTRYPOINT: "", ...env } });
        this.id = 0; this.waiting = new Map(); this.buf = ""; this.err = ""; this.bad = [];
        this.p.stdout.setEncoding("utf8");
        this.p.stdout.on("data", d => {
            this.buf += d;
            let i;
            while ((i = this.buf.indexOf("\n")) >= 0) {
                const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
                let m; try { m = JSON.parse(line); } catch { this.bad.push(line); continue; }
                const w = this.waiting.get(m.id); if (w) { this.waiting.delete(m.id); w(m); }
            }
        });
        this.p.stderr.on("data", d => { this.err += d; });
    }
    request(method, params = {}) {
        const id = ++this.id;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`timeout ${method}\n${this.err.slice(-800)}`)), 120000);
            this.waiting.set(id, m => { clearTimeout(timer); resolve(m); });
            this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        });
    }
    notify(method, params = {}) { this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n"); }
    async tool(name, args = {}) {
        const m = await this.request("tools/call", { name, arguments: args });
        if (m.error) { throw new Error(`${name}: ${m.error.message}`); }
        return { ...m.result, data: m.result.structuredContent ?? m.result._meta?.["dwg/data"] };
    }
    async init(ui) {
        const caps = ui ? { extensions: { [UI_EXT]: { mimeTypes: [UI_MIME] } } } : {};
        const r = await this.request("initialize", { protocolVersion: "2025-06-18", capabilities: caps, clientInfo: { name: "dwg-test", version: "1" } });
        this.notify("notifications/initialized");
        return r.result;
    }
    close() { this.p.stdin.end(); return new Promise(r => this.p.on("close", r)); }
}

// `node dwg.mjs mcp`, solange dwg.mjs den Befehl noch nicht kennt der Server direkt
const ENTRY = /cmd === "mcp"/.test(fs.readFileSync(path.join(ROOT, "dwg.mjs"), "utf8")) ? [path.join(ROOT, "dwg.mjs"), "mcp"] : [path.join(ROOT, "mcp", "server.mjs")];
const SHOWCASE = path.join(ROOT, "specs", "showcase.json");
const hasPython = ["python", "python3", "py"].some(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0);
if (!KITCHEN) { console.log("  --  Kitchen-Klon nicht gefunden (DWG_KITCHEN): Ansicht nur live, Test ohne Netz übersprungen"); done(); }

const spec = path.join(TMP, "showcase.json");
fs.copyFileSync(SHOWCASE, spec);
const original = fs.readFileSync(spec, "utf8");
const c = new Client({ cwd: TMP });
let view = null;
try {
    const init = await c.init(false);
    check("initialize: Protokoll, Server dwg, MCP-Apps-Erweiterung gemeldet", init.protocolVersion === "2025-06-18" && init.serverInfo.name === "dwg" && !!init.capabilities.extensions?.[UI_EXT], JSON.stringify(init).slice(0, 300));
    const list = (await c.request("tools/list")).result.tools;
    const names = list.map(t => t.name);
    check("tools/list: kitchen_open, get_state, apply, wait, handover, sync, check, build", ["kitchen_open", "kitchen_get_state", "kitchen_apply", "kitchen_wait", "kitchen_handover", "kitchen_sync", "dwg_check", "dwg_build_app", "dwg_build_pbip"].every(x => names.includes(x)), names.join(","));
    check("Lese-Werkzeuge schreiben nicht (kein file-Parameter an kitchen_get_state), Übergabe als schreibend markiert", !list.find(t => t.name === "kitchen_get_state").inputSchema.properties.file && list.find(t => t.name === "kitchen_handover").annotations.destructiveHint === true);
    const disc = await c.request("server/discover");
    check("unbekannte Methode (server/discover): -32601, Server läuft weiter", disc.error?.code === -32601 && !!(await c.request("ping")).result);
    const rel = await c.tool("kitchen_open", { spec: "specs/notation.json", out: "notation.edit.json" });
    check("relativer Pfad, den es im Arbeitsordner nicht gibt: Rückfall auf den dwg-Ordner, Ziel im Arbeitsordner", rel.data?.file === path.join(ROOT, "specs", "notation.json") && rel.data?.target === path.join(TMP, "notation.edit.json"), rel.content[0].text);
    const miss = await c.tool("kitchen_open", { spec: "gibtsnicht.json" });
    check("fehlende Spec: Meldung nennt beide Ordner und rät zum absoluten Pfad", miss.isError && miss.content[0].text.includes(TMP) && /absoluten Pfad/.test(miss.content[0].text), miss.content[0].text);
    const open = list.find(t => t.name === "kitchen_open"), sync = list.find(t => t.name === "kitchen_sync");
    check("kitchen_open verweist auf die UI-Ressource, kitchen_sync nur für die App", open._meta.ui.resourceUri === UI_URI && JSON.stringify(sync._meta.ui.visibility) === '["app"]' && !sync._meta.ui.resourceUri);
    check("Beschreibungen deutsch und englisch", list.filter(t => !t.name.endsWith("sync")).every(t => /[äöüß]|Öffnet|Liest|Schiebt|Holt|Schreibt/.test(t.description) && /\b(the|a|an)\b/i.test(t.description)));
    const res = (await c.request("resources/read", { uri: UI_URI })).result.contents[0];
    check("resources/read: eine HTML-Datei mit Adapter, ohne fremde Skripte und ohne dwg-bridge", res.mimeType === UI_MIME && res.text.includes("dwg-mcp-adapter") && !/<script[^>]+\ssrc=/.test(res.text) && !res.text.includes("data-src=\"assets/mockup/dwg-bridge.js\"") && res.text.length > 500_000, `${res.mimeType} ${res.text.length}`);
    check("resources/read: keine Verbindung nach außen erlaubt (CSP ohne Domains)", res._meta.ui.csp.connectDomains.length === 0 && res._meta.ui.csp.resourceDomains.length === 0);

    // ---- öffnen (Browser-Ansicht, ohne Systembrowser)
    const o = await c.tool("kitchen_open", { spec: "showcase.json", out: "showcase.edit.json" });
    const so = o.data;
    check("kitchen_open ohne MCP Apps: Adresse auf 127.0.0.1 mit Token im Fragment", so.view === "browser" && /^http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]{20,}&session=/.test(so.url) && so.pages === 47, o.content[0].text);
    check("Ohne MCP Apps kein structuredContent (Claude Code zeigte sonst JSON statt Text), Daten in _meta", !("structuredContent" in o) && !!o._meta?.["dwg/data"]);
    check("kitchen_open schreibt nichts", fs.readFileSync(spec, "utf8") === original && !fs.existsSync(path.join(TMP, "showcase.edit.json")));
    view = new URL(so.url);
    const token = new URLSearchParams(view.hash.slice(1)).get("token");

    // ---- Sicherheit der Browser-Ansicht
    const req = (p, { method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
        const r = http.request({ host: "127.0.0.1", port: view.port, path: p, method, headers }, res => { let b = ""; res.on("data", d => { b += d; }); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: b })); });
        r.on("error", reject); if (body) { r.write(body); } r.end();
    });
    const syncBody = JSON.stringify({ session: so.session, rev: -1 });
    const okHdr = { "content-type": "application/json", "x-dwg-token": token, host: `127.0.0.1:${view.port}` };
    const page = await req("/");
    check("GET /: Seite mit strenger CSP (connect nur self, keine fremden Quellen) und ohne Einbettung", page.status === 200 && /connect-src 'self'/.test(page.headers["content-security-policy"]) && !/https?:/.test(page.headers["content-security-policy"]) && page.headers["x-frame-options"] === "DENY");
    check("Sync ohne Token: 401", (await req("/__dwg/sync", { method: "POST", headers: { ...okHdr, "x-dwg-token": "falsch" }, body: syncBody })).status === 401);
    check("Sync mit fremdem Host (DNS-Rebinding): 421", (await req("/__dwg/sync", { method: "POST", headers: { ...okHdr, host: `evil.example:${view.port}` }, body: syncBody })).status === 421);
    check("Sync mit fremder Origin: 403", (await req("/__dwg/sync", { method: "POST", headers: { ...okHdr, origin: "https://evil.example" }, body: syncBody })).status === 403);
    check("Sync als Formular (kein JSON): 415", (await req("/__dwg/sync", { method: "POST", headers: { ...okHdr, "content-type": "text/plain" }, body: syncBody })).status === 415);
    check("andere Pfade: 404", (await req("/../showcase.json")).status === 404 && (await req("/.git/config")).status === 404);
    const first = JSON.parse((await req("/__dwg/sync", { method: "POST", headers: okHdr, body: syncBody })).body);
    check("Sync mit Token: Stand mit rev 1 und 47 Seiten", first.rev === 1 && first.state?.pages?.length === 47 && first.file === "showcase.edit.json", JSON.stringify(first).slice(0, 200));

    // ---- lesen und ändern
    const g1 = await c.tool("kitchen_get_state", {});
    check("kitchen_get_state: Kurzfassung aus der Datei", g1.data.source === "file" && g1.data.pages === 47 && g1.data.detail[0].tiles.length > 0);
    check("Überblick knapp: eine Zeile je Seite, unter 12 kB für 47 Seiten", g1.content[0].text.length < 12000 && g1.content[0].text.split("\n").filter(l => /^\d+ /.test(l)).length === 47, `${g1.content[0].text.length} Zeichen`);
    const t0 = g1.data.detail[0].tiles[0];
    const a1 = await c.tool("kitchen_apply", { patch: [{ op: "replace", path: "/pages/0/tiles/0/title", value: "Vom Agenten" }, { op: "replace", path: "/pages/1/name", value: "Seite vom Agenten" }] });
    check("kitchen_apply (Patch): rev steigt, nichts geschrieben", a1.data.rev === 2 && fs.readFileSync(spec, "utf8") === original && !a1.isError, a1.content[0].text);
    const g2 = await c.tool("kitchen_get_state", { page: "0" });
    check("kitchen_get_state nach apply: Stand des Agenten", g2.data.source === "agent" && g2.data.detail[0].tiles[0].title === "Vom Agenten");
    const bad = await c.tool("kitchen_apply", { patch: [{ op: "replace", path: "/pages/99/name", value: "x" }] });
    check("kitchen_apply mit falschem Pfad: Fehler, Stand bleibt", bad.isError && /pages\/99/.test(bad.content[0].text));
    const pushed = JSON.parse((await req("/__dwg/sync", { method: "POST", headers: okHdr, body: JSON.stringify({ session: so.session, rev: 1 }) })).body);
    check("Seite holt die Änderung ab (rev 2, Kachel mit dwgId)", pushed.rev === 2 && pushed.state.pages[1].name === "Seite vom Agenten" && JSON.stringify(pushed.state).includes("\"dwgId\""));

    // ---- Entwurf der Seite (wie MockupKitchen ihn schickt) und Übergabe
    if (!hasPython) { console.log("  --  Python fehlt: Import des Entwurfs übersprungen"); }
    else {
        const mine = JSON.parse(original);
        mine.pages[0].tiles[0].title = "Vom Agenten";
        mine.pages[1].name = "Seite vom Agenten";
        mine.pages[2].name = "Seite vom Menschen";
        const st = tagState(stateOf(mine).state);
        const draft = { spec: specOf(st), state: st };
        const stale = JSON.parse((await req("/__dwg/sync", { method: "POST", headers: okHdr, body: JSON.stringify({ session: so.session, rev: 1, draft }) })).body);
        check("Entwurf zu altem Stand wird nicht angenommen", stale.accepted === false && stale.rev === 2);
        const acc = JSON.parse((await req("/__dwg/sync", { method: "POST", headers: okHdr, body: JSON.stringify({ session: so.session, rev: 2, draft, handover: true }) })).body);
        check("Entwurf mit Übergabe angenommen", acc.accepted === true && acc.handed === true && !acc.state);
        const g3 = await c.tool("kitchen_get_state", { detail: "summary" });
        const names3 = g3.data.detail.map(p => p.name);
        check("kitchen_get_state liest die Änderung der Seite", g3.data.source === "page" && names3[2] === "Seite vom Menschen" && names3[1] === "Seite vom Agenten" && g3.data.handedOver, names3.slice(0, 3).join(" | "));
        const h = await c.tool("kitchen_handover", {});
        const out = path.join(TMP, "showcase.edit.json");
        const written = fs.existsSync(out) ? readJson(out) : null;
        const base = JSON.parse(original);
        check("kitchen_handover schreibt die App-Spec ans Ziel und gibt den Pfad zurück", h.data.file === out && h.data.source === "handover" && !!written, h.content[0].text);
        check("Übergabe: Änderungen von Agent und Mensch, Rest wie die Ausgangs-Spec (--base)", written && written.pages[2].name === "Seite vom Menschen" && written.pages[0].tiles[0].title === "Vom Agenten"
            && written.pages.length === 47 && JSON.stringify(written.pages[5]) === JSON.stringify(base.pages[5]) && JSON.stringify(written.pages[0].tiles[0].objects) === JSON.stringify(base.pages[0].tiles[0].objects));
        check("Ausgangs-Spec unverändert", fs.readFileSync(spec, "utf8") === original);
        check("nach der Übergabe: handedOver wieder false", (await c.tool("kitchen_get_state", {})).data.handedOver === false);
        // zweite Runde: der Mensch ändert weiter und übergibt erneut, die zweite Übergabe nimmt den neuen Stand
        mine.pages[6].name = "Zweite Runde";
        const st2 = tagState(stateOf(mine).state);
        const waiting = c.tool("kitchen_wait", { timeout: 60 });
        await new Promise(r => setTimeout(r, 300));
        const t1 = Date.now();
        const pong = await c.request("ping");
        check("ping antwortet sofort, während kitchen_wait läuft", !!pong.result && Date.now() - t1 < 2000);
        const hs = await req("/__dwg/sync", { method: "POST", headers: okHdr, body: JSON.stringify({ session: so.session, rev: 2, draft: { spec: specOf(st2), state: st2 }, handover: true }) });
        check("Antwort an die Seite: der Agent wartet schon (Toast „Der Agent übernimmt“)", JSON.parse(hs.body).waiting === true && JSON.parse(hs.body).handed === true, hs.body.slice(0, 200));
        const w = await waiting;
        check("kitchen_wait kehrt beim Klick auf Übergeben zurück", w.data.result === "handover", w.content[0].text);
        const h3 = await c.tool("kitchen_handover", {});
        check("zweite Übergabe schreibt den neuen Stand (nicht den alten)", readJson(out).pages[6].name === "Zweite Runde" && readJson(out).pages[2].name === "Seite vom Menschen", h3.content[0].text);
        fs.writeFileSync(out, "{}\n");
        const h2 = await c.tool("kitchen_handover", {});
        check("Ziel inzwischen fremd geändert: Stand geht daneben (.aus-mockup.json)", h2.data.file.endsWith("showcase.edit.aus-mockup.json") && fs.readFileSync(out, "utf8") === "{}\n", h2.data.file);
        // ungesicherte Änderung: kitchen_open ersetzt nicht still; Entwurf bleibt gesichert und lässt sich weiterführen
        mine.pages[7].name = "Nicht übergeben";
        const st3 = tagState(stateOf(mine).state);
        await req("/__dwg/sync", { method: "POST", headers: okHdr, body: JSON.stringify({ session: so.session, rev: 2, draft: { spec: specOf(st3), state: st3 } }) });
        const refuse = await c.tool("kitchen_open", { spec: "showcase.json", out: "showcase.edit.json" });
        check("kitchen_open über ungesicherte Änderungen: abgelehnt mit Hinweis auf replace", refuse.isError && /replace=true/.test(refuse.content[0].text), refuse.content[0].text);
        fs.utimesSync(out, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
        const again = await c.tool("kitchen_open", { spec: "showcase.json", out: "showcase.edit.json", replace: true });
        check("neu geöffnet: gesicherter Entwurf wird gemeldet", !again.isError && /resume=true/.test(again.content[0].text), again.content[0].text);
        const resumed = await c.tool("kitchen_open", { spec: "showcase.json", out: "showcase.edit.json", resume: true });
        const g4 = await c.tool("kitchen_get_state", {});
        check("resume=true führt den Entwurf weiter", /weitergeführt/.test(resumed.content[0].text) && g4.data.detail[7].name === "Nicht übergeben" && g4.data.source === "page", g4.data.detail[7].name);
        fs.rmSync(rescueFile(out), { force: true });
    }
    check("stdout enthält nur JSON-RPC", c.bad.length === 0, c.bad.slice(0, 3).join("\n"));
} catch (e) {
    check("MCP-Ablauf ohne Ausnahme", false, `${e.stack}\n${c.err.slice(-1500)}`);
}
await c.close();

// ------------------------------------------------------------------ Browser
let chromium;
try { ({ chromium } = await import("playwright")); } catch { console.log("  --  Playwright fehlt: Browser-Test übersprungen"); done(); }
if (!hasPython) { console.log("  --  Python fehlt: Browser-Test übersprungen"); done(); }

/** Mini-Host wie in MCP Apps: Sandbox-iframe (eigene, undurchsichtige Herkunft), JSON-RPC per postMessage */
function hostPage() {
    return `<!doctype html><meta charset="utf-8"><title>Host</title><body style="margin:0">
<iframe id="v" sandbox="allow-scripts allow-forms allow-popups" style="width:1500px;height:900px;border:0"></iframe>
<script>
const f = document.getElementById('v'); window.log = []; window.messages = []; let toolResult = null;
const reply = (id, result) => f.contentWindow.postMessage({ jsonrpc: '2.0', id, result }, '*');
window.addEventListener('message', async ev => {
  if (ev.source !== f.contentWindow) return;
  const m = ev.data; window.log.push(m.method || ('antwort ' + m.id));
  if (m.method === 'ui/initialize') { reply(m.id, { protocolVersion: '2026-01-26', hostInfo: { name: 'test-host', version: '1' }, hostCapabilities: { openLinks: {}, serverTools: {} }, hostContext: { theme: 'light', displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'] } }); }
  else if (m.method === 'ui/notifications/initialized') { f.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: toolResult }, '*'); }
  else if (m.method === 'tools/call') { const r = await window.callTool(m.params.name, m.params.arguments); reply(m.id, r); }
  else if (m.method === 'ui/message') { window.messages.push(m.params); reply(m.id, {}); }
  else if (m.method === 'ui/request-display-mode') { reply(m.id, { mode: m.params.mode }); }
  else if (m.id != null) { reply(m.id, {}); }
});
window.boot = (html, tr) => { toolResult = tr; f.srcdoc = html; };
</script>`;
}

const browser = await chromium.launch();
try {
    // ---- Chat-Ansicht (MCP Apps)
    const spec2 = path.join(TMP, "inline.json");
    fs.copyFileSync(SHOWCASE, spec2);
    const c2 = new Client({ cwd: TMP });
    const i2 = await c2.init(true);
    check("Client mit MCP Apps: Server meldet die Erweiterung", !!i2.capabilities.extensions?.[UI_EXT]);
    const html = (await c2.request("resources/read", { uri: UI_URI })).result.contents[0].text;
    const o2 = await c2.tool("kitchen_open", { spec: "inline.json" });
    check("kitchen_open mit MCP Apps: Ansicht im Chat, keine Adresse", o2.data.view === "inline" && !o2.data.url, JSON.stringify(o2.data).slice(0, 200));
    const ctx = await browser.newContext({ viewport: { width: 1520, height: 920 } });
    const pg = await ctx.newPage();
    const outside = [];
    pg.on("request", r => { if (!/^(about:|data:|blob:)/.test(r.url())) { outside.push(r.url()); } });
    await pg.exposeFunction("callTool", (name, args) => c2.tool(name, args));
    await pg.setContent(hostPage());
    await pg.evaluate(([h, tr]) => window.boot(h, tr), [html, { content: o2.content, structuredContent: o2.structuredContent }]);
    const frame = () => pg.frames().find(f => f !== pg.mainFrame());
    await pg.waitForFunction(() => window.log.includes("tools/call"), null, { timeout: 30000 });
    const fr = frame();
    await fr.waitForFunction(() => window.DWG_MCP && window.DWG_MCP.rev === 1 && window.MK && window.MK.state.pages.length === 47, null, { timeout: 30000 });
    check("Chat: ui/initialize, initialized, dann Stand über kitchen_sync (47 Seiten)", (await pg.evaluate(() => window.log.slice(0, 2))).join() === "ui/initialize,ui/notifications/initialized");
    check("Chat: kein Einstieg und keine Tour, Knöpfe Übergeben und Vollbild da", await fr.evaluate(() => !document.querySelector("dialog[open]") && !!document.querySelector("#btnDwgBack") && !!document.querySelector("#btnDwgFull")));
    await c2.tool("kitchen_apply", { patch: [{ op: "replace", path: "/pages/0/name", value: "Live vom Agenten" }] });
    await fr.waitForFunction(() => window.MK.state.pages[0].name === "Live vom Agenten", null, { timeout: 15000 });
    check("Chat: kitchen_apply erscheint live in der Seite", true);
    // Änderung des Menschen: Seite umbenennen wie über die Oberfläche (MK.state + commit löst mk:changed aus)
    await fr.evaluate(() => { const s = window.MK.state; s.pages[3].name = "Vom Menschen im Chat"; window.MK.commit(); });
    await pg.waitForTimeout(2500);
    const g = await c2.tool("kitchen_get_state", {});
    check("Chat: kitchen_get_state liest die Änderung des Menschen", g.data.source === "page" && g.data.detail[3].name === "Vom Menschen im Chat" && g.data.detail[0].name === "Live vom Agenten", g.data.detail.slice(0, 4).map(p => p.name).join(" | "));
    await fr.click("#btnDwgBack");
    await pg.waitForFunction(() => window.messages.length > 0, null, { timeout: 30000 });
    const msg = await pg.evaluate(() => window.messages[0]);
    check("Chat: Übergeben schickt eine Nachricht an den Agenten (ui/message)", msg.role === "user" && /kitchen_handover/.test(msg.content.text), JSON.stringify(msg));
    const h = await c2.tool("kitchen_handover", {});
    const w = readJson(spec2);
    check("Chat: kitchen_handover schreibt die Spec mit beiden Änderungen", h.data.source === "handover" && w.pages[0].name === "Live vom Agenten" && w.pages[3].name === "Vom Menschen im Chat", h.content[0].text);
    await pg.screenshot({ path: path.join(TMP, "inline.png") });
    if (argv.includes("--keep")) { fs.copyFileSync(path.join(TMP, "inline.png"), path.join(ROOT, "mcp", "test", "inline.png")); }
    check("Chat: keine Anfrage nach außen", outside.length === 0, outside.slice(0, 5).join(", "));
    await ctx.close();
    await c2.close();

    // ---- Browser-Adresse (ohne MCP Apps)
    const spec3 = path.join(TMP, "url.json");
    fs.copyFileSync(SHOWCASE, spec3);
    const c3 = new Client({ cwd: TMP });
    await c3.init(false);
    const o3 = await c3.tool("kitchen_open", { spec: "url.json" });
    const ctx3 = await browser.newContext({ viewport: { width: 1500, height: 900 } });
    const p3 = await ctx3.newPage();
    const out3 = [];
    p3.on("request", r => { if (!r.url().startsWith(new URL(o3.data.url).origin) && !/^(data:|blob:)/.test(r.url())) { out3.push(r.url()); } });
    await p3.goto(o3.data.url);
    await p3.waitForFunction(() => window.DWG_MCP && window.DWG_MCP.rev === 1 && window.MK.state.pages.length === 47, null, { timeout: 30000 });
    check("Browser: Token verschwindet aus der Adresszeile", !p3.url().includes("token"), p3.url());
    await c3.tool("kitchen_apply", { merge: { name: "Showcase vom Agenten" } });
    await p3.waitForFunction(() => window.MK.state.name === "Showcase vom Agenten" || window.DWG_MCP.rev === 2, null, { timeout: 15000 });
    check("Browser: kitchen_apply erscheint live", await p3.evaluate(() => window.DWG_MCP.rev === 2));
    await p3.evaluate(() => { window.MK.state.pages[4].name = "Vom Menschen im Browser"; window.MK.commit(); });
    await p3.click("#btnDwgBack");
    await p3.waitForFunction(() => window.DWG_MCP.sent > 0, null, { timeout: 15000 });
    const h3 = await c3.tool("kitchen_handover", {});
    check("Browser: Übergeben und kitchen_handover schreiben die Spec", h3.data.source === "handover" && readJson(spec3).pages[4].name === "Vom Menschen im Browser", h3.content[0].text);
    await p3.reload();
    await p3.waitForFunction(() => window.DWG_MCP && window.DWG_MCP.rev === 2, null, { timeout: 30000 });
    check("Browser: Neuladen behält die Verbindung", await p3.evaluate(() => window.MK.state.pages[4].name === "Vom Menschen im Browser"));
    check("Browser: keine Anfrage nach außen", out3.length === 0, out3.slice(0, 5).join(", "));
    await ctx3.close();
    await c3.close();
} catch (e) {
    check("Browser-Ablauf ohne Ausnahme", false, e.stack);
} finally { await browser.close(); }
done();
