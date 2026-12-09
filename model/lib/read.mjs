// Liest ein *.SemanticModel/definition (TMDL) als Baum für dwg model check und scaffold: Tabellen mit Kategorie
// (dataCategory), Spalten (Datentyp, Sortierspalte, Schlüssel, ausgeblendet, berechnet), Measures (Ausdruck,
// Format, Ordner), Calculation Groups mit Elementen, Partitionen (Speichermodus) und Beziehungen.
//
// Der Leser folgt der TMDL-Struktur über die Einrückung (Tabs): ein Objekt auf Ebene d, seine Eigenschaften und
// Kinder auf d+1, mehrzeilige Ausdrücke auf d+2 oder tiefer. Ändern tut dwg ein Modell nie selbst, sondern über `te`.
import fs from "node:fs";
import path from "node:path";
import { unquote } from "../../pbip/lib/tmdl.mjs";

const OBJECT = /^(table|column|measure|calculationGroup|calculationItem|partition|hierarchy|level|relationship|model|annotation|extendedProperty|perspective|role|expression|culture|ref|changedProperty|variation|dataSource|cultureInfo|linguisticMetadata|translation)\b(?!\s*:)\s*(.*)$/;
const NAME = /^('(?:[^']|'')*'|[^\s=']+)\s*(?:=\s*(.*))?$/;

const depth = line => /^\t*/.exec(line)[0].length;

/** Zeilen einer TMDL-Datei → Knoten { type, name, value, props, flags, children, expr, description } */
export function parseTmdl(text) {
    const lines = text.split(/\r?\n/);
    const root = { type: "root", children: [], props: {}, flags: new Set() };
    const stack = [{ node: root, d: -1 }];
    let desc = [];
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (!raw.trim()) { continue; }
        const d = depth(raw), s = raw.trim();
        while (stack.length > 1 && stack[stack.length - 1].d >= d) { stack.pop(); }
        const parent = stack[stack.length - 1].node;
        if (s.startsWith("///")) { desc.push(s.slice(3).trim()); continue; }
        const o = OBJECT.exec(s);
        if (o && (o[1] !== "column" && o[1] !== "measure" || parent.type === "table") && (o[1] !== "level" || parent.type === "hierarchy")) {
            const n = NAME.exec(o[2].trim()) ?? [null, o[2].trim(), undefined];
            const node = { type: o[1], name: n[1] ? unquote(n[1]) : "", value: n[2] ?? null, props: {}, flags: new Set(), children: [], description: desc.join("\n") || null };
            desc = [];
            // mehrzeiliger Ausdruck: Zeilen ab d+2 (oder ``` … ```) gehören zum Wert
            if (node.value != null) {
                const more = [];
                const fenced = node.value.trim() === "```";
                let j = i + 1;
                for (; j < lines.length; j++) {
                    const l = lines[j];
                    if (fenced) { if (l.trim() === "```") { j++; break; } more.push(l.trim()); continue; }
                    if (!l.trim()) { more.push(""); continue; }
                    if (depth(l) < d + 2) { break; }
                    more.push(l.trim());
                }
                while (more.length && !more[more.length - 1]) { more.pop(); }
                if (fenced || more.length) { node.value = [fenced ? "" : node.value, ...more].join("\n").trim(); i = j - 1; }
            }
            parent.children.push(node);
            stack.push({ node, d });
            continue;
        }
        desc = [];
        // Eigenschaft (key: wert, key = ausdruck) oder Schalter (isKey, isHidden)
        const p = /^([A-Za-z][\w]*)\s*(:|=)\s*(.*)$/.exec(s);
        if (p) {
            let v = p[3];
            if (p[2] === "=") {
                const more = [];
                let j = i + 1;
                for (; j < lines.length && (!lines[j].trim() || depth(lines[j]) > d); j++) { more.push(lines[j].trim()); }
                while (more.length && !more[more.length - 1]) { more.pop(); }
                if (more.length) { v = [v, ...more].join("\n").trim(); i = j - 1; }
            }
            parent.props[p[1]] = v;
        } else if (/^[A-Za-z]\w*$/.test(s)) {
            parent.flags.add(s);
        }
    }
    return root;
}

const kids = (n, type) => n.children.filter(c => c.type === type);

/**
 * @returns {{ name, dir, culture, discourageImplicitMeasures, directLake, tables: Map<string, Table>, relationships: Rel[] }}
 *   Table: { name, dataCategory, isHidden, calculationGroup: {precedence, items: {name, expr, ordinal}[]}|null,
 *            columns: Map<name, {name, dataType, sortBy, isKey, isHidden, calculated, expr, dataCategory, summarizeBy}>,
 *            measures: Map<name, {name, expr, formatString, displayFolder, description}>, partitions: {name, kind, mode}[], mode }
 */
export function readModelTree(modelDir) {
    const def = path.join(modelDir, "definition");
    const dir = path.join(def, "tables");
    if (!fs.existsSync(dir)) { throw new Error(`Kein TMDL-Modell unter ${dir}`); }
    const model = { name: path.basename(modelDir).replace(/\.SemanticModel$/i, ""), dir: modelDir, culture: null, discourageImplicitMeasures: false,
        directLake: false, tables: new Map(), relationships: [] };
    const modelFile = path.join(def, "model.tmdl");
    if (fs.existsSync(modelFile)) {
        const m = kids(parseTmdl(fs.readFileSync(modelFile, "utf8")), "model")[0];
        if (m) { model.culture = m.props.culture ?? null; model.discourageImplicitMeasures = m.flags.has("discourageImplicitMeasures") || m.props.discourageImplicitMeasures === "true"; }
    }
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".tmdl")).sort()) {
        for (const t of kids(parseTmdl(fs.readFileSync(path.join(dir, file), "utf8")), "table")) {
            const cg = kids(t, "calculationGroup")[0];
            const table = {
                name: t.name, dataCategory: t.props.dataCategory ?? null, isHidden: t.flags.has("isHidden"), description: t.description,
                calculationGroup: cg ? { precedence: Number(cg.props.precedence ?? 0), items: kids(cg, "calculationItem").map(c => ({ name: c.name, expr: c.value, ordinal: c.props.ordinal != null ? Number(c.props.ordinal) : null })) } : null,
                columns: new Map(), measures: new Map(), partitions: [], mode: null,
            };
            for (const c of kids(t, "column")) {
                table.columns.set(c.name, {
                    name: c.name, dataType: c.props.dataType ?? null, sortBy: c.props.sortByColumn ? unquote(c.props.sortByColumn) : null,
                    isKey: c.flags.has("isKey"), isHidden: c.flags.has("isHidden"), calculated: c.value != null, expr: c.value,
                    dataCategory: c.props.dataCategory ?? null, summarizeBy: c.props.summarizeBy ?? null, formatString: c.props.formatString ?? null, sourceColumn: c.props.sourceColumn ?? null,
                });
            }
            for (const m of kids(t, "measure")) {
                table.measures.set(m.name, {
                    name: m.name, table: t.name, expr: m.value ?? "", formatString: m.props.formatString ?? null,
                    dynamicFormat: m.props.formatStringDefinition != null, displayFolder: m.props.displayFolder ?? null, description: m.description,
                });
            }
            for (const p of kids(t, "partition")) {
                const kind = String(p.value ?? "").split(/\s/)[0] || null;
                table.partitions.push({ name: p.name, kind, mode: p.props.mode ?? (kind === "calculated" ? "import" : null) });
            }
            table.mode = table.partitions.find(p => p.mode)?.mode ?? (table.partitions.some(p => p.kind === "calculated") ? "calculated" : table.partitions.length ? "import" : null);
            if (table.partitions.some(p => p.mode === "directLake")) { model.directLake = true; }
            model.tables.set(table.name, table);
        }
    }
    const relFile = path.join(def, "relationships.tmdl");
    if (fs.existsSync(relFile)) {
        for (const r of kids(parseTmdl(fs.readFileSync(relFile, "utf8")), "relationship")) {
            const end = v => { const m = /^('(?:[^']|'')*'|[^.]+)\.(.+)$/.exec(String(v ?? "").trim()); return m ? [unquote(m[1]), unquote(m[2])] : null; };
            const from = end(r.props.fromColumn), to = end(r.props.toColumn);
            if (from && to) { model.relationships.push({ name: r.name, from, to, active: r.props.isActive !== "false" }); }
        }
    }
    return model;
}

/** Ist das Modell (auch teilweise) Direct Lake? Dann gehen keine berechneten Spalten und Tabellen auf Lake-Tabellen. */
export const isDirectLake = model => model.directLake;

/** alle Measures als Liste */
export const allMeasures = model => [...model.tables.values()].flatMap(t => [...t.measures.values()]);

/** Tabellen, die über eine Beziehung mit `table` verbunden sind */
export const neighbours = (model, table) => model.relationships.flatMap(r => (r.from[0] === table ? [r.to[0]] : r.to[0] === table ? [r.from[0]] : []));

/** `'Tabelle'[Feld]` mit maskierten Zeichen */
export const ref = (table, name) => `'${table.replace(/'/g, "''")}'[${name.replace(/\]/g, "]]")}]`;
/** `[Measure]` */
export const mref = name => `[${name.replace(/\]/g, "]]")}]`;
