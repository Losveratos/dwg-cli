// dwg sandbox scan an Fixtures und Beispielmodellen:
//   1. leaky.SemanticModel: Server in expressions und Partition, Netzwerkpfad, Datenbank, E-Mail in RLS, Beschreibung
//      und Annotation, IBAN- und E-Mail-Spalte, Firmen- und Personenname, Kundennummer im Measure, Werte gelb
//   2. Showcase: nichts rot, nur Literale gelb; mit Freigabe (fixtures/showcase.approved.json) auch nichts gelb
//   3. Demo-Modell: Pfad und URL gelb, nichts rot
//   4. gaps.SemanticModel und gaps.Report: Parameter als Server/Datenbank, Konnektoren, M-Filter, Native Query,
//      Format- und Detailzeilen-Ausdrücke, mehrzeilige Annotation, Ordner, Hierarchie, cultures, diagramLayout,
//      .platform, Bericht (Filterwerte, Bookmarks, Texte), Datenkopien auf Platte
//   5. nur schema.json: Pflichtwerte, Namen mit Werten, E-Mail im Schema; Bericht kürzt Werte
//   6. Erlaubt-Liste, Freigabe, scan.allow mit und ohne allowRed, neverGenerateFrom
//
//   node sandbox/test/scan.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanMetadata, formatScan, piiOf, short, builtinAllowed, normalizeApproved, approvalFile, applyScanSettings, mStrings } from "../lib/scan.mjs";
import { readSchemaFromTmdl } from "../lib/schema.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const SHOW = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const DEMO = path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel");
const LEAKY = path.join(HERE, "fixtures", "leaky.SemanticModel");
const GAPS = path.join(HERE, "fixtures", "gaps.SemanticModel");
const GAPS_REPORT = path.join(HERE, "fixtures", "gaps.Report");
const APPROVED = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "showcase.approved.json"), "utf8"));

let n = 0, failed = 0;
const pending = [];
const ok = (label, fn) => pending.push([label, fn]);
const has = (r, level, code, where, text = /./) => r.findings.some(f => f.level === level && f.code === code && where.test(f.where) && text.test(f.text));

ok("leaky: Server, Netzwerkpfad, Datenbank aus M (expressions und Partitionen)", () => {
    const r = scanMetadata({ schema: readSchemaFromTmdl(LEAKY), modelDir: LEAKY });
    assert.ok(has(r, "red", "META_SERVER", /^Ausdruck Server \(expressions\.tmdl\)$/), "Server-Parameter");
    assert.ok(has(r, "red", "META_SERVER", /^Partition 'Kunde'$/), "Server in Partition");
    assert.ok(has(r, "red", "META_SERVER", /^Partition 'Kalender'$/, /Netzwerkpfad/), "UNC-Pfad");
    assert.ok(has(r, "red", "META_DATABASE", /^Ausdruck DatabaseQuery/, /Datenbankname in Sql\.Database \(Ver…\)/), "Datenbank als Konnektor-Argument rot");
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
ok("leaky: Spalten mit personenbezogenen Namen, Literale im Measure, Werte je Spalte gelb", () => {
    const r = scanMetadata({ modelDir: LEAKY });
    assert.ok(has(r, "red", "META_PII_COLUMN", /^'Kunde'\[IBAN\]$/, /IBAN/));
    assert.ok(has(r, "yellow", "META_PII_COLUMN", /^'Kunde'\[Email\]$/, /E-Mail/));
    assert.ok(has(r, "red", "META_LITERAL", /^Measure 'Fakten'\[Umsatz Großkunde\]$/, /Firmenname-Verdacht \(Bra…\)/));
    assert.ok(has(r, "yellow", "META_LITERAL", /^Measure 'Fakten'\[Umsatz Betreuer\]$/, /Personenname-Verdacht \(Tho…\)/));
    assert.ok(has(r, "yellow", "META_LITERAL", /^Measure 'Fakten'\[Umsatz Konto\]$/, /Kundennummer-Verdacht/));
    assert.ok(has(r, "red", "META_LITERAL", /^schema\.json Pflichtwerte 'Kunde'\[Kunde\]$/));
    assert.ok(has(r, "yellow", "META_VALUES", /^'Kunde'\[Betreuer\]$/, /^2 Werte in 'Kunde'\[Betreuer\], bitte freigeben \(aus DAX, schema\.json: Tho…, Tea…\)/));
    assert.ok(r.counts.red >= 9 && r.counts.yellow >= 8, JSON.stringify(r.counts));
});
ok("leaky: Bericht zeigt Werte nur gekürzt, auch im JSON; offene Werte nur für die Freigabedatei", () => {
    const r = scanMetadata({ modelDir: LEAKY });
    const text = formatScan(r) + JSON.stringify(r);
    for (const secret of ["Brauhaus Muster", "brauhaus-muster.test", "sqlprod-vertrieb", "Vertrieb_DWH", "fileserver01", "Thomas Beispiel", "K-100234", "Team Nord"]) {
        assert.ok(!text.includes(secret), `${secret} steht im Bericht`);
    }
    assert.ok(r.unapproved.some(u => u.key === "'Kunde'[Betreuer]" && u.values.includes("Thomas Beispiel")), "für --write-approval");
    assert.ok(!Object.keys(r).includes("unapproved"));
    assert.match(formatScan(r), /^dwg sandbox scan · leaky \(3 Tabellen, 4 Measures\)/);
    assert.match(formatScan(r), /Ergebnis: \d+ rot, \d+ gelb, 2 Hinweise\./);
    assert.match(formatScan(r), /Literale bitte freigeben/);
    assert.match(formatScan(r, { color: true }), /\x1b\[31mrot /);
});
ok("Showcase: nichts rot, nur Literale gelb; mit Freigabe auch nichts gelb", () => {
    const r = scanMetadata({ modelDir: SHOW });
    assert.equal(r.counts.red, 0, formatScan(r));
    assert.deepEqual([...new Set(r.findings.filter(f => f.level === "yellow").map(f => f.code))], ["META_VALUES"], formatScan(r));
    assert.deepEqual(r.unapproved.map(u => u.key).sort(), ["'Konto'[Bereich]", "'Konto'[L1]", "'Liquiditaetsart'[Fluss]"]);
    const a = scanMetadata({ modelDir: SHOW, approved: APPROVED });
    assert.equal(a.counts.red + a.counts.yellow, 0, formatScan(a));
    assert.deepEqual(a.findings.map(f => f.code), ["META_DESCRIPTION", "META_APPROVED"]);
    assert.deepEqual(a.literals, { total: 4, approved: 4, allowed: 0, open: 0 });
    assert.match(formatScan(a), /grün {2}Nach diesen Regeln keine Befunde/);
    assert.ok(!/verrät nichts/.test(formatScan(a)));
});
ok("Demo-Modell: Pfad im Parameter und URL in der Funktion gelb, nichts rot", () => {
    const r = scanMetadata({ modelDir: DEMO });
    assert.equal(r.counts.red, 0, formatScan(r));
    assert.ok(has(r, "yellow", "META_PATH", /^Ausdruck DemoPfad/));
    assert.ok(has(r, "yellow", "META_URL", /functions\.tmdl/));
});
ok("gaps: Parameter ohne Domain als Server und Datenbank rot, alle Konnektoren, Native Query", () => {
    const r = scanMetadata({ modelDir: GAPS });
    assert.ok(has(r, "red", "META_SERVER", /^Ausdruck Quellserver/, /in Sql\.Database \(SRV…\)/), "Parameter als Server");
    assert.ok(has(r, "red", "META_DATABASE", /^Ausdruck Quelldatenbank/, /in Sql\.Database/), "Parameter als Datenbank");
    assert.ok(has(r, "red", "META_SERVER", /^Partition 'Kunde'$/, /Oracle\.Database \(ora…\)/), "Oracle");
    assert.ok(has(r, "red", "META_SERVER", /^Partition 'Fakten'$/, /\(acm…\)/), "Snowflake");
    assert.ok(has(r, "red", "META_DATABASE", /^Partition 'Fakten'$/, /Snowflake\.Databases \(FIN…\)/), "Snowflake-Warehouse");
    assert.ok(has(r, "red", "META_SERVER", /^Partition 'Fakten'$/, /\(adb…\)/), "Databricks");
    assert.ok(has(r, "red", "META_SERVER", /^Partition 'Fakten'$/, /in URL \(kel…\)/), "SharePoint über OData");
    assert.ok(has(r, "yellow", "META_URL", /^Partition 'Fakten'$/), "Web.Contents");
    assert.ok(has(r, "yellow", "META_PATH", /^Ausdruck Ablage/), "Folder.Files mit Parameter");
    assert.ok(has(r, "yellow", "META_NATIVE_QUERY", /^Partition 'Fakten'$/));
    assert.ok(has(r, "yellow", "META_VALUES", /^Partition 'Fakten'$/, /aus SQL: Kel…/), "Literal in der Native Query");
});
ok("gaps: DAX (SELECTEDVALUE, SWITCH, FILTER, NOT IN), M-Filter, Format- und Detailzeilen-Ausdrücke", () => {
    const r = scanMetadata({ modelDir: GAPS });
    const region = r.unapproved.find(u => u.key === "'Kunde'[Region]")?.values ?? [];
    assert.deepEqual([...region].sort(), ["Ausland Ost", "Nordwest-Schiene"], "SELECTEDVALUE, NOT IN und M-Filter an der Spalte");
    const seg = r.unapproved.find(u => u.key === "'Kunde'[Segment]")?.values ?? [];
    assert.deepEqual([...seg].sort(), ["Fachhandel Süd", "Premium-Gastro", "Weinhandel Spezial"], "SWITCH, List.Contains, FILTER im Detailzeilen-Ausdruck");
    assert.ok(has(r, "yellow", "META_VALUES", /^Formatausdruck \(tables\/Fakten\.tmdl, Measure Umsatz Nord\)$/, /Son…/));
    assert.ok(has(r, "yellow", "META_VALUES", /^Partition 'Lager'$/, /Lag…/), "Wert in Table.AddColumn");
    const s = readSchemaFromTmdl(GAPS);
    const req = Object.fromEntries(s.usage.requiredValues.map(x => [`${x.table}.${x.column}`, x.values]));
    assert.deepEqual(req["Kunde.Region"], ["Nordwest-Schiene"], "NOT IN ist kein Pflichtwert");
    assert.deepEqual(req["Kunde.Segment"], ["Premium-Gastro", "Fachhandel Süd"]);
});
ok("gaps: Annotation mehrzeilig, Ordner, Hierarchie, cultures, diagramLayout, .platform, PII-Spalten", () => {
    const r = scanMetadata({ modelDir: GAPS });
    assert.ok(has(r, "red", "META_EMAIL", /^Annotation Notiz/), "mehrzeilige Annotation");
    assert.ok(has(r, "yellow", "META_VALUE_NAME", /^Ordnername/, /Personenname-Verdacht \(Jul…\)/));
    assert.ok(has(r, "red", "META_VALUE_NAME", /^Hierarchie/, /Firmenname-Verdacht/));
    assert.ok(has(r, "red", "META_EMAIL", /^Übersetzung \(cultures\/de-DE\.tmdl/));
    assert.ok(has(r, "red", "META_VALUE_NAME", /^Synonyme \(cultures\/de-DE\.tmdl\)$/, /Firmenname-Verdacht/), "Begriff von Hand, nicht generiert");
    assert.ok(has(r, "red", "META_EMAIL", /^diagramLayout\.json/));
    assert.ok(has(r, "red", "META_VALUE_NAME", /^\.platform displayName$/));
    assert.ok(!r.findings.some(f => f.code === "META_GUID" && /\.platform/.test(f.where)), "logicalId ist keine Geheimnis");
    assert.ok(has(r, "red", "META_PII_COLUMN", /^'Kunde'\[Religion\]$/));
    assert.ok(has(r, "yellow", "META_PII_COLUMN", /^'Kunde'\[Personalnummer\]$/));
    assert.ok(has(r, "yellow", "META_PII_COLUMN", /^'Kunde'\[customer_name\]$/));
    const text = formatScan(r) + JSON.stringify(r);
    for (const secret of ["SRVFIN01", "FinanzDWH", "ines.beispiel", "Kellerei Beispiel", "Nordwest-Schiene", "acme-fin", "orafin"]) { assert.ok(!text.includes(secret), secret); }
});
ok("gaps: Bericht (Filterwerte je Spalte, Bookmark, Texte und Titel nach Mustern, Farben nicht)", () => {
    const r = scanMetadata({ modelDir: GAPS, reportDir: GAPS_REPORT });
    const region = r.unapproved.find(u => u.key === "'Kunde'[Region]")?.values ?? [];
    assert.ok(region.includes("Küste Mitte"), "Filterwert im Bericht (In, Alias k)");
    const seg = r.unapproved.find(u => u.key === "'Kunde'[Segment]")?.values ?? [];
    assert.ok(seg.includes("Weinhandel Spezial") && seg.includes("Fachhandel Süd"), "Seitenfilter und Bookmark");
    assert.ok(has(r, "yellow", "META_VALUES", /^'Kunde'\[Region\]$/, /aus Bericht, DAX, M/));
    assert.ok(has(r, "red", "META_EMAIL", /^Bericht definition\/pages\/p1\/visuals\/v1\/visual\.json$/), "Textfeld");
    assert.ok(has(r, "red", "META_LITERAL", /^Bericht .*visual\.json$/, /Firmenname-Verdacht/), "Titel");
    assert.ok(has(r, "yellow", "META_VALUE_NAME", /^Bericht .*page\.json$/, /Personenname-Verdacht/), "Seitenname");
    assert.ok(!r.unapproved.some(u => u.values.includes("#FFFFFF")), "Farben sind keine Werte");
});
ok("Datenkopien auf Platte (cache.abf, *.pbix daneben) rot, lokale Sicherung gelb", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-scan-"));
    try {
        const m = path.join(tmp, "Kopie.SemanticModel");
        fs.cpSync(path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel"), m, { recursive: true });
        fs.mkdirSync(path.join(m, ".pbi"));
        fs.writeFileSync(path.join(m, ".pbi", "cache.abf"), "x");
        fs.writeFileSync(path.join(tmp, "Kopie.pbix"), "x");
        fs.writeFileSync(path.join(m, ".dwg-sandbox.json"), JSON.stringify({ server: "secret.database.windows.net" }));
        const r = scanMetadata({ modelDir: m, approved: APPROVED });
        assert.ok(has(r, "red", "META_DATA_FILE", /^\.pbi\/cache\.abf$/));
        assert.ok(has(r, "red", "META_DATA_FILE", /^neben dem Modell: Kopie\.pbix$/));
        assert.ok(has(r, "yellow", "META_STATE_FILE", /^\.dwg-sandbox\.json$/));
        assert.ok(!JSON.stringify(r).includes("secret.database"), "Inhalt der Sicherung nicht im Bericht");
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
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
    assert.ok(has(r, "yellow", "META_VALUES", /^'Kunde'\[Kanal\]$/, /^2 Werte in 'Kunde'\[Kanal\]/), "auch Handel ist ein Wert");
    const report = formatScan(r);
    for (const secret of ["Brauhaus Muster", "Thomas Beispiel", "brauhaus-muster.test"]) { assert.ok(!report.includes(secret), secret); }
    const clean = scanMetadata({ schema: { schemaVersion: 1, source: { kind: "tmdl", name: "x" }, tables: [{ name: "Kunde", columns: [{ name: "Kanal" }] }], measures: [], usage: {} } });
    assert.equal(clean.counts.total, 0);
    assert.match(formatScan(clean), /grün {2}Nach diesen Regeln keine Befunde/);
    assert.throws(() => scanMetadata({}), /--schema oder --model/);
});
ok("Erlaubt-Liste: Szenario-Codes, Wahrheitswerte, kurze Zahlen, Formate, Datum; sonst nicht", () => {
    for (const v of ["AC", "py", "Plan", "Ist", "Forecast", "Budget", "true", "FALSE", "ja", "2026", "12.5", "#,##0", "0.0 %", "dd.MM.yyyy", "MMM yyyy", "2026-08-31", "de-DE", "", "-", "x"]) {
        assert.ok(builtinAllowed(v), v);
    }
    for (const v of ["Umsatz", "Nord", "123456", "K-100234", "Brauhaus Muster GmbH", "stock"]) { assert.ok(!builtinAllowed(v), v); }
    assert.deepEqual(mStrings('a = "x"" y" // "kommentar"\n b = #"Schritt" & "z" /* "q" */'), ['x" y', "z"]);
});
ok("Freigabe: Liste, Objekt je Spalte, * und allowValues; Spaltenfreigabe gilt nur dort", () => {
    const schema = { schemaVersion: 1, source: { kind: "tmdl", name: "x" }, tables: [{ name: "Konto", columns: [{ name: "L1" }, { name: "L2" }] }], measures: [],
        usage: { requiredValues: [{ table: "Konto", column: "L1", values: ["Umsatz", "Kosten"] }, { table: "konto", column: "l2", values: ["Umsatz", "Fracht"] }] } };
    const open = r => r.unapproved.flatMap(u => u.values.map(v => `${u.key}=${v}`)).sort();
    assert.deepEqual(open(scanMetadata({ schema })), ["'Konto'[L1]=Kosten", "'Konto'[L1]=Umsatz", "'Konto'[L2]=Fracht", "'Konto'[L2]=Umsatz"], "Groß-/Kleinschreibung der Spalte egal");
    assert.deepEqual(open(scanMetadata({ schema, approved: ["Umsatz"] })), ["'Konto'[L1]=Kosten", "'Konto'[L2]=Fracht"]);
    assert.deepEqual(open(scanMetadata({ schema, approved: { values: { "'konto'[L1]": ["Umsatz", "Kosten"] } } })), ["'Konto'[L2]=Fracht", "'Konto'[L2]=Umsatz"]);
    assert.deepEqual(open(scanMetadata({ schema, approved: { "Konto[L2]": ["Fracht"], "*": ["Umsatz"] }, allowValues: ["Kosten"] })), []);
    assert.throws(() => normalizeApproved({ values: { "Konto.L1": ["x"] } }), /Form 'Tabelle'\[Spalte\]/);
    const file = approvalFile(scanMetadata({ schema }), { values: { "*": ["Alt"] } });
    assert.deepEqual(file.values, { "'Konto'[L1]": ["Kosten", "Umsatz"], "'Konto'[L2]": ["Fracht", "Umsatz"], "*": ["Alt"] });
    assert.equal(file.approvedVersion, 1);
});
ok("scan.allow: Gelb wird Hinweis, Rot nur mit allowRed; neverGenerateFrom macht PII-Spalten zum Hinweis", () => {
    const r = scanMetadata({ modelDir: LEAKY });
    const a = applyScanSettings(r, { allow: ["META_PII_COLUMN", "META_RLS"] });
    assert.ok(has(a, "red", "META_PII_COLUMN", /IBAN/, /scan\.allowRed/), "Rot bleibt rot");
    assert.ok(has(a, "info", "META_RLS", /^Rolle Vertrieb Nord$/), "Gelb wird Hinweis");
    const b = applyScanSettings(r, { allow: ["META_PII_COLUMN"], allowRed: true });
    assert.ok(has(b, "info", "META_PII_COLUMN", /IBAN/));
    assert.ok(b.unapproved.length, "offene Werte bleiben für die Freigabedatei");
    const c = scanMetadata({ modelDir: LEAKY, never: [{ table: "Kunde", column: "IBAN" }] });
    assert.ok(has(c, "info", "META_PII_COLUMN", /IBAN/, /gesperrt per neverGenerateFrom/));
});
ok("PII-Namen und Kürzung", () => {
    const m = { Email: "E-Mail", "E-Mail Adresse": "E-Mail", KundenMail: "E-Mail", Telefonnummer: "Telefon", MobilePhone: "Telefon", IBAN: "IBAN", BIC: "BIC",
        Geburtsdatum: "Geburtsdatum", DateOfBirth: "Geburtsdatum", SteuerID: "Steuer-ID", "Tax Rate": "Steuer", SVN: "Sozialversicherungsnummer",
        Passwort: "Passwort", Adresse: "Adresse", Straße: "Straße", Street: "Straße", PLZ: "PLZ", ZipCode: "PLZ", Gehalt: "Gehalt", Salary: "Gehalt", Vorname: "Personenname",
        customer_name: "Personenname", Kundenname: "Personenname", Personalnummer: "Personalnummer", EmployeeID: "Personalnummer", Kontonummer: "Kontonummer",
        Kreditkarte: "Kreditkarte", CreditCardNumber: "Kreditkarte", Geschlecht: "Geschlecht", Gender: "Geschlecht", Religion: "Religion", Konfession: "Religion",
        Diagnose: "Gesundheit", Gesundheitszustand: "Gesundheit", Nationalität: "Nationalität", Staatsangehörigkeit: "Nationalität", Reisepassnummer: "Ausweisnummer" };
    for (const [k, v] of Object.entries(m)) { assert.equal(piiOf(k)?.label, v, k); }
    for (const k of ["Kanal", "Kunde", "Land", "Region", "Datum", "Bilanz", "Cubic", "Mailand Sort", "Brückentyp", "Konto", "KontoID", "Kundengruppe", "Produktname"]) { assert.equal(piiOf(k), null, k); }
    assert.equal(short("Brauhaus"), "Bra…");
    assert.equal(short("ab"), "ab…");
});

for (const [label, fn] of pending) {
    try { await fn(); n++; console.log(`  ok   ${label}`); }
    catch (e) { failed++; console.log(`  FEHL ${label}\n       ${String(e.stack ?? e.message).split("\n").slice(0, 6).join("\n       ")}`); process.exitCode = 1; }
}
console.log(failed ? `\nSandbox-Scan: ${failed} Fehler` : `\nSandbox-Scan: ${n}/${n} grün`);
