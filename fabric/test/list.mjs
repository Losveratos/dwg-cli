// Test für dwg fabric list mit nachgebauter Fabric CLI (DWG_FAB), ohne Netz: Workspaces (zwei API-Seiten),
// Berichte eines Workspace nach Name, ID und Groß-/Kleinschreibung, unbekannter Workspace mit Vorschlag,
// nicht angemeldet, kein Zugriff, Kommandozeile mit --json und Hilfe.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { list } from "../list.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-listtest-"));
const fake = path.join(dir, "fab");
const LOG = path.join(dir, "log.jsonl");
fs.writeFileSync(fake, `#!${process.execPath}
const fs = require("fs");
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(a) + "\\n");
if (process.env.FAKE_LOGOUT) { console.error("Not authenticated. Run fab auth login"); process.exit(1); }
const out = (status, text) => { console.log(JSON.stringify({ status_code: status, text })); process.exit(0); };
if (process.env.FAKE_403) out(403, { errorCode: "Forbidden" });
if (a[0] !== "api") { console.error("?"); process.exit(2); }
const u = a[1];
if (u === "workspaces") out(200, { value: [{ id: "11111111-0000-0000-0000-000000000001", displayName: "Vertrieb Prod", type: "Workspace" }, { id: "22222222-0000-0000-0000-000000000002", displayName: "My workspace", type: "Personal" }], continuationToken: "abc" });
if (u === "workspaces?continuationToken=abc") out(200, { value: [{ id: "33333333-0000-0000-0000-000000000003", displayName: "Finanzen", type: "Workspace" }] });
if (u === "workspaces/11111111-0000-0000-0000-000000000001/items?type=Report") out(200, { value: [{ id: "r2", displayName: "Umsatz", type: "Report" }, { id: "r1", displayName: "Absatz", type: "Report" }] });
console.error("unbekannt " + u); process.exit(3);
`, { mode: 0o755 });

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };
const env = (x = {}) => ({ ...process.env, DWG_FAB: fake, ...x });
const run = (o, x) => list(o, { env: env(x) });

await test("Workspaces über zwei Seiten, sortiert, mit Art", async () => {
    const r = await run({});
    assert.deepEqual(r.workspaces.map(w => w.name), ["Finanzen", "My workspace", "Vertrieb Prod"]);
    assert.equal(r.workspaces.find(w => w.name === "My workspace").type, "Personal");
});

await test("Berichte nach Name, ID, Groß-/Kleinschreibung und .Workspace", async () => {
    for (const w of ["Vertrieb Prod", "vertrieb prod", "Vertrieb Prod.Workspace", "11111111-0000-0000-0000-000000000001"]) {
        const r = await run({ workspace: w });
        assert.equal(r.workspace.name, "Vertrieb Prod");
        assert.deepEqual(r.reports.map(x => x.name), ["Absatz", "Umsatz"]);
    }
});

await test("unbekannter Workspace mit Vorschlag; nicht angemeldet; kein Zugriff", async () => {
    await assert.rejects(run({ workspace: "Vertrieb" }), /nicht gefunden\. Meintest du „Vertrieb Prod“/);
    await assert.rejects(run({}, { FAKE_LOGOUT: "1" }), /nicht angemeldet\. Im Terminal: fab auth login/);
    await assert.rejects(run({}, { FAKE_403: "1" }), /kein Zugriff \(HTTP 403\)/);
});

await test("Kommandozeile: --json, Text, Hilfe", async () => {
    const cli = (...x) => spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "fabric", "list", ...x], { env: env(), encoding: "utf8" });
    let r = cli("--workspace", "Vertrieb Prod", "--json");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).reports.length, 2);
    r = cli();
    assert.ok(r.status === 0 && /3 Workspaces/.test(r.stdout), r.stdout + r.stderr);
    r = cli("--help");
    assert.ok(r.status === 0 && /--workspace <ws>/.test(r.stdout));
    r = cli("--workspace", "Gibtsnicht");
    assert.notEqual(r.status, 0);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`dwg fabric list: ${n} Tests grün`);
