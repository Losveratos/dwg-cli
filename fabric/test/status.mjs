// Test für dwg fabric status mit nachgebauter Fabric CLI (DWG_FAB), ohne Netz: bereit (mit Konto), fab fehlt,
// nicht angemeldet, kein Zugriff, Kommandozeile mit --json (immer Exit 0) und Text (Exit 1, wenn etwas fehlt).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { status } from "../status.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-statustest-"));
const fake = path.join(dir, "fab");
fs.writeFileSync(fake, `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === "--version") { console.log("fab version 1.3.1"); process.exit(0); }
if (a[0] === "auth") { if (process.env.FAKE_LOGOUT) { console.log("Not logged in"); process.exit(1); } console.log("✓ Logged in to app.fabric.microsoft.com\\n  - Account: max@kunde.de (tenant)"); process.exit(0); }
if (process.env.FAKE_LOGOUT) { console.error("[Unauthorized] Not authenticated. Run fab auth login"); process.exit(1); }
if (process.env.FAKE_403) { console.log(JSON.stringify({ status_code: 403, text: { errorCode: "Forbidden" } })); process.exit(0); }
if (a[0] === "api" && a[1] === "workspaces") { console.log(JSON.stringify({ status_code: 200, text: { value: [] } })); process.exit(0); }
process.exit(2);
`, { mode: 0o755 });

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };
const env = (x = {}) => ({ ...process.env, DWG_FAB: fake, ...x });

await test("bereit: fab mit Version, angemeldet mit Konto", async () => {
    const r = await status({ env: env() });
    assert.equal(r.ok, true); assert.equal(r.fab.version, "1.3.1"); assert.equal(r.login.account, "max@kunde.de");
    assert.match(r.login.text, /Angemeldet als max@kunde\.de/); assert.ok(r.dwg.version && r.dwg.node);
});

await test("fab fehlt, nicht angemeldet, kein Zugriff: Satz und nächster Schritt", async () => {
    let r = await status({ env: env({ DWG_FAB: path.join(dir, "gibtsnicht") }) });
    assert.equal(r.ok, false); assert.equal(r.fab.ok, false); assert.match(r.fab.next, /pip install ms-fabric-cli/);
    r = await status({ env: env({ FAKE_LOGOUT: "1" }) });
    assert.equal(r.fab.ok, true); assert.equal(r.login.ok, false); assert.match(r.login.next, /fab auth login/);
    r = await status({ env: env({ FAKE_403: "1" }) });
    assert.equal(r.login.ok, false); assert.match(r.login.text, /HTTP 403/);
});

await test("Kommandozeile: --json mit Exit 0, Text mit Exit 1, Hilfe", async () => {
    const cli = (x, ...a) => spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "fabric", "status", ...a], { env: env(x), encoding: "utf8" });
    let r = cli({ FAKE_LOGOUT: "1" }, "--json");
    assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).login.ok, false);
    r = cli({ FAKE_LOGOUT: "1" });
    assert.equal(r.status, 1); assert.match(r.stdout, /fehlt Die Fabric CLI ist nicht angemeldet/);
    r = cli({});
    assert.equal(r.status, 0); assert.match(r.stdout, /ok   Angemeldet/);
    r = cli({}, "--help");
    assert.ok(r.status === 0 && /dwg fabric status/.test(r.stdout));
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`dwg fabric status: ${n} Tests grün`);
