// dwg sandbox up: Plan und Befehlskette mit einer Attrappe für fab (kein Fabric-Zugriff, kein Netz).
//   1. Ausgaben von fab lesen: exists, sqlEndpointProperties (JSON, verschachtelt, Text), Typen
//   2. Plan: Workspace-Sperre als Wort (Muster änderbar), Befehle, Probleme: Daten nicht aus generate (control.json,
//      Prüfsummen), Schema-Lakehouse, Parameter-Verbindung, zweite Quelle, M-Partitionen
//   3. Lauf: Reihenfolge, Kennzeichnung im Lakehouse, Typen, Kopie ohne Rollen auf Sandbox importiert, lokales Modell
//      unverändert, Temp-Ordner weg, Endpunkt nur gekürzt im Protokoll; swapLocal
//   4. Abbrüche: fremdes Lakehouse, Schemas, Typen, fab-Fehler gekürzt, swap- und Prüffehler auf der Kopie, Plan mit Problemen
//   5. promote: Sperren (Sandbox-Modell, Sandbox-Workspace), Kopie ohne .pbi in den Ziel-Workspace
//
//   node sandbox/test/up.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planUp, formatUpPlan, runUp, formatUpResult, existsOf, endpointOf, defaultLakehouse, typeMatches } from "../lib/up.mjs";
import { swap, stateDir, stateKey, STATE_FILE } from "../lib/swap.mjs";
import { planPromote, formatPromotePlan, runPromote, formatPromoteResult } from "../lib/promote.mjs";
import { UsageError } from "../lib/errors.mjs";
import { buildModel, writeModel } from "../lib/model.mjs";
import { fakeFab, IDS, HOST } from "./fake-fab.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GOLD = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "gold.schema.json"), "utf8"));
const LEAKY = path.join(HERE, "fixtures", "leaky.SemanticModel");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-up-test-"));
process.env.DWG_STATE_DIR = path.join(TMP, "zustand");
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
const sha = f => `sha256:${crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex")}`;
const SPARK = { int64: "long", double: "double", decimal: "decimal(18,2)", dateTime: "timestamp", boolean: "boolean", string: "string" };
/** Typen im Lakehouse wie im Modell (fab table schema der Attrappe) */
const goodTypes = (entity, col) => SPARK[GOLD.tables.find(t => t.entity === entity)?.columns.find(c => c.sourceColumn === col)?.dataType] ?? "string";
const REAL = 'Sql.Database("prodq7w2kz-vertrieb.datawarehouse.fabric.microsoft.com", "3c9e1f20-7a4b-4c1d-9e8f-0a1b2c3d4e5f")';

/** Arbeitsstand: Direct-Lake-Modell aus gold.schema.json, CSV je Tabelle, _Sandbox.csv und control.json mit Prüfsummen (wie generate) */
function fixture(name, { mode = "directlake", real = false } = {}) {
    const dir = path.join(TMP, name);
    const model = path.join(dir, "Gold Vertrieb.SemanticModel");
    writeModel(model, buildModel(GOLD, { mode, folder: path.join(dir, "data") }).files);
    // echt: wie nach dwg sandbox swap --to real (Verbindung gesetzt, _Sandbox weg)
    if (real) { swap({ modelDir: model, to: "real", endpoint: "prodq7w2kz-vertrieb.datawarehouse.fabric.microsoft.com", database: "3c9e1f20-7a4b-4c1d-9e8f-0a1b2c3d4e5f" }); }
    const data = path.join(dir, "data");
    fs.mkdirSync(path.join(data, "tables"), { recursive: true });
    for (const t of GOLD.tables) { fs.writeFileSync(path.join(data, "tables", `${t.entity}.csv`), `${t.columns.map(c => c.sourceColumn).join(",")}\n${t.columns.map(() => "").join(",")}\n`); }
    fs.writeFileSync(path.join(data, "_Sandbox.csv"), "Hinweis,Seed,Schema\nSynthetische Daten (dwg sandbox),1882,abc\n");
    writeControl(data);
    return { dir, model, data };
}
function writeControl(data, extra = {}) {
    const files = { "_Sandbox.csv": sha(path.join(data, "_Sandbox.csv")) };
    for (const f of fs.readdirSync(path.join(data, "tables"))) { files[`tables/${f}`] = sha(path.join(data, "tables", f)); }
    fs.writeFileSync(path.join(data, "control.json"), JSON.stringify({ seed: 1882, files, ...extra }, null, 2));
}
const plan = (f, o = {}) => planUp({ modelDir: f.model, dataDir: f.data, workspace: "Team Sandbox", ...o });
const quiet = { log: () => {}, sleep: async () => {} };

// ---- 1 · Ausgaben von fab
ok("fab exists: true/false, sonst null", () => {
    assert.equal(existsOf("* true\n"), true);
    assert.equal(existsOf("* false"), false);
    assert.equal(existsOf("x Fehler"), null);
});
ok("sqlEndpointProperties robust lesen (JSON, verschachtelt, Text, nicht bereit); Typen", () => {
    assert.deepEqual(endpointOf(`{"connectionString": "${HOST}", "id": "${IDS.sql.toUpperCase()}", "provisioningStatus": "Success"}`), { host: HOST, id: IDS.sql, status: "Success" });
    assert.deepEqual(endpointOf(`Lese …\n{"properties": {"sqlEndpointProperties": {"connectionString": "${HOST}", "id": "${IDS.sql}", "provisioningStatus": "Success"}}}`), { host: HOST, id: IDS.sql, status: "Success" });
    assert.deepEqual(endpointOf(`connectionString: ${HOST}\nid: ${IDS.sql}\nprovisioningStatus: Success\n`), { host: HOST, id: IDS.sql, status: "Success" });
    assert.deepEqual(endpointOf('{"connectionString": null, "id": null, "provisioningStatus": "InProgress"}'), { host: null, id: null, status: "InProgress" });
    assert.equal(defaultLakehouse("Zlatý Lev Showcase"), "Zlaty_Lev_Showcase_Sandbox");
    assert.equal(defaultLakehouse("2026 Plan"), "LH_2026_Plan_Sandbox");
    assert.ok(typeMatches("int64", "bigint") && typeMatches("int64", "LongType") && typeMatches("decimal", "decimal(18,2)") && typeMatches("dateTime", "date")
        && typeMatches("dateTime", "TimestampNTZType") && typeMatches("boolean", "boolean") && typeMatches("string", "string"));
    assert.ok(!typeMatches("int64", "string") && !typeMatches("decimal", "double") && !typeMatches("dateTime", "string") && !typeMatches("double", "long"));
});

// ---- 2 · Plan
ok("Plan: Workspace-Sperre als Wort, PROD sperrt, Muster änderbar, allowAnyWorkspace", () => {
    const f = fixture("guard");
    const probs = ws => planUp({ modelDir: f.model, dataDir: f.data, workspace: ws }).problems.filter(x => /Workspace|Produktion/.test(x));
    assert.ok(/„Vertrieb Prod“ trägt nicht „sandbox“ als Wort/.test(probs("Vertrieb Prod")[0]), probs("Vertrieb Prod").join(" | "));
    assert.equal(probs("Sandbox-freie Zone PROD").length, 1, "Sandbox-freie Zone PROD geht nicht durch");
    assert.equal(probs("Sandbox-freie Zone").length, 1);
    assert.ok(/klingt nach Produktion/.test(probs("Sandbox PROD")[0]));
    assert.deepEqual(probs("Team SANDBOX.Workspace"), []);
    assert.deepEqual(probs("Finance-Sandbox"), []);
    assert.deepEqual(planUp({ modelDir: f.model, dataDir: f.data, workspace: "Spielwiese Vertrieb", workspacePattern: "spielwiese" }).problems, []);
    assert.throws(() => planUp({ modelDir: f.model, dataDir: f.data, workspace: "x", workspacePattern: "(" }), UsageError);
    assert.throws(() => planUp({ dataDir: f.data, workspace: "x" }), UsageError);
    const a = planUp({ modelDir: f.model, dataDir: f.data, workspace: "Vertrieb Prod", allowAnyWorkspace: true });
    assert.deepEqual(a.problems, []);
    assert.ok(a.notes.some(x => /--allow-any-workspace/.test(x)));
});
ok("Plan: Ziel mit Namenszusatz (Sandbox), Befehle und Hinweise", () => {
    const f = fixture("plan");
    const before = treeHash(f.dir);
    const p = plan(f);
    assert.deepEqual(p.problems, []);
    assert.equal(p.lakehouse, "Gold_Vertrieb_Sandbox");
    assert.equal(p.modelName, "Gold Vertrieb (Sandbox)");
    assert.equal(p.connection, "sql");
    assert.deepEqual(p.tables.map(t => t.entity), ["fakten", "kalender", "kunde", "produkt"]);
    assert.ok(p.tables.every(t => path.isAbsolute(t.csv)));
    assert.deepEqual(p.steps.map(s => s.id), ["ids", "lakehouse", "upload", "load", "types", "endpoint", "swap", "import"]);
    assert.deepEqual(plan(f, { swapLocal: true }).steps.map(s => s.id).slice(-1), ["local"]);
    const txt = formatUpPlan(p);
    assert.match(txt, /Plan \(ändert nichts; ausführen mit --yes\)/);
    assert.ok(txt.includes('fab exists "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse/Files/sandbox/_Sandbox.csv" (sonst Abbruch)'), txt);
    assert.ok(txt.includes(`fab cp ${path.join(f.data, "_Sandbox.csv")} "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse/Files/sandbox/_Sandbox.csv" -f`)
        || txt.includes(`fab cp "${path.join(f.data, "_Sandbox.csv")}"`), txt);
    assert.ok(txt.includes('fab table load "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse/Tables/fakten" --file "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse/Files/sandbox/fakten.csv" --format format=csv,header=true --mode overwrite'), txt);
    assert.ok(txt.includes('fab table schema "Team Sandbox.Workspace/Gold_Vertrieb_Sandbox.Lakehouse/Tables/kunde"'), txt);
    assert.ok(txt.includes('fab import "Team Sandbox.Workspace/Gold Vertrieb (Sandbox).SemanticModel" -i <Kopie> -f'), txt);
    assert.ok(p.notes.some(x => /Kennzeichnung Files\/sandbox\/_Sandbox\.csv.*Schemas/.test(x)));
    assert.ok(txt.includes("Bereit. Ausführen: derselbe Befehl mit --yes."));
    assert.equal(plan(f, { name: "Eigen" }).fab.model, "Team Sandbox.Workspace/Eigen.SemanticModel");
    assert.equal(treeHash(f.dir), before, "Plan ändert nichts");
});
ok("Plan: Probleme (CSV fehlt, Spalte fehlt, Import-Modell, Lakehouse-Name, Leerzeichen in Quellspalten)", () => {
    const f = fixture("probleme");
    fs.rmSync(path.join(f.data, "tables", "kunde.csv"));
    fs.writeFileSync(path.join(f.data, "tables", "produkt.csv"), "ProduktID,Produkt\nP01,x\n");
    fs.writeFileSync(path.join(f.data, "tables", "extra.csv"), "a\n1\n");
    writeControl(f.data);
    const p = planUp({ modelDir: f.model, dataDir: f.data, workspace: "Sandbox", lakehouse: "1 falsch" });
    const all = p.problems.join(" | ");
    assert.ok(/'kunde': tables[\\/]kunde\.csv fehlt/.test(all), all);
    assert.ok(/'produkt': in produkt\.csv fehlen die Spalten Sorte, SorteSort, Listenpreis/.test(all), all);
    assert.ok(/Lakehouse-Name „1 falsch“/.test(all), all);
    assert.ok(p.notes.some(x => /Nicht im Modell, nicht geladen: extra\.csv/.test(x)));
    assert.ok(/Probleme \(3, so läuft nichts\)/.test(formatUpPlan(p)), formatUpPlan(p));
    const g = fixture("import", { mode: "import" });
    assert.ok(planUp({ modelDir: g.model, dataDir: g.data, workspace: "Sandbox" }).problems.some(x => /Import-Modell: up lädt nach Fabric/.test(x)));
    const s = JSON.parse(JSON.stringify(GOLD));
    s.tables[1].columns[1].sourceColumn = "Kunde Name";
    const h = path.join(TMP, "leer", "Leer.SemanticModel");
    writeModel(h, buildModel(s).files);
    assert.ok(planUp({ modelDir: h, dataDir: f.data, workspace: "Sandbox" }).problems.some(x => /Quellspalten mit Leerzeichen.*Kunde Name/.test(x)));
});
ok("Plan: --data muss Ausgabe von generate sein (control.json, Prüfsummen, _Sandbox.csv)", () => {
    const f = fixture("daten");
    fs.rmSync(path.join(f.data, "control.json"));
    assert.ok(plan(f).problems.some(x => /keine Ausgabe von dwg sandbox generate \(control\.json fehlt\)/.test(x)));
    fs.writeFileSync(path.join(f.data, "control.json"), JSON.stringify({ seed: 1 }));
    assert.ok(plan(f).problems.some(x => /control\.json ohne Prüfsummen.*generate neu/.test(x)));
    writeControl(f.data);
    fs.appendFileSync(path.join(f.data, "tables", "kunde.csv"), "K99,echte Firma GmbH\n");
    assert.ok(plan(f).problems.some(x => /'kunde': tables\/kunde\.csv weicht von control\.json ab/.test(x)), plan(f).problems.join(" | "));
    writeControl(f.data);
    const c = JSON.parse(fs.readFileSync(path.join(f.data, "control.json"), "utf8"));
    delete c.files["tables/fakten.csv"];
    fs.writeFileSync(path.join(f.data, "control.json"), JSON.stringify(c));
    assert.ok(plan(f).problems.some(x => /tables\/fakten\.csv steht nicht in control\.json/.test(x)));
    writeControl(f.data);
    fs.rmSync(path.join(f.data, "_Sandbox.csv"));
    assert.ok(plan(f).problems.some(x => /_Sandbox\.csv fehlt/.test(x)));
});
ok("Plan: Schema außer dbo, Parameter-Verbindung, zweite Quelle, M-Partitionen sind Probleme", () => {
    const s = JSON.parse(JSON.stringify(GOLD));
    s.tables[0].schema = "gold";
    const f = fixture("schema");
    const m = path.join(TMP, "schema", "Schema.SemanticModel");
    const built = buildModel(s);
    assert.ok(built.notes.some(x => /Schema „gold“/.test(x)));
    writeModel(m, built.files);
    assert.ok(fs.readFileSync(path.join(m, "definition", "tables", "kalender.tmdl"), "utf8").includes("schemaName: gold"));
    assert.ok(planUp({ modelDir: m, dataDir: f.data, workspace: "Sandbox" }).problems.some(x => /'kalender': Tabelle im Schema „gold“.*fab table load.*Notebook/.test(x)));

    const e = path.join(f.model, "definition", "expressions.tmdl");
    const orig = fs.readFileSync(e, "utf8");
    fs.writeFileSync(e, `expression Server = "geheim-prod.database.windows.net" meta [IsParameterQuery=true, Type="Text", IsParameterQueryRequired=true]\n\n${orig.replace('"<sql-endpoint>"', "Server")}`);
    const p1 = plan(f).problems.join(" | ");
    assert.ok(/Quelle: Sql\.Database liest Server und Datenbank aus Ausdrücken \(Server\)/.test(p1) && !p1.includes("geheim"), p1);
    fs.writeFileSync(e, `${orig}\nexpression Kurse =\n\t\tlet\n\t\t\tQuelle = OData.Feed("https://erp.example.com/odata")\n\t\tin\n\t\t\tQuelle\n`);
    assert.ok(plan(f).problems.some(x => /Quelle: .*„Kurse“ liest aus OData\.Feed/.test(x)));
    fs.writeFileSync(e, orig);

    const l = path.join(TMP, "leaky-plan.SemanticModel");
    fs.cpSync(LEAKY, l, { recursive: true });
    const pl = planUp({ modelDir: l, dataDir: f.data, workspace: "Sandbox" });
    assert.ok(pl.problems.some(x => /Import-Modell|Kein Direct-Lake-Modell|Quelle:/.test(x)), pl.problems.join(" | "));
});

// ---- 3 · Lauf
ok("Lauf: Reihenfolge, Kennzeichnung, Typen, Kopie auf Sandbox importiert, lokal unverändert", async () => {
    const f = fixture("lauf");
    const before = treeHash(f.dir), tmpBefore = tmpSandboxDirs();
    const calls = [], imports = [], logs = [];
    const r = await runUp(plan(f), { runner: fakeFab({ calls, imports, types: goodTypes }), log: m => logs.push(m), sleep: async () => {} });
    assert.ok(r.ok, r.error);
    assert.deepEqual(r.done, ["ids", "lakehouse", "upload", "load", "types", "endpoint", "swap", "import"]);
    const seq = calls.map(c => (c.args[0] === "table" ? `table ${c.args[1]}` : c.args[0]));
    assert.deepEqual(seq, ["get", "exists", "mkdir", "mkdir", "cp", "cp", "cp", "cp", "cp", "table load", "table load", "table load", "table load",
        "table schema", "table schema", "table schema", "table schema", "get", "get", "import", "get"]);
    assert.ok(calls[4].args[1].endsWith("_Sandbox.csv") && calls[4].args[2].endsWith("/Files/sandbox/_Sandbox.csv"), "Kennzeichnung zuerst");
    assert.ok(calls.filter(c => c.args[0] === "cp").every(c => path.isAbsolute(c.args[1]) && c.args[3] === "-f" && /\/Files\/sandbox\/\w+\.csv$/.test(c.args[2])));
    const imp = imports[0];
    assert.ok(path.isAbsolute(imp.src) && !imp.src.startsWith(f.dir), imp.src);
    assert.ok(imp.sandbox && !imp.state && !imp.roles && imp.expressions.includes(`Sql.Database("${HOST}", "${IDS.sql}")`));
    assert.deepEqual(imp.args.slice(0, 2), ["import", "Team Sandbox.Workspace/Gold Vertrieb (Sandbox).SemanticModel"]);
    assert.ok(/Gold Vertrieb \(Sandbox\)\.SemanticModel$/.test(imp.src));
    assert.deepEqual(r.ids, { workspace: IDS.workspace, lakehouse: IDS.lakehouse, sqlEndpoint: IDS.sql, model: IDS.model });
    assert.equal(r.endpoint, "abcd….com");
    assert.ok(!logs.join("\n").includes(HOST) && !JSON.stringify(r).includes(HOST), "Endpunkt nur gekürzt");
    assert.ok(r.notes.some(x => /angelegt, gekennzeichnet/.test(x)) && r.notes.some(x => /refreshes/.test(x) && x.includes(IDS.model)));
    assert.match(formatUpResult(r), /^Fertig: 8 Schritte\./);
    assert.equal(treeHash(f.dir), before, "lokales Modell und Daten unverändert");
    assert.ok(!fs.existsSync(path.join(stateDir(), `${stateKey(f.model)}.json`)), "kein Zustand für das lokale Modell");
    assert.ok([...tmpSandboxDirs()].every(d => tmpBefore.has(d)), "Temp-Kopie wieder weg");
});
ok("Lauf: Rollen gehen nicht in die Sandbox, lokal bleiben sie", async () => {
    const f = fixture("rollen");
    fs.cpSync(path.join(LEAKY, "definition", "roles"), path.join(f.model, "definition", "roles"), { recursive: true });
    fs.appendFileSync(path.join(f.model, "definition", "model.tmdl"), "ref role 'Vertrieb Nord'\n");
    const p = plan(f);
    assert.deepEqual(p.problems, []);
    assert.ok(p.notes.some(x => /1 Rollen \(1 Mitglieder\): in der Kopie für die Sandbox entfernt/.test(x)), p.notes.join(" | "));
    const imports = [];
    const r = await runUp(p, { runner: fakeFab({ imports, types: goodTypes }), ...quiet });
    assert.ok(r.ok, r.error);
    assert.ok(!imports[0].roles && r.notes.some(x => /1 Rollen in der Kopie entfernt/.test(x)));
    assert.ok(fs.existsSync(path.join(f.model, "definition", "roles", "Vertrieb Nord.tmdl")));
});
ok("Lauf: Lakehouse mit Kennzeichnung schon da, kein mkdir; SQL-Endpunkt erst beim dritten Mal bereit", async () => {
    const f = fixture("vorhanden");
    const calls = [];
    let slept = 0;
    const r = await runUp(plan(f), { runner: fakeFab({ calls, lakehouse: true, marker: true, readyAfter: 3, types: goodTypes }), log: () => {}, sleep: async () => { slept++; } });
    assert.ok(r.ok, r.error);
    assert.ok(!calls.some(c => c.args[0] === "mkdir"));
    assert.ok(calls.some(c => c.args[0] === "exists" && c.args[1].endsWith("/Files/sandbox/_Sandbox.csv")) && calls.some(c => c.args[3] === "properties"));
    assert.equal(calls.filter(c => c.args[3] === "properties.sqlEndpointProperties").length, 3);
    assert.equal(slept, 2);
    const r2 = await runUp(plan(f), { runner: fakeFab({ lakehouse: true, marker: true, readyAfter: 99, types: goodTypes }), ...quiet, tries: 4 });
    assert.ok(!r2.ok && r2.failed === "endpoint" && /nach 4 Versuchen nicht bereit \(InProgress\)/.test(r2.error), r2.error);
});
ok("Lauf mit swapLocal: lokales Modell auf Sandbox, echte Werte im Zustand, swap --to real ohne Angaben", async () => {
    const f = fixture("lokal", { real: true });
    const before = treeHash(f.model);
    const p = plan(f, { swapLocal: true });
    const r = await runUp(p, { runner: fakeFab({ types: goodTypes }), ...quiet });
    assert.ok(r.ok, r.error);
    assert.equal(r.done[r.done.length - 1], "local");
    const ex = fs.readFileSync(path.join(f.model, "definition", "expressions.tmdl"), "utf8");
    assert.ok(ex.includes(`Sql.Database("${HOST}", "${IDS.sql}")`) && fs.existsSync(path.join(f.model, STATE_FILE)));
    assert.ok(!fs.readFileSync(path.join(f.model, STATE_FILE), "utf8").includes("prodq7w2kz"));
    const st = JSON.parse(fs.readFileSync(path.join(stateDir(), `${stateKey(f.model)}.json`), "utf8"));
    assert.equal(st.original, REAL);
    assert.throws(() => swap({ modelDir: f.model, to: "real", endpoint: HOST, database: IDS.sql }), /Sandbox-Verbindung/);
    swap({ modelDir: f.model, to: "real" });
    assert.equal(treeHash(f.model), before, "zurück: byte-gleich");
    const g = fixture("lokal-platzhalter");
    assert.ok(plan(g, { swapLocal: true }).notes.some(x => /Platzhalter/.test(x)));
});

// ---- 4 · Abbrüche
ok("Abbruch: vorhandenes Lakehouse ohne Kennzeichnung wird nicht angefasst", async () => {
    const f = fixture("fremd");
    const calls = [];
    const r = await runUp(plan(f), { runner: fakeFab({ calls, lakehouse: true, folder: true, types: goodTypes }), ...quiet });
    assert.ok(!r.ok && r.failed === "lakehouse" && /ohne Kennzeichnung Files\/sandbox\/_Sandbox\.csv.*--lakehouse/.test(r.error), r.error);
    assert.ok(!calls.some(c => ["cp", "mkdir", "table", "import"].includes(c.args[0])));
});
ok("Abbruch: Lakehouse mit Schemas", async () => {
    const f = fixture("schemas");
    const calls = [];
    const r = await runUp(plan(f), { runner: fakeFab({ calls, lakehouse: true, marker: true, schemas: true, types: goodTypes }), ...quiet });
    assert.ok(!r.ok && r.failed === "lakehouse" && /hat Schemas \(defaultSchema dbo\).*Notebook/.test(r.error), r.error);
    assert.ok(!calls.some(c => c.args[0] === "table"));
});
ok("Abbruch: Typen im Lakehouse passen nicht (Liste), kein Import", async () => {
    const f = fixture("typen");
    const calls = [];
    const r = await runUp(plan(f), { runner: fakeFab({ calls, types: () => "string" }), ...quiet });
    assert.ok(!r.ok && r.failed === "types", r.error);
    assert.ok(/'fakten'\[Umsatz_AC\]: Modell double, Lakehouse string/.test(r.error) && /'kalender'\[Datum\]: Modell dateTime, Lakehouse string/.test(r.error), r.error);
    assert.ok(!/\[Kunde\]: Modell string/.test(r.error), "string passt");
    assert.ok(!calls.some(c => c.args[0] === "import"));
});
ok("Abbruch: fab table load scheitert, ganze Meldung gekürzt, kein Import", async () => {
    const f = fixture("abbruch");
    const calls = [];
    const out = `x Fehler: Tabelle kann nicht geladen werden\n  Server=tcp:geheim-prod.database.windows.net;Password=hunter2xyz\n  Host ${HOST}\n  Ursache: DeltaTableLoadFailed\n  Request Id: 00000000-dead-beef-0000-000000000000\n`;
    const r = await runUp(plan(f), { runner: fakeFab({ calls, fail: { match: "Tables/kunde --file", out }, types: goodTypes }), ...quiet });
    assert.ok(!r.ok && r.failed === "load", JSON.stringify(r));
    assert.ok(/fab table load kunde gescheitert \(Exit 1\)/.test(r.error) && /DeltaTableLoadFailed/.test(r.error) && /Request Id/.test(r.error), r.error);
    assert.ok(!r.error.includes("geheim-prod") && !r.error.includes("hunter2") && !r.error.includes(HOST), r.error);
    assert.ok(!calls.some(c => c.args[0] === "import"));
    assert.match(formatUpResult(r), /^Abbruch bei load:/);
});
ok("Abbruch: swap-Fehler und Prüffehler auf der Kopie als Schrittfehler, kein Import", async () => {
    const f = fixture("kopie");
    const p = plan(f);
    const e = path.join(f.model, "definition", "expressions.tmdl");
    const orig = fs.readFileSync(e, "utf8");
    fs.writeFileSync(e, orig.replace('Sql.Database("<sql-endpoint>", "<lakehouse-id>")', "Sql.Database(Server, Datenbank)"));
    const calls = [];
    const r = await runUp(p, { runner: fakeFab({ calls, types: goodTypes }), ...quiet });
    assert.ok(!r.ok && r.failed === "swap" && /swap auf der Kopie gescheitert: Sql\.Database liest/.test(r.error), r.error);
    fs.writeFileSync(e, `${orig}\nexpression Kurse =\n\t\tlet\n\t\t\tQuelle = Web.Contents("https://erp.example.com")\n\t\tin\n\t\t\tQuelle\n`);
    const r2 = await runUp(p, { runner: fakeFab({ calls, types: goodTypes }), ...quiet });
    assert.ok(!r2.ok && r2.failed === "swap" && /liest nicht nur aus der Sandbox.*\n.*„Kurse“ liest aus Web\.Contents/.test(r2.error), r2.error);
    assert.ok(!calls.some(c => c.args[0] === "import"));
});
ok("Plan mit Problemen startet nichts (auch nicht im falschen Workspace)", async () => {
    const f = fixture("gesperrt");
    const r = await runUp(planUp({ modelDir: f.model, dataDir: f.data, workspace: "Produktion" }), { runner: () => { throw new Error("darf nicht laufen"); }, log: () => {} });
    assert.ok(!r.ok && r.failed === "plan" && r.done.length === 0 && /sandbox/.test(r.error));
});

// ---- 5 · promote: echtes Modell aus der Sandbox-Arbeit in den Ziel-Workspace
const REAL_HOST = "prodq7w2kz-vertrieb.datawarehouse.fabric.microsoft.com";
ok("promote: Plan sperrt Sandbox-Modell, Markierung, Zustand, Platzhalter, Sandbox-Workspace und Sandbox-Namen", () => {
    const f = fixture("promote-sperren");
    const p0 = planPromote({ modelDir: f.model, workspace: "Vertrieb Prod" });
    const a0 = p0.problems.join(" | ");
    assert.ok(/Tabelle _Sandbox im Modell/.test(a0) && /Platzhalter/.test(a0), a0);
    swap({ modelDir: f.model, to: "real", endpoint: REAL_HOST, database: IDS.lakehouse });
    assert.deepEqual(planPromote({ modelDir: f.model, workspace: "Vertrieb Prod" }).problems, []);
    for (const ws of ["Team Sandbox", "Sandbox-freie Zone PROD", "Vertrieb.Sandbox"]) {
        assert.ok(planPromote({ modelDir: f.model, workspace: ws }).problems.some(x => /trägt „sandbox“ im Namen/.test(x)), ws);
    }
    assert.ok(planPromote({ modelDir: f.model, workspace: "Vertrieb Prod", name: "Gold Vertrieb (Sandbox)" }).problems.some(x => /\(Sandbox\)/.test(x)));
    swap({ modelDir: f.model, to: "sandbox", endpoint: HOST, database: IDS.sql });
    const a1 = planPromote({ modelDir: f.model, workspace: "Vertrieb Prod" }).problems.join(" | ");
    assert.ok(/\.dwg-sandbox\.json liegt im Modellordner/.test(a1) && /Zustand von dwg sandbox/.test(a1), a1);
    assert.throws(() => planPromote({ workspace: "x" }), UsageError);
    assert.throws(() => planPromote({ modelDir: path.join(TMP, "fehlt.SemanticModel"), workspace: "x" }), UsageError);
});
ok("promote: Lauf importiert eine Kopie ohne .pbi in den Ziel-Workspace, lokal unverändert", async () => {
    const f = fixture("promote-lauf", { real: true });
    fs.mkdirSync(path.join(f.model, ".pbi"), { recursive: true });
    fs.writeFileSync(path.join(f.model, ".pbi", "cache.abf"), "echte Daten");
    const before = treeHash(f.model);
    const p = planPromote({ modelDir: f.model, workspace: "Vertrieb Prod.Workspace" });
    assert.deepEqual(p.problems, []);
    assert.deepEqual(p.steps.map(x => x.id), ["ids", "import"]);
    const txt = formatPromotePlan(p);
    assert.ok(txt.includes('fab import "Vertrieb Prod.Workspace/Gold Vertrieb.SemanticModel" -i <Kopie> -f') && /Bereit/.test(txt), txt);
    const calls = [], imports = [];
    const r = await runPromote(p, { runner: fakeFab({ calls, imports, realImport: true }), log: () => {} });
    assert.ok(r.ok, r.error);
    assert.deepEqual(calls.map(c => c.args[0]), ["get", "import", "get"]);
    const imp = imports[0];
    assert.ok(path.isAbsolute(imp.src) && !imp.src.startsWith(f.dir) && !imp.pbi && !imp.sandbox && imp.expressions.includes(REAL_HOST), JSON.stringify(imp));
    assert.deepEqual(imp.args, ["import", "Vertrieb Prod.Workspace/Gold Vertrieb.SemanticModel", "-i", imp.src, "-f"]);
    assert.deepEqual(r.ids, { workspace: IDS.workspace, model: IDS.model });
    assert.match(formatPromoteResult(r), /^Fertig: 2 Schritte/);
    assert.equal(treeHash(f.model), before);
});
ok("promote: Modell nach dem Plan wieder auf Sandbox, fab-Fehler gekürzt, Plan mit Problemen startet nichts", async () => {
    const f = fixture("promote-abbruch", { real: true });
    const p = planPromote({ modelDir: f.model, workspace: "Vertrieb Prod" });
    swap({ modelDir: f.model, to: "sandbox", endpoint: HOST, database: IDS.sql });
    const calls = [];
    const r = await runPromote(p, { runner: fakeFab({ calls, realImport: true }), log: () => {} });
    assert.ok(!r.ok && r.failed === "import" && /wieder\) auf Sandbox/.test(r.error), r.error);
    assert.ok(!calls.some(c => c.args[0] === "import"));
    swap({ modelDir: f.model, to: "real" });
    const r2 = await runPromote(planPromote({ modelDir: f.model, workspace: "Vertrieb Prod" }), { runner: fakeFab({ realImport: true, fail: { match: "import", out: `x Fehler bei ${REAL_HOST}\nRequest Id: 1` } }), log: () => {} });
    assert.ok(!r2.ok && /fab import gescheitert/.test(r2.error) && !r2.error.includes(REAL_HOST) && /Request Id/.test(r2.error), r2.error);
    const r3 = await runPromote(planPromote({ modelDir: f.model, workspace: "Team Sandbox" }), { runner: () => { throw new Error("darf nicht laufen"); }, log: () => {} });
    assert.ok(!r3.ok && r3.failed === "plan");
});

for (const [label, fn] of pending) {
    n++;
    try { await fn(); console.log(`  ok  ${label}`); }
    catch (e) { failed++; console.log(`  FAIL  ${label}\n        ${String(e.stack ?? e).split("\n").slice(0, 6).join("\n        ")}`); }
}
console.log(`dwg sandbox up: ${n - failed} von ${n} ok`);
process.exit(failed ? 1 : 0);
