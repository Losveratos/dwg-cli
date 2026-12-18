// dwg sandbox über die CLI: Einstellungen (Vorgaben, --config, DWG_PROFILE, Objekt), neverGenerateFrom, build am
// Showcase-Modell (schema, scan, profile, generate, check), Exit-Codes, swap und status auf einer Kopie.
// Aufruf: node sandbox/test/cli.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSettings, applyNeverToSchema, applyNeverToProfile, DEFAULTS } from "../cli.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SHOWCASE = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-cli-"));
const dwg = (...a) => spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "sandbox", ...a], { encoding: "utf8", env: { ...process.env, NO_COLOR: "1", DWG_PROFILE: "" } });

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`  ok  ${name}`); };

try {
    await test("Einstellungen: Vorgaben ohne Datei, Block sandbox aus Datei und Ordner, locale de-DE → de", () => {
        assert.deepEqual(loadSettings(undefined, {}).settings, JSON.parse(JSON.stringify(DEFAULTS)));
        const dir = path.join(TMP, "profil");
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, "profile.json"), JSON.stringify({ design: {}, sandbox: { data: { locale: "de-DE", seed: 7, rowsPerFact: 500 }, scan: { allow: ["META_GUID"] } } }));
        const viaEnv = loadSettings(undefined, { DWG_PROFILE: dir });
        assert.equal(viaEnv.settings.data.locale, "de");
        assert.equal(viaEnv.settings.data.seed, 7);
        assert.equal(viaEnv.settings.data.maxRows, DEFAULTS.data.maxRows, "Vorgaben bleiben, wo die Datei nichts sagt");
        assert.deepEqual(viaEnv.settings.scan.allow, ["META_GUID"]);
        const viaArg = loadSettings(path.join(dir, "profile.json"), { DWG_PROFILE: "/gibt/es/nicht" });
        assert.equal(viaArg.settings.data.rowsPerFact, 500, "--config geht vor DWG_PROFILE");
        assert.throws(() => loadSettings(path.join(TMP, "fehlt.json"), {}), /nicht gefunden/);
    });

    await test("neverGenerateFrom: Pflichtwerte fallen aus dem Schema, Spalten bleiben im Profil leer, Schlüssel nicht", () => {
        const schema = { tables: [], relationships: [], usage: { requiredValues: [{ table: "Konto", column: "L1", values: ["Umsatz"] }, { table: "Kunde", column: "Name", values: ["X"] }] } };
        const { schema: s, dropped } = applyNeverToSchema(schema, ["'Kunde'[Name]"]);
        assert.deepEqual(dropped, ["'Kunde'[Name]"]);
        assert.deepEqual(s.usage.requiredValues.map(r => r.column), ["L1"]);
        assert.equal(schema.usage.requiredValues.length, 2, "Eingabe bleibt unverändert");
        const profile = { tables: { Kunde: { columns: { Name: { role: "name" }, KundeID: { role: "key" } } } } };
        const notes = applyNeverToProfile(profile, ["Kunde[Name]", "'Kunde'[KundeID]", "'Fehlt'[X]"]);
        assert.equal(profile.tables.Kunde.columns.Name.role, "null");
        assert.equal(profile.tables.Kunde.columns.KundeID.role, "key");
        assert.equal(notes.length, 3);
    });

    const out = path.join(TMP, "sb");
    await test("build am Showcase-Modell: alle Schritte, Exit 0, Ausgaben da, Measures rechnen", () => {
        const cfg = path.join(TMP, "klein.json");
        fs.writeFileSync(cfg, JSON.stringify({ sandbox: { data: { rowsPerFact: 4000 } } }));
        const r = dwg("build", "--model", SHOWCASE, "--out", out, "--from", "2025-01", "--to", "2026-12", "--actual-to", "2026-08", "--config", cfg);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        for (const s of ["1 schema", "2 scan", "3 profile", "4 generate", "5 check"]) { assert.match(r.stdout, new RegExp(s)); }
        for (const f of ["schema.json", "profile.json", "dataset.mjs", "control.json", "_Sandbox.csv", "tables/fakten.csv", "tables/kalender.csv"]) { assert.ok(fs.existsSync(path.join(out, f)), f); }
        const m = /Measures mit Wert (\d+) von (\d+)/.exec(r.stdout);
        assert.ok(m && Number(m[1]) >= Number(m[2]) - 2, `Measures: ${m?.[0]}`);
        const schemaText = fs.readFileSync(path.join(out, "schema.json"), "utf8");
        assert.ok(!/Sql\.Database|CALCULATE|lineageTag/.test(schemaText), "schema.json ohne Ausdrücke");
    });

    await test("build nutzt ein vorhandenes profile.json und erzeugt dieselben Daten", () => {
        const before = fs.readFileSync(path.join(out, "tables", "fakten.csv"), "utf8");
        const r = dwg("build", "--model", SHOWCASE, "--out", out);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stdout, /vorhanden, genutzt/);
        assert.equal(fs.readFileSync(path.join(out, "tables", "fakten.csv"), "utf8"), before);
    });

    await test("Einzelschritte: schema, scan, profile, generate, check", () => {
        const s = path.join(TMP, "schema.json"), p = path.join(TMP, "profile.json"), d = path.join(TMP, "daten");
        assert.equal(dwg("schema", "--model", SHOWCASE, "--out", s).status, 0);
        assert.equal(dwg("scan", "--schema", s, "--model", SHOWCASE).status, 0);
        const pr = dwg("profile", "--schema", s, "--out", p, "--rows", "Fakten=3000", "--from", "2026-01", "--to", "2026-12", "--actual-to", "2026-06", "--seed", "5");
        assert.equal(pr.status, 0, pr.stderr);
        assert.equal(JSON.parse(fs.readFileSync(p, "utf8")).seed, 5);
        assert.equal(dwg("generate", "--schema", s, "--profile", p, "--out", d).status, 0);
        const c = dwg("check", "--schema", s, "--data", d, "--json");
        assert.equal(c.status, 0, c.stdout);
        assert.equal(JSON.parse(c.stdout).counts.red, 0);
    });

    await test("scan: roter Befund → Exit 1, per Einstellung erlaubt → Exit 0", () => {
        const leaky = path.join(HERE, "fixtures", "leaky.SemanticModel");
        const r = dwg("scan", "--model", leaky, "--json");
        assert.equal(r.status, 1);
        const codes = [...new Set(JSON.parse(r.stdout).findings.filter(f => f.level === "red").map(f => f.code))];
        const cfg = path.join(TMP, "erlaubt.json");
        fs.writeFileSync(cfg, JSON.stringify({ sandbox: { scan: { allow: codes } } }));
        assert.equal(dwg("scan", "--model", leaky, "--config", cfg, "--json").status, 0);
    });

    await test("Aufruffehler → Exit 2 mit Hinweis", () => {
        const r = dwg("schema", "--model", SHOWCASE, "--lakehouse", "a/b");
        assert.equal(r.status, 2);
        assert.match(r.stderr, /Genau eine Quelle/);
        assert.equal(dwg("profile", "--schema", path.join(TMP, "schema.json"), "--from", "2026-13").status, 2);
        assert.equal(dwg("gibtsnicht").status, 2);
        assert.equal(dwg().status, 0);
    });

    await test("swap und status auf einer Kopie: sandbox → real ist byte-gleich zum Ausgang", () => {
        const copy = path.join(TMP, "Kopie.SemanticModel");
        fs.cpSync(SHOWCASE, copy, { recursive: true });
        const before = fs.readFileSync(path.join(copy, "definition", "expressions.tmdl"), "utf8");
        assert.match(dwg("status", "--model", copy).stdout, /Echte Verbindung/);
        const s = dwg("swap", "--model", copy, "--to", "sandbox", "--endpoint", "abc123.datawarehouse.fabric.microsoft.com", "--database", "11111111-2222-3333-4444-555555555555");
        assert.equal(s.status, 0, s.stderr);
        assert.ok(!s.stdout.includes("abc123.datawarehouse"), "Endpunkt nur gekürzt");
        assert.match(dwg("status", "--model", copy).stdout, /Sandbox/);
        assert.equal(dwg("swap", "--model", copy, "--to", "real").status, 0);
        assert.equal(fs.readFileSync(path.join(copy, "definition", "expressions.tmdl"), "utf8"), before);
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

    console.log(`dwg sandbox CLI: ${n} von ${n} ok`);
} finally {
    fs.rmSync(TMP, { recursive: true, force: true });
}
