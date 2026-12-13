// Test für dwg fabric serve: MCP über stdio mit einer nachgebauten Fabric CLI (DWG_FAB), ohne Netz
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tableOf, apiBody } from "../serve.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-fabtest-"));
const fake = path.join(dir, "fab");
// nachgebaute fab: api -A powerbi <endpoint> -X <m> [-i file]; schreibt mit, was ankam
fs.writeFileSync(fake, `#!${process.execPath}
const a = process.argv.slice(2), ep = a[3], log = ${JSON.stringify(path.join(dir, "log.jsonl"))};
const body = a.includes("-i") ? JSON.parse(require("fs").readFileSync(a[a.indexOf("-i") + 1], "utf8")) : null;
require("fs").appendFileSync(log, JSON.stringify({ a, body }) + "\\n");
const out = (status, text) => { console.log("Antwort:"); console.log(JSON.stringify({ status_code: status, text })); };
if (process.env.FAKE_LOGOUT) { console.error("Not authenticated. Run fab auth login"); process.exit(1); }
if (ep.startsWith("groups?")) out(200, { value: [{ id: "g1" }] });
else if (ep === "groups") out(200, { value: [{ id: "aaaaaaaa-0000-0000-0000-000000000001", name: "Kitchen" }, { id: "aaaaaaaa-0000-0000-0000-000000000002", name: "Andere" }] });
else if (ep === "datasets") out(200, { value: [{ id: "m0", name: "Privat" }] });
else if (ep.endsWith("0001/datasets")) out(200, { value: [{ id: "bbbbbbbb-0000-0000-0000-000000000001", name: "ChartKitchen Demo" }] });
else if (ep.endsWith("0002/datasets")) out(200, { value: [{ id: "x", name: "Sales" }] });
else if (ep.endsWith("executeQueries")) { const q = body.queries[0].query;
  if (/FEHLER/.test(q)) out(400, { error: { code: "DatasetExecuteQueriesError", pbi: { error: { details: [{ detail: { value: "Syntaxfehler in DAX" } }] } } } });
  else if (/VERBOTEN/.test(q)) out(403, { error: { code: "Unauthorized" } });
  else out(200, { results: [{ tables: [{ rows: [{ "DimKonto[Konto]": "Umsatz €", "[AC]": 1.5 }, { "DimKonto[Konto]": "Kosten", "[AC]": null }] }] }] }); }
else out(404, { error: "?" });
`, { mode: 0o755 });

function client(env = {}) {
    const p = spawn(process.execPath, [path.join(ROOT, "dwg.mjs"), "fabric", "serve"], { env: { ...process.env, DWG_FAB: fake, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let buf = ""; const waiting = new Map(); let id = 0;
    p.stdout.setEncoding("utf8"); p.stdout.on("data", d => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)?.(m); } });
    const call = (method, params) => new Promise(res => { const n = ++id; waiting.set(n, res); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
    return { call, close: () => new Promise(r => { p.on("close", r); p.stdin.end(); }) };
}
const tool = async (c, name, args) => { const r = await c.call("tools/call", { name, arguments: args }); return { err: !!r.result.isError, text: r.result.content[0].text, data: r.result.structuredContent }; };

// Einheiten
assert.deepEqual(apiBody('x {"status_code": 200, "text": "{\\"a\\":1}"}'), { status: 200, body: { a: 1 } });
assert.deepEqual(tableOf({ results: [{ tables: [{ rows: [{ "T[a]": 1, "[b]": 2 }] }] }] }), { columns: ["a", "b"], rows: [[1, 2]], rowCount: 1, truncated: false });

const c = client();
const init = await c.call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test" } });
assert.equal(init.result.serverInfo.name, "dwg-fabric");
const list = await c.call("tools/list", {});
assert.deepEqual(list.result.tools.map(t => t.name), ["find_models", "execute_dax", "fab_status"]);
for (const t of list.result.tools) { assert.ok(Buffer.byteLength(t.description) < 1000, t.name + " Beschreibung zu lang"); assert.equal(t.annotations.readOnlyHint, true); }

let r = await tool(c, "fab_status", {}); assert.ok(!r.err, r.text);
r = await tool(c, "find_models", { query: "kitchen" }); assert.ok(!r.err, r.text);
assert.deepEqual(r.data.items.map(x => [x.name, x.workspace, x.workspaceId]), [["ChartKitchen Demo", "Kitchen", "aaaaaaaa-0000-0000-0000-000000000001"]]);
r = await tool(c, "find_models", { query: "*", workspace: "Kitchen" }); assert.equal(r.data.total, 1);
r = await tool(c, "find_models", { workspace: "Gibtsnicht" }); assert.ok(r.err && /nicht gefunden/.test(r.text));
r = await tool(c, "execute_dax", { semanticModelId: "bbbbbbbb-0000-0000-0000-000000000001", workspaceId: "aaaaaaaa-0000-0000-0000-000000000001", query: "EVALUATE DimKonto", maxRows: 1 });
assert.ok(!r.err, r.text); assert.deepEqual(r.data, { columns: ["Konto", "AC"], rows: [["Umsatz €", 1.5]], rowCount: 2, truncated: true });
r = await tool(c, "execute_dax", { semanticModelId: "bbbbbbbb-0000-0000-0000-000000000001", query: "EVALUATE FEHLER" }); assert.ok(r.err && /Syntaxfehler/.test(r.text), r.text);
r = await tool(c, "execute_dax", { semanticModelId: "bbbbbbbb-0000-0000-0000-000000000001", query: "EVALUATE VERBOTEN" }); assert.ok(r.err && /403/.test(r.text), r.text);
r = await tool(c, "execute_dax", { semanticModelId: "kein-guid", query: "EVALUATE x" }); assert.ok(r.err && /GUID/.test(r.text));
r = await tool(c, "execute_dax", { semanticModelId: "bbbbbbbb-0000-0000-0000-000000000001", query: "DROP TABLE" }); assert.ok(r.err && /EVALUATE/.test(r.text));
const unknown = await c.call("tools/call", { name: "nix", arguments: {} }); assert.equal(unknown.error.code, -32602);
await c.close();

const log = fs.readFileSync(path.join(dir, "log.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
const q = log.find(l => l.a[3].endsWith("executeQueries") && l.body.queries[0].query === "EVALUATE DimKonto");
assert.equal(q.a[3], "groups/aaaaaaaa-0000-0000-0000-000000000001/datasets/bbbbbbbb-0000-0000-0000-000000000001/executeQueries");
assert.deepEqual(q.a.slice(0, 3), ["api", "-A", "powerbi"]); assert.equal(q.body.serializerSettings.includeNulls, true);
assert.ok(log.every(l => !l.a.includes("-X") || ["get", "post"].includes(l.a[l.a.indexOf("-X") + 1])));

// nicht angemeldet und fab fehlt
const c2 = client({ FAKE_LOGOUT: "1" }); await c2.call("initialize", {}); r = await tool(c2, "fab_status", {}); assert.ok(r.err && /fab auth login/.test(r.text), r.text); await c2.close();
const c3 = client({ DWG_FAB: path.join(dir, "gibtsnicht") }); await c3.call("initialize", {}); r = await tool(c3, "fab_status", {}); assert.ok(r.err && /nicht gefunden/.test(r.text), r.text); await c3.close();

fs.rmSync(dir, { recursive: true, force: true });
console.log("fabric serve: alles ok");
