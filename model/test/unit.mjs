// dwg model check und scaffold ohne te, an synthetischen Fixtures und den Demo-Modellen:
//   1. TMDL-Leser: Tabellen, Schalter, Calculation Group, mehrzeilige Ausdrücke, Speichermodus, Beziehungen
//   2. Namen → Szenario-Plätze, Familien, Szenario-Tausch im Ausdruck
//   3. Kontenplan (CSV) → P&L-Spalten, Ebenen aus ParentID, Sortierung je Ebene, M und CSV
//   4. model check: Unvollstaendig (gelb und rot), Vollstaendig (alles grün), mit Spec, Showcase und Demo-Modell
//   5. scaffold-Plan: Zeitintelligenz, Tausch, bis Ist, Gesamtjahr, Sortierung, Kennzahl-Gruppe, Kontentabelle,
//      Direct Lake (CSV statt Tabelle), ohne Datumstabelle (zweite te-Phase), C#-Skript
//   6. Kommandozeile: Exit-Codes, --json, --plan schreibt nichts
//
//   node model/test/unit.mjs          (--apply mit te: node model/test/apply.mjs)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readModelTree, parseTmdl } from "../lib/read.mjs";
import { slotOf, families, dateTableOf, accountTables, kpiDimensions } from "../lib/analyze.mjs";
import { normalizeAccounts, parseCsv, toM, toCsv } from "../lib/accounts.mjs";
import { modelCheck, formatModelCheck } from "../lib/check.mjs";
import { planScaffold, swapScenario } from "../lib/plan.mjs";
import { toScripts, formatPlan } from "../lib/apply.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const FIX = path.join(HERE, "fixtures");
const UNV = path.join(FIX, "Unvollstaendig.SemanticModel");
const VOLL = path.join(FIX, "Vollstaendig.SemanticModel");
const CSV = path.join(FIX, "kontenplan.csv");
const SHOW = path.join(ROOT, "examples", "showcase", "ZlatyLev Showcase.SemanticModel");
const DEMO = path.join(ROOT, "examples", "ChartKitchen byDatenWG Demo.SemanticModel");

let n = 0, failed = 0;
const pending = [];
const ok = (label, fn) => pending.push([label, fn]);

// ---- 1 · Leser
ok("Leser: Fixture Unvollstaendig (Tabellen, Spalten, Measures, Beziehungen, Import)", () => {
    const m = readModelTree(UNV);
    assert.deepEqual([...m.tables.keys()].sort(), ["Fakten", "Kalender", "Sparte"]);
    assert.equal(m.culture, "de-DE");
    assert.equal(m.directLake, false);
    assert.equal(m.discourageImplicitMeasures, false);
    assert.equal(m.tables.get("Fakten").measures.get("Umsatz AC").expr, "SUM ( 'Fakten'[AC] )");
    assert.equal(m.tables.get("Fakten").measures.get("Umsatz AC").formatString, "#,##0");
    assert.equal(m.tables.get("Fakten").measures.get("Umsatz AC").description, "Umsatz Ist, Synthetik für dwg model check.");
    assert.equal(m.tables.get("Sparte").columns.get("Sparte").isKey, true);
    assert.equal(m.tables.get("Sparte").columns.get("Sparte").sortBy, null);
    assert.equal(m.tables.get("Kalender").mode, "import");
    assert.deepEqual(m.relationships.map(r => [r.from.join("."), r.to.join(".")]), [["Fakten.Datum", "Kalender.Datum"], ["Fakten.Sparte", "Sparte.Sparte"]]);
});
ok("Leser: Fixture Vollstaendig (Calculation Group mit mehrzeiligen Elementen, Sortierspalten, markiert)", () => {
    const m = readModelTree(VOLL);
    const cg = m.tables.get("Kennzahl").calculationGroup;
    assert.deepEqual(cg.items.map(i => i.name), ["Umsatz", "Kosten"]);
    assert.match(cg.items[0].expr, /^SWITCH \(\n\s*TRUE \(\),\n\s*ISSELECTEDMEASURE \( \[Kennzahl AC\] \), \[Umsatz AC\],/);
    assert.equal(m.tables.get("Kalender").dataCategory, "Time");
    assert.equal(m.tables.get("Kalender").columns.get("Datum").isKey, true);
    assert.equal(m.tables.get("Konto").columns.get("L1").sortBy, "L1 Sort");
    assert.equal(m.tables.get("Konto").columns.get("L1 Sort").isHidden, true);
    assert.equal(m.discourageImplicitMeasures, true);
    assert.match(m.tables.get("Fakten").measures.get("Umsatz PY bis Ist").expr, /'Kalender'\[Ist\] = TRUE \(\)/);
});
ok("Leser: Showcase ist Direct Lake, Demo hat Calculation Group und berechnete Kalendertabelle", () => {
    const s = readModelTree(SHOW);
    assert.equal(s.directLake, true);
    assert.equal(s.tables.get("Kalender").mode, "directLake");
    const d = readModelTree(DEMO);
    assert.equal(d.culture, "en-US");
    assert.deepEqual(d.tables.get("GuV Bruecke").calculationGroup.items.map(i => i.name), ["Revenue", "Cost", "Profit"]);
    assert.equal(d.tables.get("Calender").dataCategory, "Time");
    assert.match(d.tables.get("Sales Demo").measures.get("AC R12").expr, /DATESINPERIOD/);
});
ok("Leser: Eigenschaft „culture:“ ist kein Objekt, ``` begrenzt Ausdrücke", () => {
    const t = parseTmdl("model Model\n\tculture: de-DE\n\ntable X\n\tmeasure M = ```\n\t\t\tSUM ( X[A] )\n\t\t\t```\n\t\tformatString: 0\n");
    assert.equal(t.children[0].props.culture, "de-DE");
    const m = t.children[1].children[0];
    assert.equal(m.value, "SUM ( X[A] )");
    assert.equal(m.props.formatString, "0");
});

// ---- 2 · Namen, Familien, Tausch
ok("Namen → Szenario-Plätze", () => {
    const s = n => slotOf(n).slot;
    assert.equal(s("Umsatz AC"), "AC");
    assert.equal(s("Umsatz"), "AC");
    assert.equal(s("Umsatz PY bis Ist"), "PY bis Ist");
    assert.equal(s("GuV PL FY"), "PL FY");
    assert.equal(s("Umsatz ΔPY %"), "DPY%");
    assert.equal(s("Δ PL"), "DPL");
    assert.equal(s("AC YTD"), null);
    assert.equal(s("Umsatz AC FC"), null);
    assert.equal(slotOf("Absatz hl PL bis Ist").stem, "absatz hl");
});
ok("Familien: Showcase Umsatz vollständig, Bilanz ist Bestand, Datums-Measures zählen nicht", () => {
    const f = families(readModelTree(SHOW));
    const u = f.find(x => x.label === "Umsatz");
    assert.deepEqual(Object.keys(u.slots).sort(), ["AC", "DPL%", "DPY%", "FC", "FC FY", "PL", "PL FY", "PL bis Ist", "PY", "PY bis Ist"].sort());
    assert.equal(f.find(x => x.label === "Bilanz").stock, true);
    assert.equal(f.find(x => x.label === "GuV").perAccount, true);
    assert.ok(!families(readModelTree(DEMO)).some(x => x.ac.name === "Today"));
});
ok("Szenario-Tausch: Measures und Spalten, Text bleibt, fehlendes Gegenstück → null", () => {
    const have = new Set(["GuV ± PY", "GuV ± PL"]);
    const ex = (t, n) => have.has(n) || (t === "Fakten" && ["PY", "PL"].includes(n));
    assert.equal(swapScenario(`CALCULATE ( [GuV ± AC], 'Konto'[L1] = "Nettoumsatz AC" )`, "PY", ex), `CALCULATE ( [GuV ± PY], 'Konto'[L1] = "Nettoumsatz AC" )`);
    assert.equal(swapScenario("SUM ( 'Fakten'[AC] )", "PL", ex), "SUM ( 'Fakten'[PL] )");
    assert.equal(swapScenario("SUM ( 'Fakten'[AC] )", "FC", ex), null);
    assert.equal(swapScenario("SUM ( 'Fakten'[Betrag] )", "PY", ex), null, "nichts zu tauschen");
    assert.equal(swapScenario("CALCULATE ( SUM ( 'Fakten'[AC] ), 'Kalender'[Ist] = TRUE () )", "PL", ex, { skipTables: ["Kalender"] }),
        "CALCULATE ( SUM ( 'Fakten'[PL] ), 'Kalender'[Ist] = TRUE () )");
    // Groß-/Kleinschreibung wie im Original: „Ist Wert“ → „Plan Wert“
    assert.equal(swapScenario("SUM ( T[Ist Wert] )", "PL", (t, n) => n === "Plan Wert"), "SUM ( T[Plan Wert] )");
});

// ---- 3 · Kontenplan
ok("Kontenplan: Ebenen aus ParentID, Sortierung je Ebene, Vorgaben mit Hinweis", () => {
    const a = normalizeAccounts(fs.readFileSync(CSV, "utf8"));
    assert.equal(a.rows.length, 8);
    assert.deepEqual(a.levels, ["L1", "L2"]);
    const r = Object.fromEntries(a.rows.map(x => [x.KontoID, x]));
    assert.deepEqual([r["4100"].L1, r["4100"].L2, r["4100"]["L1 Sort"], r["4100"]["L2 Sort"]], ["Umsatz", "Erlösminderungen", 11, 12]);
    assert.deepEqual([r["N-UMS"].L1, r["F-DB"].L1, r["F-DB"]["L1 Sort"]], [null, "Deckungsbeitrag", 30]);
    assert.equal(r["5000"].SignConvention, -1);
    assert.equal(r["K-DB"].RowType, "KPI");
    assert.equal(r["4000"].DisplayInvert, "false");
    assert.ok(a.notes.some(x => /DisplayInvert fehlt/.test(x)));
    assert.deepEqual(a.columns.filter(c => c.hidden).map(c => c.name), ["L1 Sort", "L2 Sort"]);
    assert.equal(a.columns.find(c => c.name === "SignConvention").type, "int");
});
ok("Kontenplan: Komma, Anführungszeichen, Ebenen L1..L3, Vorgaben für RowType und SortOrder", () => {
    const a = normalizeAccounts('Kontonummer,Bezeichnung,Ebene1,Ebene2,Ebene3,Formel\n4000,Erlöse,Umsatz,"Erlöse, netto",,\n9000,Ergebnis,Ergebnis,,,"[Umsatz] + [Kosten]"\n');
    assert.deepEqual(a.levels, ["L1", "L2", "L3"]);
    assert.equal(a.rows[0].L2, "Erlöse, netto");
    assert.deepEqual(a.rows.map(r => [r.RowType, r.SortOrder]), [["Account", 10], ["Formula", 20]]);
    assert.ok(a.notes.some(x => /SignConvention fehlt/.test(x)));
    assert.deepEqual(parseCsv("a;b\n1;2\n").rows, [["1", "2"]]);
});
ok("Kontenplan: Fehler bei doppelter ID, unbekannter ParentID, fehlender ID-Spalte", () => {
    assert.throws(() => normalizeAccounts("KontoID;Konto\n1;A\n1;B\n"), /doppelt/);
    assert.throws(() => normalizeAccounts("KontoID;ParentID;Konto\n1;9;A\n"), /ParentID „9“/);
    assert.throws(() => normalizeAccounts("Bezeichnung;Wert\nA;1\n"), /ohne Konto-ID/);
});
ok("Kontenplan als M (#table mit Typen) und CSV (Spaltennamen ohne Leerzeichen)", () => {
    const a = normalizeAccounts(fs.readFileSync(CSV, "utf8"));
    const m = toM(a.columns, a.rows);
    assert.match(m, /type table \[KontoID = text, ParentID = text, Konto = text, L1 = text, L2 = text, #"L1 Sort" = Int64\.Type/);
    assert.match(m, /\{"4100", "N-UMS", "Erlösminderungen", "Umsatz", "Erlösminderungen", 11, 12, 12, "Account", null, -1, "false", "false", "Boni und Rabatte"\}/);
    const csv = toCsv(a.columns, a.rows).split("\n");
    assert.match(csv[0], /^KontoID,ParentID,Konto,L1,L2,L1Sort,L2Sort,SortOrder/);
    assert.match(csv.find(l => l.startsWith("F-DB")), /\[Umsatz\] \+ \[Kosten\]/);
});

// ---- 4 · model check
const st = r => Object.fromEntries(r.items.map(i => [i.id, i.status]));
ok("check Unvollstaendig: Datum gelb, Szenarien gelb, Sortierung gelb, Konten rot, Kennzahl gelb", async () => {
    const r = await modelCheck({ modelDir: UNV });
    assert.deepEqual(st(r), { DATE_TABLE: "yellow", MONTH_NAME: "yellow", PERIOD: "yellow", ACTUAL: "yellow", SCENARIOS: "yellow", SORT: "yellow",
        ACCOUNTS: "red", KPI: "yellow", TEMPLATES: "yellow" });
    const u = r.families.find(f => f.label === "Umsatz");
    assert.deepEqual([u.slots.AC, u.slots.PY, u.slots.PL, u.slots.FC, u.slots["PL bis Ist"]], ["have", "plan", "have", "none", "plan"]);
    assert.match(r.items.find(i => i.id === "SORT").text, /'Sparte'\[Sparte\] → Sparte Sort/);
    assert.match(r.items.find(i => i.id === "DATE_TABLE").fix, /te set "Kalender" -p dataCategory=Time --save/);
    assert.ok(r.templates.find(t => t.id === "T03A").missing.includes("levels"));
    assert.equal(r.counts.red, 1);
    const text = formatModelCheck(r);
    assert.match(text, /rot   Kontendimension/);
    assert.match(text, /Umsatz\s+✓  \+  ✓  ·/);
});
ok("check Vollstaendig: alles grün, alle 47 Templates", async () => {
    const r = await modelCheck({ modelDir: VOLL });
    assert.ok(r.items.every(i => i.status === "green"), JSON.stringify(st(r)));
    assert.ok(r.templates.every(t => t.ok));
    assert.equal(r.templates.length, 47);
    assert.equal(r.plan.actions, 0);
});
ok("check mit Spec: Vollstaendig 3 von 3, Unvollstaendig nennt die fehlenden Felder je Kachel", async () => {
    const spec = JSON.parse(fs.readFileSync(path.join(FIX, "spec.json"), "utf8"));
    const v = await modelCheck({ modelDir: VOLL, spec });
    assert.equal(v.items.find(i => i.id === "SPEC").status, "green");
    assert.deepEqual([v.spec.tiles, v.spec.ok], [3, 3]);
    const u = await modelCheck({ modelDir: UNV, spec });
    const it = u.items.find(i => i.id === "SPEC");
    assert.equal(it.status, "red");
    assert.equal(u.spec.ok, 0);
    assert.ok(it.details.some(d => /Kachel t04b: fehlt Tabelle 'Konto', 'Fakten'\[GuV AC\]/.test(d)), it.details.join("\n"));
    assert.ok(it.details.some(d => /Kachel karten: fehlt Tabelle 'Kennzahl'/.test(d)));
});
ok("check Showcase: Datum grün, Konten grün (vier Kontentabellen), Kennzahl gelb, Spec 94 Kacheln grün", async () => {
    const spec = JSON.parse(fs.readFileSync(path.join(ROOT, "specs", "showcase.json"), "utf8"));
    const r = await modelCheck({ modelDir: SHOW, spec });
    const s = st(r);
    assert.deepEqual([s.DATE_TABLE, s.MONTH_NAME, s.PERIOD, s.ACTUAL, s.ACCOUNTS, s.KPI, s.TEMPLATES, s.SPEC], ["green", "green", "green", "green", "green", "yellow", "green", "green"]);
    assert.equal(r.spec.tiles, 94);
    assert.equal(accountTables(readModelTree(SHOW)).length, 4);
    assert.equal(r.model.mode, "Direct Lake");
});
ok("check Demo-Modell: Monatsnummer-Measure ist keine Ist-Grenze, L1..L6 ohne Sortierspalte", async () => {
    const r = await modelCheck({ modelDir: DEMO });
    const s = st(r);
    assert.equal(s.ACTUAL, "yellow");
    assert.equal(s.ACCOUNTS, "yellow");
    assert.match(r.items.find(i => i.id === "ACCOUNTS").text, /L1, L2, L3, L4, L5, L6 ohne Sortierspalte/);
    assert.equal(s.KPI, "green");
    assert.equal(dateTableOf(readModelTree(DEMO)).lastActual, null);
    assert.equal(kpiDimensions(readModelTree(DEMO)).calcGroups[0].table, "GuV Bruecke");
});

// ---- 5 · scaffold-Plan
const byName = (p, name) => p.actions.find(a => a.name === name);
ok("Plan Unvollstaendig mit Kontenplan: Datum, Zeitintelligenz, Tausch, bis Ist, Gesamtjahr, Kennzahl, Konto, GuV", () => {
    const p = planScaffold(readModelTree(UNV), { accounts: CSV, deltas: true });
    const kinds = p.actions.map(a => `${a.kind}:${a.table}:${a.name ?? a.column ?? ""}`);
    for (const k of ["dataCategory:Kalender:", "isKey:Kalender:Datum", "sortBy:Kalender:Monatsname", "calcColumn:Kalender:Periode", "sortBy:Sparte:Sparte", "table:Konto:", "calcGroup:Kennzahl:Kennzahl"]) {
        assert.ok(kinds.includes(k), `${k} fehlt in ${kinds.join(", ")}`);
    }
    assert.equal(byName(p, "Umsatz PY").expr, "CALCULATE ( [Umsatz AC], SAMEPERIODLASTYEAR ( 'Kalender'[Datum] ) )");
    assert.equal(byName(p, "GuV AC").expr, "SUM ( 'Fakten'[AC] )");
    assert.equal(byName(p, "GuV PL").expr, "SUM ( 'Fakten'[PL] )");
    assert.match(byName(p, "Umsatz PL bis Ist").expr, /VAR _bis = \[Letzter Ist-Tag\]\nRETURN\n\s+CALCULATE \( \[Umsatz PL\], KEEPFILTERS \( 'Kalender'\[Datum\] <= _bis \) \)/);
    assert.match(byName(p, "Letzter Ist-Tag").expr, /NOT ISBLANK \( \[Umsatz AC\] \)/, "Grenze aus der ersten Kennzahl des Modells");
    assert.equal(byName(p, "Umsatz PL FY").expr, "CALCULATE ( [Umsatz PL], REMOVEFILTERS ( 'Kalender' ), VALUES ( 'Kalender'[Jahr] ) )");
    assert.equal(byName(p, "Umsatz ΔPY %").formatString, "+0.0 %;-0.0 %;0.0 %");
    assert.ok(!byName(p, "Umsatz FC"), "Forecast nur per Tausch");
    assert.ok(p.skipped.some(s => s.what === "Umsatz FC" && /Keine Forecastdaten/.test(s.why)));
    const cg = p.actions.find(a => a.kind === "calcGroup");
    assert.deepEqual(cg.items.map(i => i.name), ["Umsatz", "Kosten"]);
    assert.deepEqual(cg.bind, { category: "'Kennzahl'[Kennzahl]", actual: "[Kennzahl AC]", plan: "[Kennzahl PL bis Ist]", previousYear: "[Kennzahl PY bis Ist]" });
    assert.match(cg.items[0].format, /^IF \( ISSELECTEDMEASURE \( \[Kennzahl AC\], .*"#,##0", SELECTEDMEASUREFORMATSTRING \(\) \)$/);
    const rel = p.actions.find(a => a.kind === "relationship");
    assert.deepEqual([rel.from, rel.to], [["Fakten", "KontoID"], ["Konto", "KontoID"]]);
    assert.ok(p.notes.some(x => /discourageImplicitMeasures/.test(x)));
    assert.ok(p.actions.every(a => a.phase === 1));
});
ok("Plan Vollstaendig: nichts anzulegen", () => {
    const p = planScaffold(readModelTree(VOLL), {});
    assert.deepEqual(p.actions, []);
    assert.match(formatPlan(p, { modelName: "Vollstaendig" }), /Nichts anzulegen\./);
});
ok("Plan Showcase: Direct Lake schreibt den Kontenplan als CSV, Bestände ohne bis Ist, nicht verbundene ohne Zeitbezug", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-model-"));
    fs.copyFileSync(CSV, path.join(tmp, "kontenplan.csv"));
    const p = planScaffold(readModelTree(SHOW), { accounts: path.join(tmp, "kontenplan.csv"), accountTable: "Konto GuV" });
    assert.equal(p.files.length, 1);
    assert.equal(path.basename(p.files[0].path), "Konto GuV.pnl.csv");
    assert.ok(p.skipped.some(s => s.what === "Tabelle Konto GuV" && /Direct Lake/.test(s.why)));
    assert.ok(!p.actions.some(a => a.kind === "calcColumn" || a.kind === "table" || a.kind === "calcTable"), "Direct Lake: nichts Berechnetes");
    assert.ok(!byName(p, "Bilanz PY bis Ist") && !byName(p, "Liquidität PL FY"), "Bestände ohne bis Ist und Gesamtjahr");
    assert.ok(!p.actions.some(a => a.table === "Rendite" && /bis Ist|FY/.test(a.name ?? "")), "Rendite ohne Beziehung zum Kalender");
    assert.equal(byName(p, "Eigenabsatz hl PY bis Ist").expr, "CALCULATE ( [Eigenabsatz hl PY], 'Kalender'[Ist] = TRUE () )");
    assert.deepEqual(p.actions.find(a => a.kind === "calcGroup").items.map(i => i.name).slice(0, 3), ["Umsatz", "Wareneinsatz", "DB"]);
    assert.ok(p.skipped.some(s => s.what === "Konto GuV" || /Tabelle Konto GuV/.test(s.what)));
    fs.rmSync(tmp, { recursive: true, force: true });
});
ok("Plan ohne Datumstabelle: berechnete Tabelle, Folgeschritte in Phase 2, C#-Skript je Phase", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-model-"));
    const dir = path.join(tmp, "OhneKalender.SemanticModel");
    fs.cpSync(UNV, dir, { recursive: true });
    fs.rmSync(path.join(dir, "definition", "tables", "Kalender.tmdl"));
    const rel = path.join(dir, "definition", "relationships.tmdl");
    fs.writeFileSync(rel, fs.readFileSync(rel, "utf8").split(/\r?\n\r?\n/).filter(b => !/Kalender/.test(b)).join("\n\n"));
    const p = planScaffold(readModelTree(dir), { kpi: false });
    const ct = p.actions.find(a => a.kind === "calcTable");
    assert.equal(ct.table, "Kalender");
    assert.match(ct.expr, /CALENDARAUTO/);
    assert.deepEqual(p.actions.filter(a => a.phase === 2).map(a => a.kind), ["dataCategory", "isKey", "sortBy", "relationship"]);
    assert.equal(byName(p, "Umsatz PY").expr, "CALCULATE ( [Umsatz AC], SAMEPERIODLASTYEAR ( 'Kalender'[Datum] ) )");
    const scripts = toScripts(p.actions);
    assert.deepEqual(scripts.map(s => s.phase), [1, 2]);
    assert.match(scripts[0].code, /Model\.AddCalculatedTable\(@"Kalender", @"ADDCOLUMNS \(/);
    assert.match(scripts[1].code, /Model\.Tables\[@"Kalender"\]\.Columns\[@"Datum"\]\.IsKey = true;/);
    assert.match(scripts[1].code, /r\.FromColumn = Model\.Tables\[@"Fakten"\]\.Columns\[@"Datum"\]; r\.ToColumn = Model\.Tables\[@"Kalender"\]\.Columns\[@"Datum"\];/);
    fs.rmSync(tmp, { recursive: true, force: true });
});
ok("C#-Skript: Measure mit Anführungszeichen, Calculation Group, Tabelle mit M-Partition", () => {
    const p = planScaffold(readModelTree(UNV), { accounts: CSV });
    const code = toScripts(p.actions)[0].code;
    assert.match(code, /Model\.Tables\[@"Fakten"\]\.AddMeasure\(@"Umsatz PY", @"CALCULATE \( \[Umsatz AC\], SAMEPERIODLASTYEAR \( 'Kalender'\[Datum\] \) \)", @"Kennzahlen"\); m\.FormatString = @"#,##0";/);
    assert.match(code, /var g = Model\.AddCalculationGroup\(@"Kennzahl"\); g\.CalculationGroupPrecedence = 10;/);
    assert.match(code, /i0\.FormatStringExpression = @"IF \( ISSELECTEDMEASURE .*""#,##0"", SELECTEDMEASUREFORMATSTRING \(\) \)";/);
    assert.match(code, /var t = Model\.AddTable\(@"Konto"\);[\s\S]*t\.AddMPartition\(@"Konto dwg", @"let/);
    assert.match(code, /t\.AddDataColumn\(@"L1 Sort", @"L1 Sort", null, DataType\.Int64\); c\.SummarizeBy = AggregateFunction\.None; c\.IsHidden = true;/);
    assert.match(code, /t\.Columns\[@"L1"\]\.SortByColumn = t\.Columns\[@"L1 Sort"\];/);
    assert.match(code, /""Nettoumsatz""|""YYYY-MM""/, "Anführungszeichen im DAX verdoppelt");
});
ok("Plan: --measure wählt Kennzahlen, unbekannte Kennzahl ist ein Fehler, --no-kpi lässt die Gruppe weg", () => {
    const m = readModelTree(UNV);
    const p = planScaffold(m, { stems: ["Kosten"], kpi: false });
    assert.ok(byName(p, "Kosten PY") && !byName(p, "Umsatz PY"));
    assert.ok(!p.actions.some(a => a.kind === "calcGroup"));
    assert.throws(() => planScaffold(m, { stems: ["Gewinn"] }), /--measure „Gewinn“: keine Ist-Kennzahl/);
});

// ---- 6 · Kommandozeile
const dwg = (...a) => spawnSync(process.execPath, [path.join(ROOT, "dwg.mjs"), "model", ...a], { encoding: "utf8" });
ok("CLI: model check Exit 1 bei Rot, 0 ohne, --strict, --json, 2 bei Aufruffehlern", () => {
    let r = dwg("check", "--model", UNV);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stdout, /Ergebnis: 0 grün, 8 gelb, 1 rot\./);
    r = dwg("check", "--model", VOLL, "--strict", "--json");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).counts.green, 9);
    r = dwg("check", "--model", path.join(FIX, "Fehlt.SemanticModel"));
    assert.equal(r.status, 2);
    assert.match(r.stderr, /nicht gefunden/);
    r = dwg("check", "--model", VOLL, "--fix");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--fix gibt es bei model check nicht/);
});
ok("CLI: model scaffold zeigt den Plan und schreibt nichts, --plan --apply ist ein Fehler", () => {
    const before = fs.readFileSync(path.join(UNV, "definition", "tables", "Fakten.tmdl"), "utf8");
    let r = dwg("scaffold", "--model", UNV, "--accounts", CSV);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /\(Plan, nichts geschrieben\)/);
    assert.match(r.stdout, /\+ Measure 'Fakten'\[Umsatz PY\] = CALCULATE/);
    assert.match(r.stdout, /Schreiben \(über te, danach te validate\): node dwg\.mjs model scaffold --model .* --apply/);
    assert.equal(fs.readFileSync(path.join(UNV, "definition", "tables", "Fakten.tmdl"), "utf8"), before);
    r = dwg("scaffold", "--model", UNV, "--json");
    assert.equal(JSON.parse(r.stdout).apply, false);
    assert.equal(dwg("scaffold", "--model", UNV, "--plan", "--apply").status, 2);
    r = dwg("scaffold", "--model", UNV, "--measure", "Gewinn");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /keine Ist-Kennzahl/);
});

for (const [label, fn] of pending) {
    try { await fn(); n++; console.log(`  ok   ${label}`); }
    catch (e) { failed++; console.log(`  FEHL ${label}\n       ${String(e.stack ?? e.message).split("\n").slice(0, 6).join("\n       ")}`); process.exitCode = 1; }
}
console.log(failed ? `\nModell: ${failed} Fehler` : `\nModell: ${n}/${n} grün`);
