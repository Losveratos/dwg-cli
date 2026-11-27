// Unit-Tests für daxQuery, buildDataView und applyPersist (ohne Browser). Geprüft wird das committete dist/,
// also genau das, was die Apps bekommen; nach Änderungen an src/ erst `node dwg.mjs visuals build`.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { daxQuery, daxLiteral, col, buildDataView, columnIndex, normalizeRef, applyPersist, rebaseObjects, dropOverridden, filterValue, valueKey, isoDate } =
    await import(pathToFileURL(path.join(HERE, "../dist/dwg-visuals.js")).href);

let n = 0;
const test = (name, fn) => { fn(); n++; console.log(`  ok  ${name}`); };

test("normalizeRef entfernt Tabellen-Hochkommas", () => {
    assert.equal(normalizeRef("'Pipeline Status'[Sort Order]"), "Pipeline Status[Sort Order]");
    assert.equal(normalizeRef("'O''Brien'[Name]"), "O'Brien[Name]");
    assert.equal(normalizeRef("[AC]"), "[AC]");
});

test("col maskiert Tabellen- und Spaltennamen", () => {
    assert.equal(col("Pipeline Status", "Sort Order"), "'Pipeline Status'[Sort Order]");
    assert.equal(col("O'Brien", "a]b"), "'O''Brien'[a]]b]");
});

test("daxLiteral", () => {
    assert.equal(daxLiteral(0), "0");
    assert.equal(daxLiteral('Sag "Hallo"'), '"Sag ""Hallo"""');
    assert.equal(daxLiteral(true), "TRUE()");
    assert.equal(daxLiteral(null), "BLANK()");
    assert.equal(daxLiteral(new Date(2026, 2, 5)), "DATE(2026, 3, 5)");
});

test("Datumswerte: ein Format für Slicer (ISO-Text), Klick (Date) und Spec, Spaltentyp entscheidet", () => {
    // ISO-Text aus dem Konnektor oder der Spec und Date aus dem Visual ergeben dasselbe Literal und denselben Schlüssel
    assert.equal(daxLiteral("2026-03-01T00:00:00", "dateTime"), "DATE(2026, 3, 1)");
    assert.equal(daxLiteral("2026-03-01"), "DATE(2026, 3, 1)");
    assert.equal(valueKey("2026-03-01T00:00:00", "dateTime"), valueKey(new Date(2026, 2, 1)));
    assert.equal(isoDate(new Date(2026, 2, 1, 7, 5, 9)), "2026-03-01T07:05:09");
    // Uhrzeit bleibt erhalten
    assert.equal(daxLiteral("2026-03-01T10:30:00", "dateTime"), "DATE(2026, 3, 1) + TIME(10, 30, 0)");
    assert.equal(daxLiteral(new Date(2026, 2, 1, 10, 30)), "DATE(2026, 3, 1) + TIME(10, 30, 0)");
    // Textspalte, die nur wie ein Datum aussieht: bleibt Text, auch ein Date wird Text
    assert.equal(daxLiteral("2026-01-01", "string"), '"2026-01-01"');
    assert.equal(filterValue(new Date(2026, 0, 1), "string"), "2026-01-01T00:00:00");
    assert.notEqual(valueKey("2026-01-01", "string"), valueKey(new Date(2026, 0, 1)));
    // kein gültiges Datum: Text
    assert.equal(filterValue("2026-02-30"), "2026-02-30");
});

test("daxQuery ChartKitchen: Gruppen, Measures, Sortierung, Filter", () => {
    const q = daxQuery("chartkitchen", {
        category: "'Kalender'[Monat]", actual: "[Umsatz AC]", previousYear: "[Umsatz PY]",
    }, {
        sortBy: { "'Kalender'[Monat]": "'Kalender'[MonatNr]" },
        filters: [{ column: "'Pipeline Status'[Sort Order]", values: [0] }],
    });
    assert.match(q.query, /^EVALUATE\n {4}SUMMARIZECOLUMNS\(/);
    const d = daxQuery("chartkitchen", { category: "'Kalender'[Monat]", actual: "[Umsatz AC]" }, {
        filters: [{ column: "'Kalender'[Datum]", values: ["2026-03-01T00:00:00"], type: "dateTime" }, { column: "'K'[Code]", values: ["2026-01-01"], type: "string" }],
    });
    assert.ok(d.query.includes("TREATAS({DATE(2026, 3, 1)}, 'Kalender'[Datum])") && d.query.includes(`TREATAS({"2026-01-01"}, 'K'[Code])`), d.query);
    assert.match(q.query, /'Kalender'\[Monat\],\n {8}'Kalender'\[MonatNr\],/);
    assert.match(q.query, /TREATAS\(\{0\}, 'Pipeline Status'\[Sort Order\]\)/);
    assert.match(q.query, /"actual", \[Umsatz AC\],\n {8}"previousYear", \[Umsatz PY\]/);
    assert.match(q.query, /ORDER BY 'Kalender'\[MonatNr\]$/);
    assert.deepEqual(q.bindings, { category: "Kalender[Monat]", actual: "[actual]", previousYear: "[previousYear]" });
    assert.deepEqual(q.displayNames, { "[actual]": "Umsatz AC", "[previousYear]": "Umsatz PY" });
});

test("daxQuery mit tabellenqualifizierten Measures", () => {
    const q = daxQuery("chartkitchen", {
        category: "'Calender'[Month Name Short]", actual: "'Sales Demo'[AC]", previousYear: "'Sales Demo'[PY]",
    }, { sortBy: { "'Calender'[Month Name Short]": "'Calender'[Month]" }, filters: [{ column: "'Calender'[Year]", values: [2026] }] });
    assert.match(q.query, /"actual", 'Sales Demo'\[AC\]/);
    assert.match(q.query, /TREATAS\(\{2026\}, 'Calender'\[Year\]\)/);
    assert.match(q.query, /ORDER BY 'Calender'\[Month\]$/);
    assert.deepEqual(q.displayNames, { "[actual]": "AC", "[previousYear]": "PY" });
    assert.equal(q.bindings.category, "Calender[Month Name Short]");
});

test("daxQuery: sortBy nach Measure (Rolle, Referenz, auf- und absteigend)", () => {
    const b = { category: "'Kalender'[Monat]", actual: "[Umsatz AC]", previousYear: "'S'[Umsatz PY]" };
    const col = "'Kalender'[Monat]";
    const desc = daxQuery("chartkitchen", b, { sortBy: { [col]: { measure: "actual", desc: true } } });
    assert.match(desc.query, /ORDER BY \[actual\] DESC, 'Kalender'\[Monat\]$/);
    assert.doesNotMatch(desc.query, /dwgSort/);
    assert.match(daxQuery("chartkitchen", b, { sortBy: { [col]: { measure: "actual" } } }).query, /ORDER BY \[actual\], 'Kalender'\[Monat\]$/);
    // Verweis auf ein gebundenes Measure → dessen Spalte
    assert.match(daxQuery("chartkitchen", b, { sortBy: { [col]: { measure: "'S'[Umsatz PY]", desc: true } } }).query, /ORDER BY \[previousYear\] DESC,/);
    // nicht gebundenes Measure → Zusatzspalte, Bindungen unverändert
    const x = daxQuery("chartkitchen", b, { sortBy: { [col]: { measure: "[Marge]", desc: true } } });
    assert.match(x.query, /"dwgSort1", IGNORE\(\[Marge\]\)/);
    assert.match(x.query, /ORDER BY \[dwgSort1\] DESC, 'Kalender'\[Monat\]$/);
    assert.deepEqual(x.bindings, daxQuery("chartkitchen", b).bindings);
    // heutige Form unverändert
    assert.match(daxQuery("chartkitchen", b, { sortBy: { [col]: "'Kalender'[MonatNr]" } }).query, /ORDER BY 'Kalender'\[MonatNr\]$/);
    // Name der Zusatzspalte kollidiert nicht mit dem bloßen Namen einer Gruppenspalte
    const clash = daxQuery("chartkitchen", { category: "'S'[dwgSort1]", actual: "[U]" }, { sortBy: { "'S'[dwgSort1]": { measure: "[Marge]" } } });
    assert.match(clash.query, /"dwgSort1_", IGNORE\(\[Marge\]\)/);
    // nur die innerste gruppierende Spalte darf nach einem Measure sortieren
    const lv = { levels: ["'K'[L1]", "'K'[L2]"], ac: "[AC]" };
    assert.match(daxQuery("pnl", lv, { sortBy: { "'K'[L2]": { measure: "ac", desc: true } } }).query, /ORDER BY 'K'\[L1\], \[ac\] DESC, 'K'\[L2\]$/);
    assert.throws(() => daxQuery("pnl", lv, { sortBy: { "'K'[L1]": { measure: "ac" } } }), /nur für die innerste gruppierende Spalte \('K'\[L2\]\).*Visual-Optionen/);
    assert.throws(() => daxQuery("chartkitchen", { ...b, series: "'S'[Ser]" }, { sortBy: { [col]: { measure: "actual" } } }), /innerste/);
    // Fehler
    assert.throws(() => daxQuery("chartkitchen", b, { sortBy: { [col]: { measure: "" } } }), /"measure" fehlt/);
    assert.throws(() => daxQuery("chartkitchen", b, { sortBy: { [col]: { measure: "umsatz" } } }), /weder eine gebundene Measure-Rolle/);
    assert.throws(() => daxQuery("chartkitchen", b, { sortBy: { [col]: { measure: "actual", desc: "ja" } } }), /"desc" muss true oder false sein/);
});

test("daxQuery P&L: levels als Liste, ADDMISSINGITEMS für Formelzeilen", () => {
    const q = daxQuery("pnl", {
        levels: ["'Konten'[Ebene 1]", "'Konten'[Ebene 2]"], rowType: "'Konten'[Zeilentyp]", ac: "[AC]",
    }, { showItemsWithNoData: true });
    assert.match(q.query, /ADDMISSINGITEMS\(/);
    assert.deepEqual(q.bindings.levels, ["Konten[Ebene 1]", "Konten[Ebene 2]"]);
    assert.doesNotMatch(q.query, /CALCULATETABLE/, "ohne Filter kein CALCULATETABLE");
});

test("daxQuery P&L mit Periode und Filtern: ADDMISSINGITEMS innerhalb der Filter (CALCULATETABLE)", () => {
    const q = daxQuery("pnl", { levels: ["'Konten'[L1]"], period: "'Kalender'[Periode]", ac: "[AC]" },
        { showItemsWithNoData: true, filters: [{ column: "'Kalender'[Jahr]", values: [2026] }] });
    assert.match(q.query, /^EVALUATE\s+CALCULATETABLE\(\s+ADDMISSINGITEMS\(/);
    assert.match(q.query, /\),\s+TREATAS\(\{2026\}, 'Kalender'\[Jahr\]\)\s+\)/, "Filter außen");
    assert.equal(q.query.match(/TREATAS/g).length, 2, "Filter auch in SUMMARIZECOLUMNS");
});

test("daxQuery lehnt Unbekanntes ab", () => {
    assert.throws(() => daxQuery("chartkitchen", { kategorie: "'K'[M]" }), /kennt die Rolle "kategorie" nicht/);
    assert.throws(() => daxQuery("chartkitchen", { category: "[Umsatz]" }), /keine Spaltenreferenz/);
    assert.throws(() => daxQuery("chartkitchen", { category: "'K'[M]" }, { filters: [{ column: "x); EVALUATE Y", values: [1] }] }), /keine Spaltenreferenz/);
});

const table = {
    columns: [{ name: "Kalender[Monat]" }, { name: "Region[Monat]" }, { name: "[actual]" }, { name: "[plan]" }],
    rows: [["Jan ", "x", "100", 90], ["Feb", "y", null, 95]],
};

test("columnIndex: exakt, ohne Tabelle, mehrdeutig, fehlend", () => {
    assert.equal(columnIndex(table, "'Kalender'[Monat]"), 0);
    assert.equal(columnIndex(table, "actual"), 2);
    assert.throws(() => columnIndex(table, "Monat"), /nicht eindeutig/);
    assert.throws(() => columnIndex(table, "[forecast]"), /fehlt im Abfrageergebnis/);
});

test("buildDataView: Rollen, Typen, Trim, Reihenfolge der Mapping-Definition", () => {
    const dv = buildDataView("chartkitchen", table,
        { plan: "[plan]", actual: "[actual]", category: "Kalender[Monat]" },
        // Schlüssel je Rolle ([actual]) und je Feld wie in der Spec ('Kalender'[Monat]) gelten beide, wie in Power BI
        { formats: { "[actual]": "#,0 €" }, displayNames: { "[actual]": "Umsatz", "'Kalender'[Monat]": "Monat (Spec-Schlüssel)" }, objects: { chart: { orientation: "columns" } } });
    assert.deepEqual(dv.categorical.categories[0].values, ["Jan", "Feb"]);
    assert.equal(dv.categorical.categories[0].source.displayName, "Monat (Spec-Schlüssel)");
    assert.deepEqual(dv.categorical.categories[0].source.roles, { category: true });
    assert.deepEqual(dv.categorical.values.map(v => Object.keys(v.source.roles)[0]), ["actual", "plan"]);
    assert.deepEqual(dv.categorical.values[0].values, [100, null]);
    assert.equal(dv.categorical.values[0].source.format, "#,0 €");
    assert.equal(dv.categorical.values[0].source.displayName, "Umsatz");
    assert.equal(dv.metadata.objects.chart.orientation, "columns");
});

test("buildDataView: ISO-Datum aus dem Konnektor wird Date (wie in Power BI), Text bleibt Text", () => {
    const t = { columns: [{ name: "Utilization[Date]" }, { name: "[actual]" }], rows: [["2021-06-07T00:00:00", 1], ["2021-06-08", 2]] };
    const v = buildDataView("chartkitchen", t, { category: "Utilization[Date]", actual: "[actual]" }).categorical.categories[0].values;
    assert.ok(v[0] instanceof Date && v[1] instanceof Date);
    assert.equal(v[0].getFullYear(), 2021); assert.equal(v[0].getMonth(), 5); assert.equal(v[0].getDate(), 7);
    const t2 = { columns: [{ name: "K[Name]" }, { name: "[actual]" }], rows: [["2021 Plan", 1]] };
    assert.equal(buildDataView("chartkitchen", t2, { category: "K[Name]", actual: "[actual]" }).categorical.categories[0].values[0], "2021 Plan");
    // mit bekanntem Spaltentyp: Textspalte bleibt Text, auch wenn die Werte wie Daten aussehen
    const t3 = { columns: [{ name: "K[Code]" }, { name: "[actual]" }], rows: [["2026-01-01", 1]] };
    const asText = buildDataView("chartkitchen", t3, { category: "'K'[Code]", actual: "[actual]" }, { columnTypes: { "'K'[Code]": "string" } });
    assert.equal(asText.categorical.categories[0].values[0], "2026-01-01");
    const asDate = buildDataView("chartkitchen", t3, { category: "'K'[Code]", actual: "[actual]" }, { columnTypes: { "K[Code]": "dateTime" } });
    assert.ok(asDate.categorical.categories[0].values[0] instanceof Date);
});

test("buildDataView prüft Rollen und Höchstzahl", () => {
    assert.throws(() => buildDataView("pnl", table, { category: "[actual]" }), /kennt die Rolle "category" nicht/);
    assert.throws(() => buildDataView("chartkitchen", table, { category: ["Kalender[Monat]", "Region[Monat]"] }), /höchstens 1/);
});

test("applyPersist: merge, replace, remove", () => {
    const a = { chart: { orientation: "table", tableSort: "none" }, colors: { appearance: "auto" } };
    const b = applyPersist(a, { merge: [{ objectName: "chart", selector: null, properties: { tableSort: "dabs_desc" } }] });
    assert.equal(b.chart.tableSort, "dabs_desc");
    assert.equal(b.chart.orientation, "table");
    assert.equal(a.chart.tableSort, "none", "Original bleibt unverändert");
    const c = applyPersist(b, { remove: [{ objectName: "chart", properties: { tableSort: null } }], replace: [{ objectName: "colors", properties: { appearance: "dark" } }] });
    assert.equal(c.chart.tableSort, undefined);
    assert.deepEqual(c.colors, { appearance: "dark" });
});

test("rebaseObjects: gespeicherter Zustand überlebt neue Spec-Objekte (Abfrage, Theme, Kopfzeilen-Schalter)", () => {
    const spec = { columns: { template: "T04B", showPL: true }, hierarchy: { defaultLevel: 2 }, toolbar: { show: true } };
    // das Visual klappt zu (hierarchy.collapsed) und wechselt die Ebene, wie P&L es per persistProperties tut
    const log = [
        { merge: [{ objectName: "hierarchy", selector: null, properties: { collapsed: "[\"N-WE\"]" } }] },
        { merge: [{ objectName: "hierarchy", selector: null, properties: { defaultLevel: 1 } }] },
    ];
    const kept = rebaseObjects(spec, log);
    assert.equal(kept.hierarchy.collapsed, "[\"N-WE\"]");
    assert.equal(kept.hierarchy.defaultLevel, 1, "persistierter Wert gewinnt über die Spec");
    assert.equal(kept.columns.showPL, true, "Spec-Werte ohne Persist bleiben");
    // die App blendet die Bedienleiste aus (neue Spec-Objekte): Zustand bleibt, Schalter wirkt
    const next = rebaseObjects({ ...spec, toolbar: { show: false } }, log);
    assert.equal(next.toolbar.show, false);
    assert.equal(next.hierarchy.collapsed, "[\"N-WE\"]");
    assert.equal(rebaseObjects(spec, []).hierarchy.defaultLevel, 2, "ohne Log unverändert");
});

test("dropOverridden: neue Wahl der App gewinnt über früher Gespeichertes derselben Eigenschaft", () => {
    const spec = { hierarchy: { defaultLevel: 2 }, toolbar: { show: true } };
    const log = [
        { merge: [{ objectName: "hierarchy", selector: null, properties: { collapsed: "[\"N-WE\"]", defaultLevel: 1 } }] },
        { replace: [{ objectName: "toolbar", properties: { show: true, folded: true } }] },
    ];
    // Optionen-Panel: Zeilen „Alle“ (defaultLevel 4); das Visual hatte vorher Ebene 1 gespeichert
    const next = { ...spec, hierarchy: { defaultLevel: 4 } };
    const kept = dropOverridden(log, spec, next);
    const o = rebaseObjects(next, kept);
    assert.equal(o.hierarchy.defaultLevel, 4, "Wahl der App gewinnt");
    assert.equal(o.hierarchy.collapsed, "[\"N-WE\"]", "anderer gespeicherter Zustand bleibt");
    assert.equal(o.toolbar.folded, true);
    // Kopfzeilen aus (toolbar.show false): der replace-Eintrag bekommt den neuen Wert
    const off = { ...next, toolbar: { show: false } };
    const o2 = rebaseObjects(off, dropOverridden(kept, next, off));
    assert.equal(o2.toolbar.show, false);
    assert.equal(o2.toolbar.folded, true);
    assert.equal(dropOverridden(log, spec, spec), log, "ohne Änderung unverändert");
    // forget (Klick auf die geltende Wahl): prev leer, jede genannte Eigenschaft fliegt aus dem Log
    const forgotten = rebaseObjects(next, dropOverridden(log, {}, { hierarchy: { defaultLevel: 4 } }));
    assert.equal(forgotten.hierarchy.defaultLevel, 4);
    assert.equal(forgotten.hierarchy.collapsed, "[\"N-WE\"]");
    // replace bekommt auch neue Eigenschaften der App (sonst löschte der replace sie beim Neuaufbau)
    const added = { ...next, toolbar: { show: true, compact: true } };
    assert.equal(rebaseObjects(added, dropOverridden(log, next, added)).toolbar.compact, true);
});

console.log(`unit: ${n} Tests grün`);
