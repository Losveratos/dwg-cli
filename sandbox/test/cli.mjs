// dwg sandbox über die CLI: Einstellungen (Vorgaben, DWG_PROFILE mit dwg-profile.json, --config, Objekt, Prüfung,
// Sperren), neverGenerateFrom, build am Showcase-Modell (scan vor schema, Freigabe, --json), Exit-Codes, swap und
// status auf einer Kopie, up --yes über die Attrappe (DWG_DEPLOY_RUNNER).
// Aufruf: node sandbox/test/cli.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSettings, validateSettings, applyNeverToSchema, applyNeverToProfile, DEFAULTS, main, UsageError } from "../cli.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SHOWCASE = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const LEAKY = path.join(HERE, "fixtures", "leaky.SemanticModel");
const SHOW_SETTINGS = path.join(HERE, "fixtures", "showcase.dwg-profile.json");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-cli-"));
const ENV = { ...process.env, NO_COLOR: "1", DWG_PROFILE: "", DWG_DEPLOY_RUNNER: "", DWG_STATE_DIR: path.join(TMP, "zustand") };
const dwg = (...a) => {
    const env = a[0] && typeof a[0] === "object" ? { ...ENV, ...a.shift() } : ENV;
    return spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "sandbox", ...a], { encoding: "utf8", env });
};
const write = (name, obj) => { const f = path.join(TMP, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
/** main im selben Prozess, Ausgaben gesammelt */
async function inProcess(argv, o) {
    const out = [], err = [];
    const [log, error] = [console.log, console.error];
    console.log = (...x) => out.push(x.join(" "));
    console.error = (...x) => err.push(x.join(" "));
    try { return { code: await main(argv, o), stdout: out.join("\n"), stderr: err.join("\n") }; }
    finally { console.log = log; console.error = error; }
}

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };

try {
    await test("Einstellungen: Vorgaben, DWG_PROFILE-Ordner mit dwg-profile.json, locale de-DE → de, andere Werkzeuge daneben", () => {
        assert.deepEqual(loadSettings(undefined, {}).settings, JSON.parse(JSON.stringify(DEFAULTS)));
        const dir = path.join(TMP, "konzern");
        write("konzern/dwg-profile.json", { design: { farbe: "blau" }, sandbox: { data: { locale: "de-DE", seed: 7, rowsPerFact: 500 }, scan: { allow: ["META_GUID"] } } });
        const s = loadSettings(undefined, { DWG_PROFILE: dir });
        assert.equal(s.settings.data.locale, "de");
        assert.equal(s.settings.data.seed, 7);
        assert.equal(s.settings.data.maxRows, DEFAULTS.data.maxRows, "Vorgaben bleiben, wo die Datei nichts sagt");
        assert.deepEqual(s.settings.scan.allow, ["META_GUID"]);
        assert.equal(s.source, path.join(dir, "dwg-profile.json"));
        // dwg-profile.json ohne Block sandbox: nichts für die Sandbox, kein Fehler
        write("andere/dwg-profile.json", { design: {} });
        assert.deepEqual(loadSettings(undefined, { DWG_PROFILE: path.join(TMP, "andere") }).settings, JSON.parse(JSON.stringify(DEFAULTS)));
    });

    await test("Einstellungen: profile.json nur mit Block sandbox; ein Datenprofil ist nie eine Einstellungsdatei", () => {
        write("alt/profile.json", { sandbox: { data: { seed: 9 } } });
        assert.equal(loadSettings(undefined, { DWG_PROFILE: path.join(TMP, "alt") }).settings.data.seed, 9);
        const daten = write("daten/profile.json", { profileVersion: 1, seed: 5, tables: {} });
        assert.throws(() => loadSettings(undefined, { DWG_PROFILE: path.join(TMP, "daten") }), /profile\.json hat keinen Block "sandbox"/);
        assert.throws(() => loadSettings(daten, {}), e => e instanceof UsageError && /Datenprofil/.test(e.message));
        assert.throws(() => loadSettings(undefined, { DWG_PROFILE: daten }), /Datenprofil/);
        assert.throws(() => loadSettings(path.join(TMP, "fehlt.json"), {}), /nicht gefunden/);
        assert.throws(() => loadSettings(undefined, { DWG_PROFILE: path.join(TMP, "gibtsnicht") }), /nicht gefunden/);
    });

    await test("Einstellungen: --config über DWG_PROFILE, relative Freigabe neben der Datei, unbekannte Schlüssel und falsche Werte → UsageError", () => {
        const cfg = write("projekt/sandbox.json", { sandbox: { data: { rowsPerFact: 300 }, scan: { approved: "freigabe.json" } } });
        const s = loadSettings(cfg, { DWG_PROFILE: path.join(TMP, "konzern") });
        assert.equal(s.settings.data.rowsPerFact, 300, "--config geht vor");
        assert.equal(s.settings.data.seed, 7, "DWG_PROFILE darunter");
        assert.equal(s.settings.scan.approved, path.join(TMP, "projekt", "freigabe.json"));
        assert.equal(s.sources.length, 2);
        assert.throws(() => validateSettings({ data: { sed: 1 } }), /sandbox\.data\.sed unbekannt/);
        assert.throws(() => validateSettings({ scan: { failOn: "blau" } }), /red oder yellow/);
        assert.throws(() => validateSettings({ neverGenerateFrom: "'Kunde'[IBAN]" }), /ist ein Text, erwartet ist eine Liste/);
        assert.throws(() => validateSettings({ desing: {} }), /sandbox\.desing unbekannt/);
        assert.throws(() => loadSettings(write("falsch.json", { sandbox: { up: { allowAnyWorkspace: "ja" } } }), {}), UsageError);
        assert.deepEqual(validateSettings({ sanitize: {}, host: "x", data: { scenarios: [] } }),
            ["sandbox.sanitize wird noch nicht gelesen.", "sandbox.host wird noch nicht gelesen.", "sandbox.data.scenarios wird noch nicht gelesen."]);
        // ohne Block sandbox gilt die ganze --config-Datei als Block (dann ohne fremde Schlüssel)
        assert.equal(loadSettings(write("blank.json", { data: { seed: 3 } }), {}).settings.data.seed, 3);
        assert.throws(() => loadSettings(write("blank2.json", { design: {} }), {}), /sandbox\.design unbekannt/);
    });

    await test("Sperren (locked): --config und Flags dürfen nicht lockern, verschärfen geht", async () => {
        write("streng/dwg-profile.json", { locked: ["scan.allow", "neverGenerateFrom", "up.allowAnyWorkspace", "data.seed"],
            sandbox: { data: { seed: 11 }, scan: { allow: ["META_GUID"] }, neverGenerateFrom: ["'Kunde'[Kunde]"] } });
        const env = { DWG_PROFILE: path.join(TMP, "streng") };
        assert.throws(() => loadSettings(write("locker1.json", { sandbox: { scan: { allow: ["META_GUID", "META_SERVER"] } } }), env), /lockert sandbox\.scan\.allow/);
        assert.throws(() => loadSettings(write("locker2.json", { sandbox: { neverGenerateFrom: [] } }), env), /lockert sandbox\.neverGenerateFrom/);
        assert.throws(() => loadSettings(write("locker3.json", { sandbox: { data: { seed: 12 } } }), env), /lockert sandbox\.data\.seed/);
        const strenger = loadSettings(write("streng1.json", { sandbox: { scan: { allow: [] }, neverGenerateFrom: ["'Kunde'[Kunde]", "'Kunde'[KundeID]"] } }), env);
        assert.deepEqual(strenger.settings.scan.allow, []);
        assert.throws(() => loadSettings(undefined, { DWG_PROFILE: write("locked-falsch.json", { locked: ["scan.gibtsnicht"], sandbox: {} }) }), /"locked" nennt scan\.gibtsnicht/);
        const e = { DWG_PROFILE: path.join(TMP, "streng") };
        const any = dwg(e, "up", "--model", SHOWCASE, "--data", TMP, "--workspace", "Finance", "--allow-any-workspace");
        assert.equal(any.status, 2, any.stderr);
        assert.match(any.stderr, /--allow-any-workspace lockert sandbox\.up\.allowAnyWorkspace/);
        const seed = dwg(e, "profile", "--schema", path.join(HERE, "fixtures", "sales.schema.json"), "--seed", "5", "--from", "2026-01", "--to", "2026-12");
        assert.equal(seed.status, 2, seed.stderr);
        assert.match(seed.stderr, /--seed lockert sandbox\.data\.seed/);
        // Objekt vom Aufrufer mit Sperre: --config dazu ist ein Fehler, Flags werden geprüft
        const r = await inProcess(["scan", "--model", SHOWCASE, "--config", SHOW_SETTINGS], { settings: { sandbox: {} } });
        assert.equal(r.code, 2);
        assert.match(r.stderr, /--config geht nicht zusammen mit Einstellungen vom Aufrufer/);
        const p = await inProcess(["profile", "--schema", path.join(HERE, "fixtures", "sales.schema.json"), "--seed", "3", "--json"], { settings: { locked: ["data.seed"], sandbox: { data: { seed: 4 } } } });
        assert.equal(p.code, 2, p.stderr);
    });

    await test("neverGenerateFrom: Pflichtwerte fallen aus dem Schema, Spalten bleiben im Profil leer, Schlüssel ohne Werte", () => {
        const schema = { tables: [{ name: "Konto", columns: [{ name: "L1" }] }, { name: "Kunde", columns: [{ name: "Name" }, { name: "KundeID", isKey: true }] }], relationships: [],
            usage: { requiredValues: [{ table: "Konto", column: "L1", values: ["Umsatz"] }, { table: "Kunde", column: "Name", values: ["X"] }] } };
        const { schema: s, dropped } = applyNeverToSchema(schema, ["'kunde'[name]"]);
        assert.deepEqual(dropped, ["'Kunde'[Name]"]);
        assert.deepEqual(s.usage.requiredValues.map(r => r.column), ["L1"]);
        assert.equal(schema.usage.requiredValues.length, 2, "Eingabe bleibt unverändert");
        assert.throws(() => applyNeverToSchema(schema, ["'Fehlt'[X]"]), UsageError);
        const profile = { tables: { Kunde: { columns: { Name: { role: "name" }, KundeID: { role: "key", values: ["K-1"] } } } } };
        const notes = applyNeverToProfile(profile, ["Kunde[Name]", "'Kunde'[KundeID]"]);
        assert.equal(profile.tables.Kunde.columns.Name.role, "null");
        assert.deepEqual(profile.tables.Kunde.columns.KundeID, { role: "key" });
        assert.equal(notes.length, 2);
    });

    const out = path.join(TMP, "sb");
    await test("build am Showcase ohne Einstellungen: nichts rot, Literale gelb, Zeitraum aus Flags; Ausgaben da, Measures rechnen", () => {
        const cfg = write("klein.json", { sandbox: { data: { rowsPerFact: 4000 } } });
        const r = dwg("build", "--model", SHOWCASE, "--out", out, "--from", "2025-01", "--to", "2026-12", "--actual-to", "2026-08", "--config", cfg);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        for (const s of ["1 scan", "2 schema", "3 profile", "4 generate", "5 check"]) { assert.match(r.stdout, new RegExp(s)); }
        assert.match(r.stdout, /1 scan {5}0 rot, 3 gelb/);
        assert.match(r.stdout, /4 Pflichtwerte aus DAX in 3 Spalten/);
        assert.match(r.stdout, /Scan: 3 gelbe Befunde/);
        assert.ok(!/Zeitraum aus heutigem Datum/.test(r.stdout + r.stderr));
        for (const f of ["schema.json", "profile.json", "dataset.mjs", "control.json", "_Sandbox.csv", "tables/fakten.csv", "tables/kalender.csv"]) { assert.ok(fs.existsSync(path.join(out, f)), f); }
        const m = /Measures mit Wert (\d+) von (\d+)/.exec(r.stdout);
        assert.ok(m && Number(m[1]) >= Number(m[2]) - 2, `Measures: ${m?.[0]}`);
        const schemaText = fs.readFileSync(path.join(out, "schema.json"), "utf8");
        assert.ok(!/Sql\.Database|CALCULATE|lineageTag/.test(schemaText), "schema.json ohne Ausdrücke");
        assert.ok(!/\/\/|\/\*/.test(fs.readFileSync(path.join(out, "dataset.mjs"), "utf8").split("\n").slice(3).join("\n").replace(/https?:\/\//g, "")), "Measures ohne Kommentare");
    });

    await test("build mit Freigabe (scan.approved): nichts gelb; --json fasst zusammen; vorhandenes profile.json gilt, gleiche Daten", () => {
        const before = fs.readFileSync(path.join(out, "tables", "fakten.csv"), "utf8");
        const r = dwg("build", "--model", SHOWCASE, "--out", out, "--config", SHOW_SETTINGS, "--json");
        assert.equal(r.status, 0, r.stdout + r.stderr);
        const j = JSON.parse(r.stdout);
        assert.equal(j.ok, true);
        assert.deepEqual([j.steps.scan.red, j.steps.scan.yellow], [0, 0]);
        assert.deepEqual(j.steps.scan.literals, { total: 4, approved: 4, allowed: 0, open: 0 });
        assert.equal(j.steps.profile.existing, true);
        assert.equal(j.steps.check.red, 0);
        assert.equal(fs.readFileSync(path.join(out, "tables", "fakten.csv"), "utf8"), before);
    });

    await test("build bricht bei rotem Scan ab, bevor schema.json mit Literalen geschrieben wird", () => {
        const o = path.join(TMP, "leaky-out");
        const r = dwg("build", "--model", LEAKY, "--out", o);
        assert.equal(r.status, 1, r.stdout + r.stderr);
        assert.match(r.stdout, /Abbruch: .*Nichts geschrieben/);
        assert.ok(!fs.existsSync(o), "kein Ordner, keine schema.json");
    });

    await test("build mit neverGenerateFrom und altem profile.json: Widerspruch gemeldet, erzwungen, dataset.mjs ohne gesperrte Literale", () => {
        const o = path.join(TMP, "never");
        const cfg = write("never.json", { sandbox: { neverGenerateFrom: ["'konto'[l1]"], scan: { approved: path.join(HERE, "fixtures", "showcase.approved.json") }, data: { rowsPerFact: 2000 } } });
        fs.mkdirSync(o, { recursive: true });
        const prof = JSON.parse(fs.readFileSync(path.join(out, "profile.json"), "utf8"));
        fs.writeFileSync(path.join(o, "profile.json"), JSON.stringify(prof));
        const r = dwg("build", "--model", SHOWCASE, "--out", o, "--config", cfg);
        assert.ok(r.status === 0 || r.status === 1, r.stderr);
        assert.match(r.stdout, /widerspricht neverGenerateFrom, beim Erzeugen erzwungen: 'Konto'\[L1\]/);
        const ds = fs.readFileSync(path.join(o, "dataset.mjs"), "utf8");
        assert.ok(!/\\"(?:Nettoumsatz|Wareneinsatz)\\"/.test(ds), "Literale von Konto[L1] maskiert (Measure-Namen bleiben)");
        assert.match(ds, /'Konto'\[L1\] = \\"gesperrt\\"/);
        assert.ok(!JSON.parse(fs.readFileSync(path.join(o, "schema.json"), "utf8")).usage.requiredValues.some(x => x.column === "L1"));
        const rows = fs.readFileSync(path.join(o, "tables", "konto.csv"), "utf8").split("\n");
        const i = rows[0].split(",").indexOf("L1");
        assert.ok(rows.slice(1).filter(Boolean).every(l => l.split(",")[i] === ""), "Konto[L1] leer");
        const bad = dwg("build", "--model", SHOWCASE, "--out", path.join(TMP, "x"), "--config", write("never-falsch.json", { sandbox: { neverGenerateFrom: ["'Konto'[Gibtsnicht]"] } }));
        assert.equal(bad.status, 2, bad.stderr);
    });

    await test("Einzelschritte: schema meldet Pflichtwerte, scan, profile warnt ohne Zeitraum, generate, check", () => {
        const s = path.join(TMP, "schema.json"), p = path.join(TMP, "profile.json"), d = path.join(TMP, "daten");
        const sr = dwg("schema", "--model", SHOWCASE, "--out", s);
        assert.equal(sr.status, 0, sr.stderr);
        assert.match(sr.stdout, /4 Pflichtwerte aus DAX in 3 Spalten; vor dem Teilen dwg sandbox scan\./);
        const sj = dwg("schema", "--model", SHOWCASE, "--out", path.join(TMP, "schema2.json"), "--json");
        assert.equal(JSON.parse(sj.stdout).schemaVersion, 1);
        assert.equal(dwg("scan", "--schema", s, "--model", SHOWCASE).status, 0);
        assert.equal(dwg("scan", "--schema", s, "--model", SHOWCASE, "--strict").status, 1, "Gelb mit --strict");
        assert.equal(dwg("scan", "--schema", s, "--model", SHOWCASE, "--strict", "--config", SHOW_SETTINGS).status, 0, "freigegeben");
        const warn = dwg("profile", "--schema", s, "--out", path.join(TMP, "heute.json"));
        assert.match(warn.stderr, /Zeitraum aus heutigem Datum; für gleiche Daten profile\.json speichern oder --from\/--to/);
        const pr = dwg("profile", "--schema", s, "--out", p, "--rows", "Fakten=3000", "--from", "2026-01", "--to", "2026-12", "--actual-to", "2026-06", "--seed", "5");
        assert.equal(pr.status, 0, pr.stderr);
        assert.ok(!/heutigem Datum/.test(pr.stderr));
        assert.equal(JSON.parse(fs.readFileSync(p, "utf8")).seed, 5);
        assert.equal(dwg("generate", "--schema", s, "--profile", p, "--out", d).status, 0);
        const c = dwg("check", "--schema", s, "--data", d, "--json");
        assert.equal(c.status, 0, c.stdout);
        assert.equal(JSON.parse(c.stdout).counts.red, 0);
        assert.ok(JSON.parse(fs.readFileSync(path.join(d, "control.json"), "utf8")).files["tables/fakten.csv"].startsWith("sha256:"));
    });

    await test("scan: Rot → Exit 1; scan.allow stuft Rot nur mit allowRed herab; --write-approval und scan.approved", () => {
        const r = dwg("scan", "--model", LEAKY, "--json");
        assert.equal(r.status, 1);
        const codes = [...new Set(JSON.parse(r.stdout).findings.filter(f => f.level === "red").map(f => f.code))];
        const nur = dwg("scan", "--model", LEAKY, "--json", "--config", write("erlaubt.json", { sandbox: { scan: { allow: codes } } }));
        assert.equal(nur.status, 1, "ohne allowRed bleibt Rot");
        assert.match(nur.stdout, /scan\.allowRed/);
        assert.equal(dwg("scan", "--model", LEAKY, "--json", "--config", write("erlaubt2.json", { sandbox: { scan: { allow: codes, allowRed: true } } })).status, 0);
        const ap = path.join(TMP, "freigabe", "leaky.approved.json");
        const w = dwg("scan", "--model", LEAKY, "--write-approval", ap);
        assert.match(w.stderr, /offene Werte → .*leaky\.approved\.json/);
        const file = JSON.parse(fs.readFileSync(ap, "utf8"));
        assert.ok(file.values["'Kunde'[Betreuer]"].includes("Team Nord"));
        assert.ok(!w.stdout.includes("Team Nord"), "Bericht bleibt gekürzt");
        const after = dwg("scan", "--model", LEAKY, "--json", "--config", write("mit-freigabe.json", { sandbox: { scan: { approved: ap } } }));
        assert.ok(!JSON.parse(after.stdout).findings.some(f => f.code === "META_VALUES"));
        assert.equal(dwg("scan", "--model", LEAKY, "--config", write("freigabe-fehlt.json", { sandbox: { scan: { approved: "gibtsnicht.json" } } })).status, 2);
    });

    await test("Aufruffehler und Lesefehler → Exit 2 mit Hinweis", () => {
        const r = dwg("schema", "--model", SHOWCASE, "--lakehouse", "a/b");
        assert.equal(r.status, 2);
        assert.match(r.stderr, /Genau eine Quelle/);
        assert.equal(dwg("profile", "--schema", path.join(TMP, "schema.json"), "--from", "2026-13").status, 2);
        assert.equal(dwg("profile", "--schema", path.join(TMP, "schema.json"), "--from", "2026-12", "--to", "2026-01").status, 2, "Zeitraum leer");
        assert.equal(dwg("check", "--schema", path.join(TMP, "gibtsnicht.json"), "--data", TMP).status, 2);
        assert.equal(dwg("check", "--schema", path.join(TMP, "schema.json"), "--data", path.join(TMP, "gibtsnicht")).status, 2);
        const kaputt = path.join(TMP, "kaputt.json");
        fs.writeFileSync(kaputt, "{ nein");
        assert.equal(dwg("schema", "--from-export", kaputt).status, 2);
        assert.equal(dwg("schema", "--from-export", write("export-falsch.json", { tables: "x" })).status, 2);
        assert.equal(dwg("scan", "--model", SHOWCASE, "--report", path.join(TMP, "fehlt.Report")).status, 2);
        assert.equal(dwg("gibtsnicht").status, 2);
        assert.equal(dwg().status, 0);
    });

    await test("Hilfe nennt model --force, up --name, schema --json, build --json und ist ehrlich", () => {
        const h = dwg().stdout;
        for (const s of [/schema .*--json/, /build .*--json/, /\[--force\]/, /up .*\[--name <Modellname>\]/, /Pflichtwerte aus DAX .* sind Metadaten des Modells/]) { assert.match(h, s); }
        assert.ok(!/keine echten Werte/.test(h));
    });

    await test("schema --from-export: ganze Zellausgabe des Notebooks, Spark-array als Hinweis", () => {
        const e = path.join(TMP, "zelle.txt"), s = path.join(TMP, "export-schema.json");
        fs.writeFileSync(e, `dwg sandbox: 1 Tabellen, 2 Spalten, nur Ausgabe\n${JSON.stringify({ format: "dwg-sandbox-export", exportVersion: 1, lakehouse: null, tables: [{ schema: null, name: "kunde", columns: [{ name: "KundeID", type: "string" }, { name: "Tags", type: "array<string>" }] }] })}\n`);
        const r = dwg("schema", "--from-export", e, "--out", s);
        assert.equal(r.status, 0, r.stderr);
        assert.match(r.stdout, /'kunde'\[Tags\]: Typ array, wird nicht erzeugt/);
        fs.writeFileSync(e, "kein json");
        assert.equal(dwg("schema", "--from-export", e, "--out", s).status, 2);
    });

    await test("swap und status auf einer Kopie: sandbox → real (Platzhalter braucht echte Werte), sonst byte-gleich", () => {
        const copy = path.join(TMP, "Kopie.SemanticModel");
        fs.cpSync(SHOWCASE, copy, { recursive: true });
        const before = fs.readFileSync(path.join(copy, "definition", "expressions.tmdl"), "utf8");
        assert.match(dwg("status", "--model", copy).stdout, /Echte Verbindung/);
        const s = dwg("swap", "--model", copy, "--to", "sandbox", "--endpoint", "abc123.datawarehouse.fabric.microsoft.com", "--database", "11111111-2222-3333-4444-555555555555");
        assert.equal(s.status, 0, s.stderr);
        assert.ok(!s.stdout.includes("abc123.datawarehouse"), "Endpunkt nur gekürzt");
        assert.match(dwg("status", "--model", copy).stdout, /Sandbox/);
        assert.equal(dwg("swap", "--model", copy, "--to", "real").status, 2, "Platzhalter: --endpoint fehlt");
        const back = dwg("swap", "--model", copy, "--to", "real", "--endpoint", "echt9.datawarehouse.fabric.microsoft.com", "--database", "99999999-2222-3333-4444-555555555555");
        assert.equal(back.status, 0, back.stderr);
        const expect = before.replace("<sql-endpoint>.datawarehouse.fabric.microsoft.com", "echt9.datawarehouse.fabric.microsoft.com").replace("00000000-0000-0000-0000-000000000000", "99999999-2222-3333-4444-555555555555");
        assert.equal(fs.readFileSync(path.join(copy, "definition", "expressions.tmdl"), "utf8"), expect);
        assert.ok(!fs.existsSync(path.join(copy, "definition", "tables", "_Sandbox.tmdl")));
    });

    await test("model aus dem Schema (Import) und up als Plan ohne Fabric", () => {
        const s = path.join(TMP, "schema.json"), m = path.join(TMP, "Neu.SemanticModel");
        const r = dwg("model", "--schema", s, "--out", m, "--mode", "import", "--folder", path.join(TMP, "daten"));
        assert.equal(r.status, 0, r.stderr);
        assert.ok(fs.existsSync(path.join(m, "definition", "tables", "_Sandbox.tmdl")));
        const up = dwg("up", "--model", SHOWCASE, "--data", path.join(TMP, "daten"), "--workspace", "Finance");
        assert.equal(up.status, 1, "Workspace ohne sandbox im Namen");
        assert.match(up.stdout, /sandbox/i);
    });

    await test("up --yes über DWG_DEPLOY_RUNNER (Attrappe fake-fab.mjs): Lakehouse, Laden, Import", () => {
        const gold = path.join(HERE, "fixtures", "gold.schema.json");
        const p = path.join(TMP, "gold-profile.json"), d = path.join(TMP, "gold-daten"), m = path.join(TMP, "gold", "Gold Vertrieb.SemanticModel");
        assert.equal(dwg("profile", "--schema", gold, "--out", p, "--from", "2026-01", "--to", "2026-12", "--actual-to", "2026-06", "--rows", "fakten=500").status, 0);
        const g = dwg("generate", "--schema", gold, "--profile", p, "--out", d);
        assert.equal(g.status, 0, g.stderr);
        const mo = dwg("model", "--schema", gold, "--out", m);
        assert.equal(mo.status, 0, mo.stderr);
        const log = path.join(TMP, "fab.log");
        const r = dwg({ DWG_DEPLOY_RUNNER: path.join(HERE, "fake-fab.mjs"), DWG_FAKE_LOG: log }, "up", "--model", m, "--data", d, "--workspace", "Team Sandbox", "--yes");
        assert.equal(r.status, 0, r.stdout + r.stderr);
        const calls = fs.readFileSync(log, "utf8").trim().split("\n").map(l => JSON.parse(l));
        assert.ok(calls.some(c => c.args[0] === "import"), "import über die Attrappe");
        assert.ok(calls.some(c => c.args[0] === "table" && c.args[1] === "load"));
    });

    await test("doctor und promote über die CLI: fremde Workspaces rot, Platzhalter-Modell gesperrt", () => {
        const fake = path.join(HERE, "fake-fab.mjs");
        const d1 = dwg({ DWG_DEPLOY_RUNNER: fake, DWG_FAKE_WORKSPACES: "Team Sandbox,Finance PROD" }, "doctor", "--workspace", "Team Sandbox", "--json");
        assert.equal(d1.status, 1, d1.stdout + d1.stderr);
        assert.ok(JSON.parse(d1.stdout).counts.red > 0);
        const d2 = dwg({ DWG_DEPLOY_RUNNER: fake, DWG_FAKE_WORKSPACES: "Team Sandbox" }, "doctor", "--workspace", "Team Sandbox", "--json");
        assert.equal(d2.status, 0, d2.stdout + d2.stderr);
        const p = dwg("promote", "--model", SHOWCASE, "--workspace", "Finance");
        assert.equal(p.status, 1);
        assert.match(p.stdout, /Platzhalter/);
        assert.equal(dwg("promote", "--model", SHOWCASE, "--workspace", "Finance", "--plan", "--yes").status, 2);
    });

    console.log(`dwg sandbox CLI: ${n} von ${n} ok`);
} finally {
    fs.rmSync(TMP, { recursive: true, force: true });
}
