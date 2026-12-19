// dwg sandbox doctor: Sichtbarkeit der fab-Identität und echte Daten auf der Platte, mit Attrappe für fab.
//   1. nur Sandbox-Workspaces: grün; echte Workspaces: rot mit Namen; persönlicher Workspace: gelb; fab ls scheitert: gelb
//   2. genannter Workspace: Sandbox und sichtbar, nicht sichtbar, kein Sandbox-Name
//   3. Dateien: .pbi/cache.abf im und neben dem Modellordner, *.pbix, alte .dwg-sandbox.json mit Verbindung
//
//   node sandbox/test/doctor.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { doctor, formatDoctor } from "../lib/doctor.mjs";
import { UsageError } from "../lib/errors.mjs";
import { fakeFab } from "./fake-fab.mjs";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-doctor-test-"));
process.env.DWG_STATE_DIR = path.join(TMP, "zustand");
process.on("exit", () => fs.rmSync(TMP, { recursive: true, force: true }));

let n = 0, failed = 0;
const pending = [];
const ok = (label, fn) => pending.push([label, fn]);
const codes = r => r.findings.map(f => `${f.level}:${f.code}`);

/** Modellordner (minimal) in einem eigenen Projektordner */
function project(name) {
    const dir = path.join(TMP, name);
    const model = path.join(dir, "Vertrieb.SemanticModel");
    fs.mkdirSync(path.join(model, "definition", "tables"), { recursive: true });
    return { dir, model };
}

// ---- 1 · Workspaces
ok("nur Sandbox-Workspaces: grün, keine roten Befunde", async () => {
    const calls = [];
    const r = await doctor({ runner: fakeFab({ calls, workspaces: ["Team Sandbox.Workspace", "Finance-Sandbox.Workspace"] }) });
    assert.deepEqual(codes(r), ["green:ONLY_SANDBOX"]);
    assert.deepEqual(r.counts, { red: 0, yellow: 0, green: 1 });
    assert.deepEqual(calls.map(c => c.args), [["ls"]]);
});
ok("echte Workspaces sichtbar: rot mit Hinweis auf eigene Identität", async () => {
    const r = await doctor({ runner: fakeFab({ workspaces: ["Team Sandbox.Workspace", "Finance Prod.Workspace", "Sandbox-freie Zone PROD.Workspace", "Controlling.Workspace", "My workspace.Personal"] }) });
    assert.deepEqual(codes(r), ["red:REAL_WORKSPACES", "yellow:PERSONAL_WORKSPACE"]);
    const red = r.findings[0].text;
    assert.ok(/Agent sieht echte Workspaces \(3: „Finance Prod“, „Sandbox-freie Zone PROD“, „Controlling“\)/.test(red) && /eigene Identität nur mit Sandbox-Zugriff/.test(red), red);
    const txt = formatDoctor(r);
    assert.ok(/ROT\s+REAL_WORKSPACES/.test(txt) && /1 rot, 1 gelb, 0 grün\. So nicht mit einem Agenten arbeiten\./.test(txt), txt);
});
ok("fab ls scheitert: gelb, Ausgabe gekürzt", async () => {
    const r = await doctor({ runner: fakeFab({ fail: { match: "ls", out: "Nicht angemeldet bei geheim-prod.database.windows.net" } }) });
    assert.deepEqual(codes(r), ["yellow:FAB_LS_FAILED"]);
    assert.ok(!r.findings[0].text.includes("geheim-prod") && /fab auth login/.test(r.findings[0].text));
});
ok("eigenes Muster für Sandbox-Workspaces", async () => {
    const r = await doctor({ runner: fakeFab({ workspaces: ["Spielwiese Vertrieb.Workspace"] }), workspacePattern: "spielwiese" });
    assert.deepEqual(codes(r), ["green:ONLY_SANDBOX"]);
    await assert.rejects(() => doctor({ runner: fakeFab(), workspacePattern: "(" }), UsageError);
});

// ---- 2 · genannter Workspace
ok("genannter Workspace: sichtbar, nicht sichtbar, kein Sandbox-Name", async () => {
    const runner = () => fakeFab({ workspaces: ["Team Sandbox.Workspace"] });
    assert.deepEqual(codes(await doctor({ runner: runner(), workspace: "Team Sandbox" })), ["green:ONLY_SANDBOX", "green:WORKSPACE_OK"]);
    assert.deepEqual(codes(await doctor({ runner: runner(), workspace: "Andere Sandbox.Workspace" })), ["yellow:WORKSPACE_MISSING", "green:ONLY_SANDBOX"]);
    assert.deepEqual(codes(await doctor({ runner: runner(), workspace: "Finance" })), ["red:WORKSPACE_NOT_SANDBOX", "green:ONLY_SANDBOX"]);
});

// ---- 3 · Dateien
ok("Datencache und .pbix im und neben dem Modellordner: rot", async () => {
    const p = project("platte");
    const runner = () => fakeFab({ workspaces: ["Team Sandbox.Workspace"] });
    assert.deepEqual(codes(await doctor({ runner: runner(), modelDir: p.model })), ["green:ONLY_SANDBOX", "green:NO_DATA_FILES"]);
    fs.mkdirSync(path.join(p.model, ".pbi"));
    fs.writeFileSync(path.join(p.model, ".pbi", "cache.abf"), "x");
    fs.mkdirSync(path.join(p.dir, "Alt.SemanticModel", ".pbi"), { recursive: true });
    fs.writeFileSync(path.join(p.dir, "Alt.SemanticModel", ".pbi", "cache.abf"), "x");
    fs.writeFileSync(path.join(p.dir, "Vertrieb.pbix"), "x");
    const r = await doctor({ runner: runner(), modelDir: p.model });
    assert.deepEqual(codes(r), ["red:CACHE_ABF", "red:PBIX", "green:ONLY_SANDBOX"]);
    const cache = r.findings.find(f => f.code === "CACHE_ABF").text;
    assert.ok(cache.includes(path.join("Vertrieb.SemanticModel", ".pbi", "cache.abf")) && cache.includes(path.join("Alt.SemanticModel", ".pbi", "cache.abf")), cache);
    assert.ok(/Vertrieb\.pbix/.test(r.findings.find(f => f.code === "PBIX").text));
    await assert.rejects(() => doctor({ runner: runner(), modelDir: path.join(TMP, "fehlt.SemanticModel") }), UsageError);
});
ok("alte .dwg-sandbox.json mit Verbindung im Modellordner: rot; neue Markierung: nichts", async () => {
    const p = project("markierung");
    const runner = () => fakeFab({ workspaces: ["Team Sandbox.Workspace"] });
    fs.writeFileSync(path.join(p.model, ".dwg-sandbox.json"), JSON.stringify({ version: 2, target: "sandbox", mode: "directlake", state: "a".repeat(64) }));
    assert.ok(!codes(await doctor({ runner: runner(), modelDir: p.model })).includes("red:STATE_IN_REPO"));
    fs.writeFileSync(path.join(p.model, ".dwg-sandbox.json"), JSON.stringify({ version: 1, target: "sandbox", mode: "directlake", original: 'Sql.Database("x", "y")' }));
    assert.ok(codes(await doctor({ runner: runner(), modelDir: p.model })).includes("red:STATE_IN_REPO"));
});

for (const [label, fn] of pending) {
    n++;
    try { await fn(); console.log(`  ok  ${label}`); }
    catch (e) { failed++; console.log(`  FAIL  ${label}\n        ${String(e.stack ?? e).split("\n").slice(0, 6).join("\n        ")}`); }
}
console.log(`dwg sandbox doctor: ${n - failed} von ${n} ok`);
process.exit(failed ? 1 : 0);
