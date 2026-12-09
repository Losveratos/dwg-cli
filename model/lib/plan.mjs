// dwg model scaffold: Plan, was im Modell fehlt und sich anlegen lässt. Jede Aktion sagt, was sie tut und warum;
// was sich nicht anlegen lässt, steht mit Grund unter skipped. Geschrieben wird nur über te (apply.mjs).
//
// Szenario-Measures: zuerst Szenario-Tausch im Ausdruck des Ist-Measures ([GuV ± AC] → [GuV ± PY], 'Fakten'[AC] →
// 'Fakten'[PL]), wenn es die Gegenstücke gibt; sonst Vorjahr per Zeitintelligenz auf der Datumstabelle. Plan und
// Forecast gehen nur per Tausch (ohne Plandaten kein Plan). „bis Ist“ über das Ist-Flag der Datumstabelle oder ein
// Hilfs-Measure „Letzter Ist-Tag“, Gesamtjahr über die Jahresspalte (oder DATESBETWEEN auf dem Jahr).
import path from "node:path";
import { scenarioAliases } from "../../notation/lib/source.mjs";
import { ref, mref, allMeasures } from "./read.mjs";
import { dateTableOf, factDateColumns, families, slotOf, tokenStyle, scenarioWord, sortColumns, accountTables, kpiDimensions } from "./analyze.mjs";
import { readAccounts, toM, toCsv } from "./accounts.mjs";

const ALIASES = scenarioAliases();
const BY = "Angelegt von dwg model scaffold.";
const PCT = "+0.0 %;-0.0 %;0.0 %";
const STR_OR_REF = /("(?:[^"]|"")*")|('(?:[^']|'')+'|[A-Za-z_][\w.]*)?\[((?:[^\]]|\]\])+)\]/g;
const unq = t => (t.startsWith("'") ? t.slice(1, -1).replace(/''/g, "'") : t);

/** Wort in einem Namen ersetzen (ganzes Wort) */
function replaceWord(name, word, by) {
    const rx = new RegExp(`(^|[\\s_\\-/()])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s_\\-/()])`);
    return name.replace(rx, `$1${by}`);
}
const caseLike = (alias, word) => (word === word.toUpperCase() ? alias.toUpperCase() : word[0] === word[0].toUpperCase() ? alias[0].toUpperCase() + alias.slice(1) : alias);

/**
 * Szenario-Tausch im Ausdruck: jede Referenz mit Ist-Wort im Namen bekommt das Gegenstück, wenn es existiert.
 * @param exists (table|null, name) → bool
 * @returns {string|null} neuer Ausdruck oder null (nichts getauscht oder ein Gegenstück fehlt)
 */
export function swapScenario(expr, to, exists, { skipTables = [] } = {}) {
    let swapped = 0, failed = 0;
    const out = expr.replace(STR_OR_REF, (m, str, tbl, name) => {
        if (str) { return m; }
        const table = tbl ? unq(tbl) : null;
        if (table && skipTables.includes(table)) { return m; }
        const nm = name.replace(/\]\]/g, "]");
        const word = nm.split(/[\s_\-/()]+/).find(w => ALIASES.AC.includes(w.toLowerCase()));
        if (!word) { return m; }
        for (const alias of [...new Set([caseLike(ALIASES[to][0], word), ...ALIASES[to].map(a => caseLike(a, word)), ...ALIASES[to]])]) {
            const cand = replaceWord(nm, word, alias);
            if (cand !== nm && exists(table, cand)) { swapped++; return `${tbl ?? ""}[${cand.replace(/\]/g, "]]")}]`; }
        }
        failed++;
        return m;
    });
    return swapped && !failed ? out : null;
}

const daxString = s => `"${String(s).replace(/"/g, '""')}"`;

/**
 * @param model  readModelTree(...)
 * @param o.stems     Stämme oder Namen (--measure), sonst Familien mit mindestens zwei Szenarien
 * @param o.accounts  Pfad zum Kontenplan (CSV)
 * @param o.accountKey  'Tabelle'[Spalte] der Faktentabelle für die Beziehung
 * @param o.accountTable  Name der neuen Kontentabelle (Standard Konto)
 * @param o.kpi       false: keine Kennzahl-Gruppe; Liste: diese Stämme
 * @param o.deltas    Abweichungs-Measures ΔPY % und ΔPL % anlegen
 * @returns {{ actions: object[], skipped: {area, what, why}[], files: {path, text}[], notes: string[] }}
 */
export function planScaffold(model, o = {}) {
    const actions = [], skipped = [], files = [], notes = [];
    const dl = model.directLake;
    const measureNames = new Set(allMeasures(model).map(m => m.name));
    const add = a => { actions.push({ phase: 1, ...a }); if (a.kind === "measure") { measureNames.add(a.name); } return a; };
    const skip = (area, what, why) => skipped.push({ area, what, why });
    const tableOf = n => model.tables.get(n);
    const colExists = (t, c) => Boolean(tableOf(t)?.columns.has(c));
    const calcOk = t => !dl && tableOf(t) && tableOf(t).mode !== "directLake";

    // ---- 1 · Datum
    let dt = dateTableOf(model);
    if (!dt) {
        const facts = factDateColumns(model);
        if (!dl && facts.length) {
            const name = model.tables.has("Kalender") ? "Kalender dwg" : "Kalender";
            add({ kind: "calcTable", area: "Datum", table: name, why: "Keine Datumstabelle: Zeitintelligenz (Vorjahr) und Monatsachse brauchen eine.",
                expr: `ADDCOLUMNS (\n    SELECTCOLUMNS ( CALENDARAUTO (), "Datum", [Date] ),\n    "Jahr", YEAR ( [Datum] ),\n    "Monat", MONTH ( [Datum] ),\n    "Monatsname", FORMAT ( [Datum], "MMM" ),\n    "Periode", FORMAT ( [Datum], "YYYY-MM" )\n)` });
            add({ kind: "dataCategory", area: "Datum", table: name, value: "Time", phase: 2, why: "als Datumstabelle markieren" });
            add({ kind: "isKey", area: "Datum", table: name, column: "Datum", phase: 2, why: "Datum ist der Schlüssel der Datumstabelle" });
            add({ kind: "sortBy", area: "Datum", table: name, column: "Monatsname", sortBy: "Monat", phase: 2, why: "Monate Jan..Dez statt alphabetisch" });
            for (const [t, c] of facts) { add({ kind: "relationship", area: "Datum", from: [t, c], to: [name, "Datum"], phase: 2, why: `${t} nach Datum filtern` }); }
            dt = { table: name, dateCol: "Datum", marked: true, keyOk: true, year: { name: "Jahr" }, monthName: { name: "Monatsname" }, period: { name: "Periode" }, flag: null, lastActual: null, created: true };
        } else {
            skip("Datum", "Datumstabelle", dl ? "Direct Lake: berechnete Tabellen gehen nicht. Kalender als Tabelle im Lakehouse anlegen, dann als Datumstabelle markieren."
                : "Keine Datumsspalte in den Faktentabellen gefunden.");
        }
    }
    if (dt && !dt.created) {
        if (!dt.marked) {
            add({ kind: "dataCategory", area: "Datum", table: dt.table, value: "Time", why: "Zeitintelligenz (SAMEPERIODLASTYEAR) braucht eine markierte Datumstabelle." });
        }
        if (!dt.keyOk && dt.dateCol) { add({ kind: "isKey", area: "Datum", table: dt.table, column: dt.dateCol, why: "Datumsspalte als Schlüssel der Datumstabelle" }); }
        if (!dt.dateCol) { skip("Datum", `Datumsspalte in ${dt.table}`, "Keine Spalte vom Typ Datum: in der Quelle anlegen."); }
        const canCalc = calcOk(dt.table) && dt.dateCol;
        const D = dt.dateCol ? ref(dt.table, dt.dateCol) : null;
        if (!dt.monthNo && dt.monthName && canCalc && !colExists(dt.table, "Monat")) {
            add({ kind: "calcColumn", area: "Datum", table: dt.table, name: "Monat", expr: `MONTH ( ${D} )`, formatString: "0", why: "Monatsnummer als Sortierspalte" });
            dt.monthNo = { name: "Monat" };
        }
        if (dt.monthName && !dt.monthName.sortBy) {
            if (dt.monthNo) { add({ kind: "sortBy", area: "Datum", table: dt.table, column: dt.monthName.name, sortBy: dt.monthNo.name, why: "Monate Jan..Dez statt alphabetisch" }); }
            else { skip("Datum", `Sortierspalte für ${dt.monthName.name}`, "Keine Monatsnummer in der Datumstabelle: Spalte Monat in der Quelle anlegen."); }
        } else if (!dt.monthName) {
            if (canCalc) {
                if (!dt.monthNo && !colExists(dt.table, "Monat")) { add({ kind: "calcColumn", area: "Datum", table: dt.table, name: "Monat", expr: `MONTH ( ${D} )`, formatString: "0", why: "Monatsnummer als Sortierspalte" }); dt.monthNo = { name: "Monat" }; }
                add({ kind: "calcColumn", area: "Datum", table: dt.table, name: "Monatsname", expr: `FORMAT ( ${D}, "MMM" )`, why: "Monatsachse für ChartKitchen (Zeitverlauf)" });
                add({ kind: "sortBy", area: "Datum", table: dt.table, column: "Monatsname", sortBy: dt.monthNo.name, why: "Monate Jan..Dez statt alphabetisch" });
                dt.monthName = { name: "Monatsname" };
            } else { skip("Datum", "Monatsname", "Direct Lake: Spalte Monatsname (mit Monat als Sortierspalte) in der Quelle anlegen."); }
        }
        if (!dt.period) {
            if (canCalc && !colExists(dt.table, "Periode")) { add({ kind: "calcColumn", area: "Datum", table: dt.table, name: "Periode", expr: `FORMAT ( ${D}, "YYYY-MM" )`, why: "Periode (Jahr-Monat) für das P&L-Visual" }); dt.period = { name: "Periode" }; }
            else { skip("Datum", "Periode", dl ? "Direct Lake: Spalte Periode (2026-01) in der Quelle anlegen." : "Keine Datumsspalte."); }
        }
        if (!dt.year && canCalc && !colExists(dt.table, "Jahr")) { add({ kind: "calcColumn", area: "Datum", table: dt.table, name: "Jahr", expr: `YEAR ( ${D} )`, formatString: "0", why: "Jahr für Gesamtjahr-Measures und Slicer" }); dt.year = { name: "Jahr" }; }
    }
    const D = dt?.dateCol ? ref(dt.table, dt.dateCol) : null;
    // Zeitbezug einer Kennzahl: Heimattabelle mit der Datumstabelle verbunden (oder reine Measure-Tabelle ohne Spalten)
    const timed = f => Boolean(dt) && (dt.created || f.table === dt.table || tableOf(f.table)?.columns.size === 0
        || model.relationships.some(r => (r.from[0] === f.table && r.to[0] === dt.table) || (r.to[0] === f.table && r.from[0] === dt.table)));

    // ---- 2 · Szenario-Measures
    const fams = families(model);
    const style = tokenStyle(model);
    let chosen;
    if (o.stems?.length) {
        chosen = [];
        for (const s of o.stems) {
            const key = String(s).trim().toLowerCase();
            const f = fams.find(x => x.label.toLowerCase() === key || x.ac.name.toLowerCase() === key || x.stem === slotOf(s).stem);
            if (f) { chosen.push(f); } else { throw new Error(`--measure „${s}“: keine Ist-Kennzahl dieses Namens (vorhanden: ${fams.slice(0, 12).map(x => x.label || x.ac.name).join(", ")}).`); }
        }
    } else {
        chosen = fams.filter(f => f.scenarios.size >= 2);
        if (!chosen.length) {
            const related = new Set(dt ? model.relationships.filter(r => r.to[0] === dt.table).map(r => r.from[0]) : []);
            chosen = fams.filter(f => (related.size ? related.has(f.table) : true) && f.table !== dt?.table);
            if (chosen.length) { notes.push(`Keine Szenario-Familie im Modell: Szenarien für die Ist-Kennzahlen der Faktentabellen (${chosen.map(f => f.label || f.ac.name).join(", ")}). Andere mit --measure.`); }
        }
    }
    const accs = accountTables(model);
    // ---- 2a · Kontendimension aus Kontenplan (vor den Szenarien: die GuV-Kennzahl je Konto bekommt dann PY, PL …)
    if (o.accounts) {
        const acc = readAccounts(o.accounts);
        notes.push(...acc.notes.map(n => `Kontenplan: ${n}`));
        const tname = o.accountTable ?? "Konto";
        if (model.tables.has(tname)) {
            skip("Konten", `Tabelle ${tname}`, `Gibt es schon. Anderen Namen mit --accounts-table wählen.`);
        } else if (dl) {
            const out = path.join(path.dirname(o.accounts), `${tname}.pnl.csv`);
            files.push({ path: out, text: toCsv(acc.columns, acc.rows) });
            skip("Konten", `Tabelle ${tname}`, `Direct Lake: keine eingebetteten Tabellen. ${path.basename(out)} (alle P&L-Spalten) ins Lakehouse laden (fab table load), dann die Tabelle ins Modell nehmen und ${acc.levels.map(l => `${l} nach „${l} Sort“`).join(", ")} sortieren.`);
        } else {
            // Schlüssel in den Faktentabellen
            let keys = [];
            if (o.accountKey) {
                const m = /^'?((?:[^'\[]|'')+?)'?\[(.+)\]$/.exec(String(o.accountKey).trim());
                if (!m || !colExists(m[1].replace(/''/g, "'"), m[2])) { throw new Error(`--account-key ${o.accountKey}: Spalte fehlt im Modell ('Tabelle'[Spalte]).`); }
                keys = [[m[1].replace(/''/g, "'"), m[2]]];
            } else {
                for (const t of model.tables.values()) {
                    if (!t.measures.size && !model.relationships.some(r => r.from[0] === t.name)) { continue; }
                    const c = [...t.columns.values()].find(x => /^(konto|account)[\s_-]*(id|nr|nummer|no|key)$|^kontonummer$/i.test(x.name));
                    if (c && !accs.some(a => a.table === t.name)) { keys.push([t.name, c.name]); }
                }
            }
            const keyType = keys.map(([t, c]) => tableOf(t).columns.get(c).dataType).find(Boolean) ?? "string";
            const columns = acc.columns.map(c => (c.name === "KontoID" && keyType === "int64" ? { ...c, type: "int" } : c));
            if (keyType === "int64" && acc.rows.some(r => !/^-?\d+$/.test(String(r.KontoID)))) { throw new Error("Die Faktentabelle hat Konto-IDs als Zahl, der Kontenplan Text: IDs angleichen oder --account-key setzen."); }
            add({ kind: "table", area: "Konten", table: tname, columns, m: toM(columns, acc.rows), rows: acc.rows.length,
                sortBy: acc.levels.map(l => [l, `${l} Sort`]), why: `P&L-Kontendimension aus ${path.basename(o.accounts)} (${acc.rows.length} Zeilen)` });
            for (const k of keys) { add({ kind: "relationship", area: "Konten", from: k, to: [tname, "KontoID"], why: `${k[0]} nach Konto filtern` }); }
            if (!keys.length) { skip("Konten", `Beziehung zu ${tname}`, "Keine Konto-Spalte in den Faktentabellen erkannt: --account-key \"'Fakten'[KontoID]\" angeben."); }
            // Kennzahl je Konto fürs P&L-Visual: aus der Summe des Ist-Measures auf der Faktentabelle mit der Konto-Spalte
            if (keys.length && !fams.some(f => f.perAccount) && !measureNames.has("GuV AC")) {
                const fact = keys[0][0];
                const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                const sumRx = new RegExp(String.raw`SUM\s*\(\s*(?:'${esc(fact.replace(/'/g, "''"))}'|${esc(fact)})\s*\[([^\]]+)\]\s*\)`, "i");
                const src = chosen.map(f => sumRx.exec(f.ac.expr)).find(Boolean);
                if (src) {
                    const ac = { name: "GuV AC", table: fact, expr: `SUM ( ${ref(fact, src[1])} )`, formatString: chosen[0]?.ac.formatString ?? "#,##0", displayFolder: "GuV" };
                    add({ kind: "measure", area: "Konten", stem: "GuV", slot: "AC", table: fact, name: ac.name, expr: ac.expr, formatString: ac.formatString, displayFolder: ac.displayFolder,
                        description: `Ist je Konto, positiv wie gebucht; Vorzeichen über ${tname}[SignConvention] im P&L-Visual. ${BY}`, why: "Kennzahl je Konto für das P&L-Visual" });
                    chosen.push({ stem: "guv", label: "GuV", table: fact, ac, word: "AC", slots: {}, scenarios: new Set(["AC"]), perAccount: true, stock: false, planned: { AC: ac.name } });
                } else {
                    notes.push(`Für das P&L-Visual braucht es Kennzahlen je Konto (z. B. „GuV AC“ = SUM der Ist-Werte, Vorzeichen über ${tname}[SignConvention]); kein Ist-Measure mit SUM auf ${fact} gefunden, darum von Hand.`);
                }
            }
        }
    } else if (!accs.length) {
        skip("Konten", "Kontendimension", "Kein Kontenplan angegeben: --accounts kontenplan.csv (KontoID, Konto, ParentID oder L1..Ln, SortOrder, RowType, FormulaDef, SignConvention).");
    } else {
        for (const a of accs.filter(x => x.missing.length)) {
            skip("Konten", `${a.table}: ${a.missing.join(", ")}`, "Spalten in der Quelle ergänzen (dwg erfindet keine Kontenlogik).");
        }
    }
    const nameFor = (f, scen) => {
        const base = f.word ? replaceWord(f.ac.name, f.word, style[scen] ?? scen) : `${f.ac.name} ${style[scen] ?? scen}`;
        return base.trim();
    };
    const exists = (table, name) => (table ? (tableOf(table)?.measures.has(name) || tableOf(table)?.columns.has(name) || measureNames.has(name)) : measureNames.has(name));
    const skipTables = dt ? [dt.table] : [];
    const slotName = (f, slot) => f.slots[slot]?.name ?? f.planned?.[slot] ?? null;
    const measure = (f, slot, name, expr, why, extra = {}) => {
        add({ kind: "measure", area: "Szenarien", stem: f.label, slot, table: f.table, name, expr, formatString: extra.formatString ?? f.ac.formatString,
            displayFolder: f.ac.displayFolder, description: `${extra.description ?? why} ${BY}`, why });
        (f.planned ??= {})[slot] = name;
    };
    // Tausch in mehreren Runden: „DB PY“ braucht „Umsatz PY“, das in derselben Runde entstehen kann
    for (let round = 0; round < 3; round++) {
        for (const f of chosen) {
            for (const scen of ["PY", "PL", "FC"]) {
                if (slotName(f, scen)) { continue; }
                const e = swapScenario(f.ac.expr, scen, exists, { skipTables });
                if (e) { measure(f, scen, nameFor(f, scen), e, `${({ PY: "Vorjahr", PL: "Plan", FC: "Forecast" })[scen]} wie ${f.ac.name}, Szenario getauscht.`); }
            }
        }
    }
    let helper = null;
    const lastActual = () => {
        if (dt?.flag) { return null; }
        if (helper) { return helper; }
        if (dt?.lastActual) { helper = dt.lastActual.name; return helper; }
        const order = allMeasures(model).map(m => m.name);
        const main = fams.find(f => f.perAccount && /^(guv|g&v|p&l|pnl|gewinn|income)/i.test(f.stem))
            ?? [...chosen].sort((a, b) => b.scenarios.size - a.scenarios.size || order.indexOf(a.ac.name) - order.indexOf(b.ac.name))[0];
        if (!main || !D) { return null; }
        helper = "Letzter Ist-Tag";
        if (!measureNames.has(helper)) {
            add({ kind: "measure", area: "Szenarien", slot: "helper", table: main.table, name: helper, formatString: "dd.MM.yyyy", displayFolder: main.ac.displayFolder,
                expr: `EOMONTH (\n    CALCULATE (\n        MAXX ( FILTER ( VALUES ( ${D} ), NOT ISBLANK ( ${mref(main.ac.name)} ) ), ${D} ),\n        REMOVEFILTERS ()\n    ),\n    0\n)`,
                description: `Letzter Tag des letzten Monats mit Ist (${main.ac.name}), für die Measures „bis Ist“. ${BY}`, why: "Grenze für „bis Ist“ (keine Ist-Spalte in der Datumstabelle)" });
        }
        return helper;
    };
    for (const f of chosen) {
        const sc = { PY: "Vorjahr", PL: "Plan", FC: "Forecast" };
        if (!slotName(f, "PY")) {
            if (D && !timed(f)) { skip("Szenarien", nameFor(f, "PY"), `${f.table} ist nicht mit der Datumstabelle ${dt.table} verbunden: kein Vorjahr per Zeitintelligenz.`); }
            else if (D) { measure(f, "PY", nameFor(f, "PY"), `CALCULATE ( ${mref(f.ac.name)}, SAMEPERIODLASTYEAR ( ${D} ) )`, `Vorjahr per Zeitintelligenz aus ${f.ac.name}.`); }
            else { skip("Szenarien", nameFor(f, "PY"), "Keine Datumstabelle für die Zeitintelligenz."); }
        }
        for (const scen of ["PL", "FC"]) {
            if (!slotName(f, scen)) { skip("Szenarien", nameFor(f, scen), `Keine ${sc[scen]}daten: im Ausdruck von ${f.ac.name} fehlt ein Gegenstück mit ${style[scen] ?? scen} (Spalte oder Measure). ${sc[scen]} in die Faktentabelle laden, dann erneut.`); }
        }
        // bis Ist und Gesamtjahr nur für Flussgrößen; ein Bestand (Bilanz, Liquidität) gilt am Stichtag
        if (f.stock || !timed(f)) { continue; }
        // bis Ist
        for (const scen of ["PY", "PL"]) {
            const slot = `${scen} bis Ist`;
            const base = slotName(f, scen);
            if (!base || slotName(f, slot)) { continue; }
            const name = `${base} bis Ist`;
            if (dt?.flag) {
                measure(f, slot, name, `CALCULATE ( ${mref(base)}, ${ref(dt.table, dt.flag.name)} = TRUE () )`, `${sc[scen]} nur über die Monate mit Ist.`);
            } else {
                const h = lastActual();
                if (!h) { skip("Szenarien", name, "Keine Datumstabelle für die Grenze „bis Ist“."); continue; }
                measure(f, slot, name, `VAR _bis = ${mref(h)}\nRETURN\n    CALCULATE ( ${mref(base)}, KEEPFILTERS ( ${D} <= _bis ) )`, `${sc[scen]} nur über die Monate mit Ist (bis ${h}).`);
            }
        }
        // Gesamtjahr
        for (const scen of ["PL", "FC"]) {
            const slot = `${scen} FY`;
            const base = slotName(f, scen);
            if (!base || slotName(f, slot)) { continue; }
            if (!dt?.dateCol) { skip("Szenarien", `${base} FY`, "Keine Datumstabelle."); continue; }
            const expr = dt.year
                ? `CALCULATE ( ${mref(base)}, REMOVEFILTERS ( '${dt.table.replace(/'/g, "''")}' ), VALUES ( ${ref(dt.table, dt.year.name)} ) )`
                : `VAR _j = YEAR ( MAX ( ${D} ) )\nRETURN\n    CALCULATE ( ${mref(base)}, REMOVEFILTERS ( '${dt.table.replace(/'/g, "''")}' ), DATESBETWEEN ( ${D}, DATE ( _j, 1, 1 ), DATE ( _j, 12, 31 ) ) )`;
            measure(f, slot, `${base} FY`, expr, `${sc[scen]} Gesamtjahr der gewählten Jahre, in jedem Monat gleich.`);
        }
        // Abweichungen
        if (o.deltas) {
            for (const scen of ["PY", "PL"]) {
                if (f.slots[`D${scen}%`] || f.planned?.[`D${scen}%`]) { continue; }
                const cmp = slotName(f, `${scen} bis Ist`) ?? slotName(f, scen);
                if (!cmp) { continue; }
                const label = f.label ? `${f.label} Δ${style[scen] ?? scen} %` : `Δ${style[scen] ?? scen} %`;
                measure(f, `D${scen}%`, label, `DIVIDE ( ${mref(f.ac.name)} - ${mref(cmp)}, ABS ( ${mref(cmp)} ) )`, `Abweichung ${f.ac.name} gegen ${cmp} in Prozent.`, { formatString: PCT });
            }
        }
    }

    // ---- 3 · Sortierspalten
    const sorts = sortColumns(model, { skipTables: accs.map(a => a.table) });
    for (const s of sorts.missing) { add({ kind: "sortBy", area: "Sortierung", table: s.table, column: s.col, sortBy: s.sibling, why: `Reihenfolge aus ${s.sibling} statt alphabetisch` }); }
    for (const a of accs) {
        const t = tableOf(a.table);
        for (const l of a.levelSort.filter(x => !x.sortBy)) {
            const cands = [`${l.col} Sort`, `${l.col}Sort`, `${l.col}_Sort`, `${l.col} Sortierung`].map(n => [...t.columns.keys()].find(k => k.toLowerCase() === n.toLowerCase())).filter(Boolean);
            if (cands.length) { add({ kind: "sortBy", area: "Konten", table: a.table, column: l.col, sortBy: cands[0], why: "Ebene in GuV-Reihenfolge statt alphabetisch" }); }
        }
    }

    // ---- 4 · Kennzahl-Calculation-Group
    const kd = kpiDimensions(model);
    if (o.kpi !== false && !kd.calcGroups.length && !kd.tables.some(t => t.used)) {
        let items;
        if (Array.isArray(o.kpi) && o.kpi.length) {
            items = o.kpi.map(k => {
                const f = fams.find(x => x.label.toLowerCase() === String(k).toLowerCase() || x.ac.name.toLowerCase() === String(k).toLowerCase());
                if (!f) { throw new Error(`--kpi „${k}“: keine Ist-Kennzahl dieses Namens.`); }
                return f;
            });
        } else {
            // Reihenfolge wie im Modell (Umsatz vor DB vor EBIT), nur Kennzahlen mit Zeitbezug
            const order = allMeasures(model).map(m => m.name);
            items = fams.filter(f => !f.perAccount && !f.stock && f.label && (f.scenarios.size >= 2 || f.planned) && f.table !== dt?.table && timed(f))
                .sort((a, b) => order.indexOf(a.ac.name) - order.indexOf(b.ac.name)).slice(0, 8);
        }
        const name = model.tables.has("Kennzahl") ? null : "Kennzahl";
        if (!items.length) { skip("Kennzahl", "Calculation Group Kennzahl", "Keine Kennzahl mit Ist und Vergleich (Familie mit mindestens zwei Szenarien)."); }
        else if (!name) { skip("Kennzahl", "Calculation Group Kennzahl", "Eine Tabelle „Kennzahl“ gibt es schon."); }
        else {
            const slots = ["AC", "PY", "PL", "FC", "PY bis Ist", "PL bis Ist"].filter(s => items.some(f => slotName(f, s)));
            const home = items[0].table;
            const base = Object.fromEntries(slots.map(s => [s, `Kennzahl ${s === "AC" || s === "PY" || s === "PL" || s === "FC" ? (style[s] ?? s) : s.replace(/^(PY|PL)/, m => style[m] ?? m)}`]));
            for (const s of slots) {
                if (measureNames.has(base[s])) { continue; }
                add({ kind: "measure", area: "Kennzahl", table: home, name: base[s], expr: "BLANK ()", displayFolder: "Kennzahl", slot: s,
                    description: `Platzhalter: liefert mit der Calculation Group Kennzahl das Szenario ${s} der gewählten Kennzahl. ${BY}`, why: "Wert je Kennzahl für KPI-Karten" });
            }
            const sel = slots.map(s => mref(base[s])).join(", ");
            const prec = Math.max(0, ...kd.calcGroups.map(c => c.precedence)) + 10;
            add({ kind: "calcGroup", area: "Kennzahl", table: name, column: "Kennzahl", precedence: prec, why: "KPI-Karten (ChartKitchen cards) mit Kategorie = Kennzahl",
                items: items.map((f, i) => ({
                    name: f.label, ordinal: i,
                    expr: `SWITCH (\n    TRUE (),\n${slots.map(s => `    ISSELECTEDMEASURE ( ${mref(base[s])} ), ${slotName(f, s) ? mref(slotName(f, s)) : "BLANK ()"},`).join("\n")}\n    SELECTEDMEASURE ()\n)`,
                    format: f.ac.formatString ? `IF ( ISSELECTEDMEASURE ( ${sel} ), ${daxString(f.ac.formatString)}, SELECTEDMEASUREFORMATSTRING () )` : null,
                })),
                bind: { category: ref(name, "Kennzahl"), actual: mref(base.AC), ...(base["PL bis Ist"] ? { plan: mref(base["PL bis Ist"]) } : base.PL ? { plan: mref(base.PL) } : {}),
                    ...(base["PY bis Ist"] ? { previousYear: mref(base["PY bis Ist"]) } : base.PY ? { previousYear: mref(base.PY) } : {}) } });
            if (!model.discourageImplicitMeasures) { notes.push("Die Calculation Group schaltet „implizite Measures“ ab (discourageImplicitMeasures): Visuals mit Summe(Spalte) statt Measure vorher prüfen."); }
        }
    }

    return { actions, skipped, files, notes, dateTable: dt?.table ?? null };
}
