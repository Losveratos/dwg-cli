// dwg sandbox up: Plan und Befehlskette mit einer Attrappe für fab (kein Fabric-Zugriff, kein Netz).
//   1. Ausgaben von fab lesen: exists, sqlEndpointProperties (JSON, verschachtelt, Text)
//   2. Plan: Sicherung „sandbox“ im Workspace-Namen, Befehle, Hinweis schema-fähige Lakehouses, Probleme
//   3. Lauf: Reihenfolge, absolute Pfade, Lakehouse anlegen oder nicht, Kopie auf Sandbox importiert, lokales Modell
//      unverändert, Temp-Ordner weg, Endpunkt nur gekürzt im Protokoll
//   4. Warten auf den SQL-Endpunkt, Abbruch mit ganzer Meldung, Plan mit Problemen startet nichts
//
//   node sandbox/test/up.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planUp, formatUpPlan, runUp, formatUpResult, existsOf, endpointOf, defaultLakehouse } from "../lib/up.mjs";
import { buildModel, writeModel } from "../lib/model.mjs";
import { fakeFab, IDS, HOST } from "./fake-fab.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GOLD = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "gold.schema.json"), "utf8"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-up-test-"));
process.on("exit", () => fs.rmSync(TMP, { recursive: true, force: true }));

let n = 0, failed = 0;
const pending = [];
const ok = (label, fn) => pending.push([label, fn]);

function treeHash(dir) {
    const h = crypto.createHash("sha256");
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = path.join(d, e.name); h.update(path.relative(dir, p));
        if (e.isDirectory()) { walk(p); } else { h.update(fs.readFileSync(p)); }
    } };
    walk(dir);
    return h.digest("hex");
}
const tmpSandboxDirs = () => new Set(fs.readdirSync(os.tmpdir()).filter(x => /^dwg-sandbox-(?!.*-test-)/.test(x)));

/** Arbeitsstand: Direct-Lake-Modell aus gold.schema.json und CSV je Tabelle (Kopfzeile = sourceColumn) */
function fixture(name, { mode = "directlake" } = {}) {
    const dir = path.join(TMP, name);
    const model = path.join(dir, "Gold Vertrieb.SemanticModel");
    writeModel(model, buildModel(GOLD, { mode, folder: path.join(dir, "data") }).files);
    const data = path.join(dir, "data");
    fs.mkdirSync(path.join(data, "tables"), { recursive: true });
    for (const t of GOLD.tables) { fs.writeFileSync(path.join(data, "tables", `${t.entity}.csv`), `${t.columns.map(c => c.sourceColumn).join(",")}\n${t.columns.map(() => "").join(",")}\n`); }
    fs.writeFileSync(path.join(data, "_Sandbox.csv"), "Hinweis\nsynthetische Daten\n");
    return { dir, model, data };
}

// ---- 1 · Ausgaben von fab
ok("fab exists: true/false, sonst null", () => {
    assert.equal(existsOf("* true\n"), true);
    assert.equal(existsOf("* false"), false);
    assert.equal(existsOf("x Fehler"), null);
});
ok("sqlEndpointProperties robust lesen (JSON, verschachtelt, Text, nicht bereit)", () => {
    assert.deepEqual(endpointOf(`{"connectionString": "${HOST}", "id": "${IDS.sql.toUpperCase()}", "provisioningStatus": "Success"}`), { host: HOST, id: IDS.sql, status: "Success" });
    assert.deepEqual(endpointOf(`Lese …\n{"properties": {"sqlEndpointProperties": {"connectionString": "${HOST}", "id": "${IDS.sql}", "provisioningStatus": "Success"}}}`), { host: HOST, id: IDS.sql, status: "Success" });
    assert.deepEqual(endpointOf(`connectionString: ${HOST}\nid: ${IDS.sql}\nprovisioningStatus: Success\n`), { host: HOST, id: IDS.sql, status: "Success" });
    assert.deepEqual(endpointOf('{"connectionString": null, "id": null, "provisioningStatus": "InProgress"}'), { host: null, id: null, status: "InProgress" });
    assert.equal(defaultLakehouse("Zlatý Lev Showcase"), "Zlaty_Lev_Showcase_Sandbox");
    assert.equal(defaultLakehouse("2026 Plan"), "LH_2026_Plan_Sandbox");
});

// ---- 2 · Plan
ok("Plan: Workspace ohne „sandbox“ ist ein Problem, außer allowAnyWorkspace", () => {
    const f = fixture("guard");
    const p = planUp({ modelDir: f.model, dataDir: f.data, workspace: "Vertrieb Prod" });
    assert.ok(p.problems.some(x => /„Vertrieb Prod“ trägt nicht „sandbox“/.test(x)), p.problems.join(" | "));
    const a = planUp({ modelDir: f.model, dataDir: f.data, workspace: "Vertrieb Prod", allowAnyWorkspace: true });
    assert.deepEqual(a.problems, []);
    assert.ok(a.notes.some(x => /--allow-any-workspace/.test(x)));
    assert.deepEqual(planUp({ modelDir: f.model, dataDir: f.data, workspace: "Team SANDBOX.Workspace" }).problems, []);
});
ok("Plan: Ziel, Befehle und Hinweise", () => {
    const f = fixture("plan");
    const before = treeHash(f.dir);
    const p = planUp({ modelDir: f.model, dataDir: f.data, workspace: "Team Sandbox" });
    assert.equal(p.lakehouse, "Gold_Vertrieb_Sandbox");
    assert.equal(p.connection, "sql");
    assert.deepEqual(p.tables.map(t => t.entity), ["fakten", "kalender", "kunde", "produkt"]);
    assert.ok(p.tables.every(t => path.isAbsolute(t.csv)));
    assert.deepEqual(p.steps.map(s => s.id), ["ids", "lakehouse", "folder", "upload", "load", "endpoint", "swap", "import"]);
    const txt = formatUpPlan(p);
    assert.match(txt, /Plan \(ändert nichts; ausführen mit --yes\)/);
    assert.ok(txt.includes('fab exists "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse"') && txt.includes('fab mkdir "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse"'), txt);
    assert.ok(txt.includes(`fab cp ${path.join(f.data, "tables", "kunde.csv")} "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse/Files/sandbox/kunde.csv" -f`)
        || txt.includes(`fab cp "${path.join(f.data, "tables", "kunde.csv")}" "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse/Files/sandbox/kunde.csv" -f`), txt);
    assert.ok(txt.includes('fab table load "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse/Tables/fakten" --file "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse/Files/sandbox/fakten.csv" --format format=csv,header=true --mode overwrite'), txt);
    assert.ok(txt.includes('fab get "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse" -q properties.sqlEndpointProperties'));
    assert.ok(txt.includes('fab import "Team Sandbox.Workspace/Gold Vertrieb.SemanticModel" -i <Kopie> -f'));
    assert.ok(p.notes.some(x => /Schema-fähige Lakehouses.*fab table load.*Notebook/.test(x)));
    assert.ok(txt.includes("Bereit. Ausführen: derselbe Befehl mit --yes."));
    assert.equal(treeHash(f.dir), before, "Plan ändert nichts");
});
ok("Plan: Probleme (CSV fehlt, Spalte fehlt, Import-Modell, Lakehouse-Name, Leerzeichen in Quellspalten)", () => {
    const f = fixture("probleme");
    fs.rmSync(path.join(f.data, "tables", "kunde.csv"));
    fs.writeFileSync(path.join(f.data, "tables", "produkt.csv"), "ProduktID,Produkt\nP01,x\n");
    fs.writeFileSync(path.join(f.data, "tables", "extra.csv"), "a\n1\n");
    const p = planUp({ modelDir: f.model, dataDir: f.data, workspace: "Sandbox", lakehouse: "1 falsch" });
    const all = p.problems.join(" | ");
    assert.ok(/'kunde': tables[\\/]kunde\.csv fehlt/.test(all), all);
    assert.ok(/'produkt': in produkt\.csv fehlen die Spalten Sorte, SorteSort, Listenpreis/.test(all), all);
    assert.ok(/Lakehouse-Name „1 falsch“/.test(all), all);
    assert.ok(p.notes.some(x => /Nicht im Modell, nicht geladen: extra\.csv/.test(x)));
    assert.ok(/Probleme \(3, so läuft nichts\)/.test(formatUpPlan(p)));
    const g = fixture("import", { mode: "import" });
    assert.ok(planUp({ modelDir: g.model, dataDir: g.data, workspace: "Sandbox" }).problems.some(x => /Import-Modell: up lädt nach Fabric/.test(x)));
    const s = JSON.parse(JSON.stringify(GOLD));
    s.tables[1].columns[1].sourceColumn = "Kunde Name";
    const h = path.join(TMP, "leer", "Leer.SemanticModel");
    writeModel(h, buildModel(s).files);
    assert.ok(planUp({ modelDir: h, dataDir: f.data, workspace: "Sandbox" }).problems.some(x => /Quellspalten mit Leerzeichen.*Kunde Name/.test(x)));
});

// ---- 3 · Lauf
ok("Lauf: Reihenfolge, absolute Pfade, Lakehouse angelegt, Kopie auf Sandbox importiert, lokal unverändert", async () => {
    const f = fixture("lauf");
    const before = treeHash(f.dir), tmpBefore = tmpSandboxDirs();
    const calls = [], imports = [], logs = [];
    const plan = planUp({ modelDir: f.model, dataDir: f.data, workspace: "Team Sandbox" });
    const r = await runUp(plan, { runner: fakeFab({ calls, imports }), log: m => logs.push(m), sleep: async () => {} });
    assert.ok(r.ok, r.error);
    assert.deepEqual(r.done, ["ids", "lakehouse", "folder", "upload", "load", "endpoint", "swap", "import"]);
    const seq = calls.map(c => c.args[0] === "table" ? "table load" : c.args[0]);
    assert.deepEqual(seq, ["get", "exists", "mkdir", "exists", "mkdir", "cp", "cp", "cp", "cp", "table load", "table load", "table load", "table load", "get", "get", "import", "get"]);
    assert.ok(calls.filter(c => c.args[0] === "cp").every(c => path.isAbsolute(c.args[1]) && c.args[3] === "-f" && /\/Files\/sandbox\/\w+\.csv$/.test(c.args[2])));
    const imp = imports[0];
    assert.ok(path.isAbsolute(imp.src) && !imp.src.startsWith(f.dir), imp.src);
    assert.ok(imp.sandbox && !imp.state && imp.expressions.includes(`Sql.Database("${HOST}", "${IDS.sql}")`));
    assert.deepEqual(imp.args.slice(0, 2), ["import", "Team Sandbox.Workspace/Gold Vertrieb.SemanticModel"]);
    assert.deepEqual(r.ids, { workspace: IDS.workspace, lakehouse: IDS.lakehouse, sqlEndpoint: IDS.sql, model: IDS.model });
    assert.equal(r.endpoint, "abcd….com");
    assert.ok(!logs.join("\n").includes(HOST) && !JSON.stringify(r).includes(HOST), "Endpunkt nur gekürzt");
    assert.ok(r.notes.some(x => /angelegt/.test(x)) && r.notes.some(x => /refreshes/.test(x) && x.includes(IDS.model)));
    assert.match(formatUpResult(r), /^Fertig: 8 Schritte\./);
    assert.equal(treeHash(f.dir), before, "lokales Modell und Daten unverändert");
    assert.ok([...tmpSandboxDirs()].every(d => tmpBefore.has(d)), "Temp-Kopie wieder weg");
});
ok("Lauf: Lakehouse und Ordner schon da, kein mkdir; SQL-Endpunkt erst beim dritten Mal bereit", async () => {
    const f = fixture("vorhanden");
    const calls = [];
    let slept = 0;
    const r = await runUp(planUp({ modelDir: f.model, dataDir: f.data, workspace: "Sandbox" }),
        { runner: fakeFab({ calls, lakehouse: true, folder: true, readyAfter: 3 }), log: () => {}, sleep: async () => { slept++; } });
    assert.ok(r.ok, r.error);
    assert.ok(!calls.some(c => c.args[0] === "mkdir"));
    assert.equal(calls.filter(c => c.args[3] === "properties.sqlEndpointProperties").length, 3);
    assert.equal(slept, 2);
    const r2 = await runUp(planUp({ modelDir: f.model, dataDir: f.data, workspace: "Sandbox" }),
        { runner: fakeFab({ lakehouse: true, folder: true, readyAfter: 99 }), log: () => {}, sleep: async () => {}, tries: 4 });
    assert.ok(!r2.ok && r2.failed === "endpoint" && /nach 4 Versuchen nicht bereit \(InProgress\)/.test(r2.error), r2.error);
});
ok("Abbruch: fab table load scheitert, ganze Meldung, kein Import", async () => {
    const f = fixture("abbruch");
    const calls = [];
    const r = await runUp(planUp({ modelDir: f.model, dataDir: f.data, workspace: "Sandbox" }), { runner: fakeFab({ calls, fail: { match: "Tables/kunde" } }), log: () => {}, sleep: async () => {} });
    assert.ok(!r.ok && r.failed === "load", JSON.stringify(r));
    assert.ok(/fab table load kunde gescheitert \(Exit 1\)/.test(r.error) && /DeltaTableLoadFailed/.test(r.error) && /Request Id/.test(r.error), r.error);
    assert.ok(!calls.some(c => c.args[0] === "import"));
    assert.match(formatUpResult(r), /^Abbruch bei load:/);
});
ok("Plan mit Problemen startet nichts (auch nicht im falschen Workspace)", async () => {
    const f = fixture("gesperrt");
    const r = await runUp(planUp({ modelDir: f.model, dataDir: f.data, workspace: "Produktion" }), { runner: () => { throw new Error("darf nicht laufen"); }, log: () => {} });
    assert.ok(!r.ok && r.failed === "plan" && r.done.length === 0 && /sandbox/.test(r.error));
});

for (const [label, fn] of pending) {
    n++;
    try { await fn(); console.log(`  ok  ${label}`); }
    catch (e) { failed++; console.log(`  FAIL  ${label}\n        ${String(e.stack ?? e).split("\n").slice(0, 6).join("\n        ")}`); }
}
console.log(`dwg sandbox up: ${n - failed} von ${n} ok`);
process.exit(failed ? 1 : 0);
