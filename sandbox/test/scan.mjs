// dwg sandbox scan an Fixtures und Beispielmodellen:
//   1. leaky.SemanticModel: Server in expressions und Partition, Netzwerkpfad, E-Mail in RLS, Beschreibung und
//      Annotation, IBAN- und E-Mail-Spalte, Firmen- und Personenname, Kundennummer im Measure
//   2. Showcase: keine roten und keine gelben Befunde (Platzhalter <sql-endpoint>, Null-GUID)
//   3. Demo-Modell: Pfad und URL gelb, nichts rot
//   4. nur schema.json: Pflichtwerte, Namen mit Werten, E-Mail im Schema; Bericht kürzt Werte
//
//   node sandbox/test/scan.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanMetadata, formatScan, piiOf, short } from "../lib/scan.mjs";
import { readSchemaFromTmdl } from "../lib/schema.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SHOW = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const DEMO = path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel");
const LEAKY = path.join(HERE, "fixtures", "leaky.SemanticModel");

let n = 0, failed = 0;
const pending = [];
const ok = (label, fn) => pending.push([label, fn]);
const has = (r, level, code, where, text = /./) => r.findings.some(f => f.level === level && f.code === code && where.test(f.where) && text.test(f.text));

ok("leaky: Server, Netzwerkpfad, Datenbank aus M (expressions und Partitionen)", () => {
    const r = scanMetadata({ schema: readSchemaFromTmdl(LEAKY), modelDir: LEAKY });
    assert.ok(has(r, "red", "META_SERVER", /^Ausdruck Server \(expressions\.tmdl\)$/), "Server-Parameter");
    assert.ok(has(r, "red", "META_SERVER", /^Partition 'Kunde'$/), "Server in Partition");
    assert.ok(has(r, "red", "META_SERVER", /^Partition 'Kalender'$/, /Netzwerkpfad/), "UNC-Pfad");
    assert.ok(has(r, "yellow", "META_DATABASE", /^Ausdruck DatabaseQuery/, /Datenbankname in Sql\.Database \(Ver…\)/), "Datenbank");
    assert.equal(r.findings.filter(f => f.code === "META_SERVER" && f.where === "Partition 'Kunde'").length, 1, "ein Befund je Server und Ort");
});
ok("leaky: RLS (Rolle, USERPRINCIPALNAME, feste Werte) und E-Mails in Rolle, Beschreibung, Annotation", () => {
    const r = scanMetadata({ modelDir: LEAKY });
    assert.ok(has(r, "yellow", "META_RLS", /^Rolle Vertrieb Nord$/));
    assert.ok(has(r, "yellow", "META_RLS", /Filter auf 'Kunde'/, /USERPRINCIPALNAME/));
    assert.ok(has(r, "red", "META_EMAIL", /^Rolle Vertrieb Nord, Mitglied$/, /\(ann…\)/));
    assert.ok(has(r, "red", "META_EMAIL", /^Rolle Vertrieb Nord, Filter auf 'Kunde'$/));
    assert.ok(has(r, "red", "META_EMAIL", /^Beschreibung expressions\.tmdl:1$/));
    assert.ok(has(r, "red", "META_EMAIL", /^Annotation Owner/));
    assert.ok(has(r, "info", "META_DESCRIPTION", /Beschreibungen/, /^2 Beschreibungen/));
});
ok("leaky: Spalten mit personenbezogenen Namen, Literale im Measure", () => {
    const r = scanMetadata({ modelDir: LEAKY });
    assert.ok(has(r, "red", "META_PII_COLUMN", /^'Kunde'\[IBAN\]$/, /IBAN/));
    assert.ok(has(r, "yellow", "META_PII_COLUMN", /^'Kunde'\[Email\]$/, /E-Mail/));
    assert.ok(has(r, "red", "META_LITERAL", /^Measure 'Fakten'\[Umsatz Großkunde\]$/, /Firmenname-Verdacht \(Bra…\)/));
    assert.ok(has(r, "yellow", "META_LITERAL", /^Measure 'Fakten'\[Umsatz Betreuer\]$/, /Personenname-Verdacht \(Tho…\)/));
    assert.ok(has(r, "yellow", "META_LITERAL", /^Measure 'Fakten'\[Umsatz Konto\]$/, /Kundennummer-Verdacht/));
    // dieselben Werte stehen als Pflichtwerte in schema.json
    assert.ok(has(r, "red", "META_LITERAL", /^schema\.json Pflichtwerte 'Kunde'\[Kunde\]$/));
    assert.ok(r.counts.red >= 8 && r.counts.yellow >= 6, JSON.stringify(r.counts));
});
ok("leaky: Bericht zeigt Werte nur gekürzt", () => {
    const r = scanMetadata({ modelDir: LEAKY });
    const text = formatScan(r) + JSON.stringify(r);
    for (const secret of ["Brauhaus Muster", "brauhaus-muster.test", "sqlprod-vertrieb", "Vertrieb_DWH", "fileserver01", "Thomas Beispiel", "K-100234"]) {
        assert.ok(!text.includes(secret), `${secret} steht im Bericht`);
    }
    assert.match(formatScan(r), /^dwg sandbox scan · leaky \(3 Tabellen, 4 Measures\)/);
    assert.match(formatScan(r), /Ergebnis: \d+ rot, \d+ gelb, 1 Hinweis\./);
    assert.match(formatScan(r, { color: true }), /\x1b\[31mrot /);
});
ok("Showcase: keine roten und keine gelben Befunde", () => {
    const r = scanMetadata({ modelDir: SHOW });
    assert.equal(r.counts.red, 0, formatScan(r));
    assert.equal(r.counts.yellow, 0, formatScan(r));
    assert.deepEqual(r.findings.map(f => f.code), ["META_DESCRIPTION"]);
});
ok("Demo-Modell: Pfad im Parameter und URL in der Funktion gelb, nichts rot", () => {
    const r = scanMetadata({ modelDir: DEMO });
    assert.equal(r.counts.red, 0, formatScan(r));
    assert.ok(has(r, "yellow", "META_PATH", /^Ausdruck DemoPfad/));
    assert.ok(has(r, "yellow", "META_URL", /functions\.tmdl/));
});
ok("nur schema.json: Pflichtwerte, Namen mit Werten, E-Mail, ohne Befund grün", () => {
    const schema = {
        schemaVersion: 1, source: { kind: "export", name: "Gold" },
        tables: [{ name: "Kunde", columns: [{ name: "Telefon" }, { name: "Umsatz Brauhaus Muster GmbH" }, { name: "Kanal" }] }],
        relationships: [], measures: [{ table: "Kunde", name: "Umsatz Thomas Beispiel" }],
        usage: { aggregated: [], requiredValues: [{ table: "Kunde", column: "Kanal", values: ["Handel", "info@brauhaus-muster.test"] }], filteredBool: [] },
        note: "Quelle https://intranet.brauhaus-muster.test/daten",
    };
    const r = scanMetadata({ schema });
    assert.ok(has(r, "yellow", "META_PII_COLUMN", /^'Kunde'\[Telefon\]$/));
    assert.ok(has(r, "red", "META_VALUE_NAME", /^Spaltenname in 'Kunde': Ums…$/));
    assert.ok(has(r, "yellow", "META_VALUE_NAME", /^Measure-Name in 'Kunde': Ums…$/));
    assert.ok(has(r, "red", "META_EMAIL", /Pflichtwerte 'Kunde'\[Kanal\]/));
    assert.ok(has(r, "yellow", "META_URL", /^schema\.json note$/));
    const report = formatScan(r);
    for (const secret of ["Brauhaus Muster", "Thomas Beispiel", "brauhaus-muster.test"]) { assert.ok(!report.includes(secret), secret); }
    const clean = scanMetadata({ schema: { schemaVersion: 1, source: { kind: "tmdl", name: "x" }, tables: [{ name: "Kunde", columns: [{ name: "Kanal" }] }], measures: [], usage: {} } });
    assert.equal(clean.counts.total, 0);
    assert.match(formatScan(clean), /grün {2}Keine Befunde/);
    assert.throws(() => scanMetadata({}), /--schema oder --model/);
});
ok("PII-Namen und Kürzung", () => {
    const m = { Email: "E-Mail", "E-Mail Adresse": "E-Mail", KundenMail: "E-Mail", Telefonnummer: "Telefon", MobilePhone: "Telefon", IBAN: "IBAN", BIC: "BIC",
        Geburtsdatum: "Geburtsdatum", DateOfBirth: "Geburtsdatum", SteuerID: "Steuer-ID", "Tax Rate": "Steuer", SVN: "Sozialversicherungsnummer",
        Passwort: "Passwort", Adresse: "Adresse", Straße: "Straße", Street: "Straße", PLZ: "PLZ", ZipCode: "PLZ", Gehalt: "Gehalt", Salary: "Gehalt", Vorname: "Personenname" };
    for (const [k, v] of Object.entries(m)) { assert.equal(piiOf(k)?.label, v, k); }
    for (const k of ["Kanal", "Kunde", "Land", "Region", "Datum", "Bilanz", "Cubic", "Mailand Sort", "Brückentyp"]) { assert.equal(piiOf(k), null, k); }
    assert.equal(short("Brauhaus"), "Bra…");
    assert.equal(short("ab"), "ab…");
});

for (const [label, fn] of pending) {
    try { await fn(); n++; console.log(`  ok   ${label}`); }
    catch (e) { failed++; console.log(`  FEHL ${label}\n       ${String(e.stack ?? e.message).split("\n").slice(0, 6).join("\n       ")}`); process.exitCode = 1; }
}
console.log(failed ? `\nSandbox-Scan: ${failed} Fehler` : `\nSandbox-Scan: ${n}/${n} grün`);
