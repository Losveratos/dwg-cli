// Test für `dwg mcp`: echter MCP-Client über stdio gegen `node dwg.mjs mcp`, mit der Showcase-Spec.
//   1. ohne Browser: initialize (mit und ohne MCP Apps), Werkzeuge, Patch, open → get_state → apply → Entwurf der Seite
//      (dieselbe API wie `dwg mockup open`) → Übergabe (--base), Schutz der Zieldatei, Sicherheit der Sitzung, Sicherung
//   2. gemischt: MCP öffnen, `dwg mockup pull` und `push` (CLI) auf dieselbe Seite, kitchen_get_state sieht es; und
//      umgekehrt `mockup open` starten, kitchen_attach, lesen, ändern, übergeben
//   3. Browser (Playwright): MockupKitchen im Chat (Sandbox-iframe mit Mini-Host, postMessage wie MCP Apps) und als
//      Adresse auf 127.0.0.1: Stand laden, Änderung des Agenten live, Änderung in der Seite lesen, Knopf „Zurück an dwg“
//   Ohne Kitchen-Klon mit dwg-bridge.js (MockupKitchen ab 0.15.1), Python oder Playwright wird der Teil übersprungen.
//   node mcp/test/mcp.mjs [--kitchen <pfad>] [--keep]
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyPatch, mergePatch } from "../lib/patch.mjs";
import { stateOf, specOf } from "../../mockup/lib/export.mjs";
import { tagState, openMockup } from "../../mockup/lib/open.mjs";
import { listSessions } from "../../mockup/lib/session.mjs";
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
    for (const t of ["showcase.edit.json", "notation.edit.json", "inline.json", "url.json", "mix.json", "mix2.json"]) { fs.rmSync(rescueFile(path.join(TMP, t)), { force: true }); }
    if (!argv.includes("--keep")) { fs.rmSync(TMP, { recursive: true, force: true }); }
});
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const wait = ms => new Promise(r => setTimeout(r, ms));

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
        this.p = spawn(process.execPath, [path.join(ROOT, "dwg.mjs"), "mcp", "--kitchen", KITCHEN],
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

/** HTTP an die Sitzung (wie dwg-bridge.js bzw. mockup pull|push) */
const http1 = (port, p, { method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: p, method, headers }, res => { let b = ""; res.on("data", d => { b += d; }); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: b, json: () => JSON.parse(b) })); });
    r.on("error", reject); if (body) { r.write(typeof body === "string" ? body : JSON.stringify(body)); } r.end();
});
/** dwg-Befehl wie auf der Kommandozeile */
const dwgCli = (args, cwd = TMP) => spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), ...args], { cwd, encoding: "utf8" });

const SHOWCASE = path.join(ROOT, "specs", "showcase.json");
const hasPython = ["python", "python3", "py"].some(c => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0);
if (!KITCHEN || !fs.existsSync(path.join(KITCHEN, "mockup-kitchen.html"))) { console.log("  --  Kitchen-Klon nicht gefunden (DWG_KITCHEN): Test ohne Netz übersprungen"); done(); }
if (!fs.existsSync(path.join(KITCHEN, "assets", "mockup", "dwg-bridge.js"))) { console.log(`  --  ${KITCHEN} hat noch kein assets/mockup/dwg-bridge.js (MockupKitchen ab 0.15.1): Test übersprungen`); done(); }
if (!hasPython) { console.log("  --  Python fehlt (mockup import): Test übersprungen"); done(); }

const spec = path.join(TMP, "showcase.json");
fs.copyFileSync(SHOWCASE, spec);
const original = fs.readFileSync(spec, "utf8");
const c = new Client({ cwd: TMP });
try {
    const init = await c.init(false);
    check("initialize: Protokoll, Server dwg, MCP-Apps-Erweiterung gemeldet", init.protocolVersion === "2025-06-18" && init.serverInfo.name === "dwg" && !!init.capabilities.extensions?.[UI_EXT], JSON.stringify(init).slice(0, 300));
    const list = (await c.request("tools/list")).result.tools;
    const names = list.map(t => t.name);
    check("tools/list: kitchen_open, attach, get_state, apply, wait, handover, sync, check, build", ["kitchen_open", "kitchen_attach", "kitchen_get_state", "kitchen_apply", "kitchen_wait", "kitchen_handover", "kitchen_sync", "dwg_check", "dwg_build_app", "dwg_build_pbip"].every(x => names.includes(x)), names.join(","));
    check("Lese-Werkzeuge schreiben nicht (kein file-Parameter an kitchen_get_state), Übergabe als schreibend markiert", !list.find(t => t.name === "kitchen_get_state").inputSchema.properties.file && list.find(t => t.name === "kitchen_handover").annotations.destructiveHint === true);
    const disc = await c.request("server/discover");
    check("unbekannte Methode (server/discover): -32601, Server läuft weiter", disc.error?.code === -32601 && !!(await c.request("ping")).result);
    const rel = await c.tool("kitchen_open", { spec: "specs/notation.json", out: "notation.edit.json" });
    check("relativer Pfad, den es im Arbeitsordner nicht gibt: Rückfall auf den dwg-Ordner, Ziel im Arbeitsordner", rel.data?.file === path.join(ROOT, "specs", "notation.json") && rel.data?.target === path.join(TMP, "notation.edit.json"), rel.content[0].text);
    const miss = await c.tool("kitchen_open", { spec: "gibtsnicht.json" });
    check("fehlende Spec: Meldung nennt beide Ordner und rät zum absoluten Pfad", miss.isError && miss.content[0].text.includes(TMP) && /absoluten Pfad/.test(miss.content[0].text), miss.content[0].text);
    const open = list.find(t => t.name === "kitchen_open"), sync = list.find(t => t.name === "kitchen_sync");
    check("kitchen_open verweist auf die UI-Ressource, kitchen_sync nur für die App", open._meta.ui.resourceUri === UI_URI && JSON.stringify(sync._meta.ui.visibility) === '["app"]' && !sync._meta.ui.resourceUri);
    check("Beschreibungen deutsch und englisch", list.filter(t => !t.name.endsWith("sync")).every(t => /[äöüß]|Öffnet|Liest|Schiebt|Holt|Schreibt|Hängt/.test(t.description) && /\b(the|a|an)\b/i.test(t.description)));
    const res = (await c.request("resources/read", { uri: UI_URI })).result.contents[0];
    check("resources/read: eine HTML-Datei mit Adapter und dwg-bridge.js (dieselbe API wie im Browser), ohne fremde Skripte",
        res.mimeType === UI_MIME && res.text.includes("dwg-mcp-adapter") && res.text.includes("data-src=\"assets/mockup/dwg-bridge.js\"") && !/<script[^>]+\ssrc=/.test(res.text) && res.text.length > 500_000, `${res.mimeType} ${res.text.length}`);
    check("resources/read: keine Verbindung nach außen erlaubt (CSP ohne Domains)", res._meta.ui.csp.connectDomains.length === 0 && res._meta.ui.csp.resourceDomains.length === 0);

    // ---- öffnen (Browser-Adresse, ohne Systembrowser): dieselbe Sitzung wie dwg mockup open
    const o = await c.tool("kitchen_open", { spec: "showcase.json", out: "showcase.edit.json" });
    const so = o.data;
    const port = so.port;
    check("kitchen_open ohne MCP Apps: Adresse von mockup open auf 127.0.0.1 (mockup-kitchen.html?dwg=…&token=…)", so.view === "browser" && new RegExp(`^http://127\\.0\\.0\\.1:${port}/mockup-kitchen\\.html\\?dwg=.+&token=[\\w-]{20,}$`).test(so.url) && so.pages === 47, o.content[0].text);
    check("Meldung nennt den Port für mockup pull und push", o.content[0].text.includes(`--port ${port}`), o.content[0].text);
    check("Ohne MCP Apps kein structuredContent (Claude Code zeigte sonst JSON statt Text), Daten in _meta", !("structuredContent" in o) && !!o._meta?.["dwg/data"]);
    check("kitchen_open schreibt nichts", fs.readFileSync(spec, "utf8") === original && !fs.existsSync(path.join(TMP, "showcase.edit.json")));
    const sess = listSessions().find(s => s.port === port);
    check("Sitzungsdatei wie bei mockup open (für pull/push): Spec, Ziel, Token, pid des Servers", !!sess && sess.spec === spec && sess.target === path.join(TMP, "showcase.edit.json") && sess.pid === c.p.pid, JSON.stringify(sess ?? null).slice(0, 200));
    const notation = listSessions().filter(s => s.spec === path.join(ROOT, "specs", "notation.json"));
    check("ersetzte Sitzung ist zu (ihre Sitzungsdatei ist weg)", notation.length === 0, JSON.stringify(notation));
    const token = sess.token;

    // ---- Sicherheit der Sitzung
    const okHdr = { "content-type": "application/json", "x-dwg-token": token };
    const req = (p, o2 = {}) => http1(port, p, { ...o2, headers: { ...okHdr, ...(o2.headers ?? {}) } });
    check("API ohne Token: 401", (await req("/__dwg/state", { headers: { "x-dwg-token": "falsch" } })).status === 401);
    check("API mit fremdem Host (DNS-Rebinding): 421", (await req("/__dwg/state", { headers: { host: `evil.example:${port}` } })).status === 421);
    check("API mit fremder Origin: 403", (await req("/__dwg/state", { headers: { origin: "https://evil.example" } })).status === 403);
    check("Punktdateien und Repo-Dateien: 404", (await req("/.git/config")).status === 404 && (await req("/README.md")).status === 404);
    const pg = await req("/mockup-kitchen.html");
    check("Seite: nicht in fremde Seiten einbettbar", pg.status === 200 && pg.headers["x-frame-options"] === "DENY" && /frame-ancestors 'none'/.test(pg.headers["content-security-policy"]));
    const first = (await req("/__dwg/state")).json();
    check("GET state: Stand rev 1, 47 Seiten, Datei des Ziels", first.rev === 1 && first.state?.pages?.length === 47 && first.file === "showcase.edit.json", JSON.stringify(first).slice(0, 200));

    // ---- lesen und ändern
    const g1 = await c.tool("kitchen_get_state", {});
    check("kitchen_get_state: Kurzfassung aus der Datei", g1.data.source === "file" && g1.data.pages === 47 && g1.data.detail[0].tiles.length > 0);
    check("Überblick knapp: eine Zeile je Seite, unter 12 kB für 47 Seiten", g1.content[0].text.length < 12000 && g1.content[0].text.split("\n").filter(l => /^\d+ /.test(l)).length === 47, `${g1.content[0].text.length} Zeichen`);
    const a1 = await c.tool("kitchen_apply", { patch: [{ op: "replace", path: "/pages/0/tiles/0/title", value: "Vom Agenten" }, { op: "replace", path: "/pages/1/name", value: "Seite vom Agenten" }] });
    check("kitchen_apply (Patch): rev steigt, nichts geschrieben", a1.data.rev === 2 && fs.readFileSync(spec, "utf8") === original && !a1.isError, a1.content[0].text);
    const g2 = await c.tool("kitchen_get_state", { page: "0" });
    check("kitchen_get_state nach apply: Stand des Agenten", g2.data.source === "agent" && g2.data.detail[0].tiles[0].title === "Vom Agenten");
    const bad = await c.tool("kitchen_apply", { patch: [{ op: "replace", path: "/pages/99/name", value: "x" }] });
    check("kitchen_apply mit falschem Pfad: Fehler, Stand bleibt", bad.isError && /pages\/99/.test(bad.content[0].text));
    const pushed = (await req("/__dwg/state?since=1")).json();
    check("Seite holt die Änderung ab (rev 2, origin agent, Kachel mit dwgId)", pushed.rev === 2 && pushed.origin === "agent" && pushed.state.pages[1].name === "Seite vom Agenten" && JSON.stringify(pushed.state).includes("\"dwgId\""));
    check("GET state?since=2: 204", (await req("/__dwg/state?since=2")).status === 204);

    // ---- Entwurf der Seite (wie dwg-bridge.js ihn schickt) und Übergabe
    const mine = JSON.parse(original);
    mine.pages[0].tiles[0].title = "Vom Agenten";
    mine.pages[1].name = "Seite vom Agenten";
    mine.pages[2].name = "Seite vom Menschen";
    const st = tagState(stateOf(mine).state);
    const draft = rev => ({ spec: specOf(st), state: st, rev });
    const stale = await req("/__dwg/draft", { method: "POST", body: draft(1) });
    check("Entwurf zu altem Stand: 409, nicht angenommen", stale.status === 409 && stale.json().rev === 2, stale.body);
    const acc = await req("/__dwg/draft", { method: "POST", body: draft(2) });
    check("Entwurf zum aktuellen Stand angenommen (rev 3)", acc.status === 200 && acc.json().rev === 3, acc.body);
    const g3 = await c.tool("kitchen_get_state", { detail: "summary" });
    const names3 = g3.data.detail.map(p => p.name);
    check("kitchen_get_state liest die Änderung der Seite", g3.data.source === "page" && names3[2] === "Seite vom Menschen" && names3[1] === "Seite vom Agenten" && g3.data.connected === true && !g3.data.handedOver, `${names3.slice(0, 3).join(" | ")} ${JSON.stringify({ ...g3.data, detail: undefined })}`);
    const out = path.join(TMP, "showcase.edit.json");
    const ret = await req("/__dwg/return", { method: "POST", body: draft(3) });
    check("Zurück an dwg (POST return): schreibt die App-Spec sofort, Sitzung bleibt", ret.status === 200 && ret.json().stay === true && fs.existsSync(out), ret.body.slice(0, 200));
    const h = await c.tool("kitchen_handover", {});
    const written = readJson(out);
    const base = JSON.parse(original);
    check("kitchen_handover meldet die Übergabe (Pfad, Quelle Klick), schreibt nicht doppelt", h.data.file === out && h.data.source === "handover", h.content[0].text);
    check("Übergabe: Änderungen von Agent und Mensch, Rest wie die Ausgangs-Spec (--base)", written.pages[2].name === "Seite vom Menschen" && written.pages[0].tiles[0].title === "Vom Agenten"
        && written.pages.length === 47 && JSON.stringify(written.pages[5]) === JSON.stringify(base.pages[5]) && JSON.stringify(written.pages[0].tiles[0].objects) === JSON.stringify(base.pages[0].tiles[0].objects));
    check("Ausgangs-Spec unverändert", fs.readFileSync(spec, "utf8") === original);
    check("nach der Übergabe: handedOver wieder false", (await c.tool("kitchen_get_state", {})).data.handedOver === false);
    // zweite Runde: der Mensch ändert weiter und übergibt erneut, kitchen_wait kehrt beim Klick zurück
    mine.pages[6].name = "Zweite Runde";
    const st2 = tagState(stateOf(mine).state);
    const waiting = c.tool("kitchen_wait", { timeout: 110 });
    await wait(300);
    const t1 = Date.now();
    const pong = await c.request("ping");
    check("ping antwortet sofort, während kitchen_wait läuft", !!pong.result && Date.now() - t1 < 2000);
    const ret2 = await req("/__dwg/return", { method: "POST", body: { spec: specOf(st2), state: st2, rev: 4 } });
    const w = await waiting;
    check("kitchen_wait kehrt beim Klick auf „Zurück an dwg“ zurück", ret2.status === 200 && w.data.result === "handover", w.content[0].text);
    const h3 = await c.tool("kitchen_handover", {});
    check("zweite Übergabe: neuer Stand in der Datei", readJson(out).pages[6].name === "Zweite Runde" && readJson(out).pages[2].name === "Seite vom Menschen" && h3.data.source === "handover", h3.content[0].text);
    // ohne Klick: kitchen_handover schreibt den aktuellen Stand selbst, nie über fremde Änderungen
    await c.tool("kitchen_apply", { merge: { name: "Ohne Klick" } });
    fs.writeFileSync(out, "{}\n");
    const h2 = await c.tool("kitchen_handover", {});
    check("ohne Klick, Ziel inzwischen fremd geändert: Stand geht daneben (.aus-mockup.json)", h2.data.file.endsWith("showcase.edit.aus-mockup.json") && h2.data.source === "agent"
        && fs.readFileSync(out, "utf8") === "{}\n" && readJson(h2.data.file).name === "Ohne Klick", h2.content[0].text);
    // ungesicherte Änderung: kitchen_open ersetzt nicht still; Entwurf bleibt gesichert und lässt sich weiterführen
    mine.pages[7].name = "Nicht übergeben";
    const st3 = tagState(stateOf(mine).state);
    const rev3 = (await req("/__dwg/state")).json().rev;
    await req("/__dwg/draft", { method: "POST", body: { spec: specOf(st3), state: st3, rev: rev3 } });
    const refuse = await c.tool("kitchen_open", { spec: "showcase.json", out: "showcase.edit.json" });
    check("kitchen_open über ungesicherte Änderungen: abgelehnt mit Hinweis auf replace", refuse.isError && /replace=true/.test(refuse.content[0].text), refuse.content[0].text);
    fs.utimesSync(out, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
    const again = await c.tool("kitchen_open", { spec: "showcase.json", out: "showcase.edit.json", replace: true });
    check("neu geöffnet: gesicherter Entwurf wird gemeldet", !again.isError && /resume=true/.test(again.content[0].text), again.content[0].text);
    const resumed = await c.tool("kitchen_open", { spec: "showcase.json", out: "showcase.edit.json", resume: true });
    const g4 = await c.tool("kitchen_get_state", {});
    check("resume=true führt den Entwurf weiter", /weitergeführt/.test(resumed.content[0].text) && g4.data.detail[7].name === "Nicht übergeben" && g4.data.source === "page", g4.data.detail[7].name);
    fs.rmSync(rescueFile(out), { force: true });

    // ------------------------------------------------------------------ gemischt: MCP öffnet, mockup pull und push (CLI)
    const mix = path.join(TMP, "mix.json");
    fs.copyFileSync(SHOWCASE, mix);
    const om = await c.tool("kitchen_open", { spec: "mix.json", replace: true });
    await c.tool("kitchen_apply", { patch: [{ op: "replace", path: "/pages/0/name", value: "Vom Agenten per MCP" }] });
    const pulled = path.join(TMP, "pulled.json");
    const pl = dwgCli(["mockup", "pull", "--port", String(om.data.port), "--out", pulled]);
    check("dwg mockup pull auf die per MCP geöffnete Seite: App-Spec mit der Änderung aus kitchen_apply", pl.status === 0 && readJson(pulled).pages[0].name === "Vom Agenten per MCP", pl.stderr || pl.stdout);
    const pl2 = dwgCli(["mockup", "pull", "--spec", mix, "--out", pulled]);
    check("dwg mockup pull findet die Sitzung auch über --spec", pl2.status === 0, pl2.stderr || pl2.stdout);
    const pushSpec = readJson(pulled); pushSpec.pages[1].name = "Per mockup push";
    fs.writeFileSync(pulled, JSON.stringify(pushSpec, null, 2));
    const ps = dwgCli(["mockup", "push", "--in", pulled, "--port", String(om.data.port)]);
    const gm = await c.tool("kitchen_get_state", {});
    check("dwg mockup push in dieselbe Seite: kitchen_get_state sieht den geschobenen Stand", ps.status === 0 && gm.data.detail[1].name === "Per mockup push" && gm.data.detail[0].name === "Vom Agenten per MCP" && gm.data.source === "agent", ps.stderr || gm.data.detail.slice(0, 2).map(p => p.name).join(" | "));
    const hm = await c.tool("kitchen_handover", {});
    check("kitchen_handover danach schreibt den geschobenen Stand", readJson(mix).pages[1].name === "Per mockup push", hm.content[0].text);

    // ------------------------------------------------------------------ umgekehrt: mockup open läuft, MCP hängt sich an
    const mix2 = path.join(TMP, "mix2.json");
    fs.copyFileSync(SHOWCASE, mix2);
    let ready;
    const readyP = new Promise(r => { ready = r; });
    const run = openMockup({ spec: mix2, kitchen: KITCHEN, browser: false, stay: true, log: () => {}, onReady: ready, signal: (globalThis.__ac = new AbortController()).signal });
    run.catch(() => {});
    const mo = await readyP;
    const at = await c.tool("kitchen_attach", { port: mo.port });
    check("kitchen_attach an dwg mockup open: Port, Spec, Seiten", !at.isError && at.data.port === mo.port && at.data.file === mix2 && at.data.pages === 47, at.content[0].text);
    const ga = await c.tool("kitchen_get_state", {});
    check("kitchen_get_state liest die Seite von mockup open", ga.data.source === "file" && ga.data.pages === 47, ga.content[0].text.slice(0, 200));
    await c.tool("kitchen_apply", { patch: [{ op: "replace", path: "/pages/2/name", value: "Vom Agenten über attach" }] });
    check("kitchen_apply landet in der Sitzung von mockup open (origin agent)", mo.getState().origin === "agent" && mo.getAppSpec().appSpec.pages[2].name === "Vom Agenten über attach");
    const waitA = c.tool("kitchen_wait", { timeout: 110 });
    await wait(400);
    const r2 = await http1(mo.port, "/__dwg/return", { method: "POST", headers: { "content-type": "application/json", "x-dwg-token": mo.token }, body: { spec: specOf(mo.getState().state), state: mo.getState().state, rev: mo.getState().rev } });
    const wa = await waitA;
    check("kitchen_wait sieht den Klick in mockup open", r2.status === 200 && wa.data.result === "handover", `${wa.content[0].text} ${r2.status}`);
    const ha = await c.tool("kitchen_handover", {});
    check("kitchen_handover über attach: mockup open schreibt (mit --base)", !ha.isError && readJson(mix2).pages[2].name === "Vom Agenten über attach" && readJson(mix2).pages.length === 47, ha.content[0].text);
    globalThis.__ac.abort();
    await run.catch(() => {});
    const gone = await c.tool("kitchen_get_state", {});
    check("nach dem Ende von mockup open: verständliche Meldung", gone.isError && /läuft nicht mehr/.test(gone.content[0].text), gone.content[0].text);
    check("stdout enthält nur JSON-RPC", c.bad.length === 0, c.bad.slice(0, 3).join("\n"));
} catch (e) {
    check("MCP-Ablauf ohne Ausnahme", false, `${e.stack}\n${c.err.slice(-1500)}`);
}
await c.close();
check("nach dem Ende von dwg mcp: keine Sitzungsdatei mehr von ihm", !listSessions().some(s => s.pid === c.p.pid));

// ------------------------------------------------------------------ Browser
let chromium;
try { ({ chromium } = await import("playwright")); } catch { console.log("  --  Playwright fehlt: Browser-Test übersprungen"); done(); }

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
    check("kitchen_open mit MCP Apps: Ansicht im Chat, keine Adresse, Port für pull/push", o2.data.view === "inline" && !o2.data.url && o2.data.port > 0, JSON.stringify(o2.data).slice(0, 200));
    const ctx = await browser.newContext({ viewport: { width: 1520, height: 920 } });
    const pg = await ctx.newPage();
    const outside = [], errors = [];
    pg.on("request", r => { if (!/^(about:|data:|blob:)/.test(r.url())) { outside.push(r.url()); } });
    pg.on("pageerror", e => errors.push(e.message));
    await pg.exposeFunction("callTool", (name, args) => c2.tool(name, args));
    await pg.setContent(hostPage());
    await pg.evaluate(([h, tr]) => window.boot(h, tr), [html, { content: o2.content, structuredContent: o2.structuredContent }]);
    const frame = () => pg.frames().find(f => f !== pg.mainFrame());
    await pg.waitForFunction(() => window.log.includes("tools/call"), null, { timeout: 60000 });
    const fr = frame();
    await fr.waitForFunction(() => window.MK_DWG && window.MK_DWG.info().rev === 1 && window.MK && window.MK.state.pages.length === 47, null, { timeout: 60000 })
        .catch(async e => { throw new Error(`${e.message}\nHost: ${JSON.stringify(await pg.evaluate(() => window.log))}\nAnsicht: ${JSON.stringify(await fr.evaluate(() => ({ info: window.MK_DWG && window.MK_DWG.info(), toast: document.getElementById("toast")?.textContent })))}`); });
    check("Chat: ui/initialize, initialized, dann Stand über dwg-bridge.js und kitchen_sync (47 Seiten)", (await pg.evaluate(() => window.log.slice(0, 2))).join() === "ui/initialize,ui/notifications/initialized");
    await fr.waitForSelector("#btnDwgFull", { timeout: 60000 }).catch(() => {});
    const ui = await fr.evaluate(() => ({ dlg: [...document.querySelectorAll("dialog[open]")].map(d => d.id), back: document.querySelector("#btnDwgBack")?.textContent ?? "", full: !!document.querySelector("#btnDwgFull") }));
    check("Chat: kein Einstieg und keine Tour, Knöpfe „Zurück an dwg“ und Vollbild da", !ui.dlg.length && /Zurück an dwg|Back to dwg/.test(ui.back) && ui.full, JSON.stringify(ui));
    await c2.tool("kitchen_apply", { patch: [{ op: "replace", path: "/pages/0/name", value: "Live vom Agenten" }] });
    await fr.waitForFunction(() => window.MK.state.pages[0].name === "Live vom Agenten", null, { timeout: 60000 });
    check("Chat: kitchen_apply erscheint live in der Seite", true);
    // Änderung des Menschen: Seite umbenennen wie über die Oberfläche (MK.state + commit löst mk:changed aus)
    await fr.evaluate(() => { const s = window.MK.state; s.pages[3].name = "Vom Menschen im Chat"; window.MK.commit(); });
    await fr.waitForFunction(() => window.MK_DWG.info().drafts > 0, null, { timeout: 60000 });
    const g = await c2.tool("kitchen_get_state", {});
    check("Chat: kitchen_get_state liest die Änderung des Menschen", g.data.source === "page" && g.data.detail[3].name === "Vom Menschen im Chat" && g.data.detail[0].name === "Live vom Agenten", g.data.detail.slice(0, 4).map(p => p.name).join(" | "));
    const pl = dwgCli(["mockup", "pull", "--port", String(o2.data.port), "--out", path.join(TMP, "inline.pulled.json")]);
    check("Chat: dwg mockup pull liest dieselbe Seite", pl.status === 0 && readJson(path.join(TMP, "inline.pulled.json")).pages[3].name === "Vom Menschen im Chat", pl.stderr);
    await fr.click("#btnDwgBack");
    await pg.waitForFunction(() => window.messages.length > 0, null, { timeout: 90000 });
    const msg = await pg.evaluate(() => window.messages[0]);
    check("Chat: „Zurück an dwg“ schreibt und schickt eine Nachricht an den Agenten (ui/message)", msg.role === "user" && /kitchen_handover/.test(msg.content.text) && /inline\.json/.test(msg.content.text), JSON.stringify(msg));
    const h = await c2.tool("kitchen_handover", {});
    const w = readJson(spec2);
    check("Chat: kitchen_handover meldet die Spec mit beiden Änderungen", h.data.source === "handover" && w.pages[0].name === "Live vom Agenten" && w.pages[3].name === "Vom Menschen im Chat", h.content[0].text);
    await pg.screenshot({ path: path.join(TMP, "inline.png") });
    if (argv.includes("--keep")) { fs.copyFileSync(path.join(TMP, "inline.png"), path.join(ROOT, "mcp", "test", "inline.png")); }
    check("Chat: keine Anfrage nach außen, keine Seitenfehler", outside.length === 0 && errors.length === 0, [...outside.slice(0, 5), ...errors].join(", "));
    await ctx.close();
    await c2.close();

    // ---- Browser-Adresse (ohne MCP Apps): die Seite von mockup open mit dwg-bridge.js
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
    await p3.waitForFunction(() => window.MK_DWG && window.MK_DWG.info().rev === 1 && window.MK.state.pages.length === 47, null, { timeout: 60000 });
    check("Browser: Token verschwindet aus der Adresszeile", !p3.url().includes("token"), p3.url());
    await c3.tool("kitchen_apply", { merge: { name: "Showcase vom Agenten" } });
    await p3.waitForFunction(() => window.MK_DWG.info().rev === 2, null, { timeout: 60000 }).catch(() => {});
    check("Browser: kitchen_apply erscheint live", await p3.evaluate(() => window.MK_DWG.info().rev === 2 && window.MK_DWG.info().pulled === 1));
    await p3.evaluate(() => { window.MK.state.pages[4].name = "Vom Menschen im Browser"; window.MK.commit(); });
    const waiting3 = c3.tool("kitchen_wait", { timeout: 110 });
    await wait(300);
    await p3.click("#btnDwgBack");
    const w3 = await waiting3;
    const h3 = await c3.tool("kitchen_handover", {});
    check("Browser: „Zurück an dwg“ weckt kitchen_wait, die Spec ist geschrieben", w3.data.result === "handover" && h3.data.source === "handover" && readJson(spec3).pages[4].name === "Vom Menschen im Browser" && readJson(spec3).name === "Showcase vom Agenten", h3.content[0].text);
    await p3.reload();
    await p3.waitForFunction(() => window.MK_DWG && window.MK_DWG.active && document.getElementById("btnDwgBack"), null, { timeout: 90000 });
    check("Browser: Neuladen behält Verbindung und Stand", await p3.evaluate(() => window.MK.state.pages[4].name === "Vom Menschen im Browser"));
    check("Browser: keine Anfrage nach außen", out3.length === 0, out3.slice(0, 5).join(", "));
    await ctx3.close();
    await c3.close();
} catch (e) {
    check("Browser-Ablauf ohne Ausnahme", false, e.stack);
} finally { await browser.close(); }
done();
