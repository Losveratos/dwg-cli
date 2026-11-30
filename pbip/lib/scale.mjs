// Gemeinsame Skala je Einheit in Power BI (docs/notation.md 4.4, Paket 2.5b; Kitchen-Punkt K1): aus der Begleitdatei
// `<spec>.scale.json` (Snapshot, pbip/lib/snapshot.mjs) Bericht-Measures für die Rollen `scaleMax` und `scaleVarMax`.
//
// Je Kachel k einer Gruppe G:   IF ( NOT ISBLANK ( <erstes Wert-Measure> ), f_k * R_G )
//   R_G = größter Einzelwert der Wert-Rollen über die Kacheln der Gruppe, je Kachel j ein Term
//         CALCULATE ( MAXX ( SUMMARIZE ( <Faktentabelle>, <Spalten von j mit Sortierspalten> ), <größtes Wert-Measure> ),
//                     ALLSELECTED ( <Spalten aller Kacheln der Gruppe> ), <Filter von j>, REMOVEFILTERS ( <Filterspalten anderer Kacheln> ) )
//   f_k = wirksames Maximum der Kachel im Snapshot / R im Startkontext.
// ALLSELECTED über die Spalten aller Kacheln: in Kachel k filtert jede Zeile ihre eigenen Spalten, die Terme der
// anderen Kacheln dürfen das nicht sehen; Sortierspalten gehören dazu (sonst filtert jede Zeile sie weiter). Die
// Filter der Kachel j (Visual-Filter) wirken in Kachel k nicht, darum stehen sie im Term; Filterspalten, die nur
// andere Kacheln haben, nimmt REMOVEFILTERS heraus. Slicer und Seitenfilter gelten für alle Kacheln und bleiben.
//
// Ohne DOM und ohne Adapter: die Messung steckt im Snapshot, hier entstehen nur DAX, Bindung und Bericht-Erweiterung.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseRef, resolveField } from "./tmdl.mjs";

/** Wert-Rollen je Visual: aus ihnen entsteht die Bezugsgröße R (Harness und DAX gleich) */
export const VALUE_ROLES = {
    chartkitchen: ["actual", "previousYear", "plan", "forecast", "prevForecast", "benchmark"],
    pnl: ["ac", "py", "pl", "fc"],
};
/** Rollen aus Kitchen-Punkt K1 (ChartKitchen 1.60, P&L 1.10) */
export const SCALE_ROLES = { max: "scaleMax", varMax: "scaleVarMax" };
/** Name der Annotation an jedem Bericht-Measure der Skala; der Paritätstest rechnet den Wert daraus nach */
export const ANNOTATION = "dwg.scale";
export const EXTENSION_SCHEMA = "https://developer.microsoft.com/json-schemas/fabric/item/report/definition/reportExtension/1.0.0/schema.json";
/** Anzeigeordner der Bericht-Measures */
export const DISPLAY_FOLDER = "Skala je Einheit (dwg)";
/** Stand des Dateiformats der Begleitdatei */
export const SCALE_FILE_VERSION = 1;

/** specs/notation.json → specs/notation.scale.json */
export const scaleFileOf = specFile => specFile.replace(/(\.scale)?\.json$/i, "") + ".scale.json";

const q = s => `'${String(s).replace(/'/g, "''")}'`;
const colRef = (table, name) => `${q(table)}[${String(name).replace(/]/g, "]]")}]`;
const asList = v => [].concat(v ?? []).filter(x => typeof x === "string" && x);

/** Erstes gebundenes Wert-Measure der Kachel: Schutz gegen leere Kategorien (IF NOT ISBLANK) und Heimattabelle */
export function guardOf(tile) {
    for (const role of VALUE_ROLES[tile.visual] ?? []) {
        const ref = asList(tile.bindings?.[role])[0];
        if (ref) { return { role, ref }; }
    }
    return null;
}

/**
 * Term einer Kachel für R: gruppierende Rollen (kinds[role] === "Grouping") und Wert-Rollen, die Spalten mit ihren
 * Sortierspalten aus dem Modell, die Wert-Measures und die Kachelfilter. `bindings` ist der Teil der Rollen, den der
 * Paritätstest abfragt (gleiche Abfrage wie die Kachel, nur mit den Wert-Rollen). In Drill-Rollen (`drill`,
 * capabilities.drilldown) fragt Power BI nur die aktive, oberste Ebene ab: dort zählt nur das erste Feld.
 */
export function termOf(tile, model, kinds, drill = []) {
    const bindings = {};
    const columns = [];
    const values = [];
    const measures = [];
    for (const [role, refs] of Object.entries(tile.bindings ?? {})) {
        if (kinds[role] === "Grouping") {
            const used = drill.includes(role) ? asList(refs).slice(0, 1) : asList(refs);
            bindings[role] = drill.includes(role) && Array.isArray(refs) ? used : refs;
            for (const r of used) { if (!columns.includes(r)) { columns.push(r); } }
        } else if ((VALUE_ROLES[tile.visual] ?? []).includes(role)) {
            bindings[role] = refs;
            values.push(role);
        }
    }
    for (const role of VALUE_ROLES[tile.visual] ?? []) {
        if (values.includes(role)) { measures.push(asList(tile.bindings[role])[0]); }
    }
    const sortColumns = [];
    for (const c of columns) {
        let col;
        try { col = resolveField(model, c, "Grouping"); } catch { continue; }
        if (col.sortBy) {
            const s = colRef(col.table, col.sortBy);
            if (!columns.includes(s) && !sortColumns.includes(s)) { sortColumns.push(s); }
        }
    }
    return { tile: tile.id, visual: tile.visual, bindings, values, columns, sortColumns, measures, filters: tile.filters ?? [] };
}

/** Zahl für DAX: ohne Exponent, Punkt als Dezimaltrenner, höchstens 10 signifikante Stellen */
export function daxNumber(x) {
    if (!Number.isFinite(x)) { throw new Error(`Keine endliche Zahl: ${x}`); }
    if (x === 0) { return "0"; }
    const digits = Math.max(0, Math.min(20, 9 - Math.floor(Math.log10(Math.abs(x)))));
    const t = x.toFixed(digits);
    return t.includes(".") ? t.replace(/0+$/, "").replace(/\.$/, "") : t;
}

/** Filterwert als DAX-Literal, passend zum Datentyp der Spalte */
function daxLiteral(v, dataType) {
    if (v === null) { return "BLANK ()"; }
    if (typeof v === "boolean") { return v ? "TRUE ()" : "FALSE ()"; }
    if (typeof v === "number") { return daxNumber(v); }
    const m = dataType === "dateTime" ? /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(v) : null;
    if (m) {
        const d = `DATE ( ${+m[1]}, ${+m[2]}, ${+m[3]} )`;
        return m[4] && (+m[4] || +m[5] || +(m[6] ?? 0)) ? `${d} + TIME ( ${+m[4]}, ${+m[5]}, ${+(m[6] ?? 0)} )` : d;
    }
    return `"${String(v).replace(/"/g, '""')}"`;
}

/** Spaltenreferenz einheitlich ('T'[C]) */
const norm = (model, ref) => {
    const r = parseRef(ref);
    return colRef(r.table, r.name);
};

/** Measure-Referenz ([M], wie DAX es empfiehlt: Measures ohne Tabelle) und Heimattabelle */
function measureRef(model, ref) {
    const m = resolveField(model, ref, "Measure");
    return { table: m.table, name: m.name, dax: `[${m.name.replace(/]/g, "]]")}]` };
}

/** Einrückung je Ebene */
const IND = "    ";
const indentLines = t => t.split("\n").map(l => IND + l).join("\n");

/** Funktionsaufruf, einzeilig wenn kurz, sonst ein Argument je Zeile (wie DAX Formatter) */
function call(name, args) {
    const one = `${name} ( ${args.join(", ")} )`;
    if (!args.some(x => x.includes("\n")) && one.length <= 100) { return one; }
    return `${name} (\n${args.map(indentLines).join(",\n")}\n)`;
}

/** a, b, c → MAX ( a, MAX ( b, c ) ) */
const nestMax = list => (list.length === 1 ? list[0] : call("MAX", [list[0], nestMax(list.slice(1))]));

/** Spalten nach Tabelle (ALLSELECTED nimmt nur Spalten einer Tabelle) */
function byTable(cols) {
    const out = new Map();
    for (const c of cols) {
        const { table } = parseRef(c);
        if (!out.has(table)) { out.set(table, []); }
        if (!out.get(table).includes(c)) { out.get(table).push(c); }
    }
    return out;
}

/** Tabellen, die von `fact` über Beziehungen (viele zu eins, from → to) erreichbar sind, `fact` eingeschlossen */
function reachable(model, fact) {
    const seen = new Set([fact]);
    const todo = [fact];
    while (todo.length) {
        const t = todo.pop();
        for (const r of model.relationships ?? []) {
            if (r.from?.[0] === t && !seen.has(r.to?.[0])) { seen.add(r.to[0]); todo.push(r.to[0]); }
        }
    }
    return seen;
}

/**
 * DAX für R_G: je Term ein CALCULATE, verschachtelt über MAX. Faktentabelle eines Terms ist die Heimattabelle seines
 * ersten Measures; sie muss Spalten haben (SUMMARIZE über eine reine Measure-Tabelle liefert nichts) und über
 * Beziehungen zu jeder gruppierenden Spalte führen (sonst scheitert SUMMARIZE im Measure). Grenze: ein Kachelfilter
 * ersetzt im Term einen Slicer auf derselben Spalte, und REMOVEFILTERS auf Filterspalten anderer Kacheln entfernt auch
 * Slicer auf diesen Spalten (DAX unterscheidet Visual-Filter und Slicer nicht); in Desktop gegenprüfen.
 */
export function referenceDax(terms, model) {
    const all = [];
    const filterCols = [];
    for (const t of terms) {
        for (const c of [...t.columns, ...t.sortColumns]) { const n = norm(model, c); if (!all.includes(n)) { all.push(n); } }
        for (const f of t.filters) { const n = norm(model, f.column); if (!filterCols.includes(n)) { filterCols.push(n); } }
    }
    const parts = terms.map(t => {
        if (!t.measures.length) { throw new Error(`Kachel ${t.tile}: keine Wert-Rolle gebunden, R lässt sich nicht bilden.`); }
        const ms = t.measures.map(r => measureRef(model, r));
        const fact = ms[0].table;
        if (!model.tables.get(fact)?.columns.size) {
            throw new Error(`Kachel ${t.tile}: '${fact}' hat keine Spalten (reine Measure-Tabelle), SUMMARIZE braucht die Faktentabelle.`);
        }
        if (model.relationships) {
            const ok = reachable(model, fact);
            for (const c of [...t.columns, ...t.sortColumns]) {
                let col;
                try { col = resolveField(model, c, "Grouping"); } catch { continue; }
                if (!ok.has(col.table)) {
                    throw new Error(`Kachel ${t.tile}: '${fact}' (Tabelle des Measures) führt über keine Beziehung zu ${c}, SUMMARIZE ginge ins Leere.`);
                }
            }
        }
        const cols = [...t.columns, ...t.sortColumns].map(c => norm(model, c));
        const value = nestMax(ms.map(m => m.dax));
        const inner = cols.length ? call("MAXX", [call("SUMMARIZE", [q(fact), ...cols]), value]) : value;
        const mods = [];
        for (const [, list] of byTable(all)) { mods.push(call("ALLSELECTED", list)); }
        const own = new Set();
        for (const f of t.filters) {
            const n = norm(model, f.column);
            own.add(n);
            let dataType;
            try { dataType = resolveField(model, f.column, "Grouping").dataType; } catch { dataType = undefined; }
            mods.push(`${n} IN { ${f.values.map(v => daxLiteral(v, dataType)).join(", ")} }`);
        }
        for (const c of filterCols) { if (!own.has(c)) { mods.push(call("REMOVEFILTERS", [c])); } }
        return call("CALCULATE", [inner, ...mods]);
    });
    return nestMax(parts);
}

/** Bericht-Measure einer Kachel: IF ( NOT ISBLANK ( guard ), f * R ) */
export function scaleMeasureDax({ guard, factor, terms, model }) {
    const g = measureRef(model, guard.ref);
    return `VAR _r =\n${indentLines(referenceDax(terms, model))}\nRETURN\n${IND}IF ( NOT ISBLANK ( ${g.dax} ), ${daxNumber(factor)} * _r )`;
}

/**
 * Fingerabdruck einer Kachel für die Begleitdatei: alles, was Abfrage, Darstellung oder Fläche ändert (Visual,
 * Rechteck, Rollen, Filter, Objekte nach applyNotation, Sortierung) samt Seitenfiltern und Slicer-Startauswahl.
 * Ändert er sich, ist der Snapshot veraltet und `pbip pages` bindet die Gruppe nicht.
 */
export function tileFingerprint(spec, page, tile) {
    const pick = {
        visual: tile.visual, rect: tile.rect, bindings: tile.bindings, filters: tile.filters ?? [], objects: tile.objects ?? {},
        sortBy: tile.sortBy ?? {}, showItemsWithNoData: Boolean(tile.showItemsWithNoData), pageFilters: page.filters ?? [],
        slicers: (spec.slicers ?? []).map(s => ({ column: s.column, default: s.default ?? [] })),
    };
    return crypto.createHash("sha1").update(stable(pick)).digest("hex").slice(0, 16);
}

/** JSON mit sortierten Schlüsseln (Reihenfolge der Objekte egal) */
function stable(v) {
    if (Array.isArray(v)) { return `[${v.map(stable).join(",")}]`; }
    if (v && typeof v === "object") { return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`; }
    return JSON.stringify(v ?? null);
}

/** Begleitdatei lesen und grob prüfen */
export function readScaleFile(file) {
    if (!fs.existsSync(file)) { throw new Error(`Begleitdatei ${file} nicht gefunden.`); }
    let data;
    try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { throw new Error(`Begleitdatei ${file}: ${e.message}`); }
    if (data?.version !== SCALE_FILE_VERSION || !Array.isArray(data.pages)) {
        throw new Error(`Begleitdatei ${file}: kein Skalen-Snapshot (version ${SCALE_FILE_VERSION}, pages erwartet).`);
    }
    return data;
}

/** Name des Bericht-Measures: eindeutig je Seite und Kachel */
export const measureName = (pageLabel, tileId, role) => `Skala ${role === SCALE_ROLES.varMax ? "Δ max" : "max"} (${pageLabel}, ${tileId})`;

/**
 * Bericht-Measures und Bindungen aus der Begleitdatei für eine Spec nach applyNotation. `labelOf(page)` ist der
 * Seitenname im Bericht (pageLabel), `kinds(visual)` die Rollenarten des Visuals.
 * Ergebnis: measures [{ entity, measure }] (measure im Format von reportExtensions.json), tiles Map
 * "<Seitenname>\u0000<Kachel>" → { roles: { scaleMax: { entity, name } … }, objects }, warnings.
 * Eine Gruppe wird nur gebunden, wenn sie in Spec und Begleitdatei dieselben Kacheln mit gleichem Fingerabdruck hat.
 */
export function scaleBindings(spec, model, scale, { labelOf, kinds, drill = () => [] }) {
    const measures = [];
    const tiles = new Map();
    const warnings = [];
    const taken = new Set([...model.tables.values()].flatMap(t => [...t.measures]));
    for (const page of spec.pages ?? []) {
        const label = labelOf(page);
        const sp = scale.pages.find(p => p.page === label);
        const named = new Map(page.tiles.filter(t => t.id).map(t => [t.id, t]));
        if (!sp) {
            const keys = page.tiles.map(t => t.scale?.group).filter(Boolean);
            if (keys.some((k, i) => keys.indexOf(k) !== i)) { warnings.push(`Skala: Seite „${label}“ fehlt in der Begleitdatei, keine gemeinsame Skala.`); }
            continue;
        }
        for (const g of sp.groups ?? []) {
            const ids = Object.keys(g.tiles ?? {});
            const now = page.tiles.filter(t => t.id && t.scale?.group === g.group).map(t => t.id);
            const stale = ids.filter(id => !named.has(id) || tileFingerprint(spec, page, named.get(id)) !== g.tiles[id].fingerprint);
            if (stale.length || now.length !== ids.length || now.some(id => !ids.includes(id))) {
                const why = stale.length ? `Kachel ${stale.join(", ")} geändert` : `Kacheln der Gruppe jetzt ${now.join(", ") || "keine"}, im Snapshot ${ids.join(", ")}`;
                warnings.push(`Skala: Seite „${label}“, Gruppe ${g.group}: Snapshot veraltet (${why}), keine gemeinsame Skala. Neu: dwg scale snapshot.`);
                continue;
            }
            if (!(g.r > 0)) { warnings.push(`Skala: Seite „${label}“, Gruppe ${g.group}: keine Bezugsgröße R (keine positiven Werte im Startkontext), nicht gebunden.`); continue; }
            const terms = ids.map(id => termOf(named.get(id), model, kinds(named.get(id).visual), drill(named.get(id).visual)));
            for (const id of ids) {
                const tile = named.get(id);
                const snap = g.tiles[id];
                const entry = { roles: {}, objects: snap.objects ?? null };
                const guard = guardOf(tile);
                const add = (role, factor) => {
                    if (!(factor > 0)) { return; }
                    if (!kinds(tile.visual)[role]) {
                        warnings.push(`Skala: Kachel ${id} (${label}): ${tile.visual} kennt die Rolle ${role} nicht (ChartKitchen ab 1.60, P&L ab 1.10), nicht gebunden.`);
                        return;
                    }
                    const name = measureName(label, id, role);
                    if (taken.has(name)) { throw new Error(`Skala: Measure „${name}“ gibt es schon im Modell.`); }
                    taken.add(name);
                    const home = resolveField(model, guard.ref, "Measure").table;
                    const refs = [];
                    for (const r of [guard.ref, ...terms.flatMap(t => t.measures)]) {
                        const m = resolveField(model, r, "Measure");
                        if (!refs.some(x => x.entity === m.table && x.name === m.name)) { refs.push({ entity: m.table, name: m.name }); }
                    }
                    const note = {
                        v: SCALE_FILE_VERSION, page: label, tile: id, group: g.group, role, factor, guard: guard.role, stand: scale.stand,
                        converged: !(g.problems ?? []).length,
                        terms: terms.map(t => ({ tile: t.tile, visual: t.visual, bindings: t.bindings, values: t.values, filters: t.filters })),
                    };
                    measures.push({
                        entity: home,
                        measure: {
                            name,
                            dataType: "Double",
                            expression: scaleMeasureDax({ guard, factor, terms, model }),
                            formatString: "0",
                            displayFolder: DISPLAY_FOLDER,
                            description: `${role === SCALE_ROLES.varMax ? "Δ-Skala" : "Skala"} der Kachel ${id} auf „${label}“: Faktor ${daxNumber(factor)} auf das größte Einzelmaximum der Gruppe ${g.group} (Snapshot ${scale.stand}). Erzeugt von dwg pbip pages.`,
                            annotations: [{ name: ANNOTATION, value: JSON.stringify(note) }],
                            references: { measures: refs },
                        },
                    });
                    entry.roles[role] = { entity: home, name };
                };
                if (!guard) { warnings.push(`Skala: Kachel ${id} (${label}): kein Wert-Measure gebunden, nicht gebunden.`); }
                else {
                    add(SCALE_ROLES.max, snap.factor);
                    add(SCALE_ROLES.varMax, snap.varFactor);
                }
                if (Object.keys(entry.roles).length || entry.objects) { tiles.set(`${label}\u0000${id}`, entry); }
            }
        }
    }
    return { measures, tiles, warnings };
}

/** Annotation dwg.scale eines Bericht-Measures, sonst null */
export function scaleNote(measure) {
    const a = (measure?.annotations ?? []).find(x => x.name === ANNOTATION);
    if (!a) { return null; }
    try { return JSON.parse(a.value); } catch { return null; }
}

const extFile = reportDir => path.join(reportDir, "definition", "reportExtensions.json");

/** reportExtensions.json lesen (ohne Datei: null) */
export function readExtensions(reportDir) {
    const f = extFile(reportDir);
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
}

/**
 * Bericht-Measures der Skala für die Seiten `pageLabels` ersetzen: alte Measures mit Annotation dwg.scale dieser
 * Seiten fallen weg, neue kommen unter ihre Tabelle. Fremde Measures bleiben. Bleibt keine Tabelle übrig, wird die
 * Datei gelöscht (eine leere Liste lässt Power BI Desktop beim Laden scheitern).
 * Gibt die Zahl der geschriebenen Measures zurück.
 */
export function writeExtensions(reportDir, pageLabels, measures) {
    const old = readExtensions(reportDir);
    if (!old && !measures.length) { return 0; }
    const labels = new Set(pageLabels);
    const ext = { $schema: EXTENSION_SCHEMA, name: old?.name ?? "extension", entities: [] };
    for (const e of old?.entities ?? []) {
        const keep = (e.measures ?? []).filter(m => { const n = scaleNote(m); return !(n && labels.has(n.page)); });
        if (keep.length || !e.measures) { ext.entities.push({ ...e, ...(e.measures ? { measures: keep } : {}) }); }
    }
    for (const { entity, measure } of measures) {
        let e = ext.entities.find(x => x.name === entity);
        if (!e) { e = { name: entity, measures: [] }; ext.entities.push(e); }
        e.measures ??= [];
        e.measures = e.measures.filter(m => m.name !== measure.name);
        e.measures.push(measure);
    }
    const f = extFile(reportDir);
    if (!ext.entities.length) { fs.rmSync(f, { force: true }); return 0; }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(ext, null, 2) + "\n");
    return measures.length;
}
