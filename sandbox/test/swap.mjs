// dwg sandbox swap: Verbindung tauschen, immer auf Kopien im Temp-Ordner (nie im Repo-Ordner), Zustand in DWG_STATE_DIR.
//   1. Direct Lake (Showcase mit echt aussehender Verbindung): nur der Sql.Database-Aufruf, _Sandbox mit ref table,
//      Markierung ohne Verbindung, Zustand außerhalb, idempotent, real stellt byte-gleich her
//   2. Schutz: real nie auf Sandbox-Endpunkt oder Platzhalter, sandbox nie auf die echte Verbindung, schon real ist
//      kein Fehler, Zustand fehlt, alte Markierung mit Verbindung, $& in Werten, Parameter statt Textwerten
//   3. OneLake-Variante (AzureStorage.DataLake)
//   4. Import (Fixture Vollstaendig): Partitionen im Zustand, CSV-Partitionen, Änderungen am Modell bleiben
//   5. verifySandboxCopy (positive Prüfung), maskText
//
//   node sandbox/test/swap.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { swap, sandboxState, mask, maskText, verifySandboxCopy, connectionOf, stateDir, stateKey, STATE_FILE } from "../lib/swap.mjs";
import { UsageError } from "../lib/errors.mjs";
import { buildModel, writeModel } from "../lib/model.mjs";
import { readModel } from "../../pbip/lib/tmdl.mjs";
import { readModelTree } from "../../model/lib/read.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SHOW = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const VOLL = path.join(ROOT, "model", "test", "fixtures", "Vollstaendig.SemanticModel");
const LEAKY = path.join(HERE, "fixtures", "leaky.SemanticModel");
const GOLD = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "gold.schema.json"), "utf8"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-swap-test-"));
process.env.DWG_STATE_DIR = path.join(TMP, "zustand");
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
const exprFile = d => path.join(d, "definition", "expressions.tmdl");
const expr = d => fs.readFileSync(exprFile(d), "utf8");
const stateOf = d => { const f = path.join(stateDir(), `${stateKey(d)}.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null; };
const marker = d => JSON.parse(fs.readFileSync(path.join(d, STATE_FILE), "utf8"));

const SBX = { endpoint: "x6eps4xrq2xudenlfv6naeo3i4-sbx.datawarehouse.fabric.microsoft.com", database: "8d2f6c1a-3b4e-4f5a-9c7d-1e2f3a4b5c6d" };
const REAL = { endpoint: "prodq7w2kz-vertrieb.datawarehouse.fabric.microsoft.com", database: "3c9e1f20-7a4b-4c1d-9e8f-0a1b2c3d4e5f" };
const PLACEHOLDER = 'Sql.Database("<sql-endpoint>.datawarehouse.fabric.microsoft.com", "00000000-0000-0000-0000-000000000000")';
/** Showcase-Kopie mit echt aussehender Verbindung (das Original im Repo trägt Platzhalter) */
function realCopy(name) {
    const d = copy(SHOW, name);
    fs.writeFileSync(exprFile(d), expr(d).replace(PLACEHOLDER, `Sql.Database("${REAL.endpoint}", "${REAL.database}")`));
    return d;
}

// ---- 1 · Direct Lake
ok("Direct Lake: sandbox ändert nur Sql.Database, legt _Sandbox und ref table an, Markierung ohne Verbindung, Zustand außerhalb", () => {
    const d = realCopy("dl.SemanticModel");
    const before = treeHash(d);
    const tablesBefore = fs.readdirSync(path.join(d, "definition", "tables")).map(f => [f, fs.readFileSync(path.join(d, "definition", "tables", f), "utf8")]);
    const r = swap({ modelDir: d, to: "sandbox", ...SBX });
    assert.equal(r.mode, "directlake");
    assert.deepEqual([...r.changed].sort(), [".dwg-sandbox.json", "definition/expressions.tmdl", "definition/model.tmdl", "definition/tables/_Sandbox.tmdl"]);
    assert.ok(expr(d).includes(`Sql.Database("${SBX.endpoint}", "${SBX.database}")`));
    for (const [f, t] of tablesBefore) { assert.equal(fs.readFileSync(path.join(d, "definition", "tables", f), "utf8"), t, f); }
    assert.ok(readModel(d).tables.has("_Sandbox"));
    assert.match(fs.readFileSync(path.join(d, "definition", "model.tmdl"), "utf8"), /ref table Rendite\nref table _Sandbox\n/);
    const m = marker(d);
    assert.deepEqual(m, { version: 2, target: "sandbox", mode: "directlake", state: stateKey(d) });
    const mt = fs.readFileSync(path.join(d, STATE_FILE), "utf8");
    assert.ok(!mt.includes(REAL.endpoint) && !mt.includes(SBX.endpoint) && !mt.includes("Sql.Database"), "Markierung ohne Verbindung");
    const st = stateOf(d);
    assert.equal(st.original, `Sql.Database("${REAL.endpoint}", "${REAL.database}")`);
    assert.deepEqual(st.sandbox, { fn: "Sql.Database", host: SBX.endpoint, id: SBX.database });
    assert.ok(r.stateFile.startsWith(stateDir()) && !r.stateFile.startsWith(d));
    assert.deepEqual(sandboxState(d), { target: "sandbox", marked: true, mode: "directlake", marker: true, state: "extern" });
    assert.equal(readModelTree(d).directLake, true);
    assert.ok(r.verify.ok, r.verify.problems.join(" | "));

    const again = swap({ modelDir: d, to: "sandbox", ...SBX });
    assert.deepEqual(again.changed, [], "idempotent");
    const back = swap({ modelDir: d, to: "real", ...REAL });
    assert.ok(back.changed.includes(STATE_FILE) && back.changed.includes("definition/tables/_Sandbox.tmdl"));
    assert.equal(treeHash(d), before, "byte-gleich wie vorher");
    assert.equal(stateOf(d), null, "Zustand gelöscht");
    const twice = swap({ modelDir: d, to: "real", ...REAL });
    assert.deepEqual(twice.changed, [], "real zweimal ändert nichts");
    assert.ok(twice.already && twice.notes.some(x => /Steht schon auf real/.test(x)));
    assert.deepEqual(sandboxState(d), { target: "real", marked: false, mode: "directlake", marker: false, state: null });
});
ok("Direct Lake: Endpunkte nur gekürzt in den Hinweisen", () => {
    const d = realCopy("mask.SemanticModel");
    const r = swap({ modelDir: d, to: "sandbox", ...SBX });
    const text = r.notes.join("\n");
    assert.ok(!text.includes(SBX.endpoint) && !text.includes(SBX.database) && !text.includes(REAL.endpoint), text);
    assert.ok(text.includes(mask(SBX.endpoint)) && text.includes(mask(SBX.database)));
    assert.equal(mask(SBX.database), "8d2f…5c6d");
});
ok("Direct Lake: swap --to real ohne Angaben stellt das gesicherte Original her, Zustand weg", () => {
    const d = realCopy("auto.SemanticModel");
    const before = treeHash(d);
    swap({ modelDir: d, to: "sandbox", ...SBX });
    const r = swap({ modelDir: d, to: "real" });
    assert.ok(r.notes.some(x => /wiederhergestellt/.test(x)), r.notes.join("\n"));
    assert.equal(treeHash(d), before, "byte-gleich wie vorher");
    assert.equal(stateOf(d), null);
    assert.ok(swap({ modelDir: d, to: "real" }).already, "zweiter Aufruf: steht schon auf real, kein Fehler");
});

// ---- 2 · Schutz
ok("Schutz: real mit dem Sandbox-Endpunkt bricht ab, nichts geändert, Zustand bleibt", () => {
    const d = realCopy("w1.SemanticModel");
    swap({ modelDir: d, to: "sandbox", ...SBX });
    const mid = treeHash(d), st = stateOf(d);
    assert.throws(() => swap({ modelDir: d, to: "real", ...SBX }), e => /ist die Sandbox-Verbindung/.test(e.message) && !(e instanceof UsageError) && !e.message.includes(SBX.endpoint));
    assert.throws(() => swap({ modelDir: d, to: "real", endpoint: SBX.endpoint.toUpperCase(), database: SBX.database.toUpperCase() }), /Sandbox-Verbindung/, "Groß-/Kleinschreibung egal");
    assert.equal(treeHash(d), mid);
    assert.deepEqual(stateOf(d), st);
    assert.throws(() => swap({ modelDir: d, to: "real", endpoint: "<sql-endpoint>", database: REAL.database }), /Platzhalter/);
    assert.throws(() => swap({ modelDir: d, to: "real", endpoint: REAL.endpoint, database: "00000000-0000-0000-0000-000000000000" }), /Platzhalter/);
    assert.equal(treeHash(d), mid);
});
ok("Schutz: sandbox mit der echten Verbindung bricht ab", () => {
    const d = realCopy("w1b.SemanticModel");
    const before = treeHash(d);
    assert.throws(() => swap({ modelDir: d, to: "sandbox", ...REAL }), /ist die echte Verbindung/);
    assert.equal(treeHash(d), before);
    assert.equal(stateOf(d), null);
});
ok("Schutz: Platzhalter als Original wird nicht gesichert, real braucht dann Angaben", () => {
    const d = copy(SHOW, "platzhalter.SemanticModel");
    const before = treeHash(d);
    const r = swap({ modelDir: d, to: "sandbox", ...SBX });
    assert.ok(r.notes.some(x => /Platzhalter/.test(x)));
    assert.equal(stateOf(d).original, undefined);
    assert.throws(() => swap({ modelDir: d, to: "real" }), e => e instanceof UsageError && /--endpoint fehlt/.test(e.message));
    swap({ modelDir: d, to: "real", ...REAL });
    assert.notEqual(treeHash(d), before);
    assert.ok(expr(d).includes(REAL.endpoint) && !fs.existsSync(path.join(d, STATE_FILE)) && stateOf(d) === null);
});
ok("Schutz: schon real (kein Zustand, keine _Sandbox) ist kein Fehler", () => {
    const d = copy(SHOW, "schonreal.SemanticModel");
    const before = treeHash(d);
    const r = swap({ modelDir: d, to: "real" });
    assert.ok(r.already && !r.changed.length && /Steht schon auf real/.test(r.notes[0]));
    assert.ok(/nicht verwendet/.test(swap({ modelDir: d, to: "real", ...REAL }).notes[0]));
    assert.equal(treeHash(d), before);
});
ok("Schutz: Markierung ohne Zustand (anderer Rechner): real nur mit Angaben", () => {
    const d = realCopy("ohnezustand.SemanticModel");
    swap({ modelDir: d, to: "sandbox", ...SBX });
    fs.rmSync(path.join(stateDir(), `${stateKey(d)}.json`));
    assert.deepEqual(sandboxState(d).state, "fehlt");
    assert.throws(() => swap({ modelDir: d, to: "real" }), e => e instanceof UsageError && /Zustand fehlt/.test(e.message));
    assert.throws(() => swap({ modelDir: d, to: "real", ...SBX }), /Sandbox-Verbindung/, "aktuelle Verbindung gilt als Sandbox");
    const r = swap({ modelDir: d, to: "real", ...REAL });
    assert.ok(r.changed.includes(STATE_FILE) && expr(d).includes(REAL.endpoint));
});
ok("Schutz: alte Markierung mit Verbindung im Modellordner wird umgezogen bzw. beim Rücktausch genutzt", () => {
    const d = realCopy("alt.SemanticModel");
    const before = treeHash(d);
    const orig = `Sql.Database("${REAL.endpoint}", "${REAL.database}")`;
    fs.writeFileSync(exprFile(d), expr(d).replace(orig, `Sql.Database("${SBX.endpoint}", "${SBX.database}")`));
    fs.writeFileSync(path.join(d, STATE_FILE), JSON.stringify({ version: 1, target: "sandbox", mode: "directlake", original: orig }, null, 2));
    assert.equal(sandboxState(d).state, "alt");
    const r = swap({ modelDir: d, to: "sandbox", ...SBX });
    assert.ok(r.notes.some(x => /alter Form/.test(x)) && r.changed.includes(STATE_FILE));
    assert.ok(!fs.readFileSync(path.join(d, STATE_FILE), "utf8").includes(REAL.endpoint), "Verbindung aus dem Modellordner");
    assert.equal(stateOf(d).original, orig);
    swap({ modelDir: d, to: "real" });
    assert.equal(treeHash(d), before);
});
ok("Schutz: $& und $1 in Endpunkt und Ordner bleiben Text", () => {
    const d = realCopy("dollar.SemanticModel");
    swap({ modelDir: d, to: "sandbox", endpoint: "a$&b$1.datawarehouse.fabric.microsoft.com", database: "$'id" });
    assert.ok(expr(d).includes('Sql.Database("a$&b$1.datawarehouse.fabric.microsoft.com", "$\'id")'), expr(d));
    const i = copy(VOLL, "dollar-import.SemanticModel");
    swap({ modelDir: i, to: "sandbox", folder: "C:\\sbx" });
    swap({ modelDir: i, to: "sandbox", folder: "D:\\a$&b$1" });
    assert.ok(expr(i).includes('expression SandboxFolder = "D:\\a$&b$1" meta'), expr(i));
});
ok("Fehler: fehlende Angaben, unbekannte Verbindung, Parameter statt Textwerten (Aufruffehler als UsageError)", () => {
    const d = realCopy("fehler.SemanticModel");
    const before = treeHash(d);
    assert.throws(() => swap({ modelDir: d, to: "sandbox" }), e => e instanceof UsageError && /--endpoint fehlt/.test(e.message));
    assert.throws(() => swap({ modelDir: d, to: "sandbox", endpoint: SBX.endpoint }), e => e instanceof UsageError && /--database fehlt/.test(e.message));
    assert.throws(() => swap({ modelDir: d, to: "sandbox", endpoint: "https://x", database: SBX.database }), /keine URL/);
    assert.throws(() => swap({ modelDir: d, to: "irgendwo", ...SBX }), e => e instanceof UsageError && /erlaubt sind sandbox und real/.test(e.message));
    assert.throws(() => swap({ modelDir: path.join(TMP, "gibtsnicht"), to: "sandbox" }), UsageError);
    assert.equal(treeHash(d), before);
    fs.writeFileSync(exprFile(d), "expression DatabaseQuery =\n\t\tlet\n\t\t\tdatabase = Lakehouse.Contents(null){[workspaceId=\"abc\"]}[Data]\n\t\tin\n\t\t\tdatabase\n");
    const mid = treeHash(d);
    assert.throws(() => swap({ modelDir: d, to: "sandbox", ...SBX }), e => /Unbekannte Verbindung.*gefunden: Lakehouse\.Contents\)/.test(e.message) && !/abc/.test(e.message));
    fs.writeFileSync(exprFile(d), 'expression Server = "geheim-prod.database.windows.net" meta [IsParameterQuery=true, Type="Text", IsParameterQueryRequired=true]\n\nexpression Datenbank = "DWH" meta [IsParameterQuery=true, Type="Text", IsParameterQueryRequired=true]\n\nexpression DatabaseQuery =\n\t\tlet\n\t\t\tdatabase = Sql.Database(Server, Datenbank)\n\t\tin\n\t\t\tdatabase\n');
    assert.throws(() => swap({ modelDir: d, to: "sandbox", ...SBX }), e => /Sql\.Database liest Server und Datenbank aus Ausdrücken \(Server, Datenbank\)/.test(e.message) && /Parameter/.test(e.message) && !/gefunden/.test(e.message) && !e.message.includes("geheim"), "Parameter statt Literale");
    assert.notEqual(treeHash(d), mid);
});

// ---- 3 · OneLake
ok("Direct Lake auf OneLake: URL tauschen (als URL oder aus Workspace- und Lakehouse-ID)", () => {
    const d = copy(SHOW, "onelake.SemanticModel");
    const real = "https://onelake.dfs.fabric.microsoft.com/aaaaaaaa-0000-4000-8000-000000000001/bbbbbbbb-0000-4000-8000-000000000002";
    const text = `expression DatabaseQuery =\n\t\tlet\n\t\t\tdatabase = AzureStorage.DataLake("${real}", [HierarchicalNavigation=true])\n\t\tin\n\t\t\tdatabase\n`;
    fs.writeFileSync(exprFile(d), text);
    const before = treeHash(d);
    assert.throws(() => swap({ modelDir: d, to: "sandbox", endpoint: "host.datawarehouse.fabric.microsoft.com" }), /OneLake-URL/);
    const r = swap({ modelDir: d, to: "sandbox", endpoint: "x", database: "cccccccc-0000-4000-8000-000000000003", workspaceId: "dddddddd-0000-4000-8000-000000000004" });
    assert.ok(expr(d).includes('AzureStorage.DataLake("https://onelake.dfs.fabric.microsoft.com/dddddddd-0000-4000-8000-000000000004/cccccccc-0000-4000-8000-000000000003", [HierarchicalNavigation=true])'), expr(d));
    assert.ok(!r.notes.join(" ").includes("cccccccc-0000"));
    assert.throws(() => swap({ modelDir: d, to: "real", endpoint: "https://onelake.dfs.fabric.microsoft.com/dddddddd-0000-4000-8000-000000000004/cccccccc-0000-4000-8000-000000000003/" }), /Sandbox-Verbindung/);
    swap({ modelDir: d, to: "real" });
    assert.equal(treeHash(d), before);
});

// ---- 4 · Import
ok("Import: sandbox sichert Partitionen außerhalb, setzt CSV-Partitionen und SandboxFolder; real stellt byte-gleich her", () => {
    const d = copy(VOLL, "import.SemanticModel");
    const before = treeHash(d);
    const origFakten = fs.readFileSync(path.join(d, "definition", "tables", "Fakten.tmdl"), "utf8");
    assert.throws(() => swap({ modelDir: d, to: "sandbox" }), e => e instanceof UsageError && /--folder fehlt/.test(e.message));
    const r = swap({ modelDir: d, to: "sandbox", folder: "C:\\sandbox\\gold\\" });
    assert.equal(r.mode, "import");
    assert.ok(r.notes.some(x => /außerhalb des Repos/.test(x)), r.notes.join(" | "));
    const fakten = fs.readFileSync(path.join(d, "definition", "tables", "Fakten.tmdl"), "utf8");
    assert.ok(fakten.includes('SandboxFolder & "\\tables\\Fakten.csv"') && fakten.includes('{"AC", type number}') && !fakten.includes("#table("), fakten.slice(-900));
    assert.ok(expr(d).startsWith('expression SandboxFolder = "C:\\sandbox\\gold" meta [IsParameterQuery=true'));
    assert.deepEqual(Object.keys(marker(d)).sort(), ["mode", "state", "target", "version"], "Markierung ohne Partitionen");
    const state = stateOf(d);
    assert.equal(state.target, "sandbox");
    assert.equal(state.expressions, null, "expressions.tmdl gab es vorher nicht");
    assert.deepEqual(state.partitions.map(p => p.table).sort(), ["Fakten", "Kalender", "Konto", "Sparte"]);
    assert.ok(origFakten.includes(state.partitions.find(p => p.table === "Fakten").original));
    const tree = readModelTree(d);
    assert.equal(tree.tables.get("Fakten").partitions[0].kind, "m");
    assert.ok(tree.tables.has("_Sandbox") && tree.tables.get("Kennzahl").calculationGroup, "Calculation Group bleibt");
    assert.ok(r.verify.ok, r.verify.problems.join(" | "));

    assert.deepEqual(swap({ modelDir: d, to: "sandbox", folder: "C:\\sandbox\\gold" }).changed, [], "idempotent");
    const moved = swap({ modelDir: d, to: "sandbox", folder: "D:\\neu" });
    assert.deepEqual(moved.changed, ["definition/expressions.tmdl"], "anderer Ordner: nur der Parameter");
    swap({ modelDir: d, to: "real" });
    assert.equal(treeHash(d), before, "byte-gleich wie vorher");
    assert.ok(!fs.existsSync(path.join(d, STATE_FILE)) && !fs.existsSync(exprFile(d)) && stateOf(d) === null);
});
ok("Import: Benutzerpfad in SandboxFolder gibt einen Hinweis", () => {
    const d = copy(VOLL, "import-home.SemanticModel");
    const r = swap({ modelDir: d, to: "sandbox", folder: "C:\\Users\\max\\sandbox" });
    assert.ok(r.notes.some(x => /Benutzerordner/.test(x)), r.notes.join(" | "));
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

// ---- 5 · Positive Prüfung, Kürzen
ok("verifySandboxCopy: Showcase ok und echt, nach swap ok und Sandbox, falsche Erwartung ist ein Problem", () => {
    const d = realCopy("verify.SemanticModel");
    const v0 = verifySandboxCopy(d);
    assert.ok(v0.ok && !v0.sandbox && !v0.marked && !v0.placeholder && v0.mode === "directlake", v0.problems.join(" | "));
    assert.deepEqual(v0.connection, { fn: "Sql.Database", expression: "DatabaseQuery", args: [mask(REAL.endpoint), mask(REAL.database)] });
    assert.ok(verifySandboxCopy(SHOW).placeholder);
    swap({ modelDir: d, to: "sandbox", ...SBX });
    const v1 = verifySandboxCopy(d, { expect: { host: SBX.endpoint, id: SBX.database } });
    assert.ok(v1.ok && v1.sandbox && v1.marked && v1.marker, v1.problems.join(" | "));
    const v2 = verifySandboxCopy(d, { expect: { host: "anders.datawarehouse.fabric.microsoft.com", id: SBX.database } });
    assert.ok(!v2.ok && /zeigt nicht auf die Sandbox/.test(v2.problems.join(" ")));
});
ok("verifySandboxCopy: zweiter Konnektor, M-Partition, Parameter, fremder Ausdruck, Rollen (leaky)", () => {
    const d = copy(LEAKY, "leaky.SemanticModel");
    const v = verifySandboxCopy(d);
    const all = v.problems.join(" | ");
    assert.ok(!v.ok, all);
    assert.ok(/Sql\.Database liest Server und Datenbank aus Ausdrücken \(Server\)/.test(all), all);
    assert.ok(/'Kunde': Import-Partition \(M\) liest aus Sql\.Database/.test(all), all);
    assert.ok(!all.includes("sqlprod-vertrieb"), "keine Servernamen");
    assert.equal(v.roles, 1); assert.equal(v.members, 1);
    assert.ok(v.notes.some(x => /1 Rollen mit 1 Mitgliedern/.test(x)));

    const e = realCopy("zweiter.SemanticModel");
    fs.appendFileSync(exprFile(e), '\nexpression Kurse =\n\t\tlet\n\t\t\tQuelle = Json.Document(Web.Contents("https://api.example.com/kurse"))\n\t\tin\n\t\t\tQuelle\n');
    const v2 = verifySandboxCopy(e);
    assert.ok(!v2.ok && /Ausdruck „Kurse“ liest aus Web\.Contents/.test(v2.problems.join(" ")), v2.problems.join(" | "));
    fs.writeFileSync(exprFile(e), expr(e).replace('Web.Contents("https://api.example.com/kurse")', '"/* Sql.Database(\\"x\\", \\"y\\") */"') + '// Web.Contents("z")\n');
    assert.ok(verifySandboxCopy(e).ok, "Aufrufe in Text und Kommentaren zählen nicht");
    const k = path.join(e, "definition", "tables", "Kunde.tmdl");
    fs.writeFileSync(k, fs.readFileSync(k, "utf8").replace("expressionSource: DatabaseQuery", "expressionSource: Andere"));
    assert.ok(/'Kunde'.*liest aus Ausdruck „Andere“/.test(verifySandboxCopy(e).problems.join(" ")));
    assert.deepEqual(connectionOf('expression X = "a" meta [IsParameterQuery=true]\n').params, new Set(["X"]));
});
ok("maskText: Hosts, OneLake-URLs und Werte aus Connection-Strings gekürzt", () => {
    const t = maskText(`Fehler: Server=tcp:geheim-prod.database.windows.net,1433;Initial Catalog=Vertrieb_DWH;Password=abc123xyz;\nhost ${SBX.endpoint} https://onelake.dfs.fabric.microsoft.com/aaaa/bbbb Request Id: 1234`);
    assert.ok(!/geheim-prod|Vertrieb_DWH|abc123xyz|x6eps4xrq2xudenlfv6naeo3i4|onelake\.dfs\.fabric\.microsoft\.com\/aaaa/.test(t), t);
    assert.ok(t.includes("Request Id: 1234") && t.includes(mask(SBX.endpoint)), t);
});
ok("Repo-Ordner unverändert (Tests arbeiten nur auf Kopien), Zustand nur im Test-Ordner", () => {
    assert.ok(!fs.existsSync(path.join(SHOW, STATE_FILE)) && !fs.existsSync(path.join(SHOW, "definition", "tables", "_Sandbox.tmdl")));
    assert.ok(!fs.existsSync(path.join(VOLL, STATE_FILE)) && !fs.existsSync(path.join(VOLL, "definition", "expressions.tmdl")));
    assert.ok(stateDir().startsWith(TMP));
});

for (const [label, fn] of pending) {
    n++;
    try { await fn(); console.log(`  ok  ${label}`); }
    catch (e) { failed++; console.log(`  FAIL  ${label}\n        ${String(e.stack ?? e).split("\n").slice(0, 6).join("\n        ")}`); }
}
console.log(`dwg sandbox swap: ${n - failed} von ${n} ok`);
process.exit(failed ? 1 : 0);
