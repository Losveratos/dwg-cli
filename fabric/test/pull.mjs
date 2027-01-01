// Test für dwg fabric pull: Bericht und Modell aus dem Workspace holen, mit einer nachgebauten Fabric CLI (DWG_FAB), ohne Netz.
// Geprüft: fab export für Bericht und Modell (Modell aus byConnection, nur ID über die API, --model, --no-model),
// definition.pbir auf byPath, Verbindung in definition.pbir.fabric, .pbip, vorhandener Ordner nur mit --force (alter
// Stand beiseite, nur nach einem Pull von dwg), Temp-Ordner und Wiederholung nach Abbruch, Merkdatei, Modell-Workspace,
// nicht angemeldet, kein PBIR, Kommandozeile mit --json.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pull, connectionOf, readPullMarker, reportHash, deployModelArg, freshOut } from "../pull.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-pulltest-"));
const fake = path.join(dir, "fab");
const LOG = path.join(dir, "log.jsonl");
// nachgebaute fab: export <ws>.Workspace/<item> -o <dir> -f, get <ws>.Workspace -q id, api -A powerbi groups/<id>/datasets/<id>
// FAKE_CON: Art der Verbindung im Bericht (name | id | path | none), FAKE_NOPBIR: Bericht ohne definition/
fs.writeFileSync(fake, `#!${process.execPath}
const fs = require("fs"), path = require("path");
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(a) + "\\n");
if (process.env.FAKE_LOGOUT) { console.error("Not authenticated. Run fab auth login"); process.exit(1); }
const w = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof d === "string" ? d : JSON.stringify(d)); };
if (a[0] === "export") {
  const item = a[1].split("/")[1], out = a[a.indexOf("-o") + 1];
  if (/\\.Report$/.test(item)) {
    if (/Fehlt/.test(item)) { console.error("[NotFound] Item not found"); process.exit(1); }
    const d = path.join(out, item);
    const con = process.env.FAKE_CON || "name";
    const ref = con === "path" ? { byPath: { path: "../X.SemanticModel" } } : con === "none" ? {} : { byConnection: { connectionString:
      con === "name" ? 'Data Source="powerbi://api.powerbi.com/v1.0/myorg/Finanzen Prod";initial catalog=Vertrieb;semanticmodelid=bbbbbbbb-0000-0000-0000-000000000001'
                     : "semanticmodelid=bbbbbbbb-0000-0000-0000-000000000001" } };
    w(path.join(d, "definition.pbir"), { version: "4.0", datasetReference: ref });
    if (!process.env.FAKE_NOPBIR) { w(path.join(d, "definition/pages/pages.json"), { pageOrder: ["p1"] }); w(path.join(d, "definition/pages/p1/page.json"), { displayName: process.env.FAKE_REV ? "Seite 1 neu" : "Seite 1", width: 1280, height: 720 }); }
    else w(path.join(d, "report.json"), {});
  } else if (/\\.SemanticModel$/.test(item)) {
    if (process.env.FAKE_NOMODEL) { console.error("[Forbidden] no access"); process.exit(1); }
    w(path.join(out, item, "definition/model.tmdl"), "model Model\\n"); w(path.join(out, item, "definition/tables/Kennzahlen.tmdl"), "table Kennzahlen\\n\\tmeasure Umsatz = " + (process.env.FAKE_MODELREV || "0") + "\\n");
  }
  console.log("Exported"); process.exit(0);
}
if (a[0] === "get") { console.log("aaaaaaaa-0000-0000-0000-000000000009"); process.exit(0); }
if (a[0] === "api") { console.log(JSON.stringify({ status_code: 200, text: { id: "bbbbbbbb-0000-0000-0000-000000000001", name: "Vertrieb aus API" } })); process.exit(0); }
console.error("?"); process.exit(2);
`, { mode: 0o755 });

let n = 0;
const test = async (name, fn) => { fs.rmSync(LOG, { force: true }); await fn(); n++; console.log(`  ok  ${name}`); };
const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").map(l => JSON.parse(l)) : []);
const env = (x = {}) => ({ ...process.env, DWG_FAB: fake, ...x });
const run = (o, x) => { fs.rmSync(LOG, { force: true }); return pull(o, { env: env(x) }); };

await test("Verbindung aus definition.pbir lesen", () => {
    assert.deepEqual(connectionOf({ datasetReference: { byConnection: { connectionString: 'Data Source="powerbi://api.powerbi.com/v1.0/myorg/Finanzen%20Prod";initial catalog=Vertrieb;semanticmodelid=abc' } } }),
        { model: "Vertrieb", workspace: "Finanzen Prod", id: "abc" });
    assert.deepEqual(connectionOf({ datasetReference: { byConnection: { connectionString: "semanticmodelid=abc" } } }), { model: null, workspace: null, id: "abc" });
    assert.equal(connectionOf({ datasetReference: { byPath: { path: "../x" } } }), null);
});

await test("Bericht und Modell (aus der Verbindung, eigener Workspace des Modells) als PBIP", async () => {
    const out = path.join(dir, "a");
    const r = await run({ workspace: "Vertrieb.Workspace", report: "Umsatz", out });
    assert.equal(r.pages, 1);
    assert.equal(path.basename(r.model), "Vertrieb.SemanticModel");
    const c = calls();
    // fab schreibt in einen Temp-Ordner neben dem Ziel, der danach weg ist
    const tmp = c[0][3];
    assert.equal(path.dirname(tmp), out); assert.match(path.basename(tmp), /^\.dwg-pull-/);
    assert.deepEqual(c[0], ["export", "Vertrieb.Workspace/Umsatz.Report", "-o", tmp, "-f"]);
    assert.deepEqual(c[1], ["export", "Finanzen Prod.Workspace/Vertrieb.SemanticModel", "-o", tmp, "-f"]);
    assert.ok(!fs.existsSync(tmp), "Temp-Ordner weg");
    assert.ok(!c.some(x => x[0] === "import" || x[0] === "rm" || x[0] === "set"), "nur lesend");
    // Modell in einem anderen Workspace: im Ergebnis, damit die App --model "<ws>/<Modell>" bilden kann
    assert.equal(r.modelWorkspace, "Finanzen Prod");
    assert.equal(deployModelArg(r), "Finanzen Prod/Vertrieb");
    // Merkdatei: Zeitpunkt, Workspace, Prüfsumme der Definition wie geholt (vor dem Umstellen auf byPath)
    const mark = readPullMarker(out).reports["Umsatz.Report"];
    assert.equal(mark.workspace, "Vertrieb"); assert.equal(mark.report, "Umsatz"); assert.equal(mark.modelWorkspace, "Finanzen Prod");
    assert.ok(Date.parse(mark.pulledAt) && /^[0-9a-f]{64}$/.test(mark.reportHash));
    assert.notEqual(mark.reportHash, reportHash(path.join(out, "Umsatz.Report")), "lokal steht byPath, geholt war byConnection");
    const pbir = JSON.parse(fs.readFileSync(path.join(out, "Umsatz.Report/definition.pbir"), "utf8"));
    assert.deepEqual(pbir.datasetReference, { byPath: { path: "../Vertrieb.SemanticModel" } });
    assert.match(fs.readFileSync(path.join(out, "Umsatz.Report/definition.pbir.fabric"), "utf8"), /semanticmodelid/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, "Umsatz.pbip"), "utf8")).artifacts[0].report.path, "Umsatz.Report");
    // Ziel gibt es schon: zwei Wege, neuer Zielordner mit Datum oder --force (legt beiseite)
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await assert.rejects(run({ workspace: "Vertrieb", report: "Umsatz", out }),
        new RegExp(`gibt es schon\\. Zwei Wege: einen neuen Zielordner wählen, z\\. B\\. --out "${esc(out)}-\\d{4}-\\d{2}-\\d{2}", oder --force: holt neu und legt den alten Ordner beiseite \\(Umsatz\\.Report\\.vorher-<Zeit>, nichts wird gelöscht\\)`));
    const when = new Date("2026-12-21T11:23:00Z");
    assert.equal(freshOut(out, "Umsatz.Report", when), `${out}-2026-12-21`);
    fs.mkdirSync(path.join(`${out}-2026-12-21`, "Umsatz.Report"), { recursive: true });
    assert.equal(freshOut(out, "Umsatz.Report", when), `${out}-20261221-112300`, "Tagesordner hat den Bericht schon: mit Uhrzeit");
    fs.rmSync(`${out}-2026-12-21`, { recursive: true, force: true });
    // --force: früherer vollständiger Pull wird beiseitegelegt, nicht gelöscht
    fs.writeFileSync(path.join(out, "Umsatz.Report", "lokal.txt"), "eigene Änderung");
    const again = await run({ workspace: "Vertrieb", report: "Umsatz", out, force: true });
    assert.ok(again.model);
    const old = fs.readdirSync(out).filter(n => /^Umsatz\.Report\.vorher-\d{8}-\d{6}$/.test(n));
    assert.equal(old.length, 1);
    assert.equal(fs.readFileSync(path.join(out, old[0], "lokal.txt"), "utf8"), "eigene Änderung");
    assert.ok(!fs.existsSync(path.join(out, "Umsatz.Report", "lokal.txt")));
    assert.ok(again.notes.some(t => t.includes(old[0])));
    // --force ersetzt kein Projekt, das nicht aus dwg fabric pull stammt
    const own = path.join(dir, "eigen");
    fs.mkdirSync(path.join(own, "Umsatz.Report"), { recursive: true });
    await assert.rejects(run({ workspace: "Vertrieb", report: "Umsatz", out: own, force: true }), /stammt nicht aus einem vollständigen dwg fabric pull.*einen neuen Zielordner wählen, z\. B\. --out ".*eigen-\d{4}-\d{2}-\d{2}"/);
    assert.deepEqual(fs.readdirSync(own), ["Umsatz.Report"]);
});

await test("wiederholbar: Abbruch beim Export (Timeout) lässt das Ziel leer, der zweite Lauf geht (E4)", async () => {
    const out = path.join(dir, "retry");
    let first = true;
    const runner = async ({ args, cwd, env: e }) => {
        if (first && args[0] === "export" && /\.Report$/.test(args[1])) {
            first = false;
            fs.mkdirSync(path.join(args[3], "Umsatz.Report"), { recursive: true });   // halb geschrieben
            return { code: 1, stdout: "", stderr: "Request timed out" };
        }
        const r = spawnSync(fake, args, { cwd, env: e, encoding: "utf8" });
        return { code: r.status, stdout: r.stdout, stderr: r.stderr };
    };
    await assert.rejects(pull({ workspace: "Vertrieb", report: "Umsatz", out }, { runner, env: env() }), /gescheitert.*derselbe Befehl läuft noch einmal/);
    assert.deepEqual(fs.readdirSync(out), [], "kein halber Ordner, kein Temp-Ordner");
    const r = await pull({ workspace: "Vertrieb", report: "Umsatz", out }, { runner, env: env() });
    assert.equal(r.pages, 1);
    assert.ok(fs.existsSync(path.join(out, "Umsatz.Report", "definition.pbir")));
});

await test("nur Modell-ID: Name über die API; --model; --no-model; byPath", async () => {
    let r = await run({ workspace: "Vertrieb", report: "Umsatz", out: path.join(dir, "b") }, { FAKE_CON: "id" });
    assert.equal(path.basename(r.model), "Vertrieb aus API.SemanticModel");
    assert.ok(calls().some(x => x[0] === "api" && x[3] === "groups/aaaaaaaa-0000-0000-0000-000000000009/datasets/bbbbbbbb-0000-0000-0000-000000000001"));
    r = await run({ workspace: "Vertrieb", report: "Umsatz", out: path.join(dir, "c"), model: "Anderes" }, { FAKE_CON: "none" });
    assert.equal(path.basename(r.model), "Anderes.SemanticModel");
    assert.ok(calls().some(x => x[0] === "export" && x[1] === "Vertrieb.Workspace/Anderes.SemanticModel"));
    r = await run({ workspace: "Vertrieb", report: "Umsatz", out: path.join(dir, "d"), noModel: true });
    assert.equal(r.model, null);
    assert.equal(calls().filter(x => x[0] === "export").length, 1);
    r = await run({ workspace: "Vertrieb", report: "Umsatz", out: path.join(dir, "e") }, { FAKE_CON: "path" });
    assert.ok(r.model === null && r.notes.some(t => /byPath/.test(t)));
    r = await run({ workspace: "Vertrieb", report: "Umsatz", out: path.join(dir, "f") }, { FAKE_CON: "none" });
    assert.ok(r.model === null && r.notes.some(t => /--model/.test(t)));
});

await test("Modell ohne Zugriff: Bericht trotzdem, Hinweis; nicht angemeldet; kein PBIR; Bericht fehlt", async () => {
    const r = await run({ workspace: "Vertrieb", report: "Umsatz", out: path.join(dir, "g") }, { FAKE_NOMODEL: "1" });
    assert.ok(r.model === null && r.notes.some(t => /nicht geholt/.test(t)));
    const pbir = JSON.parse(fs.readFileSync(path.join(dir, "g/Umsatz.Report/definition.pbir"), "utf8"));
    assert.ok(pbir.datasetReference.byConnection, "ohne Modell bleibt die Verbindung");
    await assert.rejects(run({ workspace: "Vertrieb", report: "Umsatz", out: path.join(dir, "h") }, { FAKE_LOGOUT: "1" }), /fab auth login/);
    await assert.rejects(run({ workspace: "Vertrieb", report: "Umsatz", out: path.join(dir, "i") }, { FAKE_NOPBIR: "1" }), /PBIR-Format/);
    await assert.rejects(run({ workspace: "Vertrieb", report: "Fehlt", out: path.join(dir, "j") }), /Bericht „Fehlt“ holen gescheitert/);
    await assert.rejects(run({ workspace: "Vertrieb", out: path.join(dir, "k") }), /--report fehlt/);
});

await test("Kommandozeile: --json, Hilfe", async () => {
    const h = spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "fabric", "pull", "--help"], { env: env(), encoding: "utf8" });
    assert.ok(h.status === 0 && /--workspace <ws> --report/.test(h.stdout), h.stdout + h.stderr);
    const out = path.join(dir, "cli");
    const r = spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "fabric", "pull", "--workspace", "Vertrieb", "--report", "Umsatz", "--out", out, "--json"], { env: env(), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.pages, 1); assert.ok(j.model && j.pbip);
    assert.equal(j.modelWorkspace, "Finanzen Prod"); assert.equal(j.modelName, "Vertrieb"); assert.ok(j.pulledAt && j.marker);
    const t = spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "fabric", "pull", "--workspace", "Vertrieb", "--report", "Umsatz", "--out", path.join(dir, "cli2")], { env: env(), encoding: "utf8" });
    assert.equal(t.status, 0, t.stderr);
    assert.match(t.stdout, /Bestehendes Projekt/); assert.match(t.stdout, /--add-only/);
    assert.match(t.stdout, /--model "Finanzen Prod\/Vertrieb"/);
    assert.match(spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs")], { encoding: "utf8" }).stdout, /fabric pull --workspace/);
});

await test("--update: neu, unverändert (nichts ersetzt), geändert (alter Stand beiseite), fremder Ordner bleibt", async () => {
    const out = path.join(dir, "upd");
    const a = await run({ workspace: "Vertrieb", report: "Umsatz", out, update: true });
    assert.equal(a.unchanged, false); assert.equal(a.changed, false); assert.equal(a.pages, 1);
    const before = fs.readdirSync(out).sort();
    const b = await run({ workspace: "Vertrieb", report: "Umsatz", out, update: true });
    assert.equal(b.unchanged, true); assert.equal(b.modelName, "Vertrieb"); assert.ok(b.model && b.pbip);
    assert.deepEqual(fs.readdirSync(out).sort(), before, "unverändert: kein Ordner beiseite, nichts Neues");
    assert.ok(!calls().some(c => c[0] === "import" || c[0] === "set" || c[0] === "rm"), "nur lesend");
    const c = await run({ workspace: "Vertrieb", report: "Umsatz", out, update: true }, { FAKE_REV: "1" });
    assert.equal(c.unchanged, false); assert.equal(c.changed, true);
    assert.ok(fs.readdirSync(out).some(f => /^Umsatz\.Report\.vorher-/.test(f)), "geändert: alter Bericht beiseite");
    assert.match(fs.readFileSync(path.join(out, "Umsatz.Report/definition/pages/p1/page.json"), "utf8"), /Seite 1 neu/);
    const own = path.join(dir, "upd-eigen");
    fs.mkdirSync(path.join(own, "Umsatz.Report"), { recursive: true });
    await assert.rejects(run({ workspace: "Vertrieb", report: "Umsatz", out: own, update: true }), /stammt nicht aus einem vollständigen dwg fabric pull/);
    const t = spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "fabric", "pull", "--workspace", "Vertrieb", "--report", "Umsatz", "--out", out, "--update", "--json"], { env: env({ FAKE_REV: "1" }), encoding: "utf8" });
    assert.equal(t.status, 0, t.stderr); assert.equal(JSON.parse(t.stdout).unchanged, true);
});

await test("--update: nur das Modell geändert, ersetzt nur das Modell; eigene Änderungen, alte Merkdatei, Modell nicht erreichbar", async () => {
    const out = path.join(dir, "updm"), o = { workspace: "Vertrieb", report: "Umsatz", out, update: true };
    const tab = path.join(out, "Vertrieb.SemanticModel/definition/tables/Kennzahlen.tmdl");
    const olds = k => fs.readdirSync(out).filter(f => f.startsWith(`${k}.vorher-`));
    const entry = () => readPullMarker(out).reports["Umsatz.Report"];
    await run(o);
    const first = entry();
    assert.match(first.modelHash, /^[0-9a-f]{64}$/);
    // eigene Änderung an Bericht und Modell, im Workspace nichts neu: beides bleibt
    fs.writeFileSync(path.join(out, "Umsatz.Report", "lokal.txt"), "x");
    fs.appendFileSync(tab, "\t/// lokal\n");
    let r = await run(o);
    assert.equal(r.unchanged, true); assert.equal(r.modelChanged, false);
    assert.match(fs.readFileSync(tab, "utf8"), /lokal/);
    // Modell im Workspace neu: nur das Modell ersetzt, das alte beiseite, der Bericht bleibt
    r = await run(o, { FAKE_MODELREV: "42" });
    assert.equal(r.unchanged, false); assert.equal(r.changed, true); assert.equal(r.modelChanged, true);
    assert.match(fs.readFileSync(tab, "utf8"), /Umsatz = 42/);
    assert.equal(olds("Vertrieb.SemanticModel").length, 1); assert.equal(olds("Umsatz.Report").length, 0);
    assert.ok(fs.existsSync(path.join(out, "Umsatz.Report", "lokal.txt")));
    assert.match(r.notes[0], /Bericht im Workspace unverändert, das Modell ist neu geholt/);
    assert.notEqual(entry().modelHash, first.modelHash); assert.equal(entry().reportHash, first.reportHash); assert.equal(entry().pulledAt, first.pulledAt);
    // Modell nicht erreichbar: der frühere Stand bleibt, mit Hinweis
    r = await run(o, { FAKE_NOMODEL: "1" });
    assert.equal(r.unchanged, true); assert.ok(r.model);
    assert.ok(r.notes.some(t => /nicht geholt.*Der frühere Stand des Modells bleibt/.test(t)));
    // --no-model: nur der Bericht wird verglichen
    r = await run({ ...o, noModel: true }, { FAKE_MODELREV: "43" });
    assert.equal(r.unchanged, true); assert.ok(r.model);
    assert.ok(!calls().some(c => /SemanticModel/.test(c[1])));
    // Merkdatei von vor dem Modellvergleich: gleicher Stand ersetzt nichts und trägt die Prüfsumme nach
    const m = readPullMarker(out); delete m.reports["Umsatz.Report"].modelHash;
    fs.writeFileSync(path.join(out, ".dwg-fabric-pull.json"), JSON.stringify(m));
    r = await run(o, { FAKE_MODELREV: "42" });
    assert.equal(r.unchanged, true); assert.match(entry().modelHash, /^[0-9a-f]{64}$/);
    assert.equal(olds("Vertrieb.SemanticModel").length, 1);
    // beim ersten Holen kein Modell bekommen: das Auffrischen holt es nach und stellt den Bericht darauf um
    const out2 = path.join(dir, "updn");
    assert.equal((await run({ ...o, out: out2 }, { FAKE_NOMODEL: "1" })).model, null);
    r = await run({ ...o, out: out2 });
    assert.equal(r.modelChanged, true); assert.equal(path.basename(r.model), "Vertrieb.SemanticModel");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out2, "Umsatz.Report/definition.pbir"), "utf8")).datasetReference, { byPath: { path: "../Vertrieb.SemanticModel" } });
    assert.equal(readPullMarker(out2).reports["Umsatz.Report"].modelWorkspace, "Finanzen Prod");
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`dwg fabric pull: ${n} Tests grün`);
