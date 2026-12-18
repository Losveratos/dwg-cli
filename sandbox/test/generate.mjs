// dwg sandbox: Zufall, Profil, Generator, Ausgabe und Prüfung an der Fixture sales.schema.json (von Hand nach
// sandbox/DESIGN.md) und an einem kleinen englischen Schema (Tageskalender, Szenario-Spalte, Parent-Child-Konten):
//   1. Zufall und Namen: Ströme je Pfad unabhängig, Helfer, E-Mails nur example.com
//   2. Profil: Rollen, Pflichtwerte, Szenarien, Struktur, Zeilen, Notizen
//   3. Generator: Determinismus (gleich, anderer Seed anders, zusätzliche Spalte verschiebt nichts), Integrität,
//      Pflichtwerte tragen Werte, AC leer nach actualTo, PY/PL/FC plausibel, Pareto, Preis × Menge = Umsatz, Saison
//   4. Ausgabe: Dateien, CSV-Rundlauf, byte-gleich, dataset.mjs importierbar und Mini-DAX summiert eine Spalte
//   5. check: Sandbox ohne rote Befunde, Measures aus dem TMDL in Mini-DAX, erkennt Waisen, Lücken, echte Daten
//   6. englisches Schema und gekürztes Profil
//   8. neverGenerateFrom: erzwungen gegen das Profil, dataset.mjs ohne Kommentare und gesperrte Literale, check rot
//      bei Werten aus Pflichtwerten oder Modell; control.json mit Prüfsummen der CSV; Spalten ohne CSV-Form
//   7. Rechenwerke (finance.schema.json): GuV-Kontenstruktur nach Spaltenvertrag, Bilanz ausgeglichen, Kapitalfluss
//      schließt an die Kasse an, Liquidität, Rendite je Jahr, Determinismus, check ohne Rot und Gelb
//
//   node sandbox/test/generate.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRng, zipfWeights, sampler, uniformAt, hashText } from "../lib/rng.mjs";
import { createNamer, slug, pnlClass } from "../lib/names.mjs";
import { proposeProfile, scenarioOf, scenarioCode, months, accountStructure } from "../lib/profile.mjs";
import { generate, writeOutput, toCsv, parseCsv, SANDBOX_HINT } from "../lib/generate.mjs";
import { applyNeverToSchema } from "../lib/schema.mjs";
import { checkData, formatCheck, looksLikeIban } from "../lib/check.mjs";
import { createEngine } from "../../app/test/minidax.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "sales.schema.json"), "utf8"));
const OPTS = { from: "2025-01", to: "2026-12", actualTo: "2026-08", seed: 1882, rows: { Fakten: 20000 } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-sandbox-"));

let n = 0, failed = 0;
const pending = [];
const ok = (label, fn) => pending.push([label, fn]);

// gemeinsame Läufe
const { profile, notes } = proposeProfile(SCHEMA, OPTS);
const result = generate(SCHEMA, profile);
const T = name => result.tables[name];
const col = (name, c) => { const t = T(name); const i = t.columns.indexOf(c); assert.ok(i >= 0, `${name}[${c}] fehlt`); return t.rows.map(r => r[i]); };
const rowsOf = name => { const t = T(name); return t.rows.map(r => Object.fromEntries(t.columns.map((c, i) => [c, r[i]]))); };
const sum = arr => arr.reduce((a, v) => a + (v ?? 0), 0);
const year = d => d.slice(0, 4), ymOf = d => d.slice(0, 7);

// ---- 1 · Zufall und Namen
ok("Zufall: gleicher Pfad gleiche Folge, anderer Pfad andere, fork = Pfad verlängert", () => {
    const a = createRng(7, "Kunde", "Kanal"), b = createRng(7, "Kunde", "Kanal"), c = createRng(7, "Kunde", "Region");
    const sa = Array.from({ length: 5 }, () => a.next()), sb = Array.from({ length: 5 }, () => b.next());
    assert.deepEqual(sa, sb);
    assert.notDeepEqual(sa, Array.from({ length: 5 }, () => c.next()));
    assert.equal(createRng(7, "Kunde").fork("Kanal").next(), createRng(7, "Kunde", "Kanal").next());
    assert.notEqual(createRng(8, "Kunde", "Kanal").next(), sa[0]);
    assert.equal(uniformAt(1, "x", 3), uniformAt(1, "x", 3));
    assert.equal(hashText("abc"), hashText("abc"));
});
ok("Zufall: Verteilungen (normal, lognormal, gewichtet, Zipf, Pareto, sampler)", () => {
    const r = createRng(1, "test");
    const xs = Array.from({ length: 4000 }, () => r.normal(10, 2));
    const mean = sum(xs) / xs.length;
    assert.ok(Math.abs(mean - 10) < 0.2, `Mittel ${mean}`);
    const ln = Array.from({ length: 4000 }, () => r.lognormalMean(100, 0.5));
    assert.ok(Math.abs(sum(ln) / ln.length - 100) < 6);
    const w = zipfWeights(10, 1);
    assert.ok(Math.abs(sum(w) - 1) < 1e-12 && w[0] > w[9]);
    const pick = sampler([0, 1, 3]);
    const counts = [0, 0, 0];
    for (let i = 0; i < 4000; i++) { counts[pick(r)]++; }
    assert.equal(counts[0], 0);
    assert.ok(counts[2] > counts[1] * 2.4 && counts[2] < counts[1] * 3.6, counts.join(","));
    assert.equal(r.weighted(["a", "b"], [0, 1]), "b");
    assert.ok(r.pareto(1, 1.16) >= 1);
    const z = r.zipf(5, 1);
    assert.ok(z >= 1 && z <= 5);
    assert.deepEqual(r.shuffle([1, 2, 3, 4]).sort(), [1, 2, 3, 4]);
});
ok("Namen: Firmen, Personen, Produkte eindeutig, E-Mails nur example.com, keine Kunstnamen doppelt", () => {
    const nm = createNamer(createRng(3, "namen"), "de");
    const firms = Array.from({ length: 150 }, () => nm.company());
    assert.equal(new Set(firms).size, firms.length);
    assert.ok(firms.every(f => /\b(GmbH|AG|KG|e\.K\.|OHG)\b|e\.K\.$/.test(f)), firms.find(f => !/GmbH|AG|KG|e\.K\.|OHG/.test(f)));
    const p = nm.person();
    assert.ok(p.first && p.last && p.full === `${p.first} ${p.last}`);
    assert.equal(nm.email("Anna Köhler"), "anna.koehler@example.com");
    assert.equal(nm.email("Anna Köhler"), "anna.koehler2@example.com");
    assert.equal(nm.email("Verdova Handel GmbH & Co. KG"), "verdova.handel@example.com");
    const en = createNamer(createRng(3, "namen"), "en");
    assert.match(en.company(), /(Ltd|Inc\.|LLC|plc|Corp\.)$/);
    assert.equal(slug("Kunde Vertreter (Ä)"), "kunde-vertreter-ae");
    assert.equal(pnlClass("Materialaufwand"), "cost");
    assert.equal(pnlClass("Erlösminderungen"), "deduction");
    assert.equal(pnlClass("Umsatz"), "revenue");
});

// ---- 2 · Profil
ok("Profil: Zeitraum, Szenario-Namen, Monate", () => {
    assert.deepEqual(profile.period, { from: "2025-01", to: "2026-12", actualTo: "2026-08" });
    assert.equal(profile.seed, 1882);
    assert.equal(profile.locale, "de");
    assert.equal(months("2025-11", "2026-02").join(" "), "2025-11 2025-12 2026-01 2026-02");
    assert.deepEqual(scenarioOf("Umsatz PY"), { code: "PY", family: "umsatz" });
    assert.deepEqual(scenarioOf("Umsatz_Ist"), { code: "AC", family: "umsatz" });
    assert.deepEqual(scenarioOf("Plan Kosten"), { code: "PL", family: "kosten" });
    assert.deepEqual(scenarioOf("PL_FY"), { code: "FY", family: "", basis: "PL" });
    assert.equal(scenarioOf("Umsatz"), null);
    assert.equal(scenarioCode("Vorjahr"), "PY");
    assert.equal(scenarioCode("Forecast"), "FC");
});
ok("Profil: Rollen aus Name, Typ, Schlüssel, Beziehungen, sortBy und usage", () => {
    const t = profile.tables;
    assert.deepEqual(t.Kalender.columns.Datum, { role: "date" });
    assert.equal(t.Kalender.grain, "month");
    assert.equal(t.Kalender.rows, 24);
    assert.deepEqual(t.Kalender.columns.Monatsname, { role: "datepart", part: "monthName" });
    assert.deepEqual(t.Kalender.columns.Monat, { role: "datepart", part: "month" });
    assert.deepEqual(t.Kalender.columns.Ist, { role: "datepart", part: "isActual" });
    assert.equal(t.Kunde.columns.KundeID.role, "key");
    assert.equal(t.Kunde.columns.Kunde.kind, "company");
    assert.equal(t.Kunde.columns.Kanal.role, "category");
    assert.ok(["Handel", "Online"].every(v => t.Kunde.columns.Kanal.values.includes(v)));
    assert.deepEqual(t.Kunde.columns["Kanal Sort"], { role: "sortOf", of: "Kanal" });
    assert.equal(t.Kunde.columns.Land.kind, "country");
    assert.equal(t.Kunde.columns["E-Mail"].role, "email");
    assert.equal(t.Kunde.columns["Kunde Kurz"], undefined, "berechnete Spalte nicht im Profil");
    assert.equal(t.Produkt.columns.Listenpreis.role, "price");
    assert.equal(t.Produkt.columns.Produkt.kind, "product");
    assert.equal(t.Vertreter.columns.Vertreter.kind, "person");
    assert.equal(t.Vertreter.columns.Telefon.role, "phone");
    assert.equal(t.KundeVertreter.columns.Anteil.share, true);
    assert.equal(t.Konto.structure, "pnl");
    assert.equal(t.Konto.costSign, "positive");
    assert.deepEqual(t.Konto.columns.L1.values, ["Umsatz", "Materialaufwand", "Personalaufwand"]);
    assert.deepEqual(t.Konto.columns.SignConvention, { role: "level", attr: "sign" });
    const f = t.Fakten.columns;
    assert.deepEqual(f.Datum, { role: "foreignKey", to: ["Kalender", "Datum"], grainMonth: true });
    assert.equal(f.KundeID.skew, "pareto");
    assert.equal(f.ProduktID.skew, "zipf");
    assert.equal(f.Menge.role, "quantity");
    assert.equal(f.Preis.role, "price");
    assert.equal(f.Umsatz.role, "amount");
    assert.deepEqual(f.AC, { role: "amount", base: true });
    assert.deepEqual(f.PY, { role: "scenario", of: "AC", scenario: "PY", factor: [0.98, 1.02] });
    assert.equal(f.FC.scenario, "FC");
    assert.equal(f["Marge Zeile"], undefined);
    assert.deepEqual(t.Fakten.grain, ["Datum", "KundeID", "ProduktID", "KontoID"]);
    assert.equal(t.Fakten.rows, 20000);
    assert.equal(t.Kennzahl, undefined, "Parameter-Tabelle nicht im Profil");
    assert.equal(t.Fakten.events.length, 2);
    assert.ok(notes.some(s => /'Kennzahl' \(parameter\) wird nicht erzeugt/.test(s)), notes.join("\n"));
    assert.ok(notes.some(s => /\[Kunde Kurz\] ist berechnet/.test(s)));
    assert.ok(notes.some(s => /GuV-Struktur/.test(s)));
});
ok("Profil: Standard-Zeilenmengen (Dimensionen 10 bis 200, Fakten unter der Obergrenze), Datum aus heute", () => {
    const p = proposeProfile(SCHEMA, { today: new Date(Date.UTC(2026, 4, 10)) });
    assert.deepEqual(p.profile.period, { from: "2025-01", to: "2026-12", actualTo: "2026-04" });
    assert.ok(p.notes.some(s => /Vormonat/.test(s)));
    for (const [name, tp] of Object.entries(p.profile.tables)) {
        if (["Kalender", "Fakten", "KundeVertreter"].includes(name)) { continue; }
        assert.ok(tp.rows >= 10 && tp.rows <= 200, `${name}: ${tp.rows}`);
    }
    assert.ok(p.profile.tables.Fakten.rows > 10000 && p.profile.tables.Fakten.rows <= 200000, p.profile.tables.Fakten.rows);
    const capped = proposeProfile(SCHEMA, { ...OPTS, rows: {}, maxRows: 5000 });
    assert.ok(capped.profile.tables.Fakten.rows <= 5000);
    assert.ok(capped.notes.some(s => /begrenzt/.test(s)));
});
ok("Profil: GuV-Struktur mit Pflichtwerten (umbenannt, eingefügt), Vorzeichen", () => {
    const s = accountStructure(profile.tables.Konto, "de");
    const l1 = [...new Set(s.leaves.map(l => l.path[0]))];
    assert.deepEqual(l1.slice(0, 3), ["Umsatz", "Materialaufwand", "Personalaufwand"]);
    assert.ok(s.leaves.some(l => l.path[1] === "Erlösminderungen" && l.sign === -1));
    assert.ok(s.leaves.some(l => l.path[2] === "Fracht" && l.cls === "cost"));
    assert.equal(s.leaves.filter(l => l.revenueLeaf).length, 1);
    assert.equal(s.leaves[0].path[2], "Bruttoumsatz");
});

// ---- 3 · Generator
ok("Generator: deterministisch, anderer Seed anders, Ausgabe in Schema-Reihenfolge ohne Parameter-Tabelle", () => {
    const again = generate(SCHEMA, profile);
    assert.equal(JSON.stringify(again), JSON.stringify(result));
    const other = generate(SCHEMA, { ...profile, seed: 1883 });
    assert.notDeepEqual(other.tables.Kunde.rows.map(r => r[1]), result.tables.Kunde.rows.map(r => r[1]));
    assert.notEqual(sum(other.tables.Fakten.rows.map(r => r[7])), sum(col("Fakten", "AC")));
    assert.deepEqual(Object.keys(result.tables), ["Kalender", "Kunde", "Produkt", "Konto", "Vertreter", "KundeVertreter", "Fakten"]);
    assert.deepEqual(result.control.skipped, [{ table: "Kennzahl", reason: "Art parameter" }]);
    assert.deepEqual(result.control.calculatedColumns, [{ table: "Kunde", column: "Kunde Kurz" }, { table: "Fakten", column: "Marge Zeile" }]);
    assert.ok(!T("Kunde").columns.includes("Kunde Kurz") && !T("Fakten").columns.includes("Marge Zeile"));
});
ok("Generator: eine Spalte mehr verschiebt keine anderen Werte", () => {
    const schema2 = structuredClone(SCHEMA);
    schema2.tables.find(t => t.name === "Kunde").columns.splice(2, 0,
        { name: "Segment", sourceColumn: "Segment", dataType: "string", isKey: false, hidden: false, sortBy: null, calculated: false });
    const r2 = generate(schema2, proposeProfile(schema2, OPTS).profile);
    const k1 = T("Kunde"), k2 = r2.tables.Kunde;
    for (const c of ["KundeID", "Kunde", "Kanal", "Region", "E-Mail"]) {
        assert.deepEqual(k2.rows.map(r => r[k2.columns.indexOf(c)]), k1.rows.map(r => r[k1.columns.indexOf(c)]), c);
    }
    assert.equal(JSON.stringify(r2.tables.Fakten), JSON.stringify(T("Fakten")));
    assert.ok(new Set(k2.rows.map(r => r[k2.columns.indexOf("Segment")])).size >= 2);
});
ok("Generator: Schlüssel eindeutig, Fremdschlüssel treffen, Sortierspalten konsistent", () => {
    for (const [t, c] of [["Kalender", "Datum"], ["Kunde", "KundeID"], ["Produkt", "ProduktID"], ["Konto", "KontoID"], ["Vertreter", "VertreterID"]]) {
        const v = col(t, c);
        assert.equal(new Set(v).size, v.length, `${t}[${c}] doppelt`);
        assert.ok(v.every(x => x != null));
    }
    for (const r of SCHEMA.relationships) {
        const keys = new Set(col(...r.to));
        const miss = col(...r.from).filter(v => !keys.has(v));
        assert.equal(miss.length, 0, `${r.from.join(".")}: ${miss.slice(0, 3)}`);
    }
    // jede Dimension kommt in den Fakten vor
    for (const [fk, dim] of [["KundeID", ["Kunde", "KundeID"]], ["ProduktID", ["Produkt", "ProduktID"]], ["KontoID", ["Konto", "KontoID"]]]) {
        assert.equal(new Set(col("Fakten", fk)).size, col(...dim).length, fk);
    }
    for (const [t, c, s] of [["Kunde", "Kanal", "Kanal Sort"], ["Produkt", "Produkt", "Produkt Sort"], ["Produkt", "Kategorie", "Kategorie Sort"], ["Konto", "L1", "L1 Sort"], ["Konto", "Konto", "SortOrder"], ["Kalender", "Monatsname", "Monat"]]) {
        const m = new Map();
        col(t, c).forEach((v, i) => { const sv = col(t, s)[i]; if (m.has(v)) { assert.equal(m.get(v), sv, `${t}[${c}] ${v}`); } m.set(v, sv); });
        assert.ok([...m.values()].every(v => Number.isInteger(v)), `${t}[${s}]`);
    }
    const kanal = profile.tables.Kunde.columns.Kanal.values;
    rowsOf("Kunde").forEach(r => assert.equal(r["Kanal Sort"], kanal.indexOf(r.Kanal) + 1));
    assert.deepEqual(rowsOf("Kalender").filter(r => r.Monatsname === "Mär").map(r => r.Monat), [3, 3]);
    // Brücke: Paare eindeutig, Anteile je Kunde = 1
    const pairs = rowsOf("KundeVertreter").map(r => `${r.KundeID}|${r.VertreterID}`);
    assert.equal(new Set(pairs).size, pairs.length);
    const share = new Map();
    for (const r of rowsOf("KundeVertreter")) { share.set(r.KundeID, (share.get(r.KundeID) ?? 0) + r.Anteil); }
    assert.equal(share.size, 40);
    for (const [k, v] of share) { assert.ok(Math.abs(v - 1) < 1e-9, `${k}: ${v}`); }
    assert.equal(new Set(col("KundeVertreter", "VertreterID")).size, 12);
});
ok("Generator: Kalender lückenlos, Ist bis actualTo, Konten mit Vorzeichen, Geografie passt, nur example.com", () => {
    const k = rowsOf("Kalender");
    assert.equal(k.length, 24);
    assert.deepEqual(k.map(r => ymOf(r.Datum)), months("2025-01", "2026-12"));
    assert.ok(k.every(r => r.Ist === (ymOf(r.Datum) <= "2026-08")));
    assert.deepEqual(k[13], { Datum: "2026-02-01T00:00:00", Jahr: 2026, Monat: 2, Monatsname: "Feb", Quartal: "Q1", Periode: "2026-02", Ist: true });
    const konto = rowsOf("Konto");
    assert.deepEqual(konto[0], { KontoID: "4000", Konto: "Bruttoumsatz", L1: "Umsatz", "L1 Sort": 10, L2: "Bruttoumsatz", L3: "Bruttoumsatz", SortOrder: 11, SignConvention: 1 });
    assert.ok(konto.filter(r => r.L1 !== "Umsatz").every(r => r.SignConvention === -1));
    assert.ok(konto.some(r => r.L2 === "Erlösminderungen" && r.SignConvention === -1));
    assert.ok(konto.some(r => r.L3 === "Fracht"));
    const geo = new Map();
    for (const r of rowsOf("Kunde")) {
        assert.ok(!geo.has(r.Stadt) || geo.get(r.Stadt) === `${r.Region}|${r.Land}`, r.Stadt);
        geo.set(r.Stadt, `${r.Region}|${r.Land}`);
    }
    for (const t of Object.values(result.tables)) {
        for (const r of t.rows) { for (const v of r) { if (typeof v === "string" && v.includes("@")) { assert.match(v, /@example\.com$/); } } }
    }
});
ok("Generator: alle Pflichtwerte kommen vor und tragen Werte in den Fakten (Ist)", () => {
    const fakten = rowsOf("Fakten");
    const konto = new Map(rowsOf("Konto").map(r => [r.KontoID, r]));
    const kunde = new Map(rowsOf("Kunde").map(r => [r.KundeID, r]));
    for (const rv of SCHEMA.usage.requiredValues) {
        const lookup = rv.table === "Konto" ? f => konto.get(f.KontoID)[rv.column] : f => kunde.get(f.KundeID)[rv.column];
        for (const v of rv.values) {
            const s = sum(fakten.filter(f => lookup(f) === v).map(f => f.AC));
            assert.ok(s > 0, `${rv.table}[${rv.column}] = ${v}: ${s}`);
        }
    }
});
ok("Generator: AC nur bis actualTo, FC bis Ist = AC und danach gefüllt, PY = Ist des Vorjahres, PL leicht darüber", () => {
    const f = rowsOf("Fakten");
    assert.ok(f.filter(r => ymOf(r.Datum) > "2026-08").every(r => r.AC == null && r.Umsatz == null && r.Menge == null && r.Preis == null));
    assert.ok(f.filter(r => ymOf(r.Datum) <= "2026-08").every(r => r.AC != null && r.FC === r.AC));
    assert.ok(f.filter(r => ymOf(r.Datum) > "2026-08").every(r => r.FC != null && r.PL != null && r.PY != null));
    const by = (y, c, pred = () => true) => sum(f.filter(r => year(r.Datum) === y && pred(r)).map(r => r[c]));
    // PY 2026 ≈ AC 2025 (Faktor 0,98 bis 1,02 je Zeile)
    const py26 = by("2026", "PY"), ac25 = by("2025", "AC");
    assert.ok(Math.abs(py26 / ac25 - 1) < 0.01, `PY 2026 ${py26} / AC 2025 ${ac25}`);
    // Zeile für Zeile: PY(2026-03) / AC(2025-03) im Faktorbereich
    const ac = new Map(f.filter(r => ymOf(r.Datum) === "2025-03").map(r => [`${r.KontoID}|${r.KundeID}|${r.ProduktID}`, r.AC]));
    for (const r of f.filter(r => ymOf(r.Datum) === "2026-03").slice(0, 300)) {
        const base = ac.get(`${r.KontoID}|${r.KundeID}|${r.ProduktID}`);
        if (base > 50) { assert.ok(r.PY / base > 0.975 && r.PY / base < 1.025, `${r.PY} / ${base}`); }
    }
    // PL über dem Ist, aber nicht absurd; FC nahe PL im Rest des Jahres
    const pl25 = by("2025", "PL");
    assert.ok(pl25 / ac25 > 1.0 && pl25 / ac25 < 1.1, `PL/AC 2025 ${pl25 / ac25}`);
    const rest = r => ymOf(r.Datum) > "2026-08";
    const fcRest = by("2026", "FC", rest), plRest = by("2026", "PL", rest);
    assert.ok(fcRest / plRest > 0.96 && fcRest / plRest < 1.05, `FC/PL Rest ${fcRest / plRest}`);
    // Wachstum: Ist 2026 Jan bis Aug über dem Vorjahr
    const ytd = r => ymOf(r.Datum).slice(5) <= "08";
    const ac26 = by("2026", "AC", ytd), ac25ytd = by("2025", "AC", ytd);
    assert.ok(ac26 / ac25ytd > 0.97 && ac26 / ac25ytd < 1.15, `AC 2026/2025 ${ac26 / ac25ytd}`);
    // Abweichungen streuen: nicht alle Kunden unter oder über Plan
    const perCust = new Map();
    for (const r of f.filter(r => year(r.Datum) === "2025" && r.KontoID === "4000")) {
        const v = perCust.get(r.KundeID) ?? [0, 0];
        perCust.set(r.KundeID, [v[0] + r.AC, v[1] + r.PL]);
    }
    const over = [...perCust.values()].filter(([a, p]) => a > p).length;
    assert.ok(over >= 2 && over < perCust.size - 2, `über Plan: ${over} von ${perCust.size}`);
});
ok("Generator: Pareto (Top-20 % Kunden ≥ 50 % Umsatz), Preis × Menge = Umsatz, Saison, Kosten < Umsatz", () => {
    const f = rowsOf("Fakten");
    const byCust = new Map();
    for (const r of f) { if (r.Umsatz != null) { byCust.set(r.KundeID, (byCust.get(r.KundeID) ?? 0) + r.Umsatz); } }
    const sorted = [...byCust.values()].sort((a, b) => b - a);
    const top = sum(sorted.slice(0, Math.ceil(sorted.length * 0.2))) / sum(sorted);
    assert.ok(top >= 0.5, `Top-20 %: ${top}`);
    assert.ok(top < 0.95, `Top-20 % unplausibel hoch: ${top}`);
    const rev = f.filter(r => r.Umsatz != null);
    assert.ok(rev.length > 1000);
    assert.ok(rev.every(r => r.KontoID === "4000" && Math.abs(r.Menge * r.Preis - r.Umsatz) < 0.006 && r.AC === r.Umsatz), "Umsatz = Menge × Preis = AC");
    assert.ok(f.filter(r => r.KontoID !== "4000").every(r => r.Menge == null && r.Preis == null));
    // Saison: Monatssummen 2025 schwanken
    const m = new Map();
    for (const r of rev.filter(r => year(r.Datum) === "2025")) { m.set(ymOf(r.Datum), (m.get(ymOf(r.Datum)) ?? 0) + r.Umsatz); }
    const vals = [...m.values()];
    assert.ok(Math.max(...vals) / Math.min(...vals) > 1.15, "Saison zu flach");
    // Kosten (positiv mit SignConvention -1) unter dem Umsatz, Ergebnis positiv
    const konto = new Map(rowsOf("Konto").map(r => [r.KontoID, r.SignConvention]));
    const ac25 = f.filter(r => year(r.Datum) === "2025");
    const ebit = sum(ac25.map(r => r.AC * konto.get(r.KontoID))), umsatz = sum(ac25.filter(r => r.KontoID === "4000").map(r => r.AC));
    assert.ok(ac25.every(r => r.AC >= 0));
    assert.ok(ebit / umsatz > 0.02 && ebit / umsatz < 0.25, `Marge ${ebit / umsatz}`);
});
ok("Generator: Geschichten wirken (Mitglied mit Faktor 0,7 fällt gegen Plan ab)", () => {
    const ev = result.control.events;
    assert.equal(ev.length, 2);
    const down = ev.find(e => e.factor < 1);
    const f = rowsOf("Fakten").filter(r => r.KundeID === down.value && ymOf(r.Datum) >= down.from && ymOf(r.Datum) <= "2026-08" && r.KontoID === "4000");
    assert.ok(sum(f.map(r => r.AC)) / sum(f.map(r => r.PL)) < 0.85);
});
ok("Generator: Kontrollwerte (Zeilen, Summen, Jahre)", () => {
    const c = result.control;
    assert.equal(c.rows.Fakten, T("Fakten").rows.length);
    assert.equal(c.sums.Fakten.Umsatz, Math.round(sum(col("Fakten", "Umsatz")) * 100) / 100);
    assert.deepEqual(Object.keys(c.years.Fakten), ["2025", "2026"]);
    assert.ok(Math.abs(c.years.Fakten["2025"].AC + c.years.Fakten["2026"].AC - c.sums.Fakten.AC) < 0.05);
    assert.match(c.schema, /^sha256:[0-9a-f]{16}$/);
});

// ---- 4 · Ausgabe
const OUT = path.join(TMP, "out");
const files = writeOutput(OUT, result, SCHEMA, { profile });
ok("Ausgabe: Ordnerstruktur aus DESIGN.md, Kopfzeilen = sourceColumn, _Sandbox.csv, byte-gleich beim zweiten Mal", () => {
    for (const f of ["tables/kalender.csv", "tables/kunde.csv", "tables/kunde_vertreter.csv", "tables/fakten.csv", "data/fakten.json", "dataset.mjs", "control.json", "_Sandbox.csv"]) {
        assert.ok(files.includes(f), f);
    }
    assert.ok(!files.some(f => /kennzahl/i.test(f)));
    const head = fs.readFileSync(path.join(OUT, "tables", "kunde.csv"), "utf8").split("\n")[0];
    assert.equal(head, "KundeID,Kunde,Kanal,Kanal_Sort,Region,Land,Stadt,E_Mail");
    assert.match(fs.readFileSync(path.join(OUT, "tables", "fakten.csv"), "utf8").split("\n")[1], /^2025-01-01,4000,K\d{3},P\d{3},\d+\.0,\d+\.\d+,/, "Kommazahlen mit Dezimalstelle (Menge double → 73.0)");
    const marker = parseCsv(fs.readFileSync(path.join(OUT, "_Sandbox.csv"), "utf8"));
    assert.deepEqual(marker[0], ["Hinweis", "Seed", "Schema"]);
    assert.match(marker[1][0], /synthetisch/i);
    assert.equal(marker[1][1], "1882");
    const OUT2 = path.join(TMP, "out2");
    writeOutput(OUT2, generate(SCHEMA, profile), SCHEMA, { profile });
    for (const f of files) { assert.ok(fs.readFileSync(path.join(OUT, f)).equals(fs.readFileSync(path.join(OUT2, f))), `${f} nicht byte-gleich`); }
});
ok("Ausgabe: CSV korrekt gequotet und im Rundlauf gleich", () => {
    const rows = [["a,b", 'sag "hallo"', "zwei\nZeilen", null, true, 1.5, "2026-08-31T00:00:00", " Rand"]];
    const csv = toCsv(["A", "B", "C", "D", "E", "F", "G", "H"], rows, ["string", "string", "string", "string", "boolean", "double", "dateTime", "string"]);
    assert.equal(csv, 'A,B,C,D,E,F,G,H\n"a,b","sag ""hallo""","zwei\nZeilen",,true,1.5,2026-08-31," Rand"\n');
    assert.deepEqual(parseCsv(csv)[1], ["a,b", 'sag "hallo"', "zwei\nZeilen", "", "true", "1.5", "2026-08-31", " Rand"]);
    // ganze Faktentabelle: CSV = Daten
    const parsed = parseCsv(fs.readFileSync(path.join(OUT, "tables", "fakten.csv"), "utf8")).slice(1);
    const types = SCHEMA.tables.find(t => t.name === "Fakten").columns.filter(c => !c.calculated).map(c => c.dataType);
    assert.equal(parsed.length, T("Fakten").rows.length);
    T("Fakten").rows.forEach((r, i) => {
        const back = parsed[i].map((v, k) => (v === "" ? null : types[k] === "dateTime" ? `${v}T00:00:00` : ["double", "decimal", "int64"].includes(types[k]) ? Number(v) : v));
        assert.deepEqual(back, r, `Zeile ${i}`);
    });
    const kunde = parseCsv(fs.readFileSync(path.join(OUT, "tables", "kunde.csv"), "utf8")).slice(1);
    assert.deepEqual(kunde.map(r => r[1]), col("Kunde", "Kunde"));
});
ok("Ausgabe: dataset.mjs importierbar, Mini-DAX summiert eine Spalte wie control.json", async () => {
    const { model } = await import(pathToFileURL(path.join(OUT, "dataset.mjs")).href);
    assert.equal(model.fact, "Fakten");
    assert.deepEqual(Object.keys(model.tables), Object.keys(result.tables));
    assert.deepEqual(model.measures, {});
    assert.equal(model.relationships.length, 6);
    const e = createEngine({ ...model, measures: { U: "SUM ( 'Fakten'[Umsatz] )", H: "CALCULATE ( SUM ( 'Fakten'[AC] ), 'Kunde'[Kanal] = \"Handel\" )" } });
    const v = e.query(`EVALUATE SUMMARIZECOLUMNS("u", [U])`).rows[0][0];
    assert.ok(Math.abs(v - result.control.sums.Fakten.Umsatz) < 0.05, `${v} statt ${result.control.sums.Fakten.Umsatz}`);
    const byYear = e.query(`EVALUATE SUMMARIZECOLUMNS('Kalender'[Jahr], "u", [U]) ORDER BY 'Kalender'[Jahr]`).rows;
    assert.deepEqual(byYear.map(r => r[0]), [2025, 2026]);
    assert.ok(e.query(`EVALUATE SUMMARIZECOLUMNS("h", [H])`).rows[0][0] > 0);
    // mit Measures
    const OUT3 = path.join(TMP, "out3");
    writeOutput(OUT3, result, SCHEMA, { profile, measures: { "Umsatz AC": "SUM ( 'Fakten'[AC] )" } });
    const m3 = (await import(pathToFileURL(path.join(OUT3, "dataset.mjs")).href)).model;
    assert.deepEqual(m3.measures, { "Umsatz AC": "SUM ( 'Fakten'[AC] )" });
});

// ---- 5 · check
const MODEL = path.join(TMP, "Vertrieb.SemanticModel");
fs.mkdirSync(path.join(MODEL, "definition", "tables"), { recursive: true });
fs.writeFileSync(path.join(MODEL, "definition", "tables", "Fakten.tmdl"), [
    "table Fakten", "",
    "\tmeasure 'Umsatz AC' = SUM ( 'Fakten'[AC] )", "\t\tformatString: #,##0", "",
    "\tmeasure 'Umsatz PY' = SUM ( 'Fakten'[PY] )", "",
    "\tmeasure 'Umsatz PY bis Ist' = CALCULATE ( [Umsatz PY], 'Kalender'[Ist] = TRUE () )", "",
    "\tmeasure Absatz = SUM ( 'Fakten'[Menge] )", "",
    "\tmeasure 'Handel AC' = CALCULATE ( [Umsatz AC], 'Kunde'[Kanal] = \"Handel\" )", "",
    "\tmeasure 'Rohertrag AC' =", "\t\t\tCALCULATE ( [Umsatz AC], 'Konto'[L1] = \"Umsatz\" )", "\t\t\t- CALCULATE ( [Umsatz AC], 'Konto'[L1] = \"Materialaufwand\" )", "",
    "\tmeasure 'Umsatz VJ TI' = CALCULATE ( [Umsatz AC], SAMEPERIODLASTYEAR ( 'Kalender'[Datum] ) )", "",
    "\tmeasure 'Marge Summe' = SUM ( 'Fakten'[Marge Zeile] )", "",
].join("\n"));
ok("check: Sandbox ohne rote Befunde, Measures aus dem TMDL (leer gelb, nicht unterstützt info)", async () => {
    const r = await checkData({ schema: SCHEMA, dataDir: OUT });
    assert.equal(r.counts.red, 0, formatCheck(r));
    assert.equal(r.counts.yellow, 0, formatCheck(r));
    assert.equal(r.counts.tables, 7);
    assert.equal(r.counts.rows, sum(Object.values(result.control.rows)));
    const m = await checkData({ schema: SCHEMA, dataDir: OUT, modelDir: MODEL });
    assert.equal(m.counts.red, 0, formatCheck(m));
    assert.equal(m.counts.measures, 8);
    assert.equal(m.counts.measuresWithValue, 6, formatCheck(m));
    const info = m.findings.filter(f => f.level === "info").map(f => f.column).sort();
    assert.deepEqual(info, ["Marge Summe", "Umsatz VJ TI"]);
    const text = formatCheck(m);
    assert.match(text, /^dwg sandbox check · 7 Tabellen, [\d.]+ Zeilen, 8 Measures \(6 mit Wert\)/);
    assert.match(text, /info {2}Measure +\[Marge Summe\]: liest 'Fakten'\[Marge Zeile\], das die Sandbox nicht erzeugt/);
    assert.match(text, /Ergebnis: 0 rot, 0 gelb, 2 info\.$/);
    assert.match(formatCheck(m, { color: true }), /\x1b\[36minfo\x1b\[0m/);
});
ok("check: erkennt Waisen, Lücken, Typfehler, doppelte Schlüssel, fehlende Pflichtwerte, echte E-Mails und IBAN, leere und kaputte Measures", async () => {
    const BAD = path.join(TMP, "bad");
    fs.cpSync(OUT, BAD, { recursive: true });
    const edit = (file, fn) => { const p = path.join(BAD, "tables", file); const rows = parseCsv(fs.readFileSync(p, "utf8")); fn(rows); fs.writeFileSync(p, toCsv(rows[0], rows.slice(1))); };
    edit("kunde.csv", rows => {
        rows[1][7] = "max.mustermann@firma.de";
        rows[2][1] = "Konto DE89 3704 0044 0532 0130 00";
        rows[3][0] = rows[4][0];                     // doppelter Schlüssel
        for (const r of rows.slice(1)) { if (r[2] === "Online") { r[2] = "Handel"; } }
    });
    edit("kalender.csv", rows => { rows.splice(5, 1); rows[6][1] = "zwanzig"; });
    edit("fakten.csv", rows => { for (let i = 1; i <= 50; i++) { rows[i][2] = "K999"; } });
    fs.rmSync(path.join(BAD, "_Sandbox.csv"));
    fs.appendFileSync(path.join(MODEL, "definition", "tables", "Fakten.tmdl"),
        "\tmeasure 'Online AC' = CALCULATE ( [Umsatz AC], 'Kunde'[Kanal] = \"Online\" )\n\n\tmeasure Kaputt = SUM ( 'Fakten'[Gibt es nicht] )\n");
    const r = await checkData({ schema: SCHEMA, dataDir: BAD, modelDir: MODEL });
    const codes = new Set(r.findings.map(f => `${f.level} ${f.code}`));
    for (const c of ["red REAL_EMAIL", "red REAL_IBAN", "red KEY_DUP", "red DATE_GAP", "red TYPE", "red REQUIRED_MISSING", "yellow FK_ORPHAN", "yellow MARKER_MISSING", "yellow MEASURE_EMPTY", "red MEASURE_ERROR"]) {
        assert.ok(codes.has(c), `${c} fehlt:\n${formatCheck(r)}`);
    }
    assert.match(formatCheck(r), /'Kunde'\[Kanal\]: Werte fehlen, Measures bleiben leer: "Online"/);
    assert.match(formatCheck(r), /'Fakten'\[KundeID\] → 'Kunde'\[KundeID\]: [\d.]+ Zeilen \([\d,]+ %\) ohne Treffer \("K999"/);
    assert.equal(r.findings[0].level, "red");
    assert.ok(looksLikeIban("DE89 3704 0044 0532 0130 00") && !looksLikeIban("P001 2026"));
});

// ---- 6 · englisches Schema: Tageskalender, Szenario-Spalte, Parent-Child-Konten, Fakt ohne Szenario-Spalten
const EN = {
    schemaVersion: 1, source: { kind: "lakehouse", name: "en test" },
    tables: [
        { name: "Date", entity: "date", kind: "date", isDateTable: true, hidden: false, columns: [
            { name: "Date", sourceColumn: "Date", dataType: "dateTime", isKey: true, hidden: false, sortBy: null, calculated: false },
            { name: "Year", sourceColumn: "Year", dataType: "int64", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "MonthName", sourceColumn: "MonthName", dataType: "string", isKey: false, hidden: false, sortBy: "MonthNo", calculated: false },
            { name: "MonthNo", sourceColumn: "MonthNo", dataType: "int64", isKey: false, hidden: true, sortBy: null, calculated: false },
            { name: "Weekday", sourceColumn: "Weekday", dataType: "string", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "IsActual", sourceColumn: "IsActual", dataType: "boolean", isKey: false, hidden: false, sortBy: null, calculated: false },
        ] },
        { name: "Customer", entity: "customer", kind: "dimension", isDateTable: false, hidden: false, columns: [
            { name: "CustomerKey", sourceColumn: "CustomerKey", dataType: "int64", isKey: true, hidden: false, sortBy: null, calculated: false },
            { name: "CustomerName", sourceColumn: "CustomerName", dataType: "string", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "Country", sourceColumn: "Country", dataType: "string", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "Segment", sourceColumn: "Segment", dataType: "string", isKey: false, hidden: false, sortBy: null, calculated: false },
        ] },
        { name: "Account", entity: "account", kind: "dimension", isDateTable: false, hidden: false, columns: [
            { name: "AccountKey", sourceColumn: "AccountKey", dataType: "int64", isKey: true, hidden: false, sortBy: null, calculated: false },
            { name: "ParentKey", sourceColumn: "ParentKey", dataType: "int64", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "Account", sourceColumn: "Account", dataType: "string", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "Level1", sourceColumn: "Level1", dataType: "string", isKey: false, hidden: false, sortBy: null, calculated: false },
        ] },
        { name: "Finance", entity: "finance", kind: "fact", isDateTable: false, hidden: false, columns: [
            { name: "Date", sourceColumn: "Date", dataType: "dateTime", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "CustomerKey", sourceColumn: "CustomerKey", dataType: "int64", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "AccountKey", sourceColumn: "AccountKey", dataType: "int64", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "Scenario", sourceColumn: "Scenario", dataType: "string", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "Amount", sourceColumn: "Amount", dataType: "decimal", isKey: false, hidden: false, sortBy: null, calculated: false },
        ] },
        { name: "Orders", entity: "orders", kind: "fact", isDateTable: false, hidden: false, columns: [
            { name: "OrderDate", sourceColumn: "OrderDate", dataType: "dateTime", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "ShipDate", sourceColumn: "ShipDate", dataType: "dateTime", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "CustomerKey", sourceColumn: "CustomerKey", dataType: "int64", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "Quantity", sourceColumn: "Quantity", dataType: "int64", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "Sales Amount", sourceColumn: "SalesAmount", dataType: "double", isKey: false, hidden: false, sortBy: null, calculated: false },
            { name: "Discount %", sourceColumn: "DiscountPct", dataType: "double", isKey: false, hidden: false, sortBy: null, calculated: false },
        ] },
    ],
    relationships: [
        { from: ["Finance", "Date"], to: ["Date", "Date"], cardinality: "manyToOne", active: true, inferred: true },
        { from: ["Finance", "CustomerKey"], to: ["Customer", "CustomerKey"], cardinality: "manyToOne", active: true, inferred: true },
        { from: ["Finance", "AccountKey"], to: ["Account", "AccountKey"], cardinality: "manyToOne", active: true, inferred: true },
        { from: ["Orders", "OrderDate"], to: ["Date", "Date"], cardinality: "manyToOne", active: true, inferred: true },
        { from: ["Orders", "ShipDate"], to: ["Date", "Date"], cardinality: "manyToOne", active: false, inferred: true },
        { from: ["Orders", "CustomerKey"], to: ["Customer", "CustomerKey"], cardinality: "manyToOne", active: true, inferred: true },
    ],
    measures: [],
    usage: { aggregated: [], requiredValues: [{ table: "Finance", column: "Scenario", values: ["Actual", "Budget", "Forecast"] }, { table: "Account", column: "Level1", values: ["Revenue", "Cost of goods sold"] }], filteredBool: [] },
};
ok("Englisch: Tageskalender, Szenario-Spalte, Parent-Child-Konten (Kosten negativ), Ist-Fakt nur bis actualTo, check ohne Rot", async () => {
    const p = proposeProfile(EN, { from: "2026-01", to: "2026-06", actualTo: "2026-04", seed: 5, rows: { Orders: 3000 } });
    assert.equal(p.profile.locale, "en");
    assert.equal(p.profile.tables.Date.grain, "day");
    assert.equal(p.profile.tables.Finance.columns.Scenario.scenarioAxis, true);
    assert.equal(p.profile.tables.Account.structure, "pnl");
    assert.equal(p.profile.tables.Account.costSign, "negative");
    assert.deepEqual(p.profile.tables.Account.columns.ParentKey, { role: "level", parent: true });
    assert.equal(p.profile.tables.Orders.columns.ShipDate.offset.length, 2);
    assert.equal(p.profile.tables.Orders.columns["Discount %"].role, "percent");
    const r = generate(EN, p.profile);
    const d = r.tables.Date;
    assert.equal(d.rows.length, 181);
    assert.deepEqual(d.rows[0], ["2026-01-01T00:00:00", 2026, "Jan", 1, "Thu", true]);
    const acct = r.tables.Account.rows;
    const parents = new Set(acct.filter(a => a[1] == null).map(a => a[0]));
    assert.ok(acct.filter(a => a[1] != null).every(a => parents.has(a[1])));
    assert.ok(acct.some(a => a[3] === "Cost of goods sold"));
    const fin = r.tables.Finance.rows;
    const scen = new Set(fin.map(x => x[3]));
    assert.deepEqual([...scen].sort(), ["Actual", "Budget", "Forecast"], "Szenarien aus den Pflichtwerten");
    assert.ok(fin.filter(x => x[3] === "Actual").every(x => x[0].slice(0, 7) <= "2026-04"));
    const leafSign = new Map(acct.map(a => [a[0], a[3]]));
    const cost = fin.filter(x => x[3] === "Actual" && leafSign.get(x[2]) !== "Revenue");
    assert.ok(cost.length && cost.every(x => x[4] <= 0), "Kosten negativ ohne Vorzeichenspalte");
    const orders = r.tables.Orders;
    assert.ok(orders.rows.every(o => o[0].slice(0, 7) <= "2026-04" && o[1] >= o[0] && o[1] <= "2026-06-30T00:00:00"));
    assert.ok(orders.rows.every(o => Number.isInteger(o[3]) && o[5] >= 0 && o[5] <= 1));
    const out = path.join(TMP, "en");
    writeOutput(out, r, EN, { profile: p.profile });
    assert.ok(fs.existsSync(path.join(out, "tables", "finance.csv")));
    assert.match(fs.readFileSync(path.join(out, "_Sandbox.csv"), "utf8"), /Synthetic data/);
    const c = await checkData({ schema: EN, dataDir: out });
    assert.equal(c.counts.red, 0, formatCheck(c));
});
ok("Profil von Hand gekürzt: fehlende Spalten und Tabellen kommen aus dem Vorschlag (mit Notiz)", () => {
    const small = structuredClone(profile);
    delete small.tables.Vertreter;
    delete small.tables.Kunde.columns.Region;
    small.tables.Kunde.columns.Kanal = { role: "category", values: ["Handel", "Online", "Großhandel"], weights: [0.5, 0.3, 0.2] };
    const r = generate(SCHEMA, small);
    assert.equal(r.tables.Vertreter.rows.length, 12);
    assert.ok(r.tables.Kunde.rows.every(x => ["Handel", "Online", "Großhandel"].includes(x[2])));
    assert.ok(r.control.notes.some(s => /'Vertreter': nicht im Profil/.test(s)));
    assert.ok(r.control.notes.some(s => /'Kunde'\[Region\]: nicht im Profil/.test(s)));
});

// ---- 7 · Rechenwerke: GuV-Kontenstruktur nach Spaltenvertrag, Bilanz, Kapitalfluss, Liquidität, Rendite (Fixture finance.schema.json)
const FIN = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "finance.schema.json"), "utf8"));
const FOPTS = { from: "2025-01", to: "2026-12", actualTo: "2026-08", seed: 4711 };
const fp = proposeProfile(FIN, FOPTS);
const fr = generate(FIN, fp.profile);
const frows = (r, name) => { const t = r.tables[name]; return t.rows.map(x => Object.fromEntries(t.columns.map((c, i) => [c, x[i]]))); };
const SCN = ["AC", "PY", "PL", "FC"];
/** Wert je Monat, Konto und Szenario einer Rechenwerk-Faktentabelle */
const byMonth = (r, name, key = "KontoID") => {
    const m = new Map();
    for (const x of frows(r, name)) { m.set(`${ymOf(x.Datum)}|${x[key]}`, x); }
    return (ym, k, s) => m.get(`${ym}|${k}`)?.[s] ?? null;
};
const prevYm = ym => { const [y, m] = ym.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
const finMonths = months("2025-01", "2026-12");
const leafIds = (r, dim, l1) => frows(r, dim).filter(x => x.L1 === l1 && x.RowType === "Account stock").map(x => x.KontoID);

ok("Rechenwerke: Profil erkennt GuV, Bilanz, Kapitalfluss, Rendite, Liquidität, Stichtag und Jahresraster", () => {
    const tb = fp.profile.tables;
    assert.deepEqual(["Konto", "Bilanzkonto", "Cashflowkonto", "Renditekonto", "Liquiditaetsart"].map(n => tb[n].structure),
        ["pnl", "balance", "cashflow", "roi", "liquidity"]);
    assert.deepEqual(["Bilanz", "Cashflow", "Rendite", "Liquiditaet"].map(n => tb[n].statement), ["balance", "cashflow", "roi", "liquidity"]);
    assert.equal(tb.Fakten.statement, undefined);
    assert.deepEqual(tb.Bilanz.columns.Stichtag, { role: "datepart", part: "isClosing" });
    assert.deepEqual(tb.Rendite.grain, ["Jahr", "KontoID"]);
    assert.equal(tb.Rendite.columns.Jahr.part, "year");
    assert.equal(tb.Liquiditaetsart.columns.Fluss.attr, "flow");
    assert.equal(tb.Konto.columns.FormulaDef.attr, "formula");
    assert.equal(tb.Konto.columns.SortOrder.attr, "sortOrder");
    assert.ok(fp.notes.some(s => /'Bilanz': Werte aus der Finanzsimulation .*Aktiva = Passiva/.test(s)));
});
ok("Rechenwerke: GuV-Konten nach Spaltenvertrag (SortOrder, ParentID, L1/L2, Formeln, Vorzeichen-Trio, Brückentyp)", () => {
    const k = frows(fr, "Konto");
    const so = k.map(x => x.SortOrder);
    assert.ok(so.every((v, i) => i === 0 || v > so[i - 1]), "SortOrder eindeutig und aufsteigend in Zeilenfolge");
    const byId = new Map(k.map(x => [x.KontoID, x]));
    const subs = k.filter(x => x.RowType === "Subtotal"), accs = k.filter(x => x.RowType === "Account");
    assert.ok(subs.length >= 4 && accs.length > subs.length);
    // Zwischensummen nur für Parent-Child, im Ebenenmodus übersprungen (L1 leer)
    assert.ok(subs.every(x => x.L1 == null && x.L2 == null && x.ParentID == null && x.SignConvention === 1));
    assert.ok(accs.every(x => byId.get(x.ParentID)?.RowType === "Subtotal" && byId.get(x.ParentID).Konto === x.L1 && x.L2 === x.Konto));
    // sortBy eindeutig: je L1 eine L1 Sort, je L2 eine SortOrder
    for (const [a, b] of [["L1", "L1 Sort"], ["L2", "SortOrder"]]) {
        const m = new Map();
        for (const x of k.filter(x => x[a] != null)) { assert.ok(!m.has(x[a]) || m.get(x[a]) === x[b], `${a} '${x[a]}' mit zwei Sortwerten`); m.set(x[a], x[b]); }
    }
    assert.equal(new Set(k.filter(x => x.L1 == null).map(x => x["L1 Sort"])).size, 1, "leere L1 mit einer L1 Sort");
    // Formeln und KPIs: Name in L1, Verweise lösen auf frühere Zeilen auf
    const calc = k.filter(x => x.RowType === "Formula" || x.RowType === "KPI");
    assert.deepEqual(calc.filter(x => x.RowType === "Formula").map(x => x.Konto), ["Rohertrag", "EBITDA", "EBIT"]);
    for (const x of calc) {
        assert.equal(x.L1, x.Konto);
        const refs = [...x.FormulaDef.matchAll(/\[([^\]]+)\]/g)].map(m => m[1]);
        assert.ok(refs.length >= 2, x.FormulaDef);
        for (const r of refs) {
            const hit = k.filter(y => y.KontoID === r || y.Konto === r);
            assert.equal(hit.length, 1, `Verweis [${r}] nicht eindeutig`);
            assert.ok(hit[0].SortOrder < x.SortOrder, `Verweis [${r}] nach ${x.Konto}`);
        }
        if (x.RowType === "KPI") { assert.match(x.FormulaDef, /^\[[^\]]+\] \/ \[Umsatzerlöse\]$/); }
    }
    // Vorzeichen-Trio: Erlöse +1/false, Erlösminderungen −1/false, Kosten −1/true, nie −1 mit VarianceInvert
    for (const x of accs) {
        const cost = x.Bereich === "Kosten";
        assert.equal(x.DisplayInvert, String(cost), x.Konto);
        assert.equal(x.Brückentyp, cost ? "delta" : "sum", x.Konto);
        if (cost) { assert.equal(x.SignConvention, -1, x.Konto); }
    }
    assert.ok(k.every(x => !(x.SignConvention === -1 && x.VarianceInvert === "true")));
    assert.ok(subs.every(x => x.DisplayInvert === String(byId.get(accs.find(a => a.ParentID === x.KontoID).KontoID).DisplayInvert === "true")));
    // Pflichtwerte
    for (const v of ["Umsatzerlöse", "Materialaufwand"]) { assert.ok(k.some(x => x.L1 === v), v); }
    assert.ok(k.some(x => x.Bereich === "Kosten"));
    // Treppe: EBIT aus den Formeln = Summe aller Konten mit Vorzeichen
    const f = frows(fr, "Fakten").filter(x => x.AC != null);
    const blockVal = new Map();
    for (const x of f) { const a = byId.get(x.KontoID); blockVal.set(a.L1, (blockVal.get(a.L1) ?? 0) + x.AC * a.SignConvention); }
    const val = new Map(blockVal);
    for (const x of calc.filter(x => x.RowType === "Formula")) {
        val.set(x.Konto, [...x.FormulaDef.matchAll(/\[([^\]]+)\]/g)].reduce((s, m) => s + val.get(m[1]), 0));
    }
    const all = f.reduce((s, x) => s + x.AC * byId.get(x.KontoID).SignConvention, 0);
    assert.ok(Math.abs(val.get("EBIT") - all) < 0.01 && all > 0, `EBIT ${val.get("EBIT")} vs ${all}`);
    assert.ok(val.get("Rohertrag") > val.get("EBITDA") && val.get("EBITDA") > val.get("EBIT"));
});
ok("Rechenwerke: Bilanz ausgeglichen je Monat und Szenario, AC nur bis actualTo, Stichtag, PY = Vorjahres-Ist", () => {
    const v = byMonth(fr, "Bilanz");
    const akt = leafIds(fr, "Bilanzkonto", "Aktiva"), pas = leafIds(fr, "Bilanzkonto", "Passiva");
    assert.deepEqual(akt, ["A-SACH", "A-VORR", "A-FORD", "A-KASSE"]);
    assert.equal(pas.length, 4);
    for (const ym of finMonths) {
        for (const s of SCN) {
            const a = akt.map(k => v(ym, k, s)), p = pas.map(k => v(ym, k, s));
            if (s === "AC" && ym > "2026-08") { assert.ok([...a, ...p].every(x => x == null), `AC ${ym}`); continue; }
            assert.ok([...a, ...p].every(x => Number.isInteger(x)), `${s} ${ym} ganzzahlig`);
            assert.equal(sum(a), sum(p), `Aktiva ≠ Passiva ${s} ${ym}`);
            assert.ok(v(ym, "A-KASSE", s) > 0 && v(ym, "P-EK", s) > 0, `${s} ${ym}`);
        }
        if (ym <= "2026-08") { assert.equal(v(ym, "A-KASSE", "FC"), v(ym, "A-KASSE", "AC")); }
        if (ym >= "2026-01") { for (const k of akt) { assert.equal(v(ym, k, "PY"), v(`2025${ym.slice(4)}`, k, "AC")); } }
    }
    const b = frows(fr, "Bilanz");
    assert.ok(!b.some(x => x.KontoID === "K-EKQ"), "KPI-Zeile ohne Fakten");
    assert.deepEqual([...new Set(b.filter(x => x.Stichtag).map(x => ymOf(x.Datum)))], ["2025-12", "2026-08"]);
    const ekq = frows(fr, "Bilanzkonto").find(x => x.RowType === "KPI");
    assert.equal(ekq.FormulaDef, "[Eigenkapital] / [Passiva]");
    const q = v("2026-08", "P-EK", "AC") / sum(pas.map(k => v("2026-08", k, "AC")));
    assert.ok(q > 0.2 && q < 0.7, `Eigenkapitalquote ${q}`);
});
ok("Rechenwerke: Kapitalfluss Anfangsbestand + Flüsse = Kasse der Bilanz, Anfangsbestand = Kasse des Vormonats", () => {
    const cf = byMonth(fr, "Cashflow"), b = byMonth(fr, "Bilanz");
    const dim = frows(fr, "Cashflowkonto");
    const flows = dim.filter(x => x.RowType === "Account").map(x => x.KontoID);
    assert.deepEqual(dim.find(x => x.KontoID === "CF-END").FormulaDef,
        "[Anfangsbestand Zahlungsmittel] + [Operativer Cashflow] + [Investiver Cashflow] + [Finanzierungs-Cashflow]");
    assert.ok(!frows(fr, "Cashflow").some(x => x.KontoID === "CF-END"), "Endbestand nur als Formel");
    for (const ym of finMonths) {
        for (const s of SCN) {
            const end = b(ym, "A-KASSE", s);
            if (end == null) { assert.equal(cf(ym, "CF-ANF", s), null); continue; }
            assert.equal(cf(ym, "CF-ANF", s) + sum(flows.map(k => cf(ym, k, s))), end, `${s} ${ym}`);
            // PL startet jedes Jahr vom Stand des Vorjahres (Ist oder Forecast)
            const p = prevYm(ym);
            if (p >= "2025-01" && (s !== "PL" || p.slice(0, 4) === ym.slice(0, 4))) { assert.equal(cf(ym, "CF-ANF", s), b(p, "A-KASSE", s), `ANF ${s} ${ym}`); }
        }
    }
    assert.ok(finMonths.filter(ym => ym <= "2026-08").some(ym => cf(ym, "CF-INV", "AC") < 0) && finMonths.some(ym => cf(ym, "CF-AUF", "AC") > 0));
    assert.ok(finMonths.every(ym => cf(ym, "CF-DIV", "PL") <= 0 && cf(ym, "CF-TIL", "PL") <= 0));
});
ok("Rechenwerke: Liquidität (Kasse = Bilanz, Zufluss ≥ 0, Abfluss ≤ 0, Änderung = Summe der Flüsse)", () => {
    const l = byMonth(fr, "Liquiditaet", "ArtID"), b = byMonth(fr, "Bilanz");
    const arts = frows(fr, "Liquiditaetsart");
    assert.deepEqual(arts.map(x => x.Fluss), [null, "outflow", "inflow", "outflow", "stock"]);
    const flows = arts.filter(x => x.Fluss !== "stock").map(x => x.ArtID);
    for (const ym of finMonths) {
        for (const s of SCN) {
            assert.equal(l(ym, "L-KASSE", s), b(ym, "A-KASSE", s), `${s} ${ym}`);
            for (const a of arts) {
                const x = l(ym, a.ArtID, s);
                if (x == null) { continue; }
                if (a.Fluss === "inflow") { assert.ok(x >= 0, `${a.ArtID} ${s} ${ym}`); }
                if (a.Fluss === "outflow") { assert.ok(x <= 0, `${a.ArtID} ${s} ${ym}`); }
            }
        }
        const p = prevYm(ym);
        if (p >= "2025-01" && ym <= "2026-08") { assert.equal(l(ym, "L-KASSE", "AC") - l(p, "L-KASSE", "AC"), sum(flows.map(k => l(ym, k, "AC"))), ym); }
    }
});
ok("Rechenwerke: Rendite je Jahr (AC nur für geschlossene Jahre, PY = Vorjahr, EBIT und Umsatz wie GuV, Kapital = Aktiva)", () => {
    const r = frows(fr, "Rendite");
    const v = (y, k, s) => r.find(x => x.Jahr === y && x.KontoID === k)?.[s] ?? null;
    assert.deepEqual([...new Set(r.map(x => x.KontoID))], ["R-EBIT", "R-UMS", "R-KAP"]);
    for (const k of ["R-EBIT", "R-UMS", "R-KAP"]) {
        assert.ok(v(2025, k, "AC") > 0 && v(2026, k, "AC") == null, k);
        assert.equal(v(2026, k, "PY"), v(2025, k, "AC"), k);
        assert.ok(v(2025, k, "PY") > 0 && v(2026, k, "PL") > 0 && v(2026, k, "FC") > 0, k);
    }
    const dim = frows(fr, "Renditekonto");
    assert.equal(dim.find(x => x.KontoID === "R-ROI").FormulaDef, "[Umsatzrendite] * [Kapitalumschlag]");
    assert.equal(dim.find(x => x.KontoID === "R-KU").RowType, "KPI factor");
    // GuV 2025 aus den Fakten (Ganzzahl-Rundung der Simulation je Monat)
    const k = new Map(frows(fr, "Konto").map(x => [x.KontoID, x]));
    const f = frows(fr, "Fakten").filter(x => year(x.Datum) === "2025");
    const ebit = f.reduce((s, x) => s + x.AC * k.get(x.KontoID).SignConvention, 0);
    const rev = f.filter(x => k.get(x.KontoID).L1 === "Umsatzerlöse").reduce((s, x) => s + x.AC * k.get(x.KontoID).SignConvention, 0);
    assert.ok(Math.abs(v(2025, "R-EBIT", "AC") - ebit) <= 12, `EBIT ${v(2025, "R-EBIT", "AC")} vs ${ebit}`);
    assert.ok(Math.abs(v(2025, "R-UMS", "AC") - rev) <= 12, `Umsatz ${v(2025, "R-UMS", "AC")} vs ${rev}`);
    const b = byMonth(fr, "Bilanz");
    assert.equal(v(2025, "R-KAP", "AC"), sum(leafIds(fr, "Bilanzkonto", "Aktiva").map(a => b("2025-12", a, "AC"))));
});
ok("Rechenwerke: deterministisch, anderer Seed anders, check ohne Rot und Gelb", async () => {
    const again = generate(FIN, proposeProfile(FIN, FOPTS).profile);
    for (const n of ["Konto", "Bilanz", "Cashflow", "Liquiditaet", "Rendite"]) { assert.deepEqual(again.tables[n], fr.tables[n], n); }
    const other = generate(FIN, proposeProfile(FIN, { ...FOPTS, seed: 4712 }).profile);
    assert.notDeepEqual(other.tables.Bilanz.rows, fr.tables.Bilanz.rows);
    const out = path.join(TMP, "finance");
    writeOutput(out, fr, FIN, { profile: fp.profile });
    const c = await checkData({ schema: FIN, dataDir: out });
    assert.equal(c.counts.red, 0, formatCheck(c));
    assert.equal(c.counts.yellow, 0, formatCheck(c));
});
ok("Rechenwerke ohne GuV-Fakten: synthetische Treiber, Bilanz trotzdem ausgeglichen", () => {
    const s = structuredClone(FIN);
    s.tables = s.tables.filter(t => !["Konto", "Fakten"].includes(t.name));
    s.relationships = s.relationships.filter(r => ![r.from[0], r.to[0]].some(n => ["Konto", "Fakten"].includes(n)));
    delete s.usage?.requiredValues?.Konto;
    const r = generate(s, proposeProfile(s, FOPTS).profile);
    const v = byMonth(r, "Bilanz");
    const akt = leafIds(r, "Bilanzkonto", "Aktiva"), pas = leafIds(r, "Bilanzkonto", "Passiva");
    for (const ym of finMonths.filter(ym => ym <= "2026-08")) { assert.equal(sum(akt.map(k => v(ym, k, "AC"))), sum(pas.map(k => v(ym, k, "AC"))), ym); }
    assert.ok(frows(r, "Rendite").find(x => x.Jahr === 2025 && x.KontoID === "R-EBIT").AC > 0);
});

// ---- 8 · neverGenerateFrom, Prüfsummen, Spalten ohne CSV-Form
ok("neverGenerateFrom: Spalte leer, auch wenn das Profil Werte vorgibt; Schlüssel ohne vorgegebene Werte; Notizen", () => {
    const p = JSON.parse(JSON.stringify(profile));
    p.tables.Kunde.columns.Kanal = { role: "category", values: ["Handel", "Online"] };
    p.tables.Kunde.columns.KundeID = { role: "key", values: ["K-100234", "K-100235"] };
    const g = generate(SCHEMA, p, { never: ["kunde[kanal]", "'Kunde'[KundeID]"] });
    const t = g.tables.Kunde;
    assert.ok(t.rows.every(r => r[t.columns.indexOf("Kanal")] == null), "Kanal leer");
    const keys = t.rows.map(r => r[t.columns.indexOf("KundeID")]);
    assert.ok(keys.every(k => k && !String(k).startsWith("K-1002")), "Schlüssel synthetisch");
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(g.control.notes.some(x => /neverGenerateFrom 'Kunde'\[Kanal\]: bleibt leer/.test(x)));
    assert.ok(g.control.notes.some(x => /neverGenerateFrom 'Kunde'\[KundeID\]: Schlüssel, bleibt synthetisch erzeugt \(vorgegebene Werte entfernt\)/.test(x)));
    assert.throws(() => generate(SCHEMA, p, { never: "'Kunde'[Kanal]" }), /Liste erwartet/);
    assert.throws(() => generate(SCHEMA, p, { never: ["'Kunde'[Gibtsnicht]"] }), /gibt es in 'Kunde' nicht/);
});
ok("neverGenerateFrom: dataset.mjs ohne Kommentare und ohne Literale gesperrter Spalten; control.json mit Prüfsummen; Kennzeichnung ehrlich", async () => {
    const out = path.join(TMP, "never");
    const never = ["'Kunde'[Kanal]"];
    const g = generate(SCHEMA, profile, { never });
    const written = writeOutput(out, g, SCHEMA, { profile, never, measures: {
        "Handel AC": "CALCULATE ( SUM ( 'Fakten'[AC] ), 'Kunde'[Kanal] = \"Handel\" ) // Großkunde Brauhaus",
        "Umsatz Konto": "/* nur L1 */ CALCULATE ( SUM ( 'Fakten'[AC] ), 'Konto'[L1] = \"Umsatz\" )",
    } });
    const ds = fs.readFileSync(path.join(out, "dataset.mjs"), "utf8");
    assert.ok(!/Handel"|Brauhaus|nur L1/.test(ds), ds);
    assert.match(ds, /'Kunde'\[Kanal\] = \\"gesperrt\\"/);
    assert.match(ds, /'Konto'\[L1\] = \\"Umsatz\\"/, "nicht gesperrte Literale bleiben");
    assert.match(ds, /Pflichtwerte aus DAX sind Metadaten des Modells/);
    const control = JSON.parse(fs.readFileSync(path.join(out, "control.json"), "utf8"));
    assert.equal(control.hinweis, SANDBOX_HINT.de);
    const csvs = written.filter(f => f.startsWith("tables/") || f === "_Sandbox.csv");
    assert.deepEqual(Object.keys(control.files).sort(), csvs.sort());
    for (const f of csvs) { assert.equal(control.files[f], `sha256:${crypto.createHash("sha256").update(fs.readFileSync(path.join(out, f))).digest("hex")}`, f); }
    assert.equal(parseCsv(fs.readFileSync(path.join(out, "_Sandbox.csv"), "utf8"))[1][0], SANDBOX_HINT.de);
    const { model } = await import(pathToFileURL(path.join(out, "dataset.mjs")).href);
    assert.equal(model.measures["Handel AC"], "CALCULATE ( SUM ( 'Fakten'[AC] ), 'Kunde'[Kanal] = \"gesperrt\" )");
});
ok("check mit neverGenerateFrom: Schema mit Pflichtwerten rot, Werte aus Pflichtwerten oder Modell rot, gefüllt gelb", async () => {
    const never = ["'Kunde'[Kanal]"];
    const out = path.join(TMP, "never2");
    const filtered = applyNeverToSchema(SCHEMA, never).schema;
    writeOutput(out, generate(filtered, profile, { never }), filtered, { profile, never });
    const good = await checkData({ schema: filtered, dataDir: out, never });
    assert.ok(!good.findings.some(f => /^NEVER_/.test(f.code)), formatCheck(good));
    assert.equal(good.counts.red, 0, formatCheck(good));
    const raw = await checkData({ schema: SCHEMA, dataDir: out, never });
    assert.ok(raw.findings.some(f => f.level === "red" && f.code === "NEVER_SCHEMA"), formatCheck(raw));
    // von Hand gefüllt: Wert aus den Pflichtwerten bzw. aus dem Modell
    const p = path.join(out, "tables", "kunde.csv");
    const rows = parseCsv(fs.readFileSync(p, "utf8"));
    const k = rows[0].indexOf("Kanal");
    rows.slice(1).forEach((r, i) => { r[k] = i % 2 ? "Handel" : "Sonstige"; });
    fs.writeFileSync(p, toCsv(rows[0], rows.slice(1)));
    const leak = await checkData({ schema: SCHEMA, dataDir: out, never });
    assert.ok(leak.findings.some(f => f.level === "red" && f.code === "NEVER_VALUES" && /1 Wert aus den Pflichtwerten/.test(f.text)), formatCheck(leak));
    assert.ok(leak.findings.some(f => f.level === "yellow" && f.code === "NEVER_FILLED"));
    assert.ok(!formatCheck(leak).includes("Handel\""), "Werte nicht im Bericht");
    const viaModel = await checkData({ schema: filtered, dataDir: out, modelDir: MODEL, never });
    assert.ok(viaModel.findings.some(f => f.level === "red" && f.code === "NEVER_VALUES" && /aus dem Modell/.test(f.text)), formatCheck(viaModel));
});
ok("Spalten ohne CSV-Form (unsupported): nicht erzeugt, nicht in der CSV, check ohne Befund", async () => {
    const s = JSON.parse(JSON.stringify(SCHEMA));
    s.tables.find(t => t.name === "Kunde").columns.push({ name: "Tags", sourceColumn: "Tags", dataType: "string", isKey: false, hidden: false, sortBy: null, calculated: false, unsupported: "array" });
    const { profile: p, notes: pn } = proposeProfile(s, OPTS);
    assert.ok(!p.tables.Kunde.columns.Tags);
    assert.ok(pn.some(x => /'Kunde'\[Tags\] hat den Typ array: wird nicht erzeugt/.test(x)));
    const g = generate(s, p);
    assert.ok(!g.tables.Kunde.columns.includes("Tags"));
    assert.ok(g.control.calculatedColumns.some(c => c.column === "Tags" && c.reason === "Typ array"));
    const out = path.join(TMP, "unsupported");
    writeOutput(out, g, s, { profile: p });
    const r = await checkData({ schema: s, dataDir: out });
    assert.equal(r.counts.red, 0, formatCheck(r));
    assert.ok(!r.findings.some(f => /Tags/.test(f.text)), formatCheck(r));
});

for (const [label, fn] of pending) {
    try { await fn(); n++; console.log(`  ok   ${label}`); }
    catch (e) { failed++; console.log(`  FEHL ${label}\n       ${String(e.stack ?? e.message).split("\n").slice(0, 8).join("\n       ")}`); process.exitCode = 1; }
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(failed ? `\nSandbox: ${failed} Fehler` : `\nSandbox: ${n}/${n} grün`);
