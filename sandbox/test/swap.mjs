// dwg sandbox swap: Verbindung tauschen, immer auf Kopien im Temp-Ordner (nie im Repo-Ordner).
//   1. Direct Lake (Showcase): nur die Sql.Database-Zeile, _Sandbox mit ref table, idempotent, real stellt byte-gleich her
//   2. Endpunkte nur gekürzt in den Hinweisen; Fehler bei fehlenden Angaben und unbekannter Verbindung
//   3. OneLake-Variante (AzureStorage.DataLake)
//   4. Import (Fixture Vollstaendig): Partitionen in .dwg-sandbox.json, CSV-Partitionen, Änderungen am Modell
//      bleiben beim Zurücktauschen, byte-gleich ohne Änderungen; Modell aus dwg sandbox model --mode import
//
//   node sandbox/test/swap.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { swap, sandboxState, mask, STATE_FILE } from "../lib/swap.mjs";
import { buildModel, writeModel } from "../lib/model.mjs";
import { readModel } from "../../pbip/lib/tmdl.mjs";
import { readModelTree } from "../../model/lib/read.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SHOW = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const VOLL = path.join(ROOT, "model", "test", "fixtures", "Vollstaendig.SemanticModel");
const GOLD = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "gold.schema.json"), "utf8"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-swap-test-"));
process.on("exit", () => fs.rmSync(TMP, { recursive: true, force: true }));

let n = 0, failed = 0;
const pending = [];
const ok = (label, fn) => pending.push([label, fn]);

/** Prüfsumme eines Ordners (Pfade und Inhalte) */
function treeHash(dir) {
    const h = crypto.createHash("sha256");
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = path.join(d, e.name); h.update(path.relative(dir, p));
        if (e.isDirectory()) { walk(p); } else { h.update(fs.readFileSync(p)); }
    } };
    walk(dir);
    return h.digest("hex");
}
const copy = (src, name) => { const d = path.join(TMP, name); fs.cpSync(src, d, { recursive: true }); return d; };
const expr = d => fs.readFileSync(path.join(d, "definition", "expressions.tmdl"), "utf8");

const SBX = { endpoint: "x6eps4xrq2xudenlfv6naeo3i4-sbx.datawarehouse.fabric.microsoft.com", database: "8d2f6c1a-3b4e-4f5a-9c7d-1e2f3a4b5c6d" };
const REAL = { endpoint: "<sql-endpoint>.datawarehouse.fabric.microsoft.com", database: "00000000-0000-0000-0000-000000000000" };

// ---- 1 · Direct Lake
ok("Direct Lake: sandbox ändert nur Sql.Database, legt _Sandbox und ref table an, merkt den Stand", () => {
    const d = copy(SHOW, "dl.SemanticModel");
    const before = treeHash(d);
    const tablesBefore = fs.readdirSync(path.join(d, "definition", "tables")).map(f => [f, fs.readFileSync(path.join(d, "definition", "tables", f), "utf8")]);
    const r = swap({ modelDir: d, to: "sandbox", ...SBX });
    assert.equal(r.mode, "directlake");
    assert.deepEqual([...r.changed].sort(), [".dwg-sandbox.json", "definition/expressions.tmdl", "definition/model.tmdl", "definition/tables/_Sandbox.tmdl"]);
    assert.ok(expr(d).includes(`Sql.Database("${SBX.endpoint}", "${SBX.database}")`));
    assert.equal(expr(d).replace(`"${SBX.endpoint}", "${SBX.database}"`, `"${REAL.endpoint}", "${REAL.database}"`), fs.readFileSync(path.join(SHOW, "definition", "expressions.tmdl"), "utf8"));
    for (const [f, t] of tablesBefore) { assert.equal(fs.readFileSync(path.join(d, "definition", "tables", f), "utf8"), t, f); }
    assert.ok(readModel(d).tables.has("_Sandbox"));
    assert.match(fs.readFileSync(path.join(d, "definition", "model.tmdl"), "utf8"), /ref table Rendite\nref table _Sandbox\n/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, STATE_FILE), "utf8")), { version: 1, target: "sandbox", mode: "directlake",
        original: 'Sql.Database("<sql-endpoint>.datawarehouse.fabric.microsoft.com", "00000000-0000-0000-0000-000000000000")' });
    assert.deepEqual(sandboxState(d), { target: "sandbox", marked: true, mode: "directlake" });
    assert.equal(readModelTree(d).directLake, true);

    const again = swap({ modelDir: d, to: "sandbox", ...SBX });
    assert.deepEqual(again.changed, [], "idempotent");
    const back = swap({ modelDir: d, to: "real", ...REAL });
    assert.ok(back.changed.includes(STATE_FILE) && back.changed.includes("definition/tables/_Sandbox.tmdl"));
    assert.equal(treeHash(d), before, "byte-gleich wie vorher");
    assert.deepEqual(swap({ modelDir: d, to: "real", ...REAL }).changed, [], "real zweimal ändert nichts");
    assert.deepEqual(sandboxState(d), { target: "real", marked: false, mode: "directlake" });
});
ok("Direct Lake: Endpunkte nur gekürzt in den Hinweisen", () => {
    const d = copy(SHOW, "mask.SemanticModel");
    const r = swap({ modelDir: d, to: "sandbox", ...SBX });
    const text = r.notes.join("\n");
    assert.ok(!text.includes(SBX.endpoint) && !text.includes(SBX.database), text);
    assert.ok(text.includes(mask(SBX.endpoint)) && text.includes(mask(SBX.database)));
    assert.equal(mask(SBX.database), "8d2f…5c6d");
    const s = fs.readFileSync(path.join(d, STATE_FILE), "utf8");
    assert.ok(!s.includes(SBX.endpoint), "kein Sandbox-Endpunkt in .dwg-sandbox.json (nur das gesicherte Original)");
});
ok("Direct Lake: swap --to real ohne Angaben stellt das gesicherte Original her", () => {
    const d = copy(SHOW, "auto.SemanticModel");
    const before = treeHash(d);
    swap({ modelDir: d, to: "sandbox", ...SBX });
    const r = swap({ modelDir: d, to: "real" });
    assert.ok(r.notes.some(n => /wiederhergestellt/.test(n)), r.notes.join("\n"));
    assert.equal(treeHash(d), before, "byte-gleich wie vorher");
});
ok("Direct Lake: fehlende Angaben und unbekannte Verbindung werden gemeldet, nichts geändert", () => {
    const d = copy(SHOW, "fehler.SemanticModel");
    const before = treeHash(d);
    assert.throws(() => swap({ modelDir: d, to: "sandbox" }), /--endpoint fehlt/);
    assert.throws(() => swap({ modelDir: d, to: "sandbox", endpoint: SBX.endpoint }), /--database fehlt/);
    assert.throws(() => swap({ modelDir: d, to: "sandbox", endpoint: "https://x", database: SBX.database }), /keine URL/);
    assert.throws(() => swap({ modelDir: d, to: "irgendwo", ...SBX }), /erlaubt sind sandbox und real/);
    fs.writeFileSync(path.join(d, "definition", "expressions.tmdl"), "expression DatabaseQuery =\n\t\tlet\n\t\t\tdatabase = Lakehouse.Contents(null){[workspaceId=\"abc\"]}[Data]\n\t\tin\n\t\t\tdatabase\n");
    const mid = treeHash(d);
    assert.throws(() => swap({ modelDir: d, to: "sandbox", ...SBX }), e => /Unbekannte Verbindung.*gefunden: Lakehouse\.Contents\)/.test(e.message) && !/abc/.test(e.message));
    assert.equal(treeHash(d), mid);
    assert.notEqual(before, mid);
});

// ---- 3 · OneLake
ok("Direct Lake auf OneLake: URL tauschen (als URL oder aus Workspace- und Lakehouse-ID)", () => {
    const d = copy(SHOW, "onelake.SemanticModel");
    const real = "https://onelake.dfs.fabric.microsoft.com/aaaaaaaa-0000-4000-8000-000000000001/bbbbbbbb-0000-4000-8000-000000000002";
    const text = `expression DatabaseQuery =\n\t\tlet\n\t\t\tdatabase = AzureStorage.DataLake("${real}", [HierarchicalNavigation=true])\n\t\tin\n\t\t\tdatabase\n`;
    fs.writeFileSync(path.join(d, "definition", "expressions.tmdl"), text);
    const before = treeHash(d);
    assert.throws(() => swap({ modelDir: d, to: "sandbox", endpoint: "host.datawarehouse.fabric.microsoft.com" }), /OneLake-URL/);
    const r = swap({ modelDir: d, to: "sandbox", endpoint: "x", database: "cccccccc-0000-4000-8000-000000000003", workspaceId: "dddddddd-0000-4000-8000-000000000004" });
    assert.ok(expr(d).includes('AzureStorage.DataLake("https://onelake.dfs.fabric.microsoft.com/dddddddd-0000-4000-8000-000000000004/cccccccc-0000-4000-8000-000000000003", [HierarchicalNavigation=true])'), expr(d));
    assert.ok(!r.notes.join(" ").includes("cccccccc-0000"));
    swap({ modelDir: d, to: "real", endpoint: real });
    assert.equal(treeHash(d), before);
});

// ---- 4 · Import
ok("Import: sandbox sichert Partitionen, setzt CSV-Partitionen und SandboxFolder; real stellt byte-gleich her", () => {
    const d = copy(VOLL, "import.SemanticModel");
    const before = treeHash(d);
    const origFakten = fs.readFileSync(path.join(d, "definition", "tables", "Fakten.tmdl"), "utf8");
    assert.throws(() => swap({ modelDir: d, to: "sandbox" }), /--folder fehlt/);
    const r = swap({ modelDir: d, to: "sandbox", folder: "C:\\sandbox\\gold\\" });
    assert.equal(r.mode, "import");
    assert.ok(r.notes.some(x => /\.dwg-sandbox\.json.*\.gitignore/.test(x)));
    const fakten = fs.readFileSync(path.join(d, "definition", "tables", "Fakten.tmdl"), "utf8");
    assert.ok(fakten.includes('SandboxFolder & "\\tables\\Fakten.csv"') && fakten.includes('{"AC", type number}') && !fakten.includes("#table("), fakten.slice(-900));
    assert.ok(expr(d).startsWith('expression SandboxFolder = "C:\\sandbox\\gold" meta [IsParameterQuery=true'));
    const state = JSON.parse(fs.readFileSync(path.join(d, STATE_FILE), "utf8"));
    assert.equal(state.target, "sandbox");
    assert.equal(state.expressions, null, "expressions.tmdl gab es vorher nicht");
    assert.deepEqual(state.partitions.map(p => p.table).sort(), ["Fakten", "Kalender", "Konto", "Sparte"]);
    assert.ok(origFakten.includes(state.partitions.find(p => p.table === "Fakten").original));
    const tree = readModelTree(d);
    assert.equal(tree.tables.get("Fakten").partitions[0].kind, "m");
    assert.ok(tree.tables.has("_Sandbox") && tree.tables.get("Kennzahl").calculationGroup, "Calculation Group bleibt");

    assert.deepEqual(swap({ modelDir: d, to: "sandbox", folder: "C:\\sandbox\\gold" }).changed, [], "idempotent");
    const moved = swap({ modelDir: d, to: "sandbox", folder: "D:\\neu" });
    assert.deepEqual(moved.changed, ["definition/expressions.tmdl"], "anderer Ordner: nur der Parameter");
    swap({ modelDir: d, to: "real" });
    assert.equal(treeHash(d), before, "byte-gleich wie vorher");
    assert.ok(!fs.existsSync(path.join(d, STATE_FILE)) && !fs.existsSync(path.join(d, "definition", "expressions.tmdl")));
});
ok("Import: Änderungen am Modell in der Sandbox bleiben beim Zurücktauschen", () => {
    const d = copy(VOLL, "import-edit.SemanticModel");
    const file = path.join(d, "definition", "tables", "Fakten.tmdl");
    const orig = fs.readFileSync(file, "utf8");
    swap({ modelDir: d, to: "sandbox", folder: "C:\\sbx" });
    const sbx = fs.readFileSync(file, "utf8");
    const add = "\tmeasure 'Neu AC' = SUM ( 'Fakten'[AC] )\n\t\tformatString: #,##0\n\n";
    fs.writeFileSync(file, sbx.replace("\tpartition ", `${add}\tpartition `));
    swap({ modelDir: d, to: "real" });
    assert.equal(fs.readFileSync(file, "utf8"), orig.replace("\tpartition ", `${add}\tpartition `));
    assert.ok(readModel(d).tables.get("Fakten").measures.has("Neu AC"));
});
ok("Import: Modell aus dwg sandbox model --mode import hat keine Originale, real bricht ab", () => {
    const d = path.join(TMP, "gebaut.SemanticModel");
    writeModel(d, buildModel(GOLD, { mode: "import", folder: "C:\\sbx" }).files);
    const r = swap({ modelDir: d, to: "sandbox", folder: "C:\\sbx" });
    assert.ok(r.notes.some(x => /Keine Originalpartitionen gesichert/.test(x)));
    assert.deepEqual(r.changed, [STATE_FILE]);
    fs.rmSync(path.join(d, STATE_FILE));
    const before = treeHash(d);
    assert.throws(() => swap({ modelDir: d, to: "real" }), /Originalpartitionen sind nicht gesichert/);
    assert.equal(treeHash(d), before, "nichts geändert");
});
ok("Repo-Ordner unverändert (Tests arbeiten nur auf Kopien)", () => {
    assert.ok(!fs.existsSync(path.join(SHOW, STATE_FILE)) && !fs.existsSync(path.join(SHOW, "definition", "tables", "_Sandbox.tmdl")));
    assert.ok(!fs.existsSync(path.join(VOLL, STATE_FILE)) && !fs.existsSync(path.join(VOLL, "definition", "expressions.tmdl")));
});

for (const [label, fn] of pending) {
    n++;
    try { await fn(); console.log(`  ok  ${label}`); }
    catch (e) { failed++; console.log(`  FAIL  ${label}\n        ${String(e.stack ?? e).split("\n").slice(0, 6).join("\n        ")}`); }
}
console.log(`dwg sandbox swap: ${n - failed} von ${n} ok`);
process.exit(failed ? 1 : 0);
